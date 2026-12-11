import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DataGrid, {
  Column,
  Editing,
  Lookup,
  Selection,
  Toolbar,
  Item as GridItem,
  Button as GridButton,
} from 'devextreme-react/data-grid';
import type { DataGridRef } from 'devextreme-react/data-grid';
import TextBox from 'devextreme-react/text-box';
import TextArea from 'devextreme-react/text-area';
import DateBox from 'devextreme-react/date-box';
import NumberBox from 'devextreme-react/number-box';
import SelectBox from 'devextreme-react/select-box';
import CheckBox from 'devextreme-react/check-box';
import CustomStore from 'devextreme/data/custom_store';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { Account, Currency, StockItem } from '../../types';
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
import { masterSelectInitialized, siteLookupDisplay, siteLookupStore } from '../../lib/masterLookups';
import {
  ErpGridChrome,
  erpGridProps,
  onErpGridExporting,
  pinActionsToolbarOptions,
  useErpGridLayout,
} from '../../lib/erpDataGrid';
import { syncLineDiscount } from '../../lib/lineDiscount';
import { purchaseVerbPerms } from '../../lib/formPermissions';
import { qtyOnHandForLine } from '../../lib/qtyOnHand';
import { cn } from '../../lib/utils';
import { useAuth } from '../../contexts/AuthContext';
import { useUserPreferences } from '../../contexts/UserPreferencesContext';

type PurchaseDocType = 'purchase_order' | 'purchase_invoice' | 'purchase_return';

const LABELS: Record<PurchaseDocType, string> = {
  purchase_order: 'Order',
  purchase_invoice: 'Purchase Invoice',
  purchase_return: 'Return Purchase',
};

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function todayFrom(v: Date | string) {
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function blankLine(n: number) {
  return {
    lineNo: n,
    itemCode: '',
    description: '',
    qty: 1,
    frac: 0,
    pack: 1,
    price: 0,
    discountPct: 0,
    discountAmt: 0,
    discountInputMode: 'percent' as const,
    totalQty: 0,
    vatPct: 0,
    lineTotal: 0,
    warehouse: '',
    qtyOnHand: null as number | null,
  };
}

function recalc(line: any, edited: 'discountPct' | 'discountAmt' | null = null) {
  return syncLineDiscount(line, edited);
}

function sumLines(lines: any[]) {
  let subtotal = 0;
  let vatAmt = 0;
  let discountAmt = 0;
  for (const raw of lines) {
    if (!raw.itemCode?.trim()) continue;
    const line = syncLineDiscount(raw);
    const lineDisc = Number(line.lineDiscountTotal);
    const base =
      line.lineBase != null
        ? Number(line.lineBase)
        : Math.max(
            0,
            (Number(line.totalQty) || 0) * (Number(line.price) || 0) -
              (Number.isFinite(lineDisc)
                ? lineDisc
                : (Number(line.discountAmt) || 0) * (Number(line.totalQty) || 0))
          );
    discountAmt += Number.isFinite(lineDisc)
      ? lineDisc
      : (Number(line.discountAmt) || 0) * (Number(line.totalQty) || 0);
    subtotal += base;
    vatAmt += base * ((Number(line.vatPct) || 0) / 100);
  }
  return {
    subtotal: Math.round(subtotal * 10000) / 10000,
    vatAmt: Math.round(vatAmt * 10000) / 10000,
    discountAmt: Math.round(discountAmt * 10000) / 10000,
    taxAmt: 0,
    netAmt: Math.round((subtotal + vatAmt) * 10000) / 10000,
  };
}

export function PurchasesPage({
  docType,
  supplierAccountId = null,
  supplierCode = null,
  supplierName = null,
  startNew = false,
  documentId = null,
}: {
  docType: PurchaseDocType;
  supplierAccountId?: string | null;
  supplierCode?: string | null;
  supplierName?: string | null;
  /** Open on blank New form (sidebar document ops). */
  startNew?: boolean;
  /** Open this document in form mode (Journals list → Details). */
  documentId?: string | null;
}) {
  const { hasAnyPermission } = useAuth();
  const { prefs } = useUserPreferences();
  const dateFmt = prefs.date_display_format;
  const defaultCurrencyId = prefs.default_currency_id || '';
  const canCreate = hasAnyPermission(purchaseVerbPerms(docType, 'create') as any);
  const canEdit = hasAnyPermission(purchaseVerbPerms(docType, 'edit') as any);
  const canDelete = hasAnyPermission(purchaseVerbPerms(docType, 'delete') as any);
  const canPost = hasAnyPermission(purchaseVerbPerms(docType, 'post') as any);
  const label = LABELS[docType];
  const storageKey = `ledgerline-purchases-${docType}-grid-v1`;
  const [rows, setRows] = useState<any[]>([]);
  const [mode, setMode] = useState<'list' | 'form'>(
    documentId || startNew ? 'form' : 'list'
  );
  const [editingId, setEditingId] = useState<string | null>(documentId || null);
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const [saving, setSaving] = useState(false);
  const [posting, setPosting] = useState(false);
  const gridRef = useRef<DataGridRef>(null);
  const [header, setHeader] = useState({
    docNo: '',
    refNo: '',
    orderDate: today(),
    dueDate: today(),
    supplierAccountId,
    supplierCode: supplierCode || '',
    supplierName: supplierName || '',
    currencyId: prefs.default_currency_id || '',
    currRate: null as number | null,
    warehouse: '',
    invAccountId: '',
    vatAccountId: '',
    note: '',
    toPrint: false,
    closed: false,
    status: 'draft',
    postedJournalId: null as string | null,
    sourceOrderId: '' as string,
  });
  const [sourceOrders, setSourceOrders] = useState<any[]>([]);
  const [lines, setLines] = useState([blankLine(1)]);
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const headerRef = useRef(header);
  headerRef.current = header;
  const linesGridRef = useRef<DataGridRef>(null);
  const needsSourceLink = docType === 'purchase_invoice';

  const {
    layoutReady,
    pinned,
    togglePinned,
    applyPinToGrid,
    stateStoringProps,
    saveToolbarOptions,
    resetToolbarOptions,
  } = useErpGridLayout(storageKey, gridRef, true);

  const load = useCallback(async () => {
    try {
      const res = await apiService.getPurchaseOrders({
        supplierAccountId: supplierAccountId || undefined,
        docType,
        limit: 500,
      });
      setRows(res.data || []);
    } catch (e: any) {
      toast.error(e.message || 'Load failed');
    }
  }, [supplierAccountId, docType]);

  useEffect(() => {
    if (documentId) {
      setEditingId(documentId);
      setMode('form');
    } else {
      setMode(startNew ? 'form' : 'list');
      setEditingId(null);
      if (startNew) {
        setHeader({
          docNo: '',
          refNo: '',
          orderDate: today(),
          dueDate: today(),
          supplierAccountId: supplierAccountId || '',
          supplierCode: supplierCode || '',
          supplierName: supplierName || '',
          currencyId: defaultCurrencyId,
          currRate: null,
          warehouse: '',
          invAccountId: '',
          vatAccountId: '',
          note: '',
          toPrint: false,
          closed: false,
          status: 'draft',
          postedJournalId: null,
          sourceOrderId: '',
        });
        setLines([blankLine(1)]);
      }
    }
    void load();
  }, [
    load,
    docType,
    supplierAccountId,
    supplierCode,
    supplierName,
    startNew,
    documentId,
    defaultCurrencyId,
  ]);

  useEffect(() => {
    void apiService.getCurrencies().then((r) => setCurrencies(r.data || []));
  }, []);

  useEffect(() => {
    if (!needsSourceLink) {
      setSourceOrders([]);
      return;
    }
    void apiService
      .getPurchaseOrders({
        docType: 'purchase_order',
        supplierAccountId: header.supplierAccountId || undefined,
        limit: 200,
      })
      .then((r) => setSourceOrders(r.data || []))
      .catch(() => setSourceOrders([]));
  }, [needsSourceLink, header.supplierAccountId]);

  useEffect(() => {
    applyPinToGrid(gridRef.current?.instance());
  }, [pinned, applyPinToGrid, rows, mode]);

  const pinToolbarOptions = useMemo(
    () => pinActionsToolbarOptions(pinned, togglePinned),
    [pinned, togglePinned]
  );

  const stockCacheRef = useRef(new Map<string, StockItem>());

  const stockDisplay = useCallback(
    (s: StockItem | string | null | undefined) => stockLookupDisplayExpr(s, stockCacheRef.current),
    []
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
        load: async (opts) => {
          let q = String(opts.searchValue ?? '').trim();
          if (!q && Array.isArray(opts.filter)) {
            const walk = (node: unknown): string => {
              if (!Array.isArray(node)) return '';
              if (typeof node[0] === 'string' && node.length >= 3) return String(node[2] ?? '');
              for (const part of node) {
                const found = walk(part);
                if (found) return found;
              }
              return '';
            };
            q = walk(opts.filter).trim();
          }
          const res = await apiService.searchStockItems(q, { limit: 200 });
          const rows = (res.data || []) as StockItem[];
          for (const s of rows) if (s?.itemCode) stockCacheRef.current.set(s.itemCode, s);
          return rows;
        },
      }),
    []
  );

  const syncLine = useCallback((lineNo: number, patch: Record<string, unknown>) => {
    // Update linesRef sync so async qty-on-hand refresh sees the new item/WH.
    const next = linesRef.current.map((l) => (l.lineNo === lineNo ? recalc({ ...l, ...patch }) : l));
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
    for (const l of linesRef.current.filter((x) => String(x.itemCode || '').trim())) {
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
        const fetched = r.data as StockItem;
        if (!fetched?.itemCode) return;
        stockCacheRef.current.set(fetched.itemCode, fetched);
        setLines((prev) => {
          const next = prev.map((l) =>
            l.itemCode === code || (lineNo && l.lineNo === lineNo)
              ? recalc({
                  ...l,
                  itemCode: code,
                  description: fetched.description || '',
                  qty: Number(l.qty) > 0 ? l.qty : 1,
                  price: Number(fetched.price) || l.price,
                  vatPct: Number(fetched.vatPct) || l.vatPct,
                  pack: fetched.pack != null && Number(fetched.pack) > 0 ? Number(fetched.pack) : l.pack,
                  warehouse: fetched.warehouse || l.warehouse,
                })
              : l
          );
          linesRef.current = next;
          return next;
        });
        for (const l of linesRef.current.filter(
          (x) => x.itemCode === code || (lineNo && x.lineNo === lineNo)
        )) {
          refreshLineQtyOnHand(l.lineNo, code, l.warehouse);
        }
      });
    },
    [syncLine, refreshLineQtyOnHand]
  );

  const accountStore = useMemo(
    () =>
      new CustomStore({
        key: 'id',
        useDefaultSearch: false,
        byKey: async (key: string) => (await apiService.getAccount(String(key))).data,
        load: async (opts) => {
          const q = String(opts.searchValue ?? '').trim();
          return (
            await apiService.searchAccounts(q, {
              limit: 40,
              postableOnly: true,
              scope: 'transact',
            })
          ).data;
        },
      }),
    []
  );

  const accountDisplay = (a: Account | null | undefined) => (a ? `${a.code} — ${a.name}` : '');
  const totals = useMemo(() => sumLines(lines), [lines]);
  const warehouseStore = useMemo(() => siteLookupStore(), []);
  const posted = Boolean(header.postedJournalId);

  const openNew = () => {
    setEditingId(null);
    setHeader({
      docNo: '',
      refNo: '',
      orderDate: today(),
      dueDate: today(),
      supplierAccountId,
      supplierCode: supplierCode || '',
      supplierName: supplierName || '',
      currencyId: defaultCurrencyId,
      currRate: null,
      warehouse: '',
      invAccountId: '',
      vatAccountId: '',
      note: '',
      toPrint: false,
      closed: false,
      status: 'draft',
      postedJournalId: null,
      sourceOrderId: '',
    });
    setLines([blankLine(1)]);
    setMode('form');
  };

  const openEdit = async (row: any) => {
    try {
      const res = await apiService.getPurchaseOrder(row.id);
      const o = res.data;
      setEditingId(o.id);
      setHeader({
        docNo: o.docNo || '',
        refNo: o.refNo || '',
        orderDate: o.orderDate || today(),
        dueDate: o.dueDate || today(),
        supplierAccountId: o.supplierAccountId || supplierAccountId,
        supplierCode: o.supplierCode || supplierCode || '',
        supplierName: o.supplierName || supplierName || '',
        currencyId: o.currencyId || '',
        currRate: o.currRate ?? null,
        warehouse: o.warehouse || '',
        invAccountId: o.invAccountId || '',
        vatAccountId: o.vatAccountId || '',
        note: o.note || '',
        toPrint: Boolean(o.toPrint),
        closed: Boolean(o.closed),
        status: o.status || 'draft',
        postedJournalId: o.postedJournalId || null,
        sourceOrderId: o.sourceOrderId || '',
      });
      const next = (o.lines || []).length
        ? o.lines.map((l: any) => recalc({ ...l, qtyOnHand: null }))
        : [blankLine(1)];
      linesRef.current = next;
      setLines(next);
      headerRef.current = { ...headerRef.current, warehouse: o.warehouse || '' };
      setMode('form');
      for (const l of next) {
        if (!String(l.itemCode || '').trim()) continue;
        void qtyOnHandForLine(l.itemCode, l.warehouse, o.warehouse || '').then((qty) => {
          const cur = linesRef.current.find((x) => x.lineNo === l.lineNo);
          if (!cur || String(cur.itemCode || '').trim() !== String(l.itemCode || '').trim()) return;
          setLines((prev) => {
            const out = prev.map((x) =>
              x.lineNo === l.lineNo ? recalc({ ...x, qtyOnHand: qty }) : x
            );
            linesRef.current = out;
            return out;
          });
        });
      }
    } catch (e: any) {
      toast.error(e.message || 'Load failed');
    }
  };

  useEffect(() => {
    if (!documentId) return;
    void openEdit({ id: documentId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId]);

  const setField = <K extends keyof typeof header>(key: K, value: (typeof header)[K]) => {
    setHeader((h) => ({ ...h, [key]: value }));
    if (key === 'warehouse') {
      headerRef.current = { ...headerRef.current, warehouse: String(value || '') };
      queueMicrotask(() => refreshAllQtyOnHand());
    }
  };

  /** Save (+ post to statement when applicable). No separate Post button. */
  const save = async () => {
    if (posted) {
      toast.message('Already posted');
      return null;
    }
    const supplierId = header.supplierAccountId || supplierAccountId;
    if (!supplierId) {
      toast.error('Select a supplier account');
      return null;
    }
    setSaving(true);
    setPosting(true);
    try {
      try {
        await linesGridRef.current?.instance()?.saveEditData?.();
      } catch {
        /* linesRef is source of truth */
      }
      const body = {
        docType,
        supplierAccountId: supplierId,
        docNo: header.docNo || null,
        refNo: header.refNo || null,
        orderDate: header.orderDate,
        dueDate: header.dueDate,
        currencyId: header.currencyId || null,
        currRate: header.currRate,
        warehouse: header.warehouse || null,
        invAccountId: header.invAccountId || null,
        vatAccountId: header.vatAccountId || null,
        note: header.note || null,
        sourceOrderId: needsSourceLink ? header.sourceOrderId || null : null,
        lines: linesRef.current
          .filter((l) => l.itemCode?.trim())
          .map((l, i) => ({ ...recalc(l), lineNo: i + 1 })),
      };
      const res = editingId
        ? await apiService.updatePurchaseOrder(editingId, body)
        : await apiService.createPurchaseOrder(body);
      let saved = res.data;
      setEditingId(saved.id);
      setHeader((h) => ({
        ...h,
        docNo: saved.docNo || h.docNo,
        status: saved.status || h.status,
        postedJournalId: saved.postedJournalId || null,
      }));

      if (docType !== 'purchase_order' && !saved.postedJournalId) {
        const postedRes = await apiService.postPurchaseOrder(saved.id);
        saved = postedRes.data;
        setHeader((h) => ({
          ...h,
          postedJournalId: saved.postedJournalId,
          status: saved.status || 'confirmed',
        }));
        toast.success(`${label} saved and posted to statement`);
      } else {
        toast.success(editingId ? `${label} updated` : `${label} created`);
      }
      await load();
      return saved;
    } catch (e: any) {
      toast.error(e.message || 'Save failed');
      return null;
    } finally {
      setSaving(false);
      setPosting(false);
    }
  };

  const field = atlasSoField;

  const appendLine = () => {
    const nextNo = Math.max(0, ...lines.map((l) => l.lineNo)) + 1;
    setLines((prev) => [...prev, blankLine(nextNo)]);
    return lines.length;
  };

  const linesArrowOpts = {
    isPosted: posted,
    leftmostDataField: 'itemCode',
    lookupDataFields: ['itemCode'],
    onAppend: appendLine,
  };

  if (mode === 'form') {
    return (
      <div className="atlas-so-host">
      <div className="atlas-so-form">
        <div className="atlas-so-header grid grid-cols-3 gap-x-4 gap-y-1 border-b border-slate-200 px-3 py-2">
          <div className="flex flex-col gap-0.5">
            <div className="atlas-so-section-label">Document</div>
            {field(
              'Account',
              <SelectBox
                dataSource={accountStore}
                value={header.supplierAccountId || null}
                valueExpr="id"
                displayExpr={accountDisplay}
                searchEnabled
                searchTimeout={200}
                showClearButton={!supplierAccountId}
                placeholder="Select supplier…"
                stylingMode="outlined"
                height={24}
                onValueChanged={(e) => {
                  const id = e.value || '';
                  if (!id) {
                    setHeader((h) => ({ ...h, supplierAccountId: '', supplierCode: '', supplierName: '' }));
                    return;
                  }
                  void apiService.getAccount(String(id)).then((r) => {
                    setHeader((h) => ({
                      ...h,
                      supplierAccountId: r.data.id,
                      supplierCode: r.data.code,
                      supplierName: r.data.name,
                    }));
                  });
                }}
              />
            )}
            {field(
              'No',
              <TextBox
                value={header.docNo}
                height={24}
                stylingMode="outlined"
                onValueChanged={(e) => setField('docNo', e.value || '')}
              />
            )}
            {field(
              'Ref',
              <TextBox
                value={header.refNo}
                height={24}
                stylingMode="outlined"
                onValueChanged={(e) => setField('refNo', e.value || '')}
              />
            )}
            {needsSourceLink
              ? field(
                  'From PO',
                  <SelectBox
                    dataSource={sourceOrders}
                    value={header.sourceOrderId || null}
                    valueExpr="id"
                    displayExpr={(o: any) =>
                      o ? `${o.docNo || o.id?.slice?.(0, 8)} · ${o.supplierCode || ''} · ${o.netAmt ?? ''}` : ''
                    }
                    searchEnabled
                    showClearButton
                    placeholder="Link purchase order…"
                    stylingMode="outlined"
                    height={24}
                    disabled={posted}
                    onValueChanged={(e) => {
                      const sid = (e.value as string) || '';
                      setField('sourceOrderId', sid);
                      if (!sid || posted) return;
                      const src = sourceOrders.find((x) => x.id === sid);
                      const applyLines = (ls: any[]) => {
                        if (!ls?.length) return;
                        setLines(ls.map((l, i) => recalc({ ...l, lineNo: i + 1, id: undefined })));
                      };
                      if (src?.lines?.length) {
                        applyLines(src.lines);
                        return;
                      }
                      void apiService.getPurchaseOrder(sid).then((r) => applyLines(r.data?.lines || []));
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
                onValueChanged={(e) => setField('orderDate', e.value ? todayFrom(e.value) : '')}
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
                onValueChanged={(e) => setField('dueDate', e.value ? todayFrom(e.value) : '')}
              />
            )}
          </div>
          <div className="flex flex-col gap-0.5">
            <div className="atlas-so-section-label">Party / ship</div>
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
              const data = e.data;
              const prev = linesRef.current.find((l) => l.lineNo === data.lineNo);
              let edited: 'discountPct' | 'discountAmt' | null = null;
              if (prev) {
                const pctChanged = Number(prev.discountPct) !== Number(data.discountPct);
                const amtChanged = Number(prev.discountAmt || 0) !== Number(data.discountAmt || 0);
                if (amtChanged && !pctChanged) edited = 'discountAmt';
                else if (pctChanged && !amtChanged) edited = 'discountPct';
              }
              const updated = recalc(data, edited);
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
              setLines((prev) => {
                const next = [...prev, recalc({ ...blankLine(nextNo), ...e.data, lineNo: nextNo })];
                linesRef.current = next;
                return next;
              });
            }}
            onRowRemoving={(e) => {
              e.cancel = lineDeleteCancelFlag(isStockLineEmpty(e.data));
            }}
            onRowRemoved={(e) =>
              setLines((prev) => {
                const next = prev.filter((l) => l.lineNo !== e.data.lineNo);
                const out = next.length ? next : [blankLine(1)];
                linesRef.current = out;
                return out;
              })
            }
          >
            <AtlasSoLinesFilter />
            <Editing
              mode="cell"
              allowUpdating={!posted}
              allowAdding={false}
              allowDeleting={!posted}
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
                  disabled: posted,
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
                  ...currentRowData,
                  ...rowData,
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
                  ...currentRowData,
                  ...rowData,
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
                  ...currentRowData,
                  ...rowData,
                  discountAmt: Number(value) || 0,
                  discountInputMode: 'amount' as const,
                };
                Object.assign(rowData, syncLineDiscount(merged, 'discountAmt'));
              }}
            />
            <Column dataField="totalQty" caption="TotalQty" dataType="number" width={72} allowEditing={false} />
            <Column dataField="vatPct" caption="VAT" dataType="number" width={52} />
            <Column
              dataField="lineTotal"
              caption="TOTAL"
              dataType="number"
              width={86}
              format="#,##0.00"
              allowEditing={false}
            />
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
                posted ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200/80 text-slate-700'
              )}
            >
              {posted ? 'Posted' : header.status || 'draft'}
            </span>
            <span className="atlas-so-footer-doc text-[12px] font-semibold text-brand-ink">{label}</span>
            {header.supplierCode ? (
              <span className="max-w-[140px] truncate text-[11px] text-slate-600">{header.supplierCode}</span>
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
              <button
                type="button"
                onClick={() => {
                  setMode('list');
                  setEditingId(null);
                }}
                className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-brand-ink hover:bg-slate-50"
              >
                Cancel
              </button>
              {(() => {
                const isNew = !editingId;
                const needsPost = docType !== 'purchase_order';
                const canSave =
                  !posted &&
                  (isNew ? canCreate : canEdit) &&
                  (!needsPost || canPost);
                if (!canSave && !posted) return null;
                return (
                  <button
                    type="button"
                    disabled={saving || posting || posted || !canSave}
                    onClick={() => void save()}
                    className="rounded bg-brand-ink px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-steel disabled:opacity-50"
                    title={docType === 'purchase_order' ? 'Save' : 'Save and post to statement'}
                  >
                    {saving || posting ? 'Saving…' : posted ? 'Posted' : 'Save'}
                  </button>
                );
              })()}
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
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col erp-grid-host">
      <div className={cn('min-h-0 flex-1', !layoutReady && 'opacity-0')}>
        {layoutReady ? (
          <DataGrid
            ref={gridRef}
            {...erpGridProps}
            dataSource={rows}
            keyExpr="id"
            height="100%"
            onRowDblClick={(e) => void openEdit(e.data)}
            onContentReady={(e) => applyPinToGrid(e.component)}
            onExporting={(e) => void onErpGridExporting(e, `purchases-${docType}`)}
          >
            <ErpGridChrome
              storageKey={storageKey}
              defaultPageSize={50}
              pageSizes={[25, 50, 100, 200, 500]}
              searchPlaceholder={`Search ${label}…`}
              stateStoringProps={stateStoringProps}
            />
            <Selection mode="single" />
            <Toolbar>
              <GridItem name="searchPanel" />
              {canCreate ? (
                <GridItem
                  widget="dxButton"
                  location="after"
                  options={{ icon: 'plus', text: 'New', onClick: openNew }}
                />
              ) : null}
              <GridItem widget="dxButton" location="after" options={saveToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={resetToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={pinToolbarOptions} />
              <GridItem
                widget="dxButton"
                location="after"
                options={{ icon: 'refresh', onClick: () => void load() }}
              />
            </Toolbar>
            <Column dataField="docNo" caption="No" width={110} />
            <Column dataField="orderDate" caption="Date" dataType="date" width={100} />
            <Column dataField="supplierCode" caption="Account" width={110} />
            <Column dataField="supplierName" caption="Name" />
            <Column dataField="status" caption="Status" width={90} />
            <Column dataField="currencyCode" caption="Curr" width={70} />
            <Column dataField="netAmt" caption="Net" dataType="number" width={110} format="#,##0.00" />
            <Column dataField="warehouse" caption="Warehouse" width={110} />
            <Column dataField="note" caption="Note" />
            <Column type="buttons" width={88} fixed={pinned} fixedPosition="right" caption="Actions">
              <GridButton icon="edit" hint="Edit" onClick={(e) => void openEdit(e.row?.data)} />
              {canDelete ? (
                <GridButton
                  icon="trash"
                  hint="Delete"
                  onClick={async (e) => {
                    try {
                      await apiService.deletePurchaseOrder(e.row?.data?.id);
                      toast.success('Deleted');
                      await load();
                    } catch (err: any) {
                      toast.error(err.message || 'Delete failed');
                    }
                  }}
                />
              ) : null}
            </Column>
          </DataGrid>
        ) : (
          <div className="min-h-0 flex-1" />
        )}
      </div>
    </div>
  );
}
