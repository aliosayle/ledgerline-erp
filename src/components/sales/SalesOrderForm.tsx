import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DataGrid, { Column, Editing, Lookup } from 'devextreme-react/data-grid';
import type { DataGridRef } from 'devextreme-react/data-grid';
import SelectBox from 'devextreme-react/select-box';
import DateBox from 'devextreme-react/date-box';
import NumberBox from 'devextreme-react/number-box';
import TextBox from 'devextreme-react/text-box';
import TextArea from 'devextreme-react/text-area';
import CheckBox from 'devextreme-react/check-box';
import CustomStore from 'devextreme/data/custom_store';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { Account, Currency, SalesDocType, SalesOrder, SalesOrderLine, StockItem } from '../../types';
import { SALES_DOC_LABELS } from '../../lib/accountOperations';
import {
  AtlasSoLinesFilter,
  atlasSoAddLineHeader,
  atlasSoField,
  attachLinesArrowOnEditorPreparing,
  handleLinesArrowKey,
  lineDeleteCancelFlag,
  isStockLineEmpty,
  normalizeStockCode,
  prepareLinesFilterEditors,
  stockLineDisplayValue,
  stockLookupDisplayExpr,
} from '../../lib/atlasSoForm';
import { syncLineDiscount } from '../../lib/lineDiscount';
import { salesVerbPerms } from '../../lib/formPermissions';
import { cn } from '../../lib/utils';
import { qtyOnHandForLine } from '../../lib/qtyOnHand';
import { useAuth } from '../../contexts/AuthContext';
import { useUserPreferences } from '../../contexts/UserPreferencesContext';
import {
  masterLookupDisplay,
  masterLookupStore,
  masterSelectInitialized,
  siteLookupDisplay,
  siteLookupStore,
} from '../../lib/masterLookups';

function todayIso() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function blankLine(n: number): SalesOrderLine {
  return {
    lineNo: n,
    itemCode: '',
    description: '',
    qty: 1,
    frac: 0,
    pack: 1,
    price: 0,
    discountPct: 0,
    discount2Pct: 0,
    discountAmt: 0,
    discountInputMode: 'percent',
    totalQty: 0,
    vatPct: 0,
    lineTotal: 0,
    warehouse: '',
    qtyOnHand: null,
    sortOrder: n,
  };
}

function recalcLine(
  line: SalesOrderLine,
  edited: 'discountPct' | 'discountAmt' | null = null
): SalesOrderLine {
  return syncLineDiscount(line, edited) as SalesOrderLine;
}

function sumLines(lines: SalesOrderLine[]) {
  let subtotal = 0;
  let vatAmt = 0;
  let discountAmt = 0;
  for (const raw of lines) {
    if (!raw.itemCode?.trim()) continue;
    const line = syncLineDiscount(raw);
    const lineDisc = Number((line as any).lineDiscountTotal);
    const base =
      (line as any).lineBase != null
        ? Number((line as any).lineBase)
        : Math.max(
            0,
            (Number(line.totalQty) || 0) * (Number(line.price) || 0) -
              (Number.isFinite(lineDisc) ? lineDisc : (Number(line.discountAmt) || 0) * (Number(line.totalQty) || 0))
          );
    discountAmt += Number.isFinite(lineDisc)
      ? lineDisc
      : (Number(line.discountAmt) || 0) * (Number(line.totalQty) || 0);
    subtotal += base;
    vatAmt += base * ((Number(line.vatPct) || 0) / 100);
  }
  const taxAmt = 0;
  return {
    subtotal: Math.round(subtotal * 10000) / 10000,
    vatAmt: Math.round(vatAmt * 10000) / 10000,
    discountAmt: Math.round(discountAmt * 10000) / 10000,
    taxAmt,
    netAmt: Math.round((subtotal + vatAmt + taxAmt) * 10000) / 10000,
  };
}

export type SalesOrderFormProps = {
  docType?: SalesDocType;
  orderId?: string | null;
  /** Prefill customer when creating from Accounts */
  customerAccountId?: string | null;
  customerCode?: string | null;
  customerName?: string | null;
  onSaved?: (order: SalesOrder) => void;
  onCancel?: () => void;
};

export function SalesOrderForm({
  docType = 'sales_order',
  orderId,
  customerAccountId,
  customerCode,
  customerName,
  onSaved,
  onCancel,
}: SalesOrderFormProps) {
  const { hasAnyPermission } = useAuth();
  const { prefs } = useUserPreferences();
  const dateFmt = prefs.date_display_format;
  const defaultCurrencyId = prefs.default_currency_id || '';
  const docLabel = SALES_DOC_LABELS[docType];
  const [loading, setLoading] = useState(Boolean(orderId));
  const [saving, setSaving] = useState(false);
  const [posting, setPosting] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [currentId, setCurrentId] = useState<string | null>(orderId || null);
  const [postedJournalId, setPostedJournalId] = useState<string | null>(null);
  const [postedAt, setPostedAt] = useState<string | null>(null);
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const [priceCategories, setPriceCategories] = useState<{ id: string; name: string }[]>([]);
  const [header, setHeader] = useState({
    docNo: '',
    refNo: '',
    orderDate: todayIso(),
    dueDate: todayIso(),
    customerAccountId: customerAccountId || '',
    customerCode: customerCode || '',
    customerName: customerName || '',
    currencyId: (prefs.default_currency_id || '') as string,
    currRate: null as number | null,
    rate2: null as number | null,
    job: '',
    contact: '',
    department: '',
    address: '',
    phone: '',
    warehouse: '',
    priceCategory: '',
    shipName: '',
    invAccountId: '' as string,
    vatAccountId: '' as string,
    transactionType: '',
    orderNo: '',
    overCostPct: null as number | null,
    note: '',
    extraNote: '',
    toPrint: false,
    closed: false,
    status: 'draft' as SalesOrder['status'],
    sourceOrderId: '' as string,
  });
  const [sourceOrders, setSourceOrders] = useState<SalesOrder[]>([]);
  const [lines, setLines] = useState<SalesOrderLine[]>([blankLine(1)]);
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const headerRef = useRef(header);
  headerRef.current = header;
  const linesGridRef = useRef<DataGridRef>(null);
  const stockCacheRef = useRef(new Map<string, StockItem>());

  const isPosted = Boolean(postedJournalId || postedAt);
  const needsSourceLink = docType === 'sales_invoice';
  const canCreate = hasAnyPermission(salesVerbPerms(docType, 'create') as any);
  const canEdit = hasAnyPermission(salesVerbPerms(docType, 'edit') as any);
  /** Posted docs stay editable (reverse+repost). source_id is kept for Minerva trace only. */
  const editorsLocked = !(currentId || orderId ? canEdit : canCreate);

  const totals = useMemo(() => sumLines(lines), [lines]);
  const jobStore = useMemo(() => masterLookupStore('jobs'), []);
  const contactStore = useMemo(() => masterLookupStore('contacts'), []);
  const departStore = useMemo(() => masterLookupStore('departments'), []);
  const warehouseStore = useMemo(() => siteLookupStore(), []);

  const stockDisplay = useCallback(
    (s: StockItem | string | null | undefined) => stockLookupDisplayExpr(s, stockCacheRef.current),
    []
  );

  const rememberStock = useCallback((rows: StockItem[]) => {
    for (const s of rows) {
      if (s?.itemCode) stockCacheRef.current.set(s.itemCode, s);
    }
  }, []);

  const syncLine = useCallback((lineNo: number, patch: Partial<SalesOrderLine>) => {
    const cur = linesRef.current.find((l) => l.lineNo === lineNo);
    if (cur) {
      const changed = (Object.keys(patch) as (keyof SalesOrderLine)[]).some((k) => {
        const a = (cur as any)[k];
        const b = (patch as any)[k];
        if (typeof a === 'number' || typeof b === 'number') {
          return Number(a ?? 0) !== Number(b ?? 0);
        }
        return String(a ?? '') !== String(b ?? '');
      });
      if (!changed) return;
    }
    // Update linesRef sync so async qty-on-hand refresh sees the new item/WH.
    const next = linesRef.current.map((l) =>
      l.lineNo === lineNo ? recalcLine({ ...l, ...patch }) : l
    );
    linesRef.current = next;
    setLines(next);
  }, []);

  const refreshLineQtyOnHand = useCallback(
    (lineNo: number, itemCode?: string | null, lineWh?: string | null) => {
      const code = String(itemCode || '').trim();
      if (!code) {
        syncLine(lineNo, { qtyOnHand: null });
        return;
      }
      void qtyOnHandForLine(code, lineWh, headerRef.current.warehouse).then((qty) => {
        const cur = linesRef.current.find((l) => l.lineNo === lineNo);
        if (!cur || String(cur.itemCode || '').trim() !== code) return;
        syncLine(lineNo, { qtyOnHand: qty });
      });
    },
    [syncLine]
  );

  const refreshAllQtyOnHand = useCallback(() => {
    const headerWh = headerRef.current.warehouse;
    const targets = linesRef.current.filter((l) => String(l.itemCode || '').trim());
    for (const l of targets) {
      void qtyOnHandForLine(l.itemCode, l.warehouse, headerWh).then((qty) => {
        const cur = linesRef.current.find((x) => x.lineNo === l.lineNo);
        if (!cur || String(cur.itemCode || '').trim() !== String(l.itemCode || '').trim()) return;
        syncLine(l.lineNo, { qtyOnHand: qty });
      });
    }
  }, [syncLine]);

  const applyStockToLine = useCallback(
    (rowData: Record<string, unknown>, itemCode: unknown) => {
      const code = normalizeStockCode(itemCode);
      const lineNo = Number(rowData.lineNo) || 0;
      rowData.itemCode = code;
      if (!code) {
        rowData.description = '';
        rowData.qtyOnHand = null;
        if (lineNo) syncLine(lineNo, { itemCode: '', description: '', qtyOnHand: null });
        return;
      }
      // Selecting a stock item must produce a postable line (qty defaults to 1).
      if (!(Number(rowData.qty) > 0)) rowData.qty = 1;

      const apply = (item: StockItem) => {
        rowData.description = item.description || '';
        rowData.price = Number(item.price) || 0;
        rowData.vatPct = Number(item.vatPct) || 0;
        if (item.pack != null && Number(item.pack) > 0) rowData.pack = Number(item.pack);
        if (item.warehouse) rowData.warehouse = item.warehouse;
      };
      const cached = stockCacheRef.current.get(code);
      if (cached) apply(cached);

      if (lineNo) {
        syncLine(lineNo, {
          itemCode: code,
          description: String(rowData.description || ''),
          qty: Number(rowData.qty) || 1,
          price: Number(rowData.price) || 0,
          vatPct: Number(rowData.vatPct) || 0,
          pack: Number(rowData.pack) || 1,
          warehouse: String(rowData.warehouse || ''),
        });
        refreshLineQtyOnHand(lineNo, code, String(rowData.warehouse || ''));
      }

      if (cached) return;
      void apiService.getStockItemByCode(code).then((r) => {
        const item = r.data as StockItem;
        if (!item?.itemCode) return;
        stockCacheRef.current.set(item.itemCode, item);
        if (lineNo) {
          const wh = item.warehouse || String(linesRef.current.find((l) => l.lineNo === lineNo)?.warehouse || '');
          syncLine(lineNo, {
            itemCode: code,
            description: item.description || '',
            qty: Number(linesRef.current.find((l) => l.lineNo === lineNo)?.qty) > 0
              ? Number(linesRef.current.find((l) => l.lineNo === lineNo)?.qty)
              : 1,
            price: Number(item.price) || 0,
            vatPct: Number(item.vatPct) || 0,
            pack: item.pack != null && Number(item.pack) > 0 ? Number(item.pack) : 1,
            warehouse: wh,
          });
          refreshLineQtyOnHand(lineNo, code, wh);
          return;
        }
        setLines((prev) => {
          const next = prev.map((l) =>
            l.itemCode === code
              ? recalcLine({
                  ...l,
                  itemCode: code,
                  description: item.description || '',
                  qty: Number(l.qty) > 0 ? l.qty : 1,
                  price: Number(item.price) || l.price,
                  vatPct: Number(item.vatPct) || l.vatPct,
                  pack: item.pack != null && Number(item.pack) > 0 ? Number(item.pack) : l.pack,
                  warehouse: item.warehouse || l.warehouse,
                })
              : l
          );
          linesRef.current = next;
          return next;
        });
        for (const l of linesRef.current.filter((x) => x.itemCode === code)) {
          refreshLineQtyOnHand(l.lineNo, code, l.warehouse);
        }
      });
    },
    [syncLine, refreshLineQtyOnHand]
  );

  const stockStore = useMemo(
    () =>
      new CustomStore({
        key: 'itemCode',
        useDefaultSearch: false,
        byKey: async (key: string) => {
          const code = String(key || '').trim();
          const cached = stockCacheRef.current.get(code);
          if (cached) return cached;
          const res = await apiService.getStockItemByCode(code);
          const item = res.data as StockItem;
          if (item?.itemCode) stockCacheRef.current.set(item.itemCode, item);
          return item;
        },
        load: async (loadOptions) => {
          let q = String(loadOptions.searchValue ?? '').trim();
          if (!q && Array.isArray(loadOptions.filter)) {
            const walk = (node: unknown): string => {
              if (!Array.isArray(node)) return '';
              if (typeof node[0] === 'string' && node.length >= 3) return String(node[2] ?? '');
              for (const part of node) {
                const found = walk(part);
                if (found) return found;
              }
              return '';
            };
            q = walk(loadOptions.filter).trim();
          }
          const res = await apiService.searchStockItems(q, { limit: 200 });
          const rows = (res.data || []) as StockItem[];
          rememberStock(rows);
          return rows;
        },
      }),
    [rememberStock]
  );

  const accountStore = useMemo(
    () =>
      new CustomStore({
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
      }),
    []
  );

  const accountDisplay = (a: Account | null | undefined) =>
    a ? `${a.code} — ${a.name}` : '';

  const loadPriceCategories = useCallback(async () => {
    try {
      const r = await apiService.getCategories({ kind: 'price', activeOnly: true });
      setPriceCategories(r.data || []);
    } catch {
      /* keep prior */
    }
  }, []);

  useEffect(() => {
    void apiService.getCurrencies().then((r) => setCurrencies(r.data || []));
    void loadPriceCategories();
  }, [loadPriceCategories]);

  useEffect(() => {
    if (orderId || !defaultCurrencyId) return;
    setHeader((h) => (h.currencyId ? h : { ...h, currencyId: defaultCurrencyId }));
  }, [orderId, defaultCurrencyId]);

  useEffect(() => {
    if (!needsSourceLink) {
      setSourceOrders([]);
      return;
    }
    void apiService
      .getSalesOrders({
        docType: 'sales_order',
        status: 'confirmed',
        customerAccountId: header.customerAccountId || undefined,
        limit: 200,
      })
      .then((r) => setSourceOrders((r.data || []) as SalesOrder[]))
      .catch(() => setSourceOrders([]));
  }, [needsSourceLink, header.customerAccountId]);

  useEffect(() => {
    setCurrentId(orderId || null);
    if (!orderId) {
      setPostedJournalId(null);
      setPostedAt(null);
      setSourceId(null);
      return;
    }
    setLoading(true);
    void apiService
      .getSalesOrder(orderId)
      .then((r) => {
        const o = r.data as SalesOrder;
        setCurrentId(o.id);
        setPostedJournalId(o.postedJournalId || null);
        setPostedAt(o.postedAt || null);
        setSourceId((o as any).sourceId || null);
        setHeader({
          docNo: o.docNo || '',
          refNo: o.refNo || '',
          orderDate: o.orderDate || todayIso(),
          dueDate: o.dueDate || todayIso(),
          customerAccountId: o.customerAccountId,
          customerCode: o.customerCode,
          customerName: o.customerName || '',
          currencyId: o.currencyId || '',
          currRate: o.currRate ?? null,
          rate2: o.rate2 ?? null,
          job: o.job || '',
          contact: o.contact || '',
          department: o.department || '',
          address: o.address || '',
          phone: o.phone || '',
          warehouse: o.warehouse || '',
          priceCategory: o.priceCategory || '',
          shipName: o.shipName || '',
          invAccountId: o.invAccountId || '',
          vatAccountId: o.vatAccountId || '',
          transactionType: o.transactionType || '',
          orderNo: o.orderNo || '',
          overCostPct: o.overCostPct ?? null,
          note: o.note || '',
          extraNote: o.extraNote || '',
          toPrint: Boolean(o.toPrint),
          closed: Boolean(o.closed),
          status: o.status || 'draft',
          sourceOrderId: o.sourceOrderId || '',
        });
        const ls = (o.lines || []).map((l, i) =>
          recalcLine({ ...l, lineNo: l.lineNo || i + 1, qtyOnHand: null })
        );
        const next = ls.length ? ls : [blankLine(1)];
        linesRef.current = next;
        setLines(next);
        // headerRef updates after render; use loaded warehouse for first refresh
        headerRef.current = { ...headerRef.current, warehouse: o.warehouse || '' };
        for (const l of next) {
          if (!String(l.itemCode || '').trim()) continue;
          void qtyOnHandForLine(l.itemCode, l.warehouse, o.warehouse || '').then((qty) => {
            const cur = linesRef.current.find((x) => x.lineNo === l.lineNo);
            if (!cur || String(cur.itemCode || '').trim() !== String(l.itemCode || '').trim()) return;
            setLines((prev) => {
              const out = prev.map((x) =>
                x.lineNo === l.lineNo ? recalcLine({ ...x, qtyOnHand: qty }) : x
              );
              linesRef.current = out;
              return out;
            });
          });
        }
      })
      .catch((e: any) => toast.error(e.message || 'Failed to load order'))
      .finally(() => setLoading(false));
  }, [orderId]);

  const setField = useCallback(
    <K extends keyof typeof header>(key: K, value: (typeof header)[K]) => {
      setHeader((h) => ({ ...h, [key]: value }));
      if (key === 'warehouse') {
        headerRef.current = { ...headerRef.current, warehouse: String(value || '') };
        // Defer so headerRef is current for lines that fall back to form WH
        queueMicrotask(() => refreshAllQtyOnHand());
      }
    },
    [refreshAllQtyOnHand]
  );

  const onCustomerChanged = useCallback(async (id: string | null) => {
    if (!id) {
      setHeader((h) => ({ ...h, customerAccountId: '', customerCode: '', customerName: '' }));
      return;
    }
    try {
      const res = await apiService.getAccount(id);
      const a = res.data as Account;
      setHeader((h) => ({
        ...h,
        customerAccountId: a.id,
        customerCode: a.code,
        customerName: a.name,
        contact: h.contact || a.contact || '',
        phone: h.phone || a.phone || '',
        address: h.address || a.address || '',
        priceCategory: h.priceCategory || a.priceCategory || '',
        currencyId: h.currencyId || a.currencyId || defaultCurrencyId || '',
      }));
    } catch {
      setHeader((h) => ({ ...h, customerAccountId: id }));
    }
  }, [defaultCurrencyId]);

  /** Save + post to statement (posted ATLAS docs reverse then re-post). */
  const printPdf = async () => {
    const id = currentId || orderId;
    if (!id) {
      toast.message('Save the document before printing');
      return;
    }
    setPrinting(true);
    try {
      const { blob, filename } = await apiService.downloadSalesDocPrintPdf(String(id));
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(
        docType === 'sales_invoice'
          ? 'Facture PDF downloaded'
          : docType === 'sales_return'
            ? 'Avoir PDF downloaded'
            : 'PDF downloaded'
      );
    } catch (e: any) {
      toast.error(e?.message || 'Print failed');
    } finally {
      setPrinting(false);
    }
  };

  const save = async () => {
    if (editorsLocked) {
      toast.message('No permission to edit this document');
      return null;
    }
    if (!header.customerAccountId) {
      toast.error('Select a customer account');
      return null;
    }
    try {
      await linesGridRef.current?.instance()?.saveEditData?.();
    } catch {
      /* ignore flush errors — linesRef is the source of truth */
    }
    const payloadLines = linesRef.current
      .filter((l) => l.itemCode?.trim())
      .map((l, i) => {
        const r = recalcLine(l);
        return {
          ...r,
          lineNo: i + 1,
          sortOrder: i + 1,
        };
      });
    const body = {
      docType,
      status: header.status,
      docNo: header.docNo || null,
      refNo: header.refNo || null,
      orderDate: header.orderDate,
      dueDate: header.dueDate,
      customerAccountId: header.customerAccountId,
      currencyId: header.currencyId || null,
      currRate: header.currRate,
      rate2: header.rate2,
      job: header.job || null,
      contact: header.contact || null,
      department: header.department || null,
      address: header.address || null,
      phone: header.phone || null,
      warehouse: header.warehouse || null,
      priceCategory: header.priceCategory || null,
      shipName: header.shipName || null,
      invAccountId: header.invAccountId || null,
      vatAccountId: header.vatAccountId || null,
      transactionType: header.transactionType || null,
      orderNo: header.orderNo || null,
      overCostPct: header.overCostPct,
      note: header.note || null,
      extraNote: header.extraNote || null,
      toPrint: header.toPrint,
      closed: header.closed,
      sourceOrderId: needsSourceLink ? header.sourceOrderId || null : null,
      lines: payloadLines,
    };
    setSaving(true);
    setPosting(true);
    try {
      const id = currentId || orderId;
      const res = id
        ? await apiService.updateSalesOrder(id, body)
        : await apiService.createSalesOrder(body);
      let saved = res.data as SalesOrder;
      setCurrentId(saved.id);
      setPostedJournalId(saved.postedJournalId || null);
      setField('status', saved.status || 'draft');

      if (!saved.postedJournalId && !saved.postedAt) {
        const postedRes = await apiService.postSalesOrder(saved.id);
        saved = postedRes.data as SalesOrder;
        setCurrentId(saved.id);
        setPostedJournalId(saved.postedJournalId || null);
        setPostedAt(saved.postedAt || null);
        setField('status', saved.status || 'confirmed');
      }

      toast.success(`${docLabel} saved and posted to statement`);
      onSaved?.(saved);
      return saved;
    } catch (e: any) {
      toast.error(e.message || 'Save failed');
      return null;
    } finally {
      setSaving(false);
      setPosting(false);
    }
  };

  if (loading) {
    return <div className="p-4 text-sm text-slate-500">Loading sales order…</div>;
  }

  const isNew = !(currentId || orderId);
  const canPost = hasAnyPermission(salesVerbPerms(docType, 'post') as any);
  const canSave = !editorsLocked && canPost;

  const field = atlasSoField;

  const appendLine = () => {
    const cur = linesRef.current;
    const nextNo = Math.max(0, ...cur.map((l) => l.lineNo)) + 1;
    const newIndex = cur.length;
    const next = [...cur, blankLine(nextNo)];
    linesRef.current = next;
    setLines(next);
    return newIndex;
  };

  const linesArrowOpts = {
    isPosted: editorsLocked,
    leftmostDataField: 'itemCode',
    lookupDataFields: ['itemCode'],
    onAppend: appendLine,
  };

  return (
    <div className="atlas-so-form">
      <div className="atlas-so-header grid grid-cols-3 gap-x-4 gap-y-1 border-b border-slate-200 px-3 py-2">
        <div className="flex flex-col gap-0.5">
          <div className="atlas-so-section-label">Document</div>
          {field(
            'Account',
            <SelectBox
              dataSource={accountStore}
              value={header.customerAccountId || null}
              valueExpr="id"
              displayExpr={accountDisplay}
              searchEnabled
              searchTimeout={200}
              showClearButton
              placeholder="Select customer…"
              stylingMode="outlined"
              height={24}
              onValueChanged={(e) => void onCustomerChanged(e.value || null)}
            />
          )}
          {field(
            'No',
            <TextBox value={header.docNo} height={24} stylingMode="outlined" onValueChanged={(e) => setField('docNo', e.value || '')} />
          )}
          {field(
            'Ref',
            <TextBox value={header.refNo} height={24} stylingMode="outlined" onValueChanged={(e) => setField('refNo', e.value || '')} />
          )}
          {needsSourceLink
            ? field(
                'From SO',
                <SelectBox
                  dataSource={sourceOrders}
                  value={header.sourceOrderId || null}
                  valueExpr="id"
                  displayExpr={(o: SalesOrder) =>
                    o ? `${o.docNo || o.id.slice(0, 8)} · ${o.customerCode || ''} · ${o.netAmt ?? ''}` : ''
                  }
                  searchEnabled
                  showClearButton
                  placeholder="Link sales order…"
                  stylingMode="outlined"
                  height={24}
                  disabled={editorsLocked}
                  onValueChanged={(e) => {
                    const sid = (e.value as string) || '';
                    setField('sourceOrderId', sid);
                    if (!sid || editorsLocked) return;
                    const src = sourceOrders.find((x) => x.id === sid);
                    if (!src?.lines?.length) {
                      void apiService.getSalesOrder(sid).then((r) => {
                        const full = r.data as SalesOrder;
                        if (full?.lines?.length) {
                          setLines(full.lines.map((l, i) => recalcLine({ ...l, lineNo: i + 1, id: undefined })));
                        }
                      });
                      return;
                    }
                    setLines(src.lines.map((l, i) => recalcLine({ ...l, lineNo: i + 1, id: undefined })));
                  }}
                />
              )
            : null}
          {field(
            'Date',
            <DateBox
              value={header.orderDate}
              displayFormat={dateFmt}
              height={24}
              stylingMode="outlined"
              openOnFieldClick
              onValueChanged={(e) => setField('orderDate', e.value ? todayFromDx(e.value) : '')}
            />
          )}
          {field(
            'Due Date',
            <DateBox
              value={header.dueDate}
              displayFormat={dateFmt}
              height={24}
              stylingMode="outlined"
              openOnFieldClick
              onValueChanged={(e) => setField('dueDate', e.value ? todayFromDx(e.value) : '')}
            />
          )}
          {field(
            'Curr.',
            <SelectBox
              dataSource={currencies}
              value={header.currencyId || null}
              valueExpr="id"
              displayExpr={(c: Currency) => (c ? c.code : '')}
              searchEnabled
              showClearButton
              height={24}
              stylingMode="outlined"
              onValueChanged={(e) => setField('currencyId', e.value || '')}
            />
          )}
        </div>

        <div className="flex flex-col gap-0.5">
          <div className="atlas-so-section-label">Party / ship</div>
          {field(
            'Contact',
            <SelectBox
              dataSource={contactStore}
              value={header.contact || null}
              valueExpr="id"
              displayExpr={masterLookupDisplay}
              searchEnabled
              showClearButton
              height={24}
              stylingMode="outlined"
              onInitialized={masterSelectInitialized}
              onValueChanged={(e) => setField('contact', e.value || '')}
            />
          )}
          {field(
            'Tel',
            <TextBox value={header.phone} height={24} stylingMode="outlined" onValueChanged={(e) => setField('phone', e.value || '')} />
          )}
          {field(
            'Address',
            <TextBox value={header.address} height={24} stylingMode="outlined" onValueChanged={(e) => setField('address', e.value || '')} />
          )}
          {field(
            'Ware House',
            <SelectBox
              dataSource={warehouseStore}
              value={header.warehouse || null}
              valueExpr="code"
              displayExpr={siteLookupDisplay}
              searchEnabled
              showClearButton
              height={24}
              stylingMode="outlined"
              onInitialized={masterSelectInitialized}
              onValueChanged={(e) => setField('warehouse', e.value || '')}
            />
          )}
          {field(
            'Job',
            <SelectBox
              dataSource={jobStore}
              value={header.job || null}
              valueExpr="id"
              displayExpr={masterLookupDisplay}
              searchEnabled
              showClearButton
              height={24}
              stylingMode="outlined"
              onInitialized={masterSelectInitialized}
              onValueChanged={(e) => setField('job', e.value || '')}
            />
          )}
          {field(
            'Name',
            <TextBox value={header.shipName} height={24} stylingMode="outlined" onValueChanged={(e) => setField('shipName', e.value || '')} />
          )}
        </div>

        <div className="flex flex-col gap-0.5">
          <div className="atlas-so-section-label">Posting</div>
          {field(
            'Inv Account',
            <SelectBox
              dataSource={accountStore}
              value={header.invAccountId || null}
              valueExpr="id"
              displayExpr={accountDisplay}
              searchEnabled
              showClearButton
              height={24}
              stylingMode="outlined"
              onValueChanged={(e) => setField('invAccountId', e.value || '')}
            />
          )}
          {field(
            'Vat Acc.',
            <SelectBox
              dataSource={accountStore}
              value={header.vatAccountId || null}
              valueExpr="id"
              displayExpr={accountDisplay}
              searchEnabled
              showClearButton
              height={24}
              stylingMode="outlined"
              onValueChanged={(e) => setField('vatAccountId', e.value || '')}
            />
          )}
          {field(
            'Price Cat',
            <SelectBox
              dataSource={priceCategories}
              value={header.priceCategory || null}
              valueExpr="name"
              displayExpr="name"
              searchEnabled
              showClearButton
              height={24}
              stylingMode="outlined"
              onFocusIn={() => {
                void loadPriceCategories();
              }}
              onOpened={() => {
                void loadPriceCategories();
              }}
              onValueChanged={(e) => setField('priceCategory', e.value || '')}
            />
          )}
          {field(
            'Depart.',
            <SelectBox
              dataSource={departStore}
              value={header.department || null}
              valueExpr="id"
              displayExpr={masterLookupDisplay}
              searchEnabled
              showClearButton
              height={24}
              stylingMode="outlined"
              onInitialized={masterSelectInitialized}
              onValueChanged={(e) => setField('department', e.value || '')}
            />
          )}
          {field(
            'Order No',
            <TextBox value={header.orderNo} height={24} stylingMode="outlined" onValueChanged={(e) => setField('orderNo', e.value || '')} />
          )}
          {field(
            'Rate',
            <NumberBox
              value={header.currRate}
              height={24}
              width="100%"
              stylingMode="outlined"
              showSpinButtons={false}
              className="atlas-so-field-full"
              onValueChanged={(e) => setField('currRate', e.value)}
            />
          )}
          {field(
            'Over%',
            <NumberBox
              value={header.overCostPct}
              height={24}
              width="100%"
              stylingMode="outlined"
              showSpinButtons={false}
              className="atlas-so-field-full"
              onValueChanged={(e) => setField('overCostPct', e.value)}
            />
          )}
        </div>
      </div>

      <div className="atlas-so-body">
        <DataGrid
          ref={linesGridRef}
          dataSource={lines}
          keyExpr="lineNo"
          height="100%"
          width="100%"
          showBorders
          columnAutoWidth={false}
          repaintChangesOnly
          keyboardNavigation={{ editOnKeyPress: true, enterKeyAction: 'moveFocus', enterKeyDirection: 'row' }}
          onEditorPreparing={(e) => {
            prepareLinesFilterEditors(e);
            attachLinesArrowOnEditorPreparing(e, linesArrowOpts);
          }}
          onKeyDown={(e) => handleLinesArrowKey(e, linesArrowOpts)}
          onRowUpdated={(e) => {
            const data = e.data as SalesOrderLine;
            const prev = linesRef.current.find((l) => l.lineNo === data.lineNo);
            let edited: 'discountPct' | 'discountAmt' | null = null;
            if (prev) {
              const pctChanged = Number(prev.discountPct) !== Number(data.discountPct);
              const amtChanged = Number(prev.discountAmt || 0) !== Number(data.discountAmt || 0);
              if (amtChanged && !pctChanged) edited = 'discountAmt';
              else if (pctChanged && !amtChanged) edited = 'discountPct';
            }
            const updated = recalcLine(data, edited);
            setLines((prev) => {
              const next = prev.map((l) => (l.lineNo === updated.lineNo ? updated : l));
              linesRef.current = next;
              return next;
            });
            const whChanged =
              prev && String(prev.warehouse || '') !== String(updated.warehouse || '');
            const itemChanged =
              prev && String(prev.itemCode || '') !== String(updated.itemCode || '');
            if (whChanged || itemChanged) {
              refreshLineQtyOnHand(updated.lineNo, updated.itemCode, updated.warehouse);
            }
          }}
          onRowInserted={(e) => {
            const nextNo = Math.max(0, ...linesRef.current.map((l) => l.lineNo)) + 1;
            const row = recalcLine({ ...blankLine(nextNo), ...(e.data as SalesOrderLine), lineNo: nextNo });
            setLines((prev) => {
              const next = [...prev, row];
              linesRef.current = next;
              return next;
            });
          }}
          onRowRemoving={(e) => {
            e.cancel = lineDeleteCancelFlag(isStockLineEmpty(e.data as SalesOrderLine));
          }}
          onRowRemoved={(e) => {
            const id = (e.data as SalesOrderLine).lineNo;
            setLines((prev) => {
              const next = prev.filter((l) => l.lineNo !== id);
              const out = next.length ? next : [blankLine(1)];
              linesRef.current = out;
              return out;
            });
          }}
        >
          <AtlasSoLinesFilter />
          <Editing
            mode="cell"
            allowUpdating={!editorsLocked}
            allowAdding={false}
            allowDeleting={!editorsLocked}
            useIcons
            confirmDelete={false}
            newRowPosition="last"
            selectTextOnEditStart={false}
          />
          <Column
            dataField="itemCode"
            caption="ITEM"
            minWidth={200}
            calculateDisplayValue={stockLineDisplayValue}
            selectedFilterOperation="contains"
            filterOperations={['contains', 'startswith', '=']}
            calculateFilterExpression={(filterValue: string, selectedFilterOperation?: string) => {
              if (filterValue == null || filterValue === '') return null;
              const op = selectedFilterOperation || 'contains';
              return [
                ['itemCode', op, filterValue],
                'or',
                ['description', op, filterValue],
              ];
            }}
            headerCellRender={() =>
              atlasSoAddLineHeader('ITEM', () => void appendLine(), {
                disabled: editorsLocked,
                title: 'Add line',
              })
            }
            setCellValue={(rowData, value) => applyStockToLine(rowData as Record<string, unknown>, value)}
          >
            <Lookup
              dataSource={stockStore}
              valueExpr="itemCode"
              displayExpr={stockDisplay}
              searchEnabled
              searchExpr={['itemCode', 'description', 'description2']}
              showClearButton
              allowClearing
            />
          </Column>
          <Column dataField="description" caption="Description" visible={false} allowEditing={false} />
          <Column dataField="qty" caption="QTY" dataType="number" width={64} />
          <Column dataField="frac" caption="FRAC" dataType="number" width={56} />
          <Column dataField="pack" caption="PACK" dataType="number" width={56} />
          <Column
            dataField="price"
            caption="PRICE"
            dataType="number"
            width={78}
            format="#,##0.00##"
            setCellValue={(rowData, value, currentRowData) => {
              const merged = {
                ...(currentRowData as SalesOrderLine),
                ...(rowData as SalesOrderLine),
                price: Number(value) || 0,
              };
              Object.assign(rowData, syncLineDiscount(merged, 'price'));
            }}
          />
          <Column
            dataField="discountPct"
            caption="Disc%"
            dataType="number"
            width={56}
            setCellValue={(rowData, value, currentRowData) => {
              const merged = {
                ...(currentRowData as SalesOrderLine),
                ...(rowData as SalesOrderLine),
                discountPct: Number(value) || 0,
                discountInputMode: 'percent' as const,
              };
              Object.assign(rowData, syncLineDiscount(merged, 'discountPct'));
            }}
          />
          <Column
            dataField="discountAmt"
            caption="Disc Amt"
            dataType="number"
            width={78}
            format="#,##0.00##"
            setCellValue={(rowData, value, currentRowData) => {
              const merged = {
                ...(currentRowData as SalesOrderLine),
                ...(rowData as SalesOrderLine),
                discountAmt: Number(value) || 0,
                discountInputMode: 'amount' as const,
              };
              Object.assign(rowData, syncLineDiscount(merged, 'discountAmt'));
            }}
          />
          <Column dataField="totalQty" caption="TotalQty" dataType="number" width={72} allowEditing={false} />
          <Column dataField="vatPct" caption="VAT" dataType="number" width={52} />
          <Column dataField="lineTotal" caption="TOTAL" dataType="number" width={86} format="#,##0.00" allowEditing={false} />
          <Column
            dataField="unitPriceWithVat"
            caption="Unit w/VAT"
            dataType="number"
            width={86}
            format="#,##0.00##"
            allowEditing={false}
          />
          <Column
            dataField="warehouse"
            caption="WH"
            width={90}
            setCellValue={(rowData, value) => {
              const wh = value == null ? '' : String(value);
              rowData.warehouse = wh;
              const lineNo = Number(rowData.lineNo) || 0;
              const code = String(rowData.itemCode || '');
              if (lineNo) refreshLineQtyOnHand(lineNo, code, wh);
            }}
          >
            <Lookup
              dataSource={warehouseStore}
              valueExpr="code"
              displayExpr={siteLookupDisplay}
              searchEnabled
              allowClearing
            />
          </Column>
          <Column
            dataField="qtyOnHand"
            caption="Qty on Hand"
            dataType="number"
            width={96}
            format="#,##0.###"
            allowEditing={false}
          />
        </DataGrid>
      </div>

      <div className="atlas-so-footer atlas-so-footer-dense">
        <div className="atlas-so-footer-note">
          <label className="atlas-so-footer-note-field">
            <span className="atlas-so-footer-note-label">Note:</span>
            <TextArea
              value={header.note}
              height={44}
              minHeight={44}
              stylingMode="outlined"
              autoResizeEnabled={false}
              onValueChanged={(e) => setField('note', e.value || '')}
            />
          </label>
        </div>
        <div className="atlas-so-footer-mid">
          <span
            className={cn(
              'atlas-so-footer-status rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
              isPosted ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200/80 text-slate-700'
            )}
          >
            {isPosted ? 'Posted' : header.status || 'draft'}
          </span>
          <span className="atlas-so-footer-doc text-[12px] font-semibold text-brand-ink">{docLabel}</span>
          {header.customerCode ? (
            <span className="max-w-[140px] truncate text-[11px] text-slate-600">{header.customerCode}</span>
          ) : null}
          <div className="atlas-so-footer-checks">
            <CheckBox
              text="Print"
              value={header.toPrint}
              iconSize={14}
              onValueChanged={(e) => setField('toPrint', Boolean(e.value))}
            />
            <CheckBox
              text="Close"
              value={header.closed}
              iconSize={14}
              onValueChanged={(e) => setField('closed', Boolean(e.value))}
            />
          </div>
        </div>
        <div className="atlas-so-footer-cluster">
          <div className="atlas-so-footer-buttons">
            {onCancel ? (
              <button
                type="button"
                onClick={onCancel}
                className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-brand-ink hover:bg-slate-50"
              >
                Cancel
              </button>
            ) : null}
            <button
              type="button"
              disabled={printing || !(currentId || orderId)}
              onClick={() => void printPdf()}
              className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-brand-ink hover:bg-slate-50 disabled:opacity-50"
              title={
                docType === 'sales_invoice'
                  ? 'Download Facture PDF'
                  : docType === 'sales_return'
                    ? 'Download Avoir PDF'
                    : 'Download PDF'
              }
            >
              {printing ? 'PDF…' : 'Print PDF'}
            </button>
            {canSave || (isPosted && editorsLocked) ? (
              <button
                type="button"
                disabled={saving || posting || !canSave}
                onClick={() => void save()}
                className="rounded bg-brand-ink px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-steel disabled:opacity-50"
                title={
                  editorsLocked
                    ? 'View only'
                    : isPosted
                      ? 'Save changes and re-post to statement'
                      : 'Save and post to account statement'
                }
              >
                {saving || posting
                  ? 'Saving…'
                  : editorsLocked && isPosted
                    ? 'Posted'
                    : 'Save'}
              </button>
            ) : null}
          </div>
          <div className="atlas-so-totals atlas-so-totals-table">
            <span className="k">Sub</span>
            <span className="tabular-nums v">{totals.subtotal.toFixed(3)}</span>
            <span className="k">Vat</span>
            <span className="tabular-nums v">{totals.vatAmt.toFixed(3)}</span>
            <span className="k">Disc</span>
            <span className="tabular-nums v">{totals.discountAmt.toFixed(3)}</span>
            <span className="k net">Net</span>
            <span className="tabular-nums v net">{totals.netAmt.toFixed(3)}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function todayFromDx(value: Date | string) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
