import { useCallback, useEffect, useState } from 'react';
import DataGrid, {
  Column,
  Editing,
  Lookup,
  Button as GridButton,
  Toolbar,
  Item as GridItem,
} from 'devextreme-react/data-grid';
import TextBox from 'devextreme-react/text-box';
import DateBox from 'devextreme-react/date-box';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { StockItem } from '../../types';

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

function blankLine(n: number) {
  return {
    lineNo: n,
    itemCode: '',
    description: '',
    qty: 0,
    frac: 0,
    pack: 1,
    price: 0,
    discountPct: 0,
    totalQty: 0,
    vatPct: 0,
    lineTotal: 0,
    warehouse: '',
  };
}

function recalc(line: any) {
  const qty = Number(line.qty) || 0;
  const frac = Number(line.frac) || 0;
  const pack = Number(line.pack) || 1;
  const price = Number(line.price) || 0;
  const d1 = Number(line.discountPct) || 0;
  const vatPct = Number(line.vatPct) || 0;
  const totalQty = qty * pack + frac;
  let base = totalQty * price * (1 - d1 / 100);
  return { ...line, totalQty, lineTotal: Math.round((base + base * (vatPct / 100)) * 10000) / 10000 };
}

export function PurchasesPage({
  docType,
  supplierAccountId,
  supplierCode,
  supplierName,
}: {
  docType: PurchaseDocType;
  supplierAccountId: string;
  supplierCode?: string;
  supplierName?: string;
}) {
  const label = LABELS[docType];
  const [rows, setRows] = useState<any[]>([]);
  const [mode, setMode] = useState<'list' | 'form'>('list');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [stockItems, setStockItems] = useState<StockItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [header, setHeader] = useState({
    docNo: '',
    refNo: '',
    orderDate: today(),
    dueDate: today(),
    note: '',
    postedJournalId: null as string | null,
  });
  const [lines, setLines] = useState([blankLine(1), blankLine(2)]);

  const load = useCallback(async () => {
    try {
      const res = await apiService.getPurchaseOrders({ supplierAccountId, docType, limit: 500 });
      setRows(res.data || []);
    } catch (e: any) {
      toast.error(e.message || 'Load failed');
    }
  }, [supplierAccountId, docType]);

  useEffect(() => {
    void load();
    void apiService.getStockItems().then((r) => setStockItems((r.data || []).filter((s: StockItem) => s.isActive !== false)));
  }, [load]);

  const stockByCode = new Map(stockItems.map((s) => [s.itemCode, s]));

  const openNew = () => {
    setEditingId(null);
    setHeader({ docNo: '', refNo: '', orderDate: today(), dueDate: today(), note: '', postedJournalId: null });
    setLines([blankLine(1), blankLine(2)]);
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
        note: o.note || '',
        postedJournalId: o.postedJournalId || null,
      });
      setLines((o.lines || []).length ? o.lines.map(recalc) : [blankLine(1)]);
      setMode('form');
    } catch (e: any) {
      toast.error(e.message || 'Load failed');
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      const body = {
        docType,
        supplierAccountId,
        ...header,
        lines: lines.filter((l) => l.itemCode?.trim()).map((l, i) => ({ ...recalc(l), lineNo: i + 1 })),
      };
      const res = editingId
        ? await apiService.updatePurchaseOrder(editingId, body)
        : await apiService.createPurchaseOrder(body);
      setEditingId(res.data.id);
      setHeader((h) => ({ ...h, docNo: res.data.docNo || h.docNo, postedJournalId: res.data.postedJournalId }));
      toast.success('Saved');
      await load();
      return res.data;
    } catch (e: any) {
      toast.error(e.message || 'Save failed');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const post = async () => {
    setSaving(true);
    try {
      const saved = await save();
      if (!saved?.id) return;
      const res = await apiService.postPurchaseOrder(saved.id);
      setHeader((h) => ({ ...h, postedJournalId: res.data.postedJournalId }));
      toast.success(docType === 'purchase_order' ? 'Posted' : 'Posted to statement');
      await load();
    } catch (e: any) {
      toast.error(e.message || 'Post failed');
    } finally {
      setSaving(false);
    }
  };

  const posted = Boolean(header.postedJournalId);

  if (mode === 'form') {
    return (
      <div className="flex h-full min-h-0 flex-col bg-[#f4f6f8]">
        <div className="flex items-center gap-2 border-b border-slate-300 bg-brand-ink px-3 py-1.5 text-white">
          <span className="text-xs font-semibold">
            {supplierCode} — {supplierName}
          </span>
          <span className="ml-auto text-sm font-bold text-red-300">{label}</span>
        </div>
        <div className="grid grid-cols-3 gap-2 px-2 py-2 text-xs">
          <TextBox value={header.docNo} height={22} stylingMode="outlined" placeholder="No" onValueChanged={(e) => setHeader((h) => ({ ...h, docNo: e.value || '' }))} />
          <DateBox value={header.orderDate} height={22} displayFormat="dd/MM/yyyy" stylingMode="outlined" onValueChanged={(e) => setHeader((h) => ({ ...h, orderDate: e.value ? todayFrom(e.value) : '' }))} />
          <TextBox value={header.note} height={22} stylingMode="outlined" placeholder="Note" onValueChanged={(e) => setHeader((h) => ({ ...h, note: e.value || '' }))} />
        </div>
        <div className="min-h-0 flex-1 px-1">
          <DataGrid
            dataSource={lines}
            keyExpr="lineNo"
            height="100%"
            showBorders
            onRowUpdated={(e) => setLines((prev) => prev.map((l) => (l.lineNo === e.data.lineNo ? recalc(e.data) : l)))}
          >
            <Editing mode="cell" allowUpdating={!posted} allowAdding={!posted} allowDeleting={!posted} />
            <Column
              dataField="itemCode"
              caption="ITEM"
              width={110}
              setCellValue={(rowData, value) => {
                rowData.itemCode = value;
                const item = stockByCode.get(String(value || ''));
                if (item) {
                  rowData.description = item.description || '';
                  rowData.price = Number(item.price) || 0;
                  rowData.vatPct = Number(item.vatPct) || 0;
                }
              }}
            >
              <Lookup dataSource={stockItems} valueExpr="itemCode" displayExpr="itemCode" searchEnabled searchExpr={['itemCode', 'description']} />
            </Column>
            <Column dataField="description" caption="Description" />
            <Column dataField="qty" caption="QTY" dataType="number" width={70} />
            <Column dataField="price" caption="PRICE" dataType="number" width={80} />
            <Column dataField="vatPct" caption="VAT" dataType="number" width={55} />
            <Column dataField="lineTotal" caption="TOTAL" dataType="number" width={90} allowEditing={false} />
          </DataGrid>
        </div>
        <div className="flex gap-2 border-t border-slate-200 bg-white px-2 py-2">
          <button type="button" disabled={saving || posted} onClick={() => void save()} className="rounded bg-brand-ink px-3 py-1 text-xs font-semibold text-white disabled:opacity-50">
            Save
          </button>
          {docType !== 'purchase_order' ? (
            <button type="button" disabled={saving || posted} onClick={() => void post()} className="rounded bg-brand-steel px-3 py-1 text-xs font-semibold text-white disabled:opacity-50">
              {posted ? 'Posted' : 'Post to Statement'}
            </button>
          ) : null}
          <button type="button" onClick={() => setMode('list')} className="rounded border px-3 py-1 text-xs font-semibold">
            Cancel
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col erp-grid-host">
      <DataGrid dataSource={rows} keyExpr="id" height="100%" showBorders onRowDblClick={(e) => void openEdit(e.data)}>
        <Toolbar>
          <GridItem name="searchPanel" />
          <GridItem widget="dxButton" location="after" options={{ icon: 'plus', text: 'New', onClick: openNew }} />
          <GridItem widget="dxButton" location="after" options={{ icon: 'refresh', onClick: () => void load() }} />
        </Toolbar>
        <Column dataField="docNo" caption="No" width={100} />
        <Column dataField="orderDate" caption="Date" dataType="date" width={100} />
        <Column dataField="status" caption="Status" width={90} />
        <Column dataField="netAmt" caption="Net" dataType="number" format="#,##0.00" width={110} />
        <Column dataField="note" caption="Note" />
        <Column type="buttons" width={88}>
          <GridButton icon="edit" onClick={(e) => void openEdit(e.row?.data)} />
          <GridButton
            icon="trash"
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
        </Column>
      </DataGrid>
    </div>
  );
}

function todayFrom(v: Date | string) {
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
