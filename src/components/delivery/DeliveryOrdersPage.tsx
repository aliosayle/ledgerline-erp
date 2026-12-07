import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DataGrid, {
  Column,
  Button as GridButton,
  Editing,
  Lookup,
  Toolbar,
  Item as GridItem,
} from 'devextreme-react/data-grid';
import type { DataGridRef } from 'devextreme-react/data-grid';
import { DateBox } from 'devextreme-react/date-box';
import { SelectBox } from 'devextreme-react/select-box';
import { TextArea } from 'devextreme-react/text-area';
import { TextBox } from 'devextreme-react/text-box';
import { toast } from 'sonner';
import CustomStore from 'devextreme/data/custom_store';
import apiService from '../../services/apiService';
import type { SalesOrder, StockItem } from '../../types';
import { useAuth } from '../../contexts/AuthContext';
import {
  ErpGridChrome,
  erpGridProps,
  onErpGridExporting,
  pinActionsToolbarOptions,
  useErpGridLayout,
} from '../../lib/erpDataGrid';
import {
  attachLinesArrowOnEditorPreparing,
  handleLinesArrowKey,
  isStockLineEmpty,
  lineDeleteCancelFlag,
  normalizeStockCode,
  stockLookupDisplayExpr,
} from '../../lib/atlasSoForm';
import { cn, newClientId } from '../../lib/utils';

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
  const canCreate = hasAnyPermission(['delivery_orders:create'] as any);
  const canEdit = hasAnyPermission(['delivery_orders:edit'] as any);
  const canPost = hasAnyPermission(['delivery_orders:post'] as any);
  const canConfirm = hasAnyPermission(['delivery_orders:confirm'] as any);
  const canDelete = hasAnyPermission(['delivery_orders:delete'] as any);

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
          if (rem.has(line.itemCode)) line.qty = rem.get(line.itemCode) || 0;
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

  const appendLine = useCallback(() => {
    const cur = linesRef.current;
    const newIndex = cur.length;
    const next = [...cur, blankLine(cur.length + 1)];
    linesRef.current = next;
    setLines(next);
    return newIndex;
  }, []);

  const linesArrowOpts = useMemo(
    () => ({
      leftmostDataField: 'itemCode',
      onAppend: appendLine,
    }),
    [appendLine]
  );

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
    return (
      <div className="atlas-so-host">
        <div className="atlas-so-form">
          <div className="atlas-so-header-grid atlas-so-header-dense">
            <label className="atlas-so-field">
              <span>Sales Order</span>
              <SelectBox
                dataSource={sourceOrders}
                value={header.sourceOrderId || null}
                displayExpr={(o: SalesOrder) =>
                  o ? `${o.docNo || o.id.slice(0, 8)} — ${o.customerCode}` : ''
                }
                valueExpr="id"
                searchEnabled
                disabled={locked || Boolean(sourceOrderId)}
                onValueChanged={(e) => {
                  const sid = e.value || '';
                  setHeader((h) => ({ ...h, sourceOrderId: sid }));
                  if (sid && !locked) void fillFromOrder(sid);
                }}
              />
            </label>
            <label className="atlas-so-field">
              <span>Site</span>
              <SelectBox
                dataSource={siteLookupStore()}
                value={header.site || null}
                displayExpr={siteDisplay}
                valueExpr="code"
                searchEnabled
                disabled={locked}
                onValueChanged={(e) =>
                  setHeader((h) => ({ ...h, site: e.value || '' }))
                }
              />
            </label>
            <label className="atlas-so-field">
              <span>Date</span>
              <DateBox
                value={header.docDate}
                type="date"
                displayFormat="dd/MM/yyyy"
                disabled={locked}
                onValueChanged={(e) => {
                  const v = e.value;
                  if (!v) return;
                  const d = v instanceof Date ? v : new Date(v);
                  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                  setHeader((h) => ({ ...h, docDate: iso }));
                }}
              />
            </label>
            <label className="atlas-so-field">
              <span>Doc No</span>
              <TextBox
                value={header.docNo}
                disabled={locked}
                onValueChanged={(e) => setHeader((h) => ({ ...h, docNo: e.value || '' }))}
              />
            </label>
            <div className="atlas-so-field">
              <span>Status</span>
              <div
                className={cn(
                  'mt-1 inline-flex rounded px-2 py-1 text-[11px] font-semibold uppercase',
                  header.status === 'delivered'
                    ? 'bg-emerald-100 text-emerald-800'
                    : header.status === 'pending_depot'
                      ? 'bg-amber-100 text-amber-900'
                      : 'bg-slate-200 text-slate-700'
                )}
              >
                {header.status}
              </div>
            </div>
            {(header.customerCode || header.sourceOrderDocNo) && (
              <div className="atlas-so-field text-[12px] text-slate-600">
                <span>Customer</span>
                <div className="mt-1 font-medium text-brand-ink">
                  {header.customerCode}
                  {header.customerName ? ` — ${header.customerName}` : ''}
                </div>
              </div>
            )}
          </div>

          <div className="atlas-so-lines min-h-[220px]">
            <DataGrid
              ref={linesGridRef}
              dataSource={lines}
              keyExpr="id"
              height="100%"
              showBorders
              columnAutoWidth={false}
              onKeyDown={(e) => handleLinesArrowKey(e, linesArrowOpts)}
              onEditorPreparing={(e) => attachLinesArrowOnEditorPreparing(e, linesArrowOpts)}
              onRowUpdating={(e) => {
                const id = (e.oldData as DoLine).id;
                setLines((prev) => {
                  const next = prev.map((l) =>
                    l.id === id ? { ...l, ...(e.newData as DoLine) } : l
                  );
                  linesRef.current = next;
                  return next;
                });
              }}
              onRowInserting={(e) => {
                const row = {
                  ...blankLine(linesRef.current.length + 1),
                  ...(e.data as DoLine),
                };
                const next = [...linesRef.current, row];
                linesRef.current = next;
                setLines(next);
                e.cancel = true;
              }}
              onRowRemoving={(e) => {
                e.cancel = lineDeleteCancelFlag(isStockLineEmpty(e.data as DoLine));
              }}
              onRowRemoved={(e) => {
                const id = (e.data as DoLine).id;
                const next = linesRef.current.filter((l) => l.id !== id);
                linesRef.current = next.length ? next : [blankLine(1)];
                setLines(linesRef.current);
              }}
            >
              <Editing
                mode="cell"
                allowUpdating={!locked}
                allowAdding={!locked}
                allowDeleting={!locked}
                newRowPosition="last"
              />
              <Column
                dataField="itemCode"
                caption="Item"
                width={140}
                editCellRender={(cell) => (
                  <SelectBox
                    dataSource={
                      new CustomStore({
                        key: 'itemCode',
                        useDefaultSearch: false,
                        byKey: async (key: string) => {
                          const code = normalizeStockCode(key);
                          if (!code) return { itemCode: '' };
                          const cached = stockCacheRef.current.get(code);
                          if (cached) return cached;
                          const r = await apiService.searchStockItems(code, { limit: 20 });
                          rememberStock(r.data || []);
                          return (
                            (r.data || []).find((x) => x.itemCode === code) || {
                              itemCode: code,
                            }
                          );
                        },
                        load: async (opts) => {
                          const q = String(opts.searchValue ?? '').trim();
                          const r = await apiService.searchStockItems(q, { limit: 80 });
                          rememberStock(r.data || []);
                          return r.data || [];
                        },
                      })
                    }
                    value={cell.value}
                    displayExpr={(s: any) => stockLookupDisplayExpr(s, stockCacheRef.current)}
                    valueExpr="itemCode"
                    searchEnabled
                    disabled={locked}
                    onValueChanged={(e) => {
                      const code = normalizeStockCode(e.value);
                      const item = stockCacheRef.current.get(code);
                      cell.setValue(code);
                      const id = (cell.data as DoLine).id;
                      setLines((prev) => {
                        const next = prev.map((l) =>
                          l.id === id
                            ? {
                                ...l,
                                itemCode: code,
                                description: item?.description || l.description,
                              }
                            : l
                        );
                        linesRef.current = next;
                        return next;
                      });
                    }}
                  />
                )}
              />
              <Column dataField="description" caption="Description" />
              <Column dataField="qty" caption="Qty" dataType="number" width={90} />
            </DataGrid>
          </div>

          <div className="atlas-so-footer atlas-so-footer-dense">
            <div className="atlas-so-footer-note">
              <label className="atlas-so-footer-note-field">
                <span className="atlas-so-footer-note-label">Note:</span>
                <TextArea
                  value={header.note}
                  height={44}
                  disabled={locked && !isPending}
                  onValueChanged={(e) => setHeader((h) => ({ ...h, note: e.value || '' }))}
                />
              </label>
            </div>
            <div className="atlas-so-footer-buttons flex flex-wrap gap-2 p-2">
              <button
                type="button"
                className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold"
                onClick={() => {
                  setMode('list');
                  setEditingId(null);
                }}
              >
                Back
              </button>
              {isDraft && (canCreate || canEdit) ? (
                <button
                  type="button"
                  disabled={saving}
                  className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold"
                  onClick={() => void saveDraft(false)}
                >
                  {saving ? 'Saving…' : 'Save draft'}
                </button>
              ) : null}
              {isDraft && canPost ? (
                <button
                  type="button"
                  disabled={saving}
                  className="rounded bg-brand-ink px-3 py-1.5 text-xs font-semibold text-white"
                  onClick={() => void saveDraft(true)}
                >
                  {saving ? '…' : 'Post to depot'}
                </button>
              ) : null}
              {isPending && canConfirm ? (
                <button
                  type="button"
                  disabled={saving}
                  className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white"
                  onClick={() => void confirmDepot()}
                >
                  {saving ? '…' : 'Confirm delivery'}
                </button>
              ) : null}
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
