import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import DataGrid, { Column, Editing, Lookup, Toolbar, Item as GridItem } from 'devextreme-react/data-grid';
import { Button } from 'devextreme-react/button';
import { CheckBox } from 'devextreme-react/check-box';
import { DateBox } from 'devextreme-react/date-box';
import { NumberBox } from 'devextreme-react/number-box';
import { SelectBox } from 'devextreme-react/select-box';
import { TextBox } from 'devextreme-react/text-box';
import { toast } from 'sonner';
import CustomStore from 'devextreme/data/custom_store';
import { X } from 'lucide-react';
import apiService from '../../services/apiService';
import type { Account, Currency, StockItem } from '../../types';
import { showAtlasConfirm } from '../../lib/atlasConfirm';
import {
  attachLinesArrowOnEditorPreparing,
  formatStockItemLabel,
  handleLinesArrowKey,
  isStockLineEmpty,
  lineDeleteCancelFlag,
  normalizeStockCode,
  stockLookupDisplayExpr,
} from '../../lib/atlasSoForm';
import { setStockOpCloseGuard } from '../../lib/stockOpBus';
import { cn, newClientId } from '../../lib/utils';
import { useUserPreferences } from '../../contexts/UserPreferencesContext';
import { useAuth } from '../../contexts/AuthContext';
import {
  canUpdateEntryDate,
  earliestCreateDate,
  getUserTimeWindow,
} from '../../lib/timeWindows';
import type { StockDocType } from './StockDocumentsPage';

type SiteOpt = { id: string; code: string; name: string };
type LookupOpt = { id: string; name: string };

function masterLookupStore(kind: 'jobs' | 'contacts' | 'departments' | 'transaction_types') {
  return new CustomStore({
    key: 'id',
    useDefaultSearch: false,
    byKey: async (key: string) => ({ id: String(key), name: String(key) }),
    load: async (opts) => {
      const q = String(opts.searchValue ?? '').trim();
      return (await apiService.getLookups(kind, q || undefined)).data || [];
    },
  });
}

function accountLookupStore() {
  return new CustomStore({
    key: 'id',
    useDefaultSearch: false,
    byKey: async (key: string) => {
      const res = await apiService.getAccount(String(key));
      return res.data;
    },
    load: async (loadOptions) => {
      const q = String(loadOptions.searchValue ?? '').trim();
      const res = await apiService.searchAccounts(q, {
        limit: 40,
        postableOnly: true,
        scope: 'transact',
      });
      return res.data;
    },
  });
}

function accountDisplay(a: Account | null | undefined) {
  return a ? `${a.code} — ${a.name}` : '';
}

/** Resolve Acc stub (id / code / name) to account id for SelectBox value. */
async function resolveAccountId(raw: string): Promise<string> {
  const q = String(raw || '').trim();
  if (!q) return '';
  try {
    if (/^[0-9a-f-]{36}$/i.test(q)) {
      const res = await apiService.getAccount(q);
      if (res.data?.id) return String(res.data.id);
    }
    const rows = (await apiService.searchAccounts(q, { limit: 10, postableOnly: true, scope: 'transact' }))
      .data || [];
    const hit =
      rows.find((r: Account) => String(r.code) === q) ||
      rows.find((r: Account) => String(r.name).toUpperCase() === q.toUpperCase()) ||
      rows[0];
    return hit?.id ? String(hit.id) : '';
  } catch {
    return '';
  }
}

function siteLookupStore() {
  return new CustomStore({
    key: 'code',
    useDefaultSearch: false,
    byKey: async (key: string) => {
      const code = String(key || '').trim();
      if (!code) return { id: '', code: '', name: '' };
      const rows = (await apiService.searchSites(code, 20)).data || [];
      const hit = rows.find((r) => r.code === code) || rows[0];
      return hit || { id: code, code, name: code };
    },
    load: async (opts) => {
      const q = String(opts.searchValue ?? '').trim();
      return (await apiService.searchSites(q, 80)).data || [];
    },
  });
}

function siteDisplay(s: SiteOpt | string | null | undefined) {
  if (!s) return '';
  if (typeof s === 'string') return s;
  const name = String(s.name || '').trim();
  const code = String(s.code || s.id || '').trim();
  if (name && code && name !== code) return name;
  return name || code;
}

const LABELS: Record<StockDocType, string> = {
  stock_adjust_in: 'Adjust In',
  stock_adjust_out: 'Adjust Out',
  stock_opening: 'Opening Qty',
  stock_transfer: 'Transfer',
};

type Line = {
  id: string;
  lineNo: number;
  itemCode: string;
  description?: string | null;
  qty: number;
  frac: number;
  pack: number;
  price: number;
  type: string;
  warehouse: string;
  total: number;
  onHand: number;
  toSite: string;
  diff: number;
};

function blankLine(n: number): Line {
  return {
    id: newClientId(),
    lineNo: n,
    itemCode: '',
    description: '',
    qty: 0,
    frac: 0,
    pack: 1,
    price: 0,
    type: '',
    warehouse: '',
    total: 0,
    onHand: 0,
    toSite: '',
    diff: 0,
  };
}

function recalc(line: Line): Line {
  const qty = Number(line.qty) || 0;
  const frac = Number(line.frac) || 0;
  const pack = Number(line.pack) || 1;
  const price = Number(line.price) || 0;
  const totalQty = qty * pack + frac;
  const total = Math.round(totalQty * price * 10000) / 10000;
  const onHand = Number(line.onHand) || 0;
  const diff = Math.round((onHand - totalQty) * 10000) / 10000;
  return { ...line, total, diff };
}

type Header = {
  autoNo: string;
  refNo: string;
  docDate: Date;
  job: string;
  department: string;
  currency: string;
  contact: string;
  siteFrom: string;
  priceCat: string;
  pendingIn: boolean;
  /** Chart account id for Acc # (Minerva GENERAL STOCK). */
  accAccountId: string;
  /** Optional inventory posting account id. */
  invAccAccountId: string;
  transaction: string;
  carNo: string;
  type: string;
  note: string;
};

const emptyHeader = (): Header => ({
  autoNo: '',
  refNo: '',
  docDate: new Date(),
  job: '',
  department: '',
  currency: 'USD',
  contact: '',
  siteFrom: '',
  priceCat: '',
  pendingIn: false,
  accAccountId: '',
  invAccAccountId: '',
  transaction: 'ALL',
  carNo: '',
  type: '',
  note: '',
});

function serializeHeader(h: Header, siteToVal: string): string {
  return JSON.stringify({
    refNo: h.refNo,
    docDate: h.docDate instanceof Date ? h.docDate.toISOString() : String(h.docDate || ''),
    job: h.job,
    department: h.department,
    currency: h.currency,
    contact: h.contact,
    siteFrom: h.siteFrom,
    priceCat: h.priceCat,
    pendingIn: h.pendingIn,
    accAccountId: h.accAccountId,
    invAccAccountId: h.invAccAccountId,
    transaction: h.transaction,
    carNo: h.carNo,
    type: h.type,
    note: h.note,
    siteTo: siteToVal,
  });
}

function serializeLines(rows: Line[]): string {
  return JSON.stringify(
    rows.map((l) => ({
      itemCode: String(l.itemCode || '').trim(),
      description: String(l.description || '').trim(),
      qty: Number(l.qty) || 0,
      frac: Number(l.frac) || 0,
      pack: Number(l.pack) || 0,
      price: Number(l.price) || 0,
      type: String(l.type || '').trim(),
      warehouse: String(l.warehouse || '').trim(),
      toSite: String(l.toSite || '').trim(),
    }))
  );
}

function lineHasUserContent(l: Line): boolean {
  if (!isStockLineEmpty(l)) return true;
  return Boolean(
    String(l.type || '').trim() ||
      String(l.warehouse || '').trim() ||
      String(l.toSite || '').trim()
  );
}

type Props = {
  docType: StockDocType;
  open: boolean;
  onClose: () => void;
  onPosted?: () => void;
  /** When set, modal loads that document for edit and saves via PUT. */
  documentId?: string | null;
};

function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label className={cn('flex min-w-0 items-center gap-1.5 text-[11px] text-slate-600', className)}>
      <span className="w-[72px] shrink-0 text-right font-medium leading-none text-slate-500">{label}</span>
      <div className="min-w-0 flex-1 [&_.dx-texteditor]:w-full [&_.dx-texteditor]:max-w-none">{children}</div>
    </label>
  );
}

export function StockOpModal({ docType, open, onClose, onPosted, documentId = null }: Props) {
  const { prefs } = useUserPreferences();
  const { user } = useAuth();
  const stockTw = getUserTimeWindow(user, 'stock');
  const minDocDate = earliestCreateDate(stockTw.createBackdateDays);
  const dateFmt = prefs.date_display_format;
  const [header, setHeader] = useState<Header>(emptyHeader);
  const [siteTo, setSiteTo] = useState('');
  const [lines, setLines] = useState<Line[]>([blankLine(1)]);
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const [saving, setSaving] = useState(false);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [readOnly, setReadOnly] = useState(false);
  const stockCacheRef = useRef(new Map<string, StockItem>());
  const dragRef = useRef<{ ox: number; oy: number; x: number; y: number } | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const pristineRef = useRef<{ header: string; lines: string } | null>(null);
  const closingRef = useRef(false);
  const headerRef = useRef(header);
  const siteToRef = useRef(siteTo);
  headerRef.current = header;
  siteToRef.current = siteTo;
  const [pos, setPos] = useState({ x: 80, y: 48 });

  const label = LABELS[docType];
  const isTransfer = docType === 'stock_transfer';
  const isEdit = Boolean(editingId);

  const markPristine = useCallback((h: Header, siteToVal: string, nextLines: Line[]) => {
    pristineRef.current = {
      header: serializeHeader(h, siteToVal),
      lines: serializeLines(nextLines),
    };
  }, []);

  const reset = useCallback(() => {
    const h = emptyHeader();
    const next = [blankLine(1)];
    setHeader(h);
    setSiteTo('');
    linesRef.current = next;
    setLines(next);
    setEditingId(null);
    setReadOnly(false);
    markPristine(h, '', next);
    // Default Acc # → GENERAL STOCK (Minerva stock chrome).
    void resolveAccountId('GENERAL STOCK').then((id) => {
      if (!id) return;
      setHeader((prev) => {
        if (prev.accAccountId) return prev;
        const nextH = { ...prev, accAccountId: id };
        markPristine(nextH, siteToRef.current, linesRef.current);
        return nextH;
      });
    });
  }, [markPristine]);

  const applyLoadedDoc = useCallback(
    async (doc: any) => {
      const h = emptyHeader();
      h.autoNo = String(doc.docNo || '');
      h.docDate = doc.docDate ? new Date(doc.docDate) : new Date();
      h.siteFrom = String(doc.siteFrom || '');
      h.note = String(doc.note || '');
      // Light parse of stub bits written on create (Job=… · Depart=… · Acc=… · Txn=… · PendingIn · note)
      const noteRaw = String(doc.note || '');
      const take = (key: string) => {
        const m = noteRaw.match(new RegExp(`${key}=([^·]+)`));
        return m ? m[1].trim() : '';
      };
      h.job = take('Job');
      h.department = take('Depart');
      h.currency = take('Curr') || h.currency;
      h.contact = take('Contact');
      h.priceCat = take('PriceCat');
      h.carNo = take('Car');
      h.type = take('Type');
      h.transaction = take('Txn') || take('Transaction') || h.transaction;
      h.pendingIn = /\bPendingIn\b/.test(noteRaw);
      const accRaw = take('Acc') || take('AccId');
      const invRaw = take('InvAcc') || take('InvAccId');
      const siteToVal = String(doc.siteTo || '');
      const docLines = Array.isArray(doc.lines) ? doc.lines : [];
      const next: Line[] =
        docLines.length > 0
          ? docLines.map((l: any, i: number) =>
              recalc({
                ...blankLine(Number(l.lineNo) || i + 1),
                id: String(l.id || newClientId()),
                itemCode: String(l.itemCode || ''),
                description: l.description || '',
                qty: Number(l.qty) || 0,
                frac: 0,
                pack: 1,
                warehouse: String(l.warehouse || ''),
                type: String(l.note || ''),
              })
            )
          : [blankLine(1)];
      for (const l of next) {
        const code = String(l.itemCode || '').trim();
        if (!code) continue;
        stockCacheRef.current.set(code, {
          itemCode: code,
          description: l.description || null,
        } as StockItem);
      }
      const [accId, invId] = await Promise.all([
        resolveAccountId(accRaw || 'GENERAL STOCK'),
        resolveAccountId(invRaw),
      ]);
      h.accAccountId = accId;
      h.invAccAccountId = invId;
      // Strip chrome keys from free-text note display
      const freeNote = noteRaw
        .split('·')
        .map((p) => p.trim())
        .filter(
          (p) =>
            p &&
            !/^(Job|Depart|Curr|Contact|PriceCat|Car|Type|Txn|Transaction|Acc|AccId|InvAcc|InvAccId)=/i.test(
              p
            ) &&
            p !== 'PendingIn'
        )
        .join(' · ');
      h.note = freeNote;
      setHeader(h);
      setSiteTo(siteToVal);
      linesRef.current = next;
      setLines(next);
      setEditingId(String(doc.id));
      const editable = canUpdateEntryDate(doc.docDate, stockTw.updateMaxAgeDays);
      setReadOnly(!editable);
      if (!editable) {
        toast.message(
          `Document is older than the ${stockTw.updateMaxAgeDays}-day update window — view only`
        );
      }
      markPristine(h, siteToVal, next);
    },
    [markPristine, stockTw.updateMaxAgeDays]
  );

  const isFormDirty = useCallback(() => {
    const snap = pristineRef.current;
    if (!snap) return false;
    if (serializeHeader(headerRef.current, siteToRef.current) !== snap.header) return true;
    const rows = linesRef.current;
    if (serializeLines(rows) !== snap.lines) return true;
    if (!editingId && rows.length !== 1) return true;
    if (!editingId) return lineHasUserContent(rows[0]);
    return false;
  }, [editingId]);

  const confirmDiscardIfDirty = useCallback(async () => {
    if (!isFormDirty()) return true;
    return showAtlasConfirm({
      title: 'Unsaved data',
      message: 'This stock transaction has unsaved data. Discard and continue?',
      confirmText: 'Discard',
      cancelText: 'Keep editing',
      danger: true,
    });
  }, [isFormDirty]);

  const requestClose = useCallback(async () => {
    if (closingRef.current) return false;
    closingRef.current = true;
    try {
      const ok = await confirmDiscardIfDirty();
      if (!ok) return false;
      onClose();
      reset();
      return true;
    } finally {
      closingRef.current = false;
    }
  }, [confirmDiscardIfDirty, onClose, reset]);

  const appendLine = useCallback(() => {
    const cur = linesRef.current;
    const nextNo = Math.max(0, ...cur.map((l) => l.lineNo)) + 1;
    const newIndex = cur.length;
    const next = [...cur, blankLine(nextNo)];
    linesRef.current = next;
    setLines(next);
    return newIndex;
  }, []);

  const linesArrowOpts = useMemo(
    () => ({
      leftmostDataField: 'itemCode',
      lookupDataFields: ['itemCode'],
      onAppend: appendLine,
    }),
    [appendLine]
  );

  const centerInHost = useCallback(() => {
    const host = hostRef.current;
    const dlg = dialogRef.current;
    if (!host || !dlg) return;
    const pad = 8;
    const maxW = Math.max(0, host.clientWidth - pad * 2);
    const maxH = Math.max(0, host.clientHeight - pad * 2);
    const dw = Math.min(dlg.offsetWidth || maxW, maxW);
    const dh = Math.min(dlg.offsetHeight || maxH, maxH);
    setPos({
      x: Math.max(pad, Math.round((host.clientWidth - dw) / 2)),
      y: Math.max(pad, Math.round((host.clientHeight - dh) / 2)),
    });
  }, []);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const boot = async () => {
      if (documentId) {
        setLoadingDoc(true);
        try {
          const res = await apiService.getStockDocument(documentId);
          if (cancelled) return;
          const doc = res.data;
          if (!doc) {
            toast.error('Stock document not found');
            onCloseRef.current();
            return;
          }
          if (!(doc.lines || []).length) {
            toast.error('Document has no lines to open');
            onCloseRef.current();
            return;
          }
          // source_id kept for Minerva trace; editability is time-window gated in applyLoadedDoc.
          await applyLoadedDoc(doc);
        } catch (e: any) {
          if (!cancelled) {
            toast.error(e.message || 'Failed to load stock document');
            onCloseRef.current();
          }
        } finally {
          if (!cancelled) setLoadingDoc(false);
        }
      } else {
        reset();
      }
      window.requestAnimationFrame(() => centerInHost());
      window.setTimeout(() => centerInHost(), 50);
    };
    void boot();
    return () => {
      cancelled = true;
    };
  }, [open, docType, documentId, reset, applyLoadedDoc, centerInHost]);

  useEffect(() => {
    if (!open) {
      setStockOpCloseGuard(null);
      return;
    }
    setStockOpCloseGuard({
      confirmDiscard: confirmDiscardIfDirty,
      close: requestClose,
    });
    return () => setStockOpCloseGuard(null);
  }, [open, confirmDiscardIfDirty, requestClose]);

  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      if (document.querySelector('[data-atlas-confirm]')) return;
      ev.preventDefault();
      ev.stopPropagation();
      void requestClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, requestClose]);

  const stockDisplay = useCallback(
    (s: StockItem | string | null | undefined) => stockLookupDisplayExpr(s, stockCacheRef.current),
    []
  );

  const stockStore = useMemo(
    () =>
      new CustomStore({
        key: 'itemCode',
        byKey: async (key) => {
          const code = normalizeStockCode(key);
          if (!code) return { itemCode: '' };
          const cached = stockCacheRef.current.get(code);
          if (cached) return cached;
          const res = await apiService.getStockItemByCode(code);
          const item = res.data as StockItem;
          if (item?.itemCode) stockCacheRef.current.set(item.itemCode, item);
          return item;
        },
        load: async (opts) => {
          const q = String((opts as any)?.searchValue || '').trim();
          const res = await apiService.searchStockItems(q, { limit: 200 });
          const rows = (res.data || []) as StockItem[];
          for (const s of rows) if (s?.itemCode) stockCacheRef.current.set(s.itemCode, s);
          return rows;
        },
      }),
    []
  );

  const siteStore = useMemo(() => siteLookupStore(), []);
  const contactStore = useMemo(() => masterLookupStore('contacts'), []);
  const departStore = useMemo(() => masterLookupStore('departments'), []);
  const jobStore = useMemo(() => masterLookupStore('jobs'), []);
  const txnStore = useMemo(() => masterLookupStore('transaction_types'), []);
  const accountStore = useMemo(() => accountLookupStore(), []);
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const [priceCategories, setPriceCategories] = useState<{ id: string; name: string }[]>([]);

  const loadPriceCategories = useCallback(async () => {
    try {
      const r = await apiService.getCategories({ kind: 'price', activeOnly: true });
      setPriceCategories(r.data || []);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void apiService.getCurrencies().then((r) => setCurrencies(r.data || [])).catch(() => undefined);
    void loadPriceCategories();
  }, [open, loadPriceCategories]);

  const net = useMemo(
    () => lines.reduce((s, l) => s + (Number(recalc(l).total) || 0), 0),
    [lines]
  );

  const setH = <K extends keyof Header>(key: K, value: Header[K]) =>
    setHeader((h) => ({ ...h, [key]: value }));

  const onTitleDown = (e: ReactMouseEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    dragRef.current = { ox: e.clientX, oy: e.clientY, x: pos.x, y: pos.y };
    const onMove = (ev: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const host = hostRef.current;
      const dlg = dialogRef.current;
      const pad = 8;
      let nx = d.x + (ev.clientX - d.ox);
      let ny = d.y + (ev.clientY - d.oy);
      if (host && dlg) {
        const maxX = Math.max(pad, host.clientWidth - dlg.offsetWidth - pad);
        const maxY = Math.max(pad, host.clientHeight - dlg.offsetHeight - pad);
        nx = Math.min(Math.max(pad, nx), maxX);
        ny = Math.min(Math.max(pad, ny), maxY);
      } else {
        nx = Math.max(pad, nx);
        ny = Math.max(pad, ny);
      }
      setPos({ x: nx, y: ny });
    };
    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const applyItem = (rowData: Line, value: unknown) => {
    const code = normalizeStockCode(value);
    rowData.itemCode = code;
    const cached = stockCacheRef.current.get(code);
    if (cached) {
      rowData.description = cached.description;
      rowData.price = Number(cached.price) || 0;
      rowData.onHand = Number(cached.qty) || 0;
      rowData.pack = Number(cached.pack) || 1;
      rowData.warehouse = cached.warehouse || rowData.warehouse || '';
    }
    const next = recalc(rowData);
    Object.assign(rowData, next);
  };

  const post = async () => {
    if (readOnly) {
      toast.error('Outside update time window — cannot save');
      return;
    }
    const payloadLines = lines
      .map(recalc)
      .filter((l) => String(l.itemCode || '').trim() && (Number(l.qty) * (Number(l.pack) || 1) + Number(l.frac) || 0) > 0)
      .map((l) => ({
        itemCode: normalizeStockCode(l.itemCode),
        description: l.description || null,
        qty: Number(l.qty) * (Number(l.pack) || 1) + (Number(l.frac) || 0),
        warehouse: l.warehouse || null,
        note: l.type || null,
      }));
    if (!payloadLines.length) {
      toast.error('Add at least one line with qty');
      return;
    }
    if (isTransfer && (!header.siteFrom.trim() || !siteTo.trim())) {
      toast.error('Transfer needs From Site and To Site');
      return;
    }
    if (
      (docType === 'stock_adjust_in' || docType === 'stock_adjust_out') &&
      !header.siteFrom.trim()
    ) {
      toast.error('Adjust needs From Site so Qty Detailed updates');
      return;
    }
    const stubBits = [
      header.job && `Job=${header.job}`,
      header.department && `Depart=${header.department}`,
      header.currency && `Curr=${header.currency}`,
      header.contact && `Contact=${header.contact}`,
      header.priceCat && `PriceCat=${header.priceCat}`,
      header.carNo && `Car=${header.carNo}`,
      header.type && `Type=${header.type}`,
      header.transaction && `Txn=${header.transaction}`,
      header.accAccountId && `Acc=${header.accAccountId}`,
      header.invAccAccountId && `InvAcc=${header.invAccAccountId}`,
      header.pendingIn && 'PendingIn',
      header.note,
    ]
      .filter(Boolean)
      .join(' · ');

    const payload = {
      docType,
      docNo: header.autoNo && header.autoNo !== '(on save)' ? header.autoNo : null,
      docDate: header.docDate?.toISOString?.() || new Date().toISOString(),
      siteFrom: header.siteFrom || null,
      siteTo: isTransfer ? siteTo || null : null,
      note: stubBits || null,
      lines: payloadLines,
    };

    setSaving(true);
    try {
      if (editingId) {
        const updated = await apiService.updateStockDocument(editingId, payload);
        let saved = updated.data;
        if (saved?.status === 'draft') {
          saved = (await apiService.postStockDocument(editingId)).data;
        }
        setH('autoNo', saved?.docNo || header.autoNo || '');
        toast.success(
          `${label} saved${saved?.postedJournalId ? ` · GL #${saved.postedJournalId}` : ''}`
        );
      } else {
        const created = await apiService.createStockDocument(payload);
        const posted = await apiService.postStockDocument(created.data.id);
        setH('autoNo', posted.data?.docNo || created.data?.docNo || '');
        toast.success(
          `${label} posted${posted.data?.postedJournalId ? ` · GL #${posted.data.postedJournalId}` : ''}`
        );
      }
      onPosted?.();
      onClose();
      reset();
    } catch (e: any) {
      toast.error(e.message || (isEdit ? 'Save failed' : 'Post failed'));
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  // Dense Minerva-like header — tall enough that “(on save)” never clips.
  const editorH = 24;
  const editorWidth = '100%';
  const editorsLocked = readOnly || loadingDoc;

  return (
    <div ref={hostRef} className="absolute inset-0 z-40 overflow-hidden">
      <div
        className="absolute inset-0 bg-slate-900/25"
        role="presentation"
        onClick={() => void requestClose()}
      />
      <div
        ref={dialogRef}
        className="atlas-stock-op-modal pointer-events-auto absolute flex w-[min(1400px,calc(100%-16px))] flex-col overflow-hidden rounded-md border border-slate-300 bg-white shadow-2xl"
        style={{
          left: pos.x,
          top: pos.y,
          height: 'min(720px, calc(100% - 24px))',
          maxHeight: 'calc(100% - 16px)',
        }}
        role="dialog"
        aria-label={label}
        aria-modal="true"
      >
        <div
          className="flex cursor-move items-center justify-between border-b border-slate-200 bg-gradient-to-r from-brand-ink to-slate-700 px-3 py-1.5 text-white select-none"
          onMouseDown={onTitleDown}
        >
          <div className="text-sm font-semibold tracking-wide">
            Stock Transaction{isEdit ? ' · Edit' : ''}
            {readOnly ? ' · View only' : ''}
          </div>
          <button
            type="button"
            className="rounded p-0.5 text-white/80 hover:bg-white/10 hover:text-white"
            onClick={() => void requestClose()}
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {loadingDoc ? (
          <div className="px-3 py-2 text-xs text-slate-500">Loading document…</div>
        ) : null}

        <div
          className={cn(
            'grid w-full min-w-0 grid-cols-3 gap-x-5 gap-y-1 border-b border-slate-200 bg-slate-50/80 px-3 py-1.5',
            editorsLocked && 'pointer-events-none opacity-80'
          )}
        >
          <div className="flex min-w-0 flex-col gap-1">
            <Field label="Auto No">
              <TextBox
                value={header.autoNo || '(on save)'}
                width={editorWidth}
                height={editorH}
                readOnly
                stylingMode="outlined"
              />
            </Field>
            <Field label="Ref.">
              <TextBox
                value={header.refNo}
                width={editorWidth}
                height={editorH}
                stylingMode="outlined"
                readOnly={editorsLocked}
                onValueChanged={(e) => setH('refNo', String(e.value || ''))}
              />
            </Field>
            <Field label="Date">
              <DateBox
                value={header.docDate}
                width={editorWidth}
                height={editorH}
                displayFormat={dateFmt}
                stylingMode="outlined"
                openOnFieldClick
                readOnly={editorsLocked}
                min={isEdit ? undefined : minDocDate || undefined}
                onValueChanged={(e) => {
                  let next = (e.value as Date) || new Date();
                  if (!isEdit && minDocDate && next < minDocDate) {
                    toast.error(
                      `Document date cannot be older than ${stockTw.createBackdateDays} day(s)`
                    );
                    next = minDocDate;
                  }
                  setH('docDate', next);
                }}
              />
            </Field>
            <Field label="Job">
              <SelectBox
                dataSource={jobStore}
                value={header.job || null}
                valueExpr="id"
                displayExpr={(r: LookupOpt) => r?.name || r?.id || ''}
                searchEnabled
                searchTimeout={200}
                showClearButton
                width={editorWidth}
                height={editorH}
                stylingMode="outlined"
                onValueChanged={(e) => setH('job', String(e.value || ''))}
              />
            </Field>
            <Field label="Depart.">
              <SelectBox
                dataSource={departStore}
                value={header.department || null}
                valueExpr="id"
                displayExpr={(r: LookupOpt) => r?.name || r?.id || ''}
                searchEnabled
                searchTimeout={200}
                showClearButton
                width={editorWidth}
                height={editorH}
                stylingMode="outlined"
                onValueChanged={(e) => setH('department', String(e.value || ''))}
              />
            </Field>
            <Field label="Currency">
              <SelectBox
                dataSource={currencies}
                value={header.currency || null}
                valueExpr="code"
                displayExpr={(c: Currency) => (c ? c.code : '')}
                searchEnabled
                showClearButton
                width={editorWidth}
                height={editorH}
                stylingMode="outlined"
                onValueChanged={(e) => setH('currency', String(e.value || ''))}
              />
            </Field>
          </div>

          <div className="flex min-w-0 flex-col gap-1">
            <Field label="Contact">
              <SelectBox
                dataSource={contactStore}
                value={header.contact || null}
                valueExpr="id"
                displayExpr={(r: LookupOpt) => r?.name || r?.id || ''}
                searchEnabled
                searchTimeout={200}
                showClearButton
                width={editorWidth}
                height={editorH}
                stylingMode="outlined"
                onValueChanged={(e) => setH('contact', String(e.value || ''))}
              />
            </Field>
            <Field label="From Site">
              <SelectBox
                dataSource={siteStore}
                value={header.siteFrom || null}
                valueExpr="code"
                displayExpr={siteDisplay}
                searchEnabled
                searchTimeout={200}
                showClearButton
                width={editorWidth}
                height={editorH}
                stylingMode="outlined"
                placeholder="Select site…"
                onValueChanged={(e) => setH('siteFrom', String(e.value || ''))}
              />
            </Field>
            {isTransfer ? (
              <Field label="To Site">
                <SelectBox
                  dataSource={siteStore}
                  value={siteTo || null}
                  valueExpr="code"
                  displayExpr={siteDisplay}
                  searchEnabled
                  searchTimeout={200}
                  showClearButton
                  width={editorWidth}
                  height={editorH}
                  stylingMode="outlined"
                  placeholder="Select site…"
                  onValueChanged={(e) => setSiteTo(String(e.value || ''))}
                />
              </Field>
            ) : (
              <Field label="Price Cat.">
                <SelectBox
                  dataSource={priceCategories}
                  value={header.priceCat || null}
                  valueExpr="name"
                  displayExpr="name"
                  searchEnabled
                  showClearButton
                  width={editorWidth}
                  height={editorH}
                  stylingMode="outlined"
                  onFocusIn={() => {
                    void loadPriceCategories();
                  }}
                  onOpened={() => {
                    void loadPriceCategories();
                  }}
                  onValueChanged={(e) => setH('priceCat', String(e.value || ''))}
                />
              </Field>
            )}
            {isTransfer ? (
              <Field label="Price Cat.">
                <SelectBox
                  dataSource={priceCategories}
                  value={header.priceCat || null}
                  valueExpr="name"
                  displayExpr="name"
                  searchEnabled
                  showClearButton
                  width={editorWidth}
                  height={editorH}
                  stylingMode="outlined"
                  onFocusIn={() => {
                    void loadPriceCategories();
                  }}
                  onOpened={() => {
                    void loadPriceCategories();
                  }}
                  onValueChanged={(e) => setH('priceCat', String(e.value || ''))}
                />
              </Field>
            ) : null}
            <Field label="Pending In">
              <CheckBox
                value={header.pendingIn}
                onValueChanged={(e) => setH('pendingIn', Boolean(e.value))}
              />
            </Field>
          </div>

          <div className="flex min-w-0 flex-col gap-1">
            <Field label="Acc #">
              <SelectBox
                dataSource={accountStore}
                value={header.accAccountId || null}
                valueExpr="id"
                displayExpr={accountDisplay}
                searchEnabled
                searchExpr={['code', 'name']}
                searchTimeout={200}
                showClearButton
                showDropDownButton
                width={editorWidth}
                height={editorH}
                stylingMode="outlined"
                placeholder="Select account…"
                onValueChanged={(e) => setH('accAccountId', String(e.value || ''))}
              />
            </Field>
            <Field label="Inv. Acc">
              <SelectBox
                dataSource={accountStore}
                value={header.invAccAccountId || null}
                valueExpr="id"
                displayExpr={accountDisplay}
                searchEnabled
                searchExpr={['code', 'name']}
                searchTimeout={200}
                showClearButton
                showDropDownButton
                width={editorWidth}
                height={editorH}
                stylingMode="outlined"
                placeholder="Select account…"
                onValueChanged={(e) => setH('invAccAccountId', String(e.value || ''))}
              />
            </Field>
            <Field label="Transaction">
              <SelectBox
                dataSource={txnStore}
                value={header.transaction || 'ALL'}
                valueExpr="id"
                displayExpr={(r: LookupOpt) => r?.name || r?.id || ''}
                searchEnabled
                searchTimeout={200}
                showClearButton
                showDropDownButton
                width={editorWidth}
                height={editorH}
                stylingMode="outlined"
                onValueChanged={(e) => setH('transaction', String(e.value || 'ALL'))}
              />
            </Field>
            <Field label="Car No">
              <TextBox
                value={header.carNo}
                width={editorWidth}
                height={editorH}
                stylingMode="outlined"
                onValueChanged={(e) => setH('carNo', String(e.value || ''))}
              />
            </Field>
            <Field label="Type">
              <TextBox
                value={header.type}
                width={editorWidth}
                height={editorH}
                stylingMode="outlined"
                onValueChanged={(e) => setH('type', String(e.value || ''))}
              />
            </Field>
          </div>
        </div>

        <div className="relative flex items-center justify-center border-b border-slate-200 bg-slate-100/90 py-1.5">
          <div className="text-sm font-bold tracking-wide text-brand-steel">{label}</div>
        </div>

        <div className="atlas-stock-op-lines min-h-0 flex-1 overflow-hidden px-3 py-1.5">
          <DataGrid
            dataSource={lines}
            keyExpr="id"
            height="100%"
            showBorders
            columnAutoWidth
            keyboardNavigation={{
              editOnKeyPress: true,
              enterKeyAction: 'moveFocus',
              enterKeyDirection: 'row',
            }}
            onEditorPreparing={(e) => attachLinesArrowOnEditorPreparing(e, linesArrowOpts)}
            onKeyDown={(e) => handleLinesArrowKey(e, linesArrowOpts)}
            onInitNewRow={(e) => {
              const n = Math.max(0, ...linesRef.current.map((l) => l.lineNo)) + 1;
              Object.assign(e.data, blankLine(n));
            }}
            onRowInserted={(e) => {
              setLines((prev) => {
                const next = [...prev, recalc(e.data as Line)];
                linesRef.current = next;
                return next;
              });
            }}
            onRowUpdated={(e) =>
              setLines((prev) => {
                const next = prev.map((l) =>
                  l.id === (e.data as Line).id ? recalc(e.data as Line) : l
                );
                linesRef.current = next;
                return next;
              })
            }
            onRowRemoving={(e) => {
              e.cancel = lineDeleteCancelFlag(isStockLineEmpty(e.data as Line));
            }}
            onRowRemoved={(e) => {
              setLines((prev) => {
                const next = prev.filter((l) => l.id !== (e.data as Line).id);
                const out = next.length ? next : [blankLine(1)];
                linesRef.current = out;
                return out;
              });
            }}
          >
            <Editing
              mode="cell"
              allowUpdating={!editorsLocked}
              allowAdding={!editorsLocked}
              allowDeleting={!editorsLocked}
              useIcons
              confirmDelete={false}
              newRowPosition="last"
            />
            <Toolbar>
              <GridItem name="addRowButton" visible={!editorsLocked} />
            </Toolbar>
            <Column
              dataField="itemCode"
              caption="ITEM"
              minWidth={220}
              calculateDisplayValue={(rowData: Line) => {
                const code = String(rowData?.itemCode || '').trim();
                if (!code) return '';
                const cached = stockCacheRef.current.get(code);
                return formatStockItemLabel(
                  code,
                  rowData?.description || cached?.description || null
                );
              }}
              setCellValue={(rowData: Line, value) => applyItem(rowData, value)}
            >
              <Lookup
                dataSource={stockStore}
                valueExpr="itemCode"
                displayExpr={stockDisplay}
                searchEnabled
                searchExpr={['itemCode', 'description', 'description2']}
              />
            </Column>
            <Column dataField="description" caption="Description" visible={false} allowEditing={false} />
            <Column dataField="qty" caption="Qty" dataType="number" width={70} />
            <Column dataField="frac" caption="Frac" dataType="number" width={60} />
            <Column dataField="pack" caption="Pack" dataType="number" width={60} />
            <Column dataField="price" caption="Price" dataType="number" format="#,##0.####" width={80} />
            <Column dataField="type" caption="Type" width={70} />
            <Column dataField="warehouse" caption="W.House" width={80} />
            <Column dataField="total" caption="Total" dataType="number" format="#,##0.###" width={90} allowEditing={false} />
            <Column dataField="onHand" caption="On hand" dataType="number" format="#,##0.###" width={90} allowEditing={false} />
            {isTransfer ? (
              <Column dataField="toSite" caption="To" width={70} />
            ) : null}
            <Column dataField="diff" caption="Diff" dataType="number" format="#,##0.###" width={80} allowEditing={false} />
            <Column dataField="lineNo" caption="Line" width={50} allowEditing={false} />
          </DataGrid>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 bg-slate-50 px-3 py-2">
          <div className="min-w-[180px] flex-1">
            <TextBox
              value={header.note}
              height={26}
              stylingMode="outlined"
              placeholder="Notes"
              onValueChanged={(e) => setH('note', String(e.value || ''))}
            />
          </div>
          <Button
            text="+"
            hint="Add row"
            stylingMode="outlined"
            disabled={editorsLocked}
            onClick={() => void appendLine()}
          />
          <Button
            text={isEdit ? 'Save' : 'Save'}
            type="default"
            disabled={saving || editorsLocked}
            onClick={() => void post()}
          />
          <Button text="Cancel" stylingMode="outlined" onClick={() => void requestClose()} />
          <div className="ml-auto flex items-center gap-2 text-xs text-slate-600">
            <span className="font-semibold uppercase tracking-wide text-slate-500">Net</span>
            <NumberBox value={net} height={26} readOnly stylingMode="outlined" format="#,##0.###" width={110} />
          </div>
        </div>
      </div>
    </div>
  );
}
