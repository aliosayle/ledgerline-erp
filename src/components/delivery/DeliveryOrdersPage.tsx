import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import DataGrid, {
  Column,
  Button as GridButton,
  Editing,
  Lookup,
  Toolbar,
  Item as GridItem,
} from 'devextreme-react/data-grid';
import type { DataGridRef } from 'devextreme-react/data-grid';
import DateBox from 'devextreme-react/date-box';
import SelectBox from 'devextreme-react/select-box';
import TextArea from 'devextreme-react/text-area';
import TextBox from 'devextreme-react/text-box';
import { toast } from 'sonner';
import CustomStore from 'devextreme/data/custom_store';
import apiService from '../../services/apiService';
import type { SalesOrder, StockItem } from '../../types';
import { useAuth } from '../../contexts/AuthContext';
import { useUserPreferences } from '../../contexts/UserPreferencesContext';
import {
  ErpGridChrome,
  erpGridProps,
  onErpGridExporting,
  pinActionsToolbarOptions,
  useErpGridLayout,
} from '../../lib/erpDataGrid';
import {
  AtlasSoLinesFilter,
  atlasSoAddLineHeader,
  atlasSoField,
  attachLinesArrowOnEditorPreparing,
  handleLinesArrowKey,
  isStockLineEmpty,
  lineDeleteCancelFlag,
  normalizeStockCode,
  prepareLinesFilterEditors,
  stockLineDisplayValue,
  stockLookupDisplayExpr,
} from '../../lib/atlasSoForm';
import { cn, newClientId } from '../../lib/utils';

function todayFromDx(value: Date | string) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export type DeliveryOrdersPageProps = {
  /** Depot queue: only pending_depot */
  pendingDepot?: boolean;
  /** Prefill from SO hub */
  sourceOrderId?: string | null;
  startNew?: boolean;
  documentId?: string | null;
};

type DoLine = {
  id: string;
  lineNo: number;
  sourceOrderLineId?: string | null;
  itemCode: string;
  description?: string | null;
  qty: number;
};

type DoHeader = {
  id?: string;
  status: string;
  docNo: string;
  docDate: string;
  sourceOrderId: string;
  site: string;
  note: string;
  customerCode?: string;
  customerName?: string;
  sourceOrderDocNo?: string;
  /** Display-only party fields copied from linked SO (not persisted on DO). */
  contact?: string;
  phone?: string;
  address?: string;
  shipName?: string;
  job?: string;
};

function blankLine(n: number): DoLine {
  return { id: newClientId(), lineNo: n, itemCode: '', description: '', qty: 0 };
}

function siteLookupStore() {
  return new CustomStore({
    key: 'code',
    useDefaultSearch: false,
    byKey: async (key: string) => {
      const code = String(key || '').trim();
      if (!code) return { id: '', code: '', name: '' };
      const rows = (await apiService.searchSites(code, 20)).data || [];
      return rows.find((r) => r.code === code) || rows[0] || { id: code, code, name: code };
    },
    load: async (opts) => {
      const q = String(opts.searchValue ?? '').trim();
      return (await apiService.searchSites(q, 80)).data || [];
    },
  });
}

function siteDisplay(s: { code?: string; name?: string } | string | null | undefined) {
  if (!s) return '';
  if (typeof s === 'string') return s;
  const name = String(s.name || '').trim();
  const code = String(s.code || '').trim();
  if (name && code && name !== code) return `${code} — ${name}`;
  return name || code;
}

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function DeliveryOrdersPage({
  pendingDepot = false,
  sourceOrderId = null,
  startNew = false,
  documentId = null,
}: DeliveryOrdersPageProps) {
  const { hasAnyPermission } = useAuth();
  const { prefs } = useUserPreferences();
  const dateFmt = prefs.date_display_format;
  const canCreate = hasAnyPermission(['delivery_orders:create'] as any);
  const canEdit = hasAnyPermission(['delivery_orders:edit'] as any);
  const canPost = hasAnyPermission(['delivery_orders:post'] as any);
  const canConfirm = hasAnyPermission(['delivery_orders:confirm'] as any);
  const canDelete = hasAnyPermission(['delivery_orders:delete'] as any);
  const field = atlasSoField;

  const storageKey = pendingDepot
    ? 'ledgerline-delivery-pending-grid-v1'
    : 'ledgerline-delivery-orders-grid-v1';

  const [rows, setRows] = useState<any[]>([]);
  const [mode, setMode] = useState<'list' | 'form'>(
    documentId || startNew ? 'form' : 'list'
  );
  const [editingId, setEditingId] = useState<string | null>(documentId || null);
  const gridRef = useRef<DataGridRef>(null);

  const [header, setHeader] = useState<DoHeader>({
    status: 'draft',
    docNo: '',
    docDate: todayIso(),
    sourceOrderId: sourceOrderId || '',
    site: '',
    note: '',
  });
  const [lines, setLines] = useState<DoLine[]>([blankLine(1)]);
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const linesGridRef = useRef<DataGridRef>(null);
  const stockCacheRef = useRef(new Map<string, StockItem>());
  const [sourceOrders, setSourceOrders] = useState<SalesOrder[]>([]);
  const [saving, setSaving] = useState(false);
  const [locked, setLocked] = useState(false);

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
      const res = await apiService.getDeliveryOrders({
        sourceOrderId: sourceOrderId || undefined,
        pendingOnly: pendingDepot,
        limit: 500,
      });
      setRows(res.data || []);
      if (pendingDepot && (res.data || []).length) {
        toast.message(`${(res.data || []).length} delivery order(s) pending at depot`);
      }
    } catch (e: any) {
      toast.error(e.message || 'Failed to load delivery orders');
    }
  }, [sourceOrderId, pendingDepot]);

  useEffect(() => {
    if (documentId) {
      setEditingId(documentId);
      setMode('form');
    } else {
      setMode(startNew ? 'form' : 'list');
      setEditingId(null);
    }
    void load();
  }, [load, startNew, documentId, pendingDepot]);

  useEffect(() => {
    applyPinToGrid(gridRef.current?.instance());
  }, [pinned, applyPinToGrid, rows, mode]);

  useEffect(() => {
    void apiService
      .getSalesOrders({ docType: 'sales_order', status: 'confirmed', limit: 200 })
      .then((r) => setSourceOrders((r.data || []) as SalesOrder[]))
      .catch(() => setSourceOrders([]));
    // Also include closed SOs that may still have remaining
    void apiService
      .getSalesOrders({ docType: 'sales_order', limit: 200 })
      .then((r) => {
        const all = (r.data || []) as SalesOrder[];
        setSourceOrders(
          all.filter((o) => o.status === 'confirmed' || o.status === 'closed' || o.stockCommitted)
        );
      })
      .catch(() => undefined);
  }, []);

  const fillFromOrder = useCallback(async (oid: string) => {
    if (!oid) return;
    try {
      const r = await apiService.getSalesOrder(oid);
      const o = r.data as SalesOrder;
      const site = String(o.warehouse || '').trim();
      setHeader((h) => ({
        ...h,
        sourceOrderId: oid,
        site: h.site || site,
        customerCode: o.customerCode,
        customerName: o.customerName || undefined,
        sourceOrderDocNo: o.docNo || undefined,
        contact: o.contact || '',
        phone: o.phone || '',
        address: o.address || '',
        shipName: o.shipName || '',
        job: o.job || '',
      }));
      const nextLines: DoLine[] = (o.lines || [])
        .filter((l) => String(l.itemCode || '').trim() && Number(l.totalQty) > 0)
        .map((l, i) => ({
          id: newClientId(),
          lineNo: i + 1,
          sourceOrderLineId: l.id || null,
          itemCode: String(l.itemCode),
          description: l.description || null,
          qty: Number(l.totalQty) || 0,
        }));
      // Prefer remaining qty from fulfillment when available
      try {
        const ful = await apiService.getSalesOrderFulfillment(oid);
        const rem = new Map(
          (ful.data?.lineSummary || []).map((x: any) => [String(x.itemCode), Number(x.remaining) || 0])
        );
        for (const line of nextLines) {
          if (rem.has(line.itemCode)) line.qty = Number(rem.get(line.itemCode) ?? 0);
        }
      } catch {
        /* use full SO qty */
      }
      const usable = nextLines.filter((l) => l.qty > 0);
      const finalLines = usable.length ? usable : [blankLine(1)];
      linesRef.current = finalLines;
      setLines(finalLines);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load sales order');
    }
  }, []);

  useEffect(() => {
    if (mode !== 'form') return;
    if (editingId) {
      void apiService
        .getDeliveryOrder(editingId)
        .then((r) => {
          const d = r.data;
          setHeader({
            id: d.id,
            status: d.status,
            docNo: d.docNo || '',
            docDate: String(d.docDate || todayIso()).slice(0, 10),
            sourceOrderId: d.sourceOrderId,
            site: d.site || '',
            note: d.note || '',
            customerCode: d.customerCode,
            customerName: d.customerName || undefined,
            sourceOrderDocNo: d.sourceOrderDocNo || undefined,
          });
          const next = (d.lines || []).map((l: any, i: number) => ({
            id: l.id || newClientId(),
            lineNo: l.lineNo || i + 1,
            sourceOrderLineId: l.sourceOrderLineId || null,
            itemCode: l.itemCode,
            description: l.description || null,
            qty: Number(l.qty) || 0,
          }));
          linesRef.current = next.length ? next : [blankLine(1)];
          setLines(linesRef.current);
          setLocked(d.status !== 'draft');
          if (d.sourceOrderId) {
            void apiService
              .getSalesOrder(d.sourceOrderId)
              .then((sr) => {
                const o = sr.data as SalesOrder;
                setHeader((h) => ({
                  ...h,
                  contact: o.contact || '',
                  phone: o.phone || '',
                  address: o.address || '',
                  shipName: o.shipName || '',
                  job: o.job || '',
                  sourceOrderDocNo: h.sourceOrderDocNo || o.docNo || undefined,
                }));
              })
              .catch(() => undefined);
          }
        })
        .catch((e: any) => toast.error(e.message || 'Failed to open delivery order'));
    } else {
      setLocked(false);
      setHeader({
        status: 'draft',
        docNo: '',
        docDate: todayIso(),
        sourceOrderId: sourceOrderId || '',
        site: '',
        note: '',
      });
      setLines([blankLine(1)]);
      if (sourceOrderId) void fillFromOrder(sourceOrderId);
    }
  }, [editingId, mode, sourceOrderId, fillFromOrder]);

  const pinToolbarOptions = useMemo(
    () => pinActionsToolbarOptions(pinned, togglePinned),
    [pinned, togglePinned]
  );

  const rememberStock = useCallback((rowsIn: StockItem[]) => {
    for (const s of rowsIn) {
      if (s?.itemCode) stockCacheRef.current.set(s.itemCode, s);
    }
  }, []);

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

  const applyStockToLine = useCallback((rowData: Record<string, unknown>, itemCode: unknown) => {
    const code = normalizeStockCode(itemCode);
    rowData.itemCode = code;
    if (!code) {
      rowData.description = '';
      return;
    }
    if (!(Number(rowData.qty) > 0)) rowData.qty = 1;
    const cached = stockCacheRef.current.get(code);
    if (cached) {
      rowData.description = cached.description || '';
      return;
    }
    void apiService.getStockItemByCode(code).then((r) => {
      const item = r.data as StockItem;
      if (!item?.itemCode) return;
      stockCacheRef.current.set(item.itemCode, item);
      setLines((prev) => {
        const next = prev.map((l) =>
          l.itemCode === code
            ? {
                ...l,
                itemCode: code,
                description: item.description || l.description,
                qty: Number(l.qty) > 0 ? l.qty : 1,
              }
            : l
        );
        linesRef.current = next;
        return next;
      });
    });
  }, []);

  const appendLine = useCallback(() => {
    if (locked) return -1;
    const cur = linesRef.current;
    const newIndex = cur.length;
    const next = [...cur, blankLine(cur.length + 1)];
    linesRef.current = next;
    // Flush so atlasLinesNav can editCell the new row immediately.
    flushSync(() => setLines(next));
    // Lookup ITEM editor can mount after editCell — retry focus land (atlas JE/SO chrome).
    const land = (attempt: number) => {
      try {
        const grid = linesGridRef.current?.instance?.();
        if (!grid) return;
        grid.editCell(newIndex, 'itemCode');
        const cell = grid.getCellElement(newIndex, 'itemCode') as HTMLElement | undefined;
        const input = cell?.querySelector?.('input.dx-texteditor-input') as HTMLInputElement | null;
        if (input) {
          input.focus({ preventScroll: true } as FocusOptions);
          if (typeof input.select === 'function') input.select();
          if (document.activeElement === input) return;
        }
      } catch {
        /* ignore */
      }
      if (attempt < 8) window.setTimeout(() => land(attempt + 1), 30);
    };
    window.setTimeout(() => land(0), 0);
    return newIndex;
  }, [locked]);

  /** JE / voucher: Ctrl+D deletes the focused line (not duplicate). */
  const deleteFocusedLine = useCallback(() => {
    if (locked) return;
    const grid = linesGridRef.current?.instance?.();
    let target: DoLine | undefined;
    try {
      const focused = grid?.option?.('focusedRowKey');
      const keys = grid?.getSelectedRowKeys?.() || [];
      const key = focused ?? keys[0];
      if (key != null) {
        target = linesRef.current.find((l) => l.id === key);
      }
      if (!target) {
        const rowIdx =
          (grid as any)?.getController?.('keyboardNavigation')?.getVisibleRowIndex?.() ??
          (grid as any)?.option?.('focusedRowIndex');
        if (typeof rowIdx === 'number' && rowIdx >= 0) {
          target = grid?.getVisibleRows?.()?.[rowIdx]?.data as DoLine | undefined;
        }
      }
    } catch {
      /* fall through */
    }
    if (!target) {
      const editorTd = document.querySelector(
        '.atlas-so-body .dx-datagrid-rowsview .dx-data-row td.dx-editor-cell'
      ) as HTMLElement | null;
      const rowEl = editorTd?.closest('.dx-data-row') as HTMLElement | null;
      const idx = rowEl?.parentElement
        ? [...rowEl.parentElement.querySelectorAll(':scope > .dx-data-row')].indexOf(rowEl)
        : -1;
      if (idx >= 0) target = linesRef.current[idx];
    }
    if (!target) return;
    if (isStockLineEmpty(target) && linesRef.current.length <= 1) {
      toast.message('Nothing to delete');
      return;
    }
    try {
      grid?.closeEditCell?.();
    } catch {
      /* ignore */
    }
    setLines((prev) => {
      const next = prev.filter((l) => l.id !== target!.id);
      const out = next.length ? next : [blankLine(1)];
      linesRef.current = out;
      return out;
    });
  }, [locked]);

  const linesArrowOpts = useMemo(
    () => ({
      isPosted: locked,
      leftmostDataField: 'itemCode',
      lookupDataFields: ['itemCode'],
      onAppend: appendLine,
    }),
    [appendLine, locked]
  );

  /** Stable ref — inline calculateCellValue re-creates each render and steals line focus after append. */
  const whCellValue = useCallback(() => header.site || '', [header.site]);

  // Capture Ctrl+D while a line editor has focus (grid onKeyDown alone misses that path).
  useEffect(() => {
    if (mode !== 'form' || locked) return;
    const onKey = (ev: KeyboardEvent) => {
      if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return;
      if (ev.key !== 'd' && ev.key !== 'D') return;
      if ((ev as any).__atlasArrowHandled) return;
      const host = document.querySelector('.atlas-so-form .atlas-so-body');
      if (!host) return;
      const t = ev.target as Node | null;
      const inHost = !!(t && host.contains(t));
      const editing = !!host.querySelector('.dx-datagrid-rowsview td.dx-editor-cell');
      // Also accept when focus briefly bounced to body but a line cell is still editing.
      if (!inHost && !(editing && (t === document.body || t === document.documentElement))) return;
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation();
      (ev as any).__atlasArrowHandled = true;
      deleteFocusedLine();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [mode, locked, deleteFocusedLine]);

  const saveDraft = async (andPost = false) => {
    if (locked && header.status !== 'draft') {
      toast.message('Document is locked');
      return;
    }
    if (!header.sourceOrderId) {
      toast.error('Select a sales order');
      return;
    }
    if (!header.site) {
      toast.error('Site / warehouse required');
      return;
    }
    const body = {
      sourceOrderId: header.sourceOrderId,
      site: header.site,
      docDate: header.docDate,
      docNo: header.docNo || null,
      note: header.note || null,
      lines: linesRef.current
        .filter((l) => String(l.itemCode || '').trim() && Number(l.qty) > 0)
        .map((l, i) => ({
          id: l.id.startsWith('tmp') || l.id.length < 30 ? undefined : l.id,
          lineNo: i + 1,
          sourceOrderLineId: l.sourceOrderLineId || null,
          itemCode: l.itemCode,
          description: l.description || null,
          qty: Number(l.qty) || 0,
          sortOrder: i + 1,
        })),
    };
    if (!body.lines.length) {
      toast.error('Add at least one line');
      return;
    }
    setSaving(true);
    try {
      let saved: any;
      if (header.id) {
        saved = (await apiService.updateDeliveryOrder(header.id, body)).data;
      } else {
        saved = (await apiService.createDeliveryOrder(body)).data;
      }
      setEditingId(saved.id);
      setHeader((h) => ({
        ...h,
        id: saved.id,
        docNo: saved.docNo || '',
        status: saved.status,
      }));
      if (andPost && canPost) {
        const posted = (await apiService.postDeliveryOrder(saved.id)).data;
        setHeader((h) => ({ ...h, status: posted.status }));
        setLocked(true);
        toast.success(`Posted to depot — ${posted.docNo || posted.id}`);
      } else {
        toast.success('Delivery order saved');
      }
      void load();
    } catch (e: any) {
      toast.error(e.message || 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const confirmDepot = async () => {
    if (!header.id) return;
    if (!canConfirm) {
      toast.error('No permission to confirm deliveries');
      return;
    }
    setSaving(true);
    try {
      const r = await apiService.confirmDeliveryOrder(header.id);
      setHeader((h) => ({ ...h, status: r.data.status }));
      setLocked(true);
      toast.success(`Delivered — stock issued (${r.data.docNo || r.data.id})`);
      void load();
    } catch (e: any) {
      toast.error(e.message || 'Confirm failed');
    } finally {
      setSaving(false);
    }
  };

  if (mode === 'form') {
    const isDraft = header.status === 'draft';
    const isPending = header.status === 'pending_depot';
    const isDelivered = header.status === 'delivered';
    const lineQtyTotal = lines.reduce((s, l) => s + (Number(l.qty) || 0), 0);
    const lineCount = lines.filter((l) => String(l.itemCode || '').trim()).length;

    return (
      <div className="atlas-so-host">
        <div className="atlas-so-form">
          <div className="atlas-so-header grid grid-cols-3 gap-x-4 gap-y-1 border-b border-slate-200 px-3 py-2">
            <div className="flex flex-col gap-0.5">
              <div className="atlas-so-section-label">Document</div>
              {field(
                'Account',
                <TextBox
                  value={
                    header.customerCode
                      ? `${header.customerCode}${header.customerName ? ` — ${header.customerName}` : ''}`
                      : ''
                  }
                  height={24}
                  stylingMode="outlined"
                  readOnly
                />
              )}
              {field(
                'From SO',
                <SelectBox
                  dataSource={sourceOrders}
                  value={header.sourceOrderId || null}
                  valueExpr="id"
                  displayExpr={(o: SalesOrder) =>
                    o
                      ? `${o.docNo || o.id.slice(0, 8)} · ${o.customerCode || ''} · ${o.netAmt ?? ''}`
                      : ''
                  }
                  searchEnabled
                  showClearButton={!sourceOrderId}
                  placeholder="Link sales order…"
                  stylingMode="outlined"
                  height={24}
                  disabled={locked || Boolean(sourceOrderId)}
                  onValueChanged={(e) => {
                    const sid = (e.value as string) || '';
                    setHeader((h) => ({ ...h, sourceOrderId: sid }));
                    if (sid && !locked) void fillFromOrder(sid);
                  }}
                />
              )}
              {field(
                'No',
                <TextBox
                  value={header.docNo}
                  height={24}
                  stylingMode="outlined"
                  disabled={locked}
                  onValueChanged={(e) => setHeader((h) => ({ ...h, docNo: e.value || '' }))}
                />
              )}
              {field(
                'Date',
                <DateBox
                  value={header.docDate}
                  displayFormat={dateFmt}
                  height={24}
                  stylingMode="outlined"
                  openOnFieldClick
                  disabled={locked}
                  onValueChanged={(e) =>
                    setHeader((h) => ({
                      ...h,
                      docDate: e.value ? todayFromDx(e.value) : '',
                    }))
                  }
                />
              )}
            </div>

            <div className="flex flex-col gap-0.5">
              <div className="atlas-so-section-label">Party / ship</div>
              {field(
                'Contact',
                <TextBox value={header.contact || ''} height={24} stylingMode="outlined" readOnly />
              )}
              {field(
                'Tel',
                <TextBox value={header.phone || ''} height={24} stylingMode="outlined" readOnly />
              )}
              {field(
                'Address',
                <TextBox value={header.address || ''} height={24} stylingMode="outlined" readOnly />
              )}
              {field(
                'Ware House',
                <SelectBox
                  dataSource={siteLookupStore()}
                  value={header.site || null}
                  valueExpr="code"
                  displayExpr={siteDisplay}
                  searchEnabled
                  showClearButton
                  placeholder="Warehouse / site…"
                  stylingMode="outlined"
                  height={24}
                  disabled={locked}
                  onValueChanged={(e) => setHeader((h) => ({ ...h, site: e.value || '' }))}
                />
              )}
              {field(
                'Job',
                <TextBox value={header.job || ''} height={24} stylingMode="outlined" readOnly />
              )}
              {field(
                'Name',
                <TextBox value={header.shipName || ''} height={24} stylingMode="outlined" readOnly />
              )}
            </div>

            <div className="flex flex-col gap-0.5">
              <div className="atlas-so-section-label">Delivery</div>
              {field(
                'SO No',
                <TextBox
                  value={header.sourceOrderDocNo || ''}
                  height={24}
                  stylingMode="outlined"
                  readOnly
                />
              )}
              {field(
                'Status',
                <div
                  className={cn(
                    'flex h-6 items-center rounded px-1.5 text-[10px] font-semibold uppercase tracking-wide',
                    isDelivered
                      ? 'bg-emerald-100 text-emerald-800'
                      : isPending
                        ? 'bg-amber-100 text-amber-900'
                        : 'bg-slate-200/80 text-slate-700'
                  )}
                >
                  {header.status || 'draft'}
                </div>
              )}
              {field(
                'Lines',
                <TextBox
                  value={String(lineCount)}
                  height={24}
                  stylingMode="outlined"
                  readOnly
                />
              )}
              {field(
                'Qty',
                <TextBox
                  value={lineQtyTotal.toFixed(3)}
                  height={24}
                  stylingMode="outlined"
                  readOnly
                />
              )}
            </div>
          </div>

          <div className="atlas-so-body">
            <DataGrid
              ref={linesGridRef}
              dataSource={lines}
              keyExpr="id"
              height="100%"
              width="100%"
              showBorders
              columnAutoWidth={false}
              repaintChangesOnly
              keyboardNavigation={{
                editOnKeyPress: true,
                enterKeyAction: 'moveFocus',
                enterKeyDirection: 'column',
              }}
              onEditorPreparing={(e) => {
                prepareLinesFilterEditors(e);
                attachLinesArrowOnEditorPreparing(e, linesArrowOpts);
              }}
              onKeyDown={(e) => {
                const ev = e.event as KeyboardEvent | undefined;
                const key = String(ev?.key || '');
                if (
                  !locked &&
                  (ev?.ctrlKey || ev?.metaKey) &&
                  (key === 'd' || key === 'D') &&
                  !ev?.altKey
                ) {
                  ev?.preventDefault?.();
                  ev?.stopPropagation?.();
                  ev?.stopImmediatePropagation?.();
                  if (ev) (ev as any).__atlasArrowHandled = true;
                  deleteFocusedLine();
                  return;
                }
                handleLinesArrowKey(e, linesArrowOpts);
              }}
              onRowUpdated={(e) => {
                const data = e.data as DoLine;
                setLines((prev) => {
                  const next = prev.map((l) => (l.id === data.id ? { ...l, ...data } : l));
                  linesRef.current = next;
                  return next;
                });
              }}
              onRowInserted={(e) => {
                const nextNo = Math.max(0, ...linesRef.current.map((l) => l.lineNo)) + 1;
                const row = {
                  ...blankLine(nextNo),
                  ...(e.data as DoLine),
                  lineNo: nextNo,
                  id: newClientId(),
                };
                setLines((prev) => {
                  const next = [...prev, row];
                  linesRef.current = next;
                  return next;
                });
              }}
              onRowRemoving={(e) => {
                e.cancel = lineDeleteCancelFlag(isStockLineEmpty(e.data as DoLine));
              }}
              onRowRemoved={(e) => {
                const id = (e.data as DoLine).id;
                setLines((prev) => {
                  const next = prev.filter((l) => l.id !== id);
                  const out = next.length ? next : [blankLine(1)];
                  linesRef.current = out;
                  return out;
                });
              }}
            >
              <AtlasSoLinesFilter />
              <Editing
                mode="cell"
                allowUpdating={!locked}
                allowAdding={false}
                allowDeleting={!locked}
                useIcons
                confirmDelete={false}
                newRowPosition="last"
                selectTextOnEditStart={false}
              />
              <Column
                dataField="itemCode"
                caption="ITEM"
                minWidth={280}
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
                    disabled: locked,
                    title: 'Add line',
                  })
                }
                setCellValue={(rowData, value) =>
                  applyStockToLine(rowData as Record<string, unknown>, value)
                }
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
              <Column dataField="qty" caption="QTY" dataType="number" width={90} />
              <Column
                caption="WH"
                width={100}
                allowEditing={false}
                calculateCellValue={whCellValue}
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
                  disabled={locked && !isPending}
                  onValueChanged={(e) => setHeader((h) => ({ ...h, note: e.value || '' }))}
                />
              </label>
            </div>
            <div className="atlas-so-footer-mid">
              <span
                className={cn(
                  'atlas-so-footer-status rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
                  isDelivered
                    ? 'bg-emerald-100 text-emerald-800'
                    : isPending
                      ? 'bg-amber-100 text-amber-900'
                      : 'bg-slate-200/80 text-slate-700'
                )}
              >
                {header.status || 'draft'}
              </span>
              <span className="atlas-so-footer-doc text-[12px] font-semibold text-brand-ink">
                Delivery Order
              </span>
              {header.customerCode ? (
                <span className="max-w-[140px] truncate text-[11px] text-slate-600">
                  {header.customerCode}
                </span>
              ) : null}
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
                {isDraft && (canCreate || canEdit) ? (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void saveDraft(false)}
                    className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-brand-ink hover:bg-slate-50 disabled:opacity-50"
                  >
                    {saving ? 'Saving…' : 'Save'}
                  </button>
                ) : null}
                {isDraft && canPost ? (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void saveDraft(true)}
                    className="rounded bg-brand-ink px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-steel disabled:opacity-50"
                    title="Save and post to depot queue"
                  >
                    {saving ? '…' : 'Post'}
                  </button>
                ) : null}
                {isPending && canConfirm ? (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void confirmDepot()}
                    className="rounded bg-brand-ink px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-steel disabled:opacity-50"
                    title="Confirm delivery — stock out"
                  >
                    {saving ? '…' : 'Confirm'}
                  </button>
                ) : null}
              </div>
              <div className="atlas-so-totals atlas-so-totals-table">
                <span className="k">Lines</span>
                <span className="tabular-nums v">{lineCount}</span>
                <span className="k net">Qty</span>
                <span className="tabular-nums v net">{lineQtyTotal.toFixed(3)}</span>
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
            onRowDblClick={(e) => {
              setEditingId((e.data as any).id);
              setMode('form');
            }}
            onContentReady={(e) => applyPinToGrid(e.component)}
            onExporting={(e) =>
              void onErpGridExporting(e, pendingDepot ? 'delivery-pending' : 'delivery-orders')
            }
          >
            <ErpGridChrome
              storageKey={storageKey}
              defaultPageSize={50}
              pageSizes={[25, 50, 100, 200]}
              searchPlaceholder={pendingDepot ? 'Search pending…' : 'Search deliveries…'}
              stateStoringProps={stateStoringProps}
              saveToolbarOptions={saveToolbarOptions}
              resetToolbarOptions={resetToolbarOptions}
              pinToolbarOptions={pinToolbarOptions}
            />
            <Toolbar>
              <GridItem location="after" locateInMenu="auto">
                {!pendingDepot && canCreate ? (
                  <button
                    type="button"
                    className="rounded bg-brand-ink px-2.5 py-1 text-xs font-semibold text-white"
                    onClick={() => {
                      setEditingId(null);
                      setMode('form');
                    }}
                  >
                    New
                  </button>
                ) : null}
              </GridItem>
            </Toolbar>
            <Column dataField="docNo" caption="Doc No" width={110} />
            <Column dataField="docDate" caption="Date" dataType="date" width={100} />
            <Column dataField="sourceOrderDocNo" caption="SO" width={110} />
            <Column dataField="customerCode" caption="Customer" width={100} />
            <Column dataField="customerName" caption="Name" />
            <Column dataField="site" caption="Site" width={80} />
            <Column dataField="status" caption="Status" width={120} />
            <Column dataField="postedAt" caption="Posted" dataType="datetime" width={130} />
            <Column type="buttons" width={70}>
              <GridButton
                icon="edit"
                hint="Open"
                onClick={(e) => {
                  setEditingId((e.row?.data as any).id);
                  setMode('form');
                }}
              />
              {!pendingDepot && canDelete ? (
                <GridButton
                  icon="trash"
                  hint="Delete draft"
                  onClick={(e) => {
                    const row = e.row?.data as any;
                    if (row?.status !== 'draft') {
                      toast.message('Only drafts can be deleted');
                      return;
                    }
                    void apiService
                      .deleteDeliveryOrder(row.id)
                      .then(() => {
                        toast.success('Deleted');
                        void load();
                      })
                      .catch((err: any) => toast.error(err.message || 'Delete failed'));
                  }}
                />
              ) : null}
            </Column>
          </DataGrid>
        ) : null}
      </div>
    </div>
  );
}
