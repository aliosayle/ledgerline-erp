import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DataGrid, {
  Column,
  Selection,
  Toolbar,
  Item as GridItem,
  Button as GridButton,
} from 'devextreme-react/data-grid';
import type { DataGridRef } from 'devextreme-react/data-grid';
import TextBox from 'devextreme-react/text-box';
import NumberBox from 'devextreme-react/number-box';
import DateBox from 'devextreme-react/date-box';
import SelectBox from 'devextreme-react/select-box';
import CustomStore from 'devextreme/data/custom_store';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { Account, Currency } from '../../types';
import { atlasSoField } from '../../lib/atlasSoForm';
import {
  ErpGridChrome,
  erpGridProps,
  onErpGridExporting,
  pinActionsToolbarOptions,
  useErpGridLayout,
} from '../../lib/erpDataGrid';
import { cn } from '../../lib/utils';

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

function todayFrom(v: Date | string) {
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function VouchersPage({
  docType,
  partyAccountId = null,
  partyCode = null,
  partyName = null,
  startNew = false,
}: {
  docType: VoucherDocType;
  partyAccountId?: string | null;
  partyCode?: string | null;
  partyName?: string | null;
  /** Open on blank New form (sidebar document ops). */
  startNew?: boolean;
}) {
  const label = LABELS[docType] || docType;
  const isCheque = docType.includes('cheque');
  const storageKey = `ledgerline-vouchers-${docType}-grid-v1`;
  const [rows, setRows] = useState<any[]>([]);
  const [mode, setMode] = useState<'list' | 'form'>(startNew ? 'form' : 'list');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [posting, setPosting] = useState(false);
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const gridRef = useRef<DataGridRef>(null);
  const [form, setForm] = useState({
    docNo: '',
    refNo: '',
    voucherDate: today(),
    partyAccountId,
    partyCode: partyCode || '',
    partyName: partyName || '',
    cashAccountId: '',
    currencyId: '',
    currRate: null as number | null,
    amount: 0,
    note: '',
    chequeNo: '',
    chequeBank: '',
    chequeDueDate: '',
    status: 'draft',
    postedJournalId: null as string | null,
  });

  const {
    layoutReady,
    pinned,
    togglePinned,
    applyPinToGrid,
    stateStoringProps,
    saveToolbarOptions,
    resetToolbarOptions,
  } = useErpGridLayout(storageKey, gridRef, true);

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

  const accountDisplay = (a: Account | null | undefined) => (a ? `${a.code} — ${a.name}` : '');

  const load = useCallback(async () => {
    try {
      const res = await apiService.getVouchers({
        partyAccountId: partyAccountId || undefined,
        docType,
        limit: 500,
      });
      setRows(res.data || []);
    } catch (e: any) {
      toast.error(e.message || 'Load failed');
    }
  }, [partyAccountId, docType]);

  useEffect(() => {
    setMode(startNew ? 'form' : 'list');
    setEditingId(null);
    if (startNew) {
      setForm({
        docNo: '',
        refNo: '',
        voucherDate: today(),
        partyAccountId: partyAccountId || '',
        partyCode: partyCode || '',
        partyName: partyName || '',
        cashAccountId: '',
        currencyId: '',
        currRate: null,
        amount: 0,
        note: '',
        chequeNo: '',
        chequeBank: '',
        chequeDueDate: '',
        status: 'draft',
        postedJournalId: null,
      });
    }
    void load();
  }, [load, docType, partyAccountId, partyCode, partyName, startNew]);

  useEffect(() => {
    void apiService.getCurrencies().then((r) => setCurrencies(r.data || []));
  }, []);

  useEffect(() => {
    applyPinToGrid(gridRef.current?.instance());
  }, [pinned, applyPinToGrid, rows, mode]);

  const pinToolbarOptions = useMemo(
    () => pinActionsToolbarOptions(pinned, togglePinned),
    [pinned, togglePinned]
  );

  const openNew = () => {
    setEditingId(null);
    setForm({
      docNo: '',
      refNo: '',
      voucherDate: today(),
      partyAccountId,
      partyCode: partyCode || '',
      partyName: partyName || '',
      cashAccountId: '',
      currencyId: '',
      currRate: null,
      amount: 0,
      note: '',
      chequeNo: '',
      chequeBank: '',
      chequeDueDate: '',
      status: 'draft',
      postedJournalId: null,
    });
    setMode('form');
  };

  const openEdit = (row: any) => {
    setEditingId(row.id);
    setForm({
      docNo: row.docNo || '',
      refNo: row.refNo || '',
      voucherDate: row.voucherDate || today(),
      partyAccountId: row.partyAccountId || partyAccountId,
      partyCode: row.partyCode || partyCode || '',
      partyName: row.partyName || partyName || '',
      cashAccountId: row.cashAccountId || '',
      currencyId: row.currencyId || '',
      currRate: row.currRate ?? null,
      amount: Number(row.amount) || 0,
      note: row.note || '',
      chequeNo: row.chequeNo || '',
      chequeBank: row.chequeBank || '',
      chequeDueDate: row.chequeDueDate || '',
      status: row.status || 'draft',
      postedJournalId: row.postedJournalId || null,
    });
    setMode('form');
  };

  const setField = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
  };

  const save = async () => {
    const partyId = form.partyAccountId || partyAccountId;
    if (!partyId) {
      toast.error('Select a party account');
      return null;
    }
    setSaving(true);
    try {
      const body = {
        docType,
        partyAccountId: partyId,
        docNo: form.docNo || null,
        refNo: form.refNo || null,
        voucherDate: form.voucherDate,
        cashAccountId: form.cashAccountId || null,
        currencyId: form.currencyId || null,
        currRate: form.currRate,
        amount: Number(form.amount) || 0,
        note: form.note || null,
        chequeNo: form.chequeNo || null,
        chequeBank: form.chequeBank || null,
        chequeDueDate: form.chequeDueDate || null,
      };
      const res = editingId
        ? await apiService.updateVoucher(editingId, body)
        : await apiService.createVoucher(body);
      setEditingId(res.data.id);
      setForm((f) => ({
        ...f,
        postedJournalId: res.data.postedJournalId || null,
        docNo: res.data.docNo || f.docNo,
        status: res.data.status || f.status,
      }));
      toast.success(editingId ? `${label} updated` : `${label} created`);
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
    if (form.postedJournalId) {
      toast.message('Already posted to statement');
      return;
    }
    setPosting(true);
    try {
      const saved = await save();
      if (!saved?.id) return;
      const res = await apiService.postVoucher(saved.id);
      setForm((f) => ({
        ...f,
        postedJournalId: res.data.postedJournalId,
        status: res.data.status || 'confirmed',
      }));
      toast.success('Posted to statement');
      await load();
    } catch (e: any) {
      toast.error(e.message || 'Post failed');
    } finally {
      setPosting(false);
    }
  };

  const field = atlasSoField;

  const posted = Boolean(form.postedJournalId);
  const cashLabel =
    docType === 'credit_note' || docType === 'debit_note' ? 'P&L / Contra' : 'Cash / Bank';

  if (mode === 'form') {
    return (
      <div className="atlas-so-form flex h-full min-h-0 flex-col bg-[#f4f6f8]">
        <div className="atlas-so-party-bar flex items-center gap-3 border-b border-black/20 px-3 py-2">
          <span className="atlas-so-party-title">Party</span>
          <div className="atlas-so-party-editor min-w-[240px] max-w-xl flex-1">
            <SelectBox
              dataSource={accountStore}
              value={form.partyAccountId || null}
              valueExpr="id"
              displayExpr={accountDisplay}
              searchEnabled
              searchTimeout={200}
              showClearButton={!partyAccountId}
              placeholder="Select party…"
              stylingMode="outlined"
              height={28}
              onValueChanged={(e) => {
                const id = e.value || '';
                if (!id) {
                  setForm((f) => ({ ...f, partyAccountId: '', partyCode: '', partyName: '' }));
                  return;
                }
                void apiService.getAccount(String(id)).then((r) => {
                  setForm((f) => ({
                    ...f,
                    partyAccountId: r.data.id,
                    partyCode: r.data.code,
                    partyName: r.data.name,
                  }));
                });
              }}
            />
          </div>
          <span className="atlas-so-party-meta min-w-0 flex-1 truncate">
            {form.partyCode}
            {form.partyName ? ` — ${form.partyName}` : ''}
          </span>
          <span className="ml-auto flex shrink-0 items-center gap-2">
            <span
              className={cn(
                'rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide',
                posted ? 'bg-emerald-500/25 text-emerald-100' : 'bg-white/15 text-white/90'
              )}
            >
              {posted ? 'Posted' : form.status || 'draft'}
            </span>
            <span className="atlas-so-doc-title">{label}</span>
          </span>
        </div>

        <div className="atlas-so-header grid grid-cols-3 gap-x-4 gap-y-1 border-b border-slate-200 px-3 py-2">
          <div className="flex flex-col gap-1">
            <div className="atlas-so-section-label">Document</div>
            {field(
              'No',
              <TextBox
                value={form.docNo}
                height={24}
                stylingMode="outlined"
                onValueChanged={(e) => setField('docNo', e.value || '')}
              />
            )}
            {field(
              'Ref',
              <TextBox
                value={form.refNo}
                height={24}
                stylingMode="outlined"
                onValueChanged={(e) => setField('refNo', e.value || '')}
              />
            )}
            {field(
              'Date',
              <DateBox
                value={form.voucherDate}
                height={24}
                displayFormat="dd/MM/yyyy"
                stylingMode="outlined"
                openOnFieldClick
                onValueChanged={(e) => setField('voucherDate', e.value ? todayFrom(e.value) : '')}
              />
            )}
            {field(
              'Amount',
              <NumberBox
                value={form.amount}
                height={24}
                stylingMode="outlined"
                format="#,##0.00##"
                showSpinButtons={false}
                className="atlas-so-num"
                onValueChanged={(e) => setField('amount', Number(e.value) || 0)}
              />,
              'atlas-so-field-num'
            )}
          </div>
          <div className="flex flex-col gap-1">
            <div className="atlas-so-section-label">Accounts</div>
            {field(
              cashLabel,
              <SelectBox
                dataSource={accountStore}
                value={form.cashAccountId || null}
                valueExpr="id"
                displayExpr={accountDisplay}
                searchEnabled
                searchTimeout={200}
                showClearButton
                height={24}
                stylingMode="outlined"
                onValueChanged={(e) => setField('cashAccountId', e.value || '')}
              />
            )}
            {field(
              'Curr.',
              <SelectBox
                dataSource={currencies}
                value={form.currencyId || null}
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
                value={form.currRate}
                height={24}
                stylingMode="outlined"
                showSpinButtons={false}
                className="atlas-so-num"
                onValueChanged={(e) => setField('currRate', e.value)}
              />,
              'atlas-so-field-num'
            )}
          </div>
          <div className="flex flex-col gap-1">
            <div className="atlas-so-section-label">{isCheque ? 'Cheque' : 'Notes'}</div>
            {isCheque ? (
              <>
                {field(
                  'Cheque No',
                  <TextBox
                    value={form.chequeNo}
                    height={24}
                    stylingMode="outlined"
                    onValueChanged={(e) => setField('chequeNo', e.value || '')}
                  />
                )}
                {field(
                  'Bank',
                  <TextBox
                    value={form.chequeBank}
                    height={24}
                    stylingMode="outlined"
                    onValueChanged={(e) => setField('chequeBank', e.value || '')}
                  />
                )}
                {field(
                  'Due Date',
                  <DateBox
                    value={form.chequeDueDate || null}
                    height={24}
                    displayFormat="dd/MM/yyyy"
                    stylingMode="outlined"
                    openOnFieldClick
                    showClearButton
                    onValueChanged={(e) =>
                      setField('chequeDueDate', e.value ? todayFrom(e.value) : '')
                    }
                  />
                )}
              </>
            ) : (
              field(
                'Note',
                <TextBox
                  value={form.note}
                  height={24}
                  stylingMode="outlined"
                  onValueChanged={(e) => setField('note', e.value || '')}
                />
              )
            )}
          </div>
        </div>

        {isCheque ? (
          <div className="border-b border-slate-200 px-3 py-2">
            {field(
              'Note',
              <TextBox
                value={form.note}
                height={24}
                stylingMode="outlined"
                onValueChanged={(e) => setField('note', e.value || '')}
              />,
              'atlas-so-field-wide'
            )}
          </div>
        ) : null}

        <div className="min-h-0 flex-1" />

        <div className="atlas-so-footer flex items-end gap-3 px-3 py-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={saving || posting || posted}
                onClick={() => void save()}
                className="rounded bg-brand-ink px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-steel disabled:opacity-50"
              >
                {saving ? 'Saving…' : 'Save All'}
              </button>
              <button
                type="button"
                disabled={saving || posting || posted}
                onClick={() => void post()}
                className="rounded bg-brand-steel px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-ink disabled:opacity-50"
              >
                {posting ? 'Posting…' : posted ? 'Posted' : 'Post to Statement'}
              </button>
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
            </div>
          </div>
          <div className="atlas-so-totals grid w-[210px] grid-cols-[1fr_auto] gap-x-2 gap-y-0.5">
            <span className="font-semibold text-brand-ink">Amount</span>
            <span className="text-right font-bold tabular-nums">
              {(Number(form.amount) || 0).toFixed(3)}
            </span>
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
            onRowDblClick={(e) => openEdit(e.data)}
            onContentReady={(e) => applyPinToGrid(e.component)}
            onExporting={(e) => void onErpGridExporting(e, `vouchers-${docType}`)}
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
              <GridItem
                widget="dxButton"
                location="after"
                options={{ icon: 'plus', text: 'New', onClick: openNew }}
              />
              <GridItem widget="dxButton" location="after" options={saveToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={resetToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={pinToolbarOptions} />
              <GridItem
                widget="dxButton"
                location="after"
                options={{ icon: 'refresh', onClick: () => void load() }}
              />
            </Toolbar>
            <Column dataField="docNo" caption="No" width={120} />
            <Column dataField="voucherDate" caption="Date" dataType="date" width={100} />
            <Column dataField="partyCode" caption="Account" width={110} />
            <Column dataField="partyName" caption="Name" />
            <Column dataField="amount" caption="Amount" dataType="number" format="#,##0.00" width={110} />
            <Column dataField="status" caption="Status" width={90} />
            <Column dataField="currencyCode" caption="Curr" width={70} />
            <Column dataField="cashAccountCode" caption="Cash" width={100} />
            {isCheque ? <Column dataField="chequeNo" caption="Cheque" width={100} /> : null}
            <Column dataField="note" caption="Note" />
            <Column type="buttons" width={88} fixed={pinned} fixedPosition="right" caption="Actions">
              <GridButton icon="edit" hint="Edit" onClick={(e) => openEdit(e.row?.data)} />
              <GridButton
                icon="trash"
                hint="Delete"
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
        ) : (
          <div className="min-h-0 flex-1" />
        )}
      </div>
    </div>
  );
}
