import { useCallback, useEffect, useMemo, useState } from 'react';
import DataGrid, {
  Column,
  Editing,
  Button as GridButton,
  Toolbar,
  Item as GridItem,
} from 'devextreme-react/data-grid';
import TextBox from 'devextreme-react/text-box';
import DateBox from 'devextreme-react/date-box';
import SelectBox from 'devextreme-react/select-box';
import CustomStore from 'devextreme/data/custom_store';
import { toast } from 'sonner';
import apiService from '../../services/apiService';

type JournalDocType = 'journal_entry' | 'opening_entry' | 'multi_credit' | 'multi_debit';

const LABELS: Record<JournalDocType, string> = {
  journal_entry: 'Journal Entry',
  opening_entry: 'Opening Entry',
  multi_credit: 'Multi Credit',
  multi_debit: 'Multi Debit',
};

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function JournalsPage({
  docType,
  controlAccountId,
  controlAccountCode,
  controlAccountName,
}: {
  docType: JournalDocType;
  controlAccountId?: string;
  controlAccountCode?: string;
  controlAccountName?: string;
}) {
  const label = LABELS[docType];
  const isMulti = docType === 'multi_credit' || docType === 'multi_debit';
  const [rows, setRows] = useState<any[]>([]);
  const [mode, setMode] = useState<'list' | 'form'>('list');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [header, setHeader] = useState({
    docNo: '',
    journalDate: today(),
    note: '',
    controlAccountId: controlAccountId || '',
    postedJournalId: null as string | null,
  });
  const [lines, setLines] = useState<any[]>([
    { lineNo: 1, accountId: '', accountCode: '', debit: 0, credit: 0, note: '' },
    { lineNo: 2, accountId: '', accountCode: '', debit: 0, credit: 0, note: '' },
  ]);

  const accountStore = useMemo(
    () =>
      new CustomStore({
        key: 'id',
        useDefaultSearch: false,
        byKey: async (key: string) => (await apiService.getAccount(String(key))).data,
        load: async (opts) => {
          const q = String(opts.searchValue ?? '').trim();
          return (await apiService.searchAccounts(q, { limit: 40 })).data;
        },
      }),
    []
  );

  const load = useCallback(async () => {
    try {
      const res = await apiService.getJournals({ docType, limit: 500 });
      setRows(res.data || []);
    } catch (e: any) {
      toast.error(e.message || 'Load failed');
    }
  }, [docType]);

  useEffect(() => {
    void load();
  }, [load]);

  const openNew = () => {
    setEditingId(null);
    setHeader({
      docNo: '',
      journalDate: today(),
      note: '',
      controlAccountId: controlAccountId || '',
      postedJournalId: null,
    });
    setLines([
      { lineNo: 1, accountId: '', accountCode: '', debit: 0, credit: isMulti && docType === 'multi_debit' ? 0 : 0, note: '' },
      { lineNo: 2, accountId: '', accountCode: '', debit: 0, credit: 0, note: '' },
    ]);
    setMode('form');
  };

  const openEdit = async (row: any) => {
    try {
      const res = await apiService.getJournal(row.id);
      const j = res.data;
      setEditingId(j.id);
      setHeader({
        docNo: j.docNo || '',
        journalDate: j.journalDate || today(),
        note: j.note || '',
        controlAccountId: j.controlAccountId || controlAccountId || '',
        postedJournalId: j.postedJournalId || null,
      });
      setLines(
        (j.lines || []).length
          ? j.lines
          : [{ lineNo: 1, accountId: '', accountCode: '', debit: 0, credit: 0, note: '' }]
      );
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
        entryMode: docType,
        ...header,
        lines: lines
          .filter((l) => l.accountId || l.accountCode)
          .map((l, i) => ({
            ...l,
            lineNo: i + 1,
            debit: docType === 'multi_credit' ? 0 : Number(l.debit) || 0,
            credit: docType === 'multi_debit' ? 0 : Number(l.credit) || 0,
          })),
      };
      const res = editingId
        ? await apiService.updateJournal(editingId, body)
        : await apiService.createJournal(body);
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
      const res = await apiService.postJournal(saved.id);
      setHeader((h) => ({ ...h, postedJournalId: res.data.postedJournalId }));
      toast.success('Posted to statement');
      await load();
    } catch (e: any) {
      toast.error(e.message || 'Post failed');
    } finally {
      setSaving(false);
    }
  };

  const posted = Boolean(header.postedJournalId);
  const sumD = lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
  const sumC = lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);

  if (mode === 'form') {
    return (
      <div className="flex h-full min-h-0 flex-col bg-[#f4f6f8]">
        <div className="flex items-center gap-2 border-b border-slate-300 bg-brand-ink px-3 py-1.5 text-white">
          {isMulti ? (
            <span className="text-xs font-semibold">
              Control: {controlAccountCode} — {controlAccountName}
            </span>
          ) : (
            <span className="text-xs font-semibold text-white/80">General ledger</span>
          )}
          <span className="ml-auto text-sm font-bold text-red-300">{label}</span>
        </div>
        <div className="grid grid-cols-3 gap-2 px-2 py-2 text-xs">
          <TextBox value={header.docNo} height={22} stylingMode="outlined" placeholder="No" onValueChanged={(e) => setHeader((h) => ({ ...h, docNo: e.value || '' }))} />
          <DateBox value={header.journalDate} height={22} displayFormat="dd/MM/yyyy" stylingMode="outlined" onValueChanged={(e) => setHeader((h) => ({ ...h, journalDate: e.value ? todayFrom(e.value) : '' }))} />
          <TextBox value={header.note} height={22} stylingMode="outlined" placeholder="Note" onValueChanged={(e) => setHeader((h) => ({ ...h, note: e.value || '' }))} />
        </div>
        <div className="min-h-0 flex-1 px-1">
          <DataGrid
            dataSource={lines}
            keyExpr="lineNo"
            height="100%"
            showBorders
            onRowUpdated={(e) => setLines((prev) => prev.map((l) => (l.lineNo === e.data.lineNo ? e.data : l)))}
            onRowInserted={(e) => {
              const next = Math.max(0, ...lines.map((l) => l.lineNo)) + 1;
              setLines((prev) => [...prev, { ...e.data, lineNo: next }]);
            }}
            onRowRemoved={(e) => setLines((prev) => prev.filter((l) => l.lineNo !== e.data.lineNo))}
          >
            <Editing mode="cell" allowUpdating={!posted} allowAdding={!posted} allowDeleting={!posted} />
            <Column dataField="accountCode" caption="Code" width={100} allowEditing={false} />
            <Column
              dataField="accountId"
              caption="Account"
              minWidth={200}
              calculateDisplayValue={(r: any) =>
                r.accountCode ? `${r.accountCode}${r.accountName ? ` — ${r.accountName}` : ''}` : ''
              }
              editCellRender={(cell) => (
                <SelectBox
                  dataSource={accountStore}
                  value={cell.data.accountId || null}
                  valueExpr="id"
                  displayExpr={(a: any) => (a ? `${a.code} — ${a.name}` : '')}
                  searchEnabled
                  searchTimeout={200}
                  height={24}
                  onValueChanged={(e) => {
                    void (async () => {
                      const id = e.value || '';
                      cell.setValue(id);
                      if (!id) {
                        cell.data.accountCode = '';
                        return;
                      }
                      const a = (await apiService.getAccount(String(id))).data;
                      cell.data.accountId = a.id;
                      cell.data.accountCode = a.code;
                      cell.data.accountName = a.name;
                      cell.component.cellValue(cell.rowIndex, 'accountCode', a.code);
                    })();
                  }}
                />
              )}
            />
            {docType !== 'multi_credit' ? (
              <Column dataField="debit" caption="Debit" dataType="number" width={100} format="#,##0.00" />
            ) : null}
            {docType !== 'multi_debit' ? (
              <Column dataField="credit" caption="Credit" dataType="number" width={100} format="#,##0.00" />
            ) : null}
            <Column dataField="note" caption="Note" />
          </DataGrid>
        </div>
        <div className="flex items-center gap-3 border-t border-slate-200 bg-white px-2 py-2 text-xs">
          <span className="tabular-nums">
            D {sumD.toFixed(2)} / C {sumC.toFixed(2)}
            {isMulti ? ' (+ control on post)' : ''}
          </span>
          <button type="button" disabled={saving || posted} onClick={() => void save()} className="rounded bg-brand-ink px-3 py-1 font-semibold text-white disabled:opacity-50">
            Save
          </button>
          <button type="button" disabled={saving || posted} onClick={() => void post()} className="rounded bg-brand-steel px-3 py-1 font-semibold text-white disabled:opacity-50">
            {posted ? 'Posted' : 'Post to Statement'}
          </button>
          <button type="button" onClick={() => setMode('list')} className="rounded border px-3 py-1 font-semibold">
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
        <Column dataField="journalDate" caption="Date" dataType="date" width={100} />
        <Column dataField="status" caption="Status" width={90} />
        <Column dataField="note" caption="Note" />
        <Column type="buttons" width={88}>
          <GridButton icon="edit" onClick={(e) => void openEdit(e.row?.data)} />
          <GridButton
            icon="trash"
            onClick={async (e) => {
              try {
                await apiService.deleteJournal(e.row?.data?.id);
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
