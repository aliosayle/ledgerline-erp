import { useCallback, useEffect, useState } from 'react';
import DataGrid, { Column, Button as GridButton, Toolbar, Item as GridItem } from 'devextreme-react/data-grid';
import TextBox from 'devextreme-react/text-box';
import NumberBox from 'devextreme-react/number-box';
import DateBox from 'devextreme-react/date-box';
import SelectBox from 'devextreme-react/select-box';
import { toast } from 'sonner';
import apiService from '../../services/apiService';

type VoucherDocType =
  | 'receipt'
  | 'receipt_cheque'
  | 'payment'
  | 'payment_cheque'
  | 'credit_note'
  | 'debit_note';

const LABELS: Record<VoucherDocType, string> = {
  receipt: 'Receipt',
  receipt_cheque: 'Receipt Check',
  payment: 'Payment',
  payment_cheque: 'Pay Check',
  credit_note: 'Credit Note',
  debit_note: 'Debit Note',
};

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function VouchersPage({
  docType,
  partyAccountId,
  partyCode,
  partyName,
}: {
  docType: VoucherDocType;
  partyAccountId: string;
  partyCode?: string;
  partyName?: string;
}) {
  const label = LABELS[docType] || docType;
  const isCheque = docType.includes('cheque');
  const [rows, setRows] = useState<any[]>([]);
  const [mode, setMode] = useState<'list' | 'form'>('list');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [cashAccounts, setCashAccounts] = useState<any[]>([]);
  const [form, setForm] = useState({
    docNo: '',
    refNo: '',
    voucherDate: today(),
    cashAccountId: '',
    amount: 0,
    note: '',
    chequeNo: '',
    chequeBank: '',
    chequeDueDate: '',
    postedJournalId: null as string | null,
  });

  const load = useCallback(async () => {
    try {
      const res = await apiService.getVouchers({ partyAccountId, docType, limit: 500 });
      setRows(res.data || []);
    } catch (e: any) {
      toast.error(e.message || 'Load failed');
    }
  }, [partyAccountId, docType]);

  useEffect(() => {
    void load();
    void apiService.getAccounts().then((r) => {
      const all = r.data || [];
      setCashAccounts(
        all.filter(
          (a: any) =>
            String(a.code || '').startsWith('53') ||
            String(a.code || '').startsWith('51') ||
            String(a.code || '').startsWith('70') ||
            String(a.code || '').startsWith('60')
        )
      );
    });
  }, [load]);

  const openNew = () => {
    setEditingId(null);
    setForm({
      docNo: '',
      refNo: '',
      voucherDate: today(),
      cashAccountId: '',
      amount: 0,
      note: '',
      chequeNo: '',
      chequeBank: '',
      chequeDueDate: '',
      postedJournalId: null,
    });
    setMode('form');
  };

  const openEdit = async (row: any) => {
    setEditingId(row.id);
    setForm({
      docNo: row.docNo || '',
      refNo: row.refNo || '',
      voucherDate: row.voucherDate || today(),
      cashAccountId: row.cashAccountId || '',
      amount: Number(row.amount) || 0,
      note: row.note || '',
      chequeNo: row.chequeNo || '',
      chequeBank: row.chequeBank || '',
      chequeDueDate: row.chequeDueDate || '',
      postedJournalId: row.postedJournalId || null,
    });
    setMode('form');
  };

  const save = async () => {
    setSaving(true);
    try {
      const body = {
        docType,
        partyAccountId,
        ...form,
        amount: Number(form.amount) || 0,
      };
      const res = editingId
        ? await apiService.updateVoucher(editingId, body)
        : await apiService.createVoucher(body);
      setEditingId(res.data.id);
      setForm((f) => ({ ...f, postedJournalId: res.data.postedJournalId || null, docNo: res.data.docNo || f.docNo }));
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
      const res = await apiService.postVoucher(saved.id);
      setForm((f) => ({ ...f, postedJournalId: res.data.postedJournalId }));
      toast.success('Posted to statement');
      await load();
    } catch (e: any) {
      toast.error(e.message || 'Post failed');
    } finally {
      setSaving(false);
    }
  };

  if (mode === 'form') {
    const posted = Boolean(form.postedJournalId);
    return (
      <div className="flex h-full min-h-0 flex-col bg-[#f4f6f8] p-3">
        <div className="mb-2 flex items-center gap-2 border-b border-slate-200 pb-2">
          <span className="text-xs font-semibold text-brand-ink">
            {partyCode} — {partyName}
          </span>
          <span className="ml-auto text-sm font-bold text-red-500">{label}</span>
        </div>
        <div className="grid max-w-xl grid-cols-2 gap-2 text-xs">
          <label className="flex flex-col gap-0.5">
            <span className="font-semibold uppercase text-slate-500">No</span>
            <TextBox value={form.docNo} height={24} stylingMode="outlined" onValueChanged={(e) => setForm((f) => ({ ...f, docNo: e.value || '' }))} />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="font-semibold uppercase text-slate-500">Date</span>
            <DateBox value={form.voucherDate} height={24} displayFormat="dd/MM/yyyy" stylingMode="outlined" onValueChanged={(e) => setForm((f) => ({ ...f, voucherDate: e.value ? todayFrom(e.value) : '' }))} />
          </label>
          <label className="col-span-2 flex flex-col gap-0.5">
            <span className="font-semibold uppercase text-slate-500">Cash / Contra</span>
            <SelectBox
              dataSource={cashAccounts}
              value={form.cashAccountId || null}
              valueExpr="id"
              displayExpr={(a: any) => (a ? `${a.code} — ${a.name}` : '')}
              searchEnabled
              height={24}
              stylingMode="outlined"
              onValueChanged={(e) => setForm((f) => ({ ...f, cashAccountId: e.value || '' }))}
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="font-semibold uppercase text-slate-500">Amount</span>
            <NumberBox value={form.amount} height={24} stylingMode="outlined" onValueChanged={(e) => setForm((f) => ({ ...f, amount: Number(e.value) || 0 }))} />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="font-semibold uppercase text-slate-500">Ref</span>
            <TextBox value={form.refNo} height={24} stylingMode="outlined" onValueChanged={(e) => setForm((f) => ({ ...f, refNo: e.value || '' }))} />
          </label>
          {isCheque ? (
            <>
              <label className="flex flex-col gap-0.5">
                <span className="font-semibold uppercase text-slate-500">Cheque No</span>
                <TextBox value={form.chequeNo} height={24} stylingMode="outlined" onValueChanged={(e) => setForm((f) => ({ ...f, chequeNo: e.value || '' }))} />
              </label>
              <label className="flex flex-col gap-0.5">
                <span className="font-semibold uppercase text-slate-500">Bank</span>
                <TextBox value={form.chequeBank} height={24} stylingMode="outlined" onValueChanged={(e) => setForm((f) => ({ ...f, chequeBank: e.value || '' }))} />
              </label>
            </>
          ) : null}
          <label className="col-span-2 flex flex-col gap-0.5">
            <span className="font-semibold uppercase text-slate-500">Note</span>
            <TextBox value={form.note} height={24} stylingMode="outlined" onValueChanged={(e) => setForm((f) => ({ ...f, note: e.value || '' }))} />
          </label>
        </div>
        <div className="mt-3 flex gap-2">
          <button type="button" disabled={saving || posted} onClick={() => void save()} className="rounded bg-brand-ink px-3 py-1 text-xs font-semibold text-white disabled:opacity-50">
            Save
          </button>
          <button type="button" disabled={saving || posted} onClick={() => void post()} className="rounded bg-brand-steel px-3 py-1 text-xs font-semibold text-white disabled:opacity-50">
            {posted ? 'Posted' : 'Post to Statement'}
          </button>
          <button type="button" onClick={() => setMode('list')} className="rounded border border-slate-300 px-3 py-1 text-xs font-semibold">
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
        <Column dataField="voucherDate" caption="Date" dataType="date" width={100} />
        <Column dataField="amount" caption="Amount" dataType="number" format="#,##0.00" width={110} />
        <Column dataField="status" caption="Status" width={90} />
        <Column dataField="cashAccountCode" caption="Cash" width={100} />
        <Column dataField="note" caption="Note" />
        <Column type="buttons" width={88}>
          <GridButton icon="edit" onClick={(e) => void openEdit(e.row?.data)} />
          <GridButton
            icon="trash"
            onClick={async (e) => {
              try {
                await apiService.deleteVoucher(e.row?.data?.id);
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
