import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import DataGrid, { Column, Editing, Lookup, Toolbar, Item as GridItem } from 'devextreme-react/data-grid';
import SelectBox from 'devextreme-react/select-box';
import DateBox from 'devextreme-react/date-box';
import NumberBox from 'devextreme-react/number-box';
import TextBox from 'devextreme-react/text-box';
import CheckBox from 'devextreme-react/check-box';
import CustomStore from 'devextreme/data/custom_store';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { Account, Currency, SalesDocType, SalesOrder, SalesOrderLine, StockItem } from '../../types';
import { SALES_DOC_LABELS } from '../../lib/accountOperations';
import { cn } from '../../lib/utils';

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
    qty: 0,
    frac: 0,
    pack: 1,
    price: 0,
    discountPct: 0,
    discount2Pct: 0,
    totalQty: 0,
    vatPct: 0,
    lineTotal: 0,
    warehouse: '',
    sortOrder: n,
  };
}

function recalcLine(line: SalesOrderLine): SalesOrderLine {
  const qty = Number(line.qty) || 0;
  const frac = Number(line.frac) || 0;
  const pack = Number(line.pack) || 1;
  const price = Number(line.price) || 0;
  const d1 = Number(line.discountPct) || 0;
  const d2 = Number(line.discount2Pct) || 0;
  const vatPct = Number(line.vatPct) || 0;
  const totalQty = qty * pack + frac;
  let base = totalQty * price;
  base *= 1 - d1 / 100;
  base *= 1 - d2 / 100;
  const lineTotal = base + base * (vatPct / 100);
  return { ...line, totalQty, lineTotal: Math.round(lineTotal * 10000) / 10000 };
}

function sumLines(lines: SalesOrderLine[]) {
  let subtotal = 0;
  let vatAmt = 0;
  let discountAmt = 0;
  for (const raw of lines) {
    if (!raw.itemCode?.trim()) continue;
    const line = recalcLine(raw);
    const gross = (Number(line.totalQty) || 0) * (Number(line.price) || 0);
    let base = gross;
    base *= 1 - (Number(line.discountPct) || 0) / 100;
    base *= 1 - (Number(line.discount2Pct) || 0) / 100;
    discountAmt += gross - base;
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
  const docLabel = SALES_DOC_LABELS[docType];
  const [loading, setLoading] = useState(Boolean(orderId));
  const [saving, setSaving] = useState(false);
  const [posting, setPosting] = useState(false);
  const [currentId, setCurrentId] = useState<string | null>(orderId || null);
  const [postedJournalId, setPostedJournalId] = useState<string | null>(null);
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const [header, setHeader] = useState({
    docNo: '',
    refNo: '',
    orderDate: todayIso(),
    dueDate: todayIso(),
    customerAccountId: customerAccountId || '',
    customerCode: customerCode || '',
    customerName: customerName || '',
    currencyId: '' as string,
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
  });
  const [lines, setLines] = useState<SalesOrderLine[]>([blankLine(1), blankLine(2), blankLine(3)]);
  const [stockItems, setStockItems] = useState<StockItem[]>([]);

  const isPosted = Boolean(postedJournalId);

  const totals = useMemo(() => sumLines(lines), [lines]);

  const stockByCode = useMemo(() => {
    const m = new Map<string, StockItem>();
    for (const s of stockItems) m.set(s.itemCode, s);
    return m;
  }, [stockItems]);

  const stockDisplay = useCallback((s: StockItem | null | undefined) => {
    if (!s) return '';
    return s.description ? `${s.itemCode} — ${s.description}` : s.itemCode;
  }, []);

  const applyStockToLine = useCallback(
    (rowData: Record<string, unknown>, itemCode: string | null | undefined) => {
      const code = String(itemCode || '').trim();
      rowData.itemCode = code;
      const item = code ? stockByCode.get(code) : undefined;
      if (!item) return;
      rowData.description = item.description || '';
      rowData.price = Number(item.price) || 0;
      rowData.vatPct = Number(item.vatPct) || 0;
      if (item.pack != null && Number(item.pack) > 0) rowData.pack = Number(item.pack);
      if (item.warehouse) rowData.warehouse = item.warehouse;
    },
    [stockByCode]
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
          const res = await apiService.searchAccounts(q, { limit: 40 });
          return res.data;
        },
      }),
    []
  );

  const accountDisplay = (a: Account | null | undefined) =>
    a ? `${a.code} — ${a.name}` : '';

  useEffect(() => {
    void apiService.getCurrencies().then((r) => setCurrencies(r.data || []));
  }, []);

  useEffect(() => {
    void apiService
      .getStockItems()
      .then((r) => {
        const rows = (r.data || []) as StockItem[];
        setStockItems(rows.filter((s) => s.isActive !== false));
      })
      .catch((e: any) => toast.error(e.message || 'Failed to load stock items'));
  }, []);

  useEffect(() => {
    setCurrentId(orderId || null);
    if (!orderId) {
      setPostedJournalId(null);
      return;
    }
    setLoading(true);
    void apiService
      .getSalesOrder(orderId)
      .then((r) => {
        const o = r.data as SalesOrder;
        setCurrentId(o.id);
        setPostedJournalId(o.postedJournalId || null);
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
        });
        const ls = (o.lines || []).map((l, i) => recalcLine({ ...l, lineNo: l.lineNo || i + 1 }));
        setLines(ls.length ? ls : [blankLine(1)]);
      })
      .catch((e: any) => toast.error(e.message || 'Failed to load order'))
      .finally(() => setLoading(false));
  }, [orderId]);

  const setField = useCallback(<K extends keyof typeof header>(key: K, value: (typeof header)[K]) => {
    setHeader((h) => ({ ...h, [key]: value }));
  }, []);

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
        currencyId: h.currencyId || a.currencyId || '',
      }));
    } catch {
      setHeader((h) => ({ ...h, customerAccountId: id }));
    }
  }, []);

  const save = async () => {
    if (!header.customerAccountId) {
      toast.error('Select a customer account');
      return;
    }
    const payloadLines = lines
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
      lines: payloadLines,
    };
    setSaving(true);
    try {
      const id = currentId || orderId;
      const res = id
        ? await apiService.updateSalesOrder(id, body)
        : await apiService.createSalesOrder(body);
      const saved = res.data as SalesOrder;
      setCurrentId(saved.id);
      setPostedJournalId(saved.postedJournalId || null);
      setField('status', saved.status || 'draft');
      toast.success(id ? `${docLabel} updated` : `${docLabel} created`);
      onSaved?.(saved);
      return saved;
    } catch (e: any) {
      toast.error(e.message || 'Save failed');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const post = async () => {
    if (isPosted) {
      toast.message('Already posted to statement');
      return;
    }
    setPosting(true);
    try {
      const saved = await save();
      if (!saved?.id) return;
      const res = await apiService.postSalesOrder(saved.id);
      const posted = res.data as SalesOrder;
      setCurrentId(posted.id);
      setPostedJournalId(posted.postedJournalId || null);
      setField('status', posted.status || 'confirmed');
      toast.success('Posted to account statement');
      onSaved?.(posted);
    } catch (e: any) {
      toast.error(e.message || 'Post failed');
    } finally {
      setPosting(false);
    }
  };

  if (loading) {
    return <div className="p-4 text-sm text-slate-500">Loading sales order…</div>;
  }

  const field = (label: string, child: ReactNode, className?: string) => (
    <label className={cn('atlas-so-field', className)}>
      <span className="atlas-so-label">{label}</span>
      <span className="atlas-so-control">{child}</span>
    </label>
  );

  return (
    <div className="atlas-so-form flex h-full min-h-0 flex-col bg-[#f4f6f8]">
      <div className="flex items-center gap-2 border-b border-slate-300 bg-brand-ink px-3 py-1.5 text-white">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-white/70">Account</span>
        <div className="min-w-[280px] flex-1">
          <SelectBox
            dataSource={accountStore}
            value={header.customerAccountId || null}
            valueExpr="id"
            displayExpr={accountDisplay}
            searchEnabled
            searchTimeout={200}
            showClearButton
            placeholder=""
            stylingMode="outlined"
            height={24}
            onValueChanged={(e) => void onCustomerChanged(e.value || null)}
          />
        </div>
        <span className="truncate text-xs font-semibold text-white/90">
          {header.customerCode}
          {header.customerName ? ` — ${header.customerName}` : ''}
        </span>
        <span className="ml-auto flex items-center gap-2">
          <span
            className={cn(
              'rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
              isPosted ? 'bg-emerald-500/20 text-emerald-200' : 'bg-white/10 text-white/80'
            )}
          >
            {isPosted ? 'Posted' : header.status || 'draft'}
          </span>
          <span className="text-sm font-bold tracking-wide text-red-300">{docLabel}</span>
        </span>
      </div>

      <div className="atlas-so-header grid grid-cols-3 gap-x-3 gap-y-0.5 border-b border-slate-200 px-2 py-1.5">
        <div className="flex flex-col gap-0.5">
          {field(
            'No',
            <TextBox value={header.docNo} height={22} stylingMode="outlined" onValueChanged={(e) => setField('docNo', e.value || '')} />
          )}
          {field(
            'Ref',
            <TextBox value={header.refNo} height={22} stylingMode="outlined" onValueChanged={(e) => setField('refNo', e.value || '')} />
          )}
          {field(
            'Date',
            <DateBox
              value={header.orderDate}
              displayFormat="dd/MM/yyyy"
              height={22}
              stylingMode="outlined"
              openOnFieldClick
              onValueChanged={(e) => setField('orderDate', e.value ? todayFromDx(e.value) : '')}
            />
          )}
          {field(
            'Due Date',
            <DateBox
              value={header.dueDate}
              displayFormat="dd/MM/yyyy"
              height={22}
              stylingMode="outlined"
              openOnFieldClick
              onValueChanged={(e) => setField('dueDate', e.value ? todayFromDx(e.value) : '')}
            />
          )}
          {field(
            'Job',
            <TextBox value={header.job} height={22} stylingMode="outlined" onValueChanged={(e) => setField('job', e.value || '')} />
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
              height={22}
              stylingMode="outlined"
              onValueChanged={(e) => setField('currencyId', e.value || '')}
            />
          )}
        </div>

        <div className="flex flex-col gap-0.5">
          {field(
            'Contact',
            <TextBox value={header.contact} height={22} stylingMode="outlined" onValueChanged={(e) => setField('contact', e.value || '')} />
          )}
          {field(
            'Depart.',
            <TextBox
              value={header.department}
              height={22}
              stylingMode="outlined"
              onValueChanged={(e) => setField('department', e.value || '')}
            />
          )}
          {field(
            'Address',
            <TextBox value={header.address} height={22} stylingMode="outlined" onValueChanged={(e) => setField('address', e.value || '')} />
          )}
          {field(
            'Tel',
            <TextBox value={header.phone} height={22} stylingMode="outlined" onValueChanged={(e) => setField('phone', e.value || '')} />
          )}
          {field(
            'Ware House',
            <TextBox
              value={header.warehouse}
              height={22}
              stylingMode="outlined"
              onValueChanged={(e) => setField('warehouse', e.value || '')}
            />
          )}
          {field(
            'Price Cat',
            <TextBox
              value={header.priceCategory}
              height={22}
              stylingMode="outlined"
              onValueChanged={(e) => setField('priceCategory', e.value || '')}
            />
          )}
          {field(
            'Name',
            <TextBox value={header.shipName} height={22} stylingMode="outlined" onValueChanged={(e) => setField('shipName', e.value || '')} />
          )}
        </div>

        <div className="flex flex-col gap-0.5">
          {field(
            'Inv Account',
            <SelectBox
              dataSource={accountStore}
              value={header.invAccountId || null}
              valueExpr="id"
              displayExpr={accountDisplay}
              searchEnabled
              showClearButton
              height={22}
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
              height={22}
              stylingMode="outlined"
              onValueChanged={(e) => setField('vatAccountId', e.value || '')}
            />
          )}
          {field(
            'Transaction',
            <TextBox
              value={header.transactionType}
              height={22}
              stylingMode="outlined"
              onValueChanged={(e) => setField('transactionType', e.value || '')}
            />
          )}
          {field(
            'Curr. Value',
            <NumberBox
              value={header.currRate}
              height={22}
              stylingMode="outlined"
              showSpinButtons={false}
              onValueChanged={(e) => setField('currRate', e.value)}
            />
          )}
          {field(
            'Rate 2',
            <NumberBox
              value={header.rate2}
              height={22}
              stylingMode="outlined"
              showSpinButtons={false}
              onValueChanged={(e) => setField('rate2', e.value)}
            />
          )}
          {field(
            'Order No',
            <TextBox value={header.orderNo} height={22} stylingMode="outlined" onValueChanged={(e) => setField('orderNo', e.value || '')} />
          )}
          {field(
            'Over Cost %',
            <NumberBox
              value={header.overCostPct}
              height={22}
              stylingMode="outlined"
              showSpinButtons={false}
              onValueChanged={(e) => setField('overCostPct', e.value)}
            />
          )}
        </div>
      </div>

      <div className="border-b border-slate-200 px-2 py-1">
        {field(
          'Item Extra Note',
          <TextBox
            value={header.extraNote}
            height={22}
            stylingMode="outlined"
            onValueChanged={(e) => setField('extraNote', e.value || '')}
          />,
          'atlas-so-field-wide'
        )}
      </div>

      <div className="min-h-0 flex-1 px-1 py-1">
        <DataGrid
          dataSource={lines}
          keyExpr="lineNo"
          height="100%"
          showBorders
          columnAutoWidth
          repaintChangesOnly
          onRowUpdated={(e) => {
            const updated = recalcLine(e.data as SalesOrderLine);
            setLines((prev) => prev.map((l) => (l.lineNo === updated.lineNo ? updated : l)));
          }}
          onRowInserted={(e) => {
            const nextNo = Math.max(0, ...lines.map((l) => l.lineNo)) + 1;
            const row = recalcLine({ ...blankLine(nextNo), ...(e.data as SalesOrderLine), lineNo: nextNo });
            setLines((prev) => [...prev, row]);
          }}
          onRowRemoved={(e) => {
            const id = (e.data as SalesOrderLine).lineNo;
            setLines((prev) => prev.filter((l) => l.lineNo !== id));
          }}
        >
          <Editing
            mode="cell"
            allowUpdating={!isPosted}
            allowAdding={!isPosted}
            allowDeleting={!isPosted}
            newRowPosition="last"
          />
          <Toolbar>
            <GridItem name="addRowButton" />
          </Toolbar>
          <Column
            dataField="itemCode"
            caption="ITEM"
            width={110}
            setCellValue={(rowData, value) => applyStockToLine(rowData as Record<string, unknown>, value)}
          >
            <Lookup
              dataSource={stockItems}
              valueExpr="itemCode"
              displayExpr={stockDisplay}
              searchEnabled
              searchExpr={['itemCode', 'description', 'description2']}
              showClearButton
              allowClearing
            />
          </Column>
          <Column dataField="description" caption="Description" minWidth={140} />
          <Column dataField="qty" caption="QTY" dataType="number" width={70} />
          <Column dataField="frac" caption="FRAC" dataType="number" width={60} />
          <Column dataField="pack" caption="PACK" dataType="number" width={60} />
          <Column dataField="price" caption="PRICE" dataType="number" width={80} format="#,##0.00##" />
          <Column dataField="discountPct" caption="Disc%" dataType="number" width={60} />
          <Column dataField="discount2Pct" caption="%2" dataType="number" width={50} />
          <Column dataField="totalQty" caption="TotalQty" dataType="number" width={80} allowEditing={false} />
          <Column dataField="vatPct" caption="VAT" dataType="number" width={55} />
          <Column dataField="lineTotal" caption="TOTAL" dataType="number" width={90} format="#,##0.00" allowEditing={false} />
          <Column dataField="warehouse" caption="Ware House" width={100} />
        </DataGrid>
      </div>

      <div className="flex items-end gap-3 border-t border-slate-300 bg-white px-2 py-1.5">
        <div className="min-w-0 flex-1">
          {field(
            'Note',
            <TextBox value={header.note} height={24} stylingMode="outlined" onValueChanged={(e) => setField('note', e.value || '')} />,
            'atlas-so-field-wide'
          )}
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <CheckBox
              text="To Be Printed"
              value={header.toPrint}
              onValueChanged={(e) => setField('toPrint', Boolean(e.value))}
            />
            <CheckBox text="Close Invoice" value={header.closed} onValueChanged={(e) => setField('closed', Boolean(e.value))} />
            <button
              type="button"
              disabled={saving || posting || isPosted}
              onClick={() => void save()}
              className="rounded bg-brand-ink px-3 py-1 text-xs font-semibold text-white hover:bg-brand-steel disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Save All'}
            </button>
            <button
              type="button"
              disabled={saving || posting || isPosted}
              onClick={() => void post()}
              className="rounded bg-brand-steel px-3 py-1 text-xs font-semibold text-white hover:bg-brand-ink disabled:opacity-50"
              title="Post debit/credit lines to the customer account statement (Movements)"
            >
              {posting ? 'Posting…' : isPosted ? 'Posted' : 'Post to Statement'}
            </button>
            {onCancel ? (
              <button
                type="button"
                onClick={onCancel}
                className="rounded border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-brand-ink hover:bg-slate-50"
              >
                Cancel
              </button>
            ) : null}
          </div>
        </div>
        <div className="atlas-so-totals grid w-[200px] grid-cols-[1fr_auto] gap-x-2 gap-y-0.5 text-[11px]">
          <span className="font-semibold text-brand-ink">Sub Total</span>
          <span className="text-right tabular-nums">{totals.subtotal.toFixed(3)}</span>
          <span className="font-semibold text-brand-ink">Vat</span>
          <span className="text-right tabular-nums">{totals.vatAmt.toFixed(3)}</span>
          <span className="font-semibold text-brand-ink">Discount</span>
          <span className="text-right tabular-nums">{totals.discountAmt.toFixed(3)}</span>
          <span className="font-semibold text-brand-ink">Taxe</span>
          <span className="text-right tabular-nums">{totals.taxAmt.toFixed(3)}</span>
          <span className="font-bold text-brand-ink">Net</span>
          <span className="text-right font-bold tabular-nums">{totals.netAmt.toFixed(3)}</span>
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
