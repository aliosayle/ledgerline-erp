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
import NumberBox from 'devextreme-react/number-box';
import DateBox from 'devextreme-react/date-box';
import SelectBox from 'devextreme-react/select-box';
import CustomStore from 'devextreme/data/custom_store';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { Account, Currency } from '../../types';
import {
  AtlasSoLinesFilter,
  atlasSoAddLineHeader,
  atlasSoField,
  attachLinesArrowOnEditorPreparing,
  lineDeleteCancelFlag,
  handleLinesArrowKey,
  prepareLinesFilterEditors,
} from '../../lib/atlasSoForm';
import {
  ErpGridChrome,
  erpGridProps,
  onErpGridExporting,
  pinActionsToolbarOptions,
  useErpGridLayout,
} from '../../lib/erpDataGrid';
import { JournalsPage } from '../journals/JournalsPage';
import { cn } from '../../lib/utils';
import { useAuth } from '../../contexts/AuthContext';
import { useUserPreferences } from '../../contexts/UserPreferencesContext';
import type { ReactNode } from 'react';

const H = 22;

function dual(a: ReactNode, b?: ReactNode) {
  return (
    <div className="atlas-so-dual">
      {a}
      {b || <span />}
    </div>
  );
}

function lookupStore(kind: 'jobs' | 'contacts' | 'departments' | 'transaction_types') {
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

/** Receipt-family: party is Credit Account; Payment-family: party is Debit Account. */
function partyIsCredit(docType: VoucherDocType) {
  return docType === 'receipt' || docType === 'receipt_cheque' || docType === 'credit_note';
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function todayFrom(v: Date | string) {
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

type AllocLine = {
  lineNo: number;
  lineType: string;
  lineDate: string;
  note: string;
  docNo: string;
  refNo: string;
  currencyId: string;
  netAmount: number;
  paidAmount: number;
};

function blankLine(n: number): AllocLine {
  return {
    lineNo: n,
    lineType: '',
    lineDate: today(),
    note: '',
    docNo: '',
    refNo: '',
    currencyId: '',
    netAmount: 0,
    paidAmount: 0,
  };
}

function isAllocEmpty(row: AllocLine) {
  return (
    !String(row.lineType || '').trim() &&
    !String(row.note || '').trim() &&
    !String(row.docNo || '').trim() &&
    !String(row.refNo || '').trim() &&
    !String(row.currencyId || '').trim() &&
    !(Number(row.netAmount) || 0) &&
    !(Number(row.paidAmount) || 0)
  );
}

function emptyForm(
  docType: VoucherDocType,
  partyAccountId: string | null | undefined,
  partyCode: string | null | undefined,
  partyName: string | null | undefined,
  currencyId: string | null | undefined = ''
) {
  return {
    docNo: '',
    refNo: '',
    voucherDate: today(),
    partyAccountId: partyAccountId || '',
    partyCode: partyCode || '',
    partyName: partyName || '',
    partyDisplayName: partyName || '',
    cashAccountId: '',
    cashAccount2Id: '',
    currencyId: currencyId || '',
    currRate: null as number | null,
    rate2: null as number | null,
    currValue: null as number | null,
    amount: 0,
    amountFin: null as number | null,
    amount2: null as number | null,
    amountLc: null as number | null,
    accAmount: null as number | null,
    dueDate: '',
    autoNo: true,
    job: '',
    contact: '',
    department: '',
    transactionType: '',
    note: '',
    chequeNo: '',
    chequeBank: '',
    chequeDueDate: '',
    status: 'draft',
    postedJournalId: null as string | null,
  };
}

export function VouchersPage({
  docType,
  partyAccountId = null,
  partyCode = null,
  partyName = null,
  startNew = false,
  documentId = null,
}: {
  docType: VoucherDocType;
  partyAccountId?: string | null;
  partyCode?: string | null;
  partyName?: string | null;
  /** Open on blank New form (sidebar document ops). */
  startNew?: boolean;
  /** Open this document in form mode (Journals list → Details). */
  documentId?: string | null;
}) {
  const { hasAnyPermission } = useAuth();
  const { prefs } = useUserPreferences();
  const dateFmt = prefs.date_display_format;
  const defaultCurrencyId = prefs.default_currency_id || '';
  const canCreate = hasAnyPermission(['vouchers:create'] as any);
  const canEdit = hasAnyPermission(['vouchers:edit'] as any);
  const canDelete = hasAnyPermission(['vouchers:delete'] as any);
  const canPost = hasAnyPermission(['vouchers:post'] as any);
  const label = LABELS[docType] || docType;
  const isCheque = docType.includes('cheque');
  const partyCredit = partyIsCredit(docType);
  const partyLabel = partyCredit ? 'Credit Account' : 'Debit Account';
  const financialLabel = partyCredit ? 'Debit Account' : 'Credit Account';
  const cashSectionLabel =
    docType === 'credit_note' || docType === 'debit_note' ? 'P&L / Contra' : 'Financial Account';
  const storageKey = `ledgerline-vouchers-${docType}-grid-v1`;

  const [rows, setRows] = useState<any[]>([]);
  const [mode, setMode] = useState<'list' | 'form'>(
    documentId || startNew ? 'form' : 'list'
  );
  /** Soft in-tab switch — do not open a new shell tab. */
  const [formView, setFormView] = useState<'voucher' | 'journal'>('voucher');
  const [editingId, setEditingId] = useState<string | null>(documentId || null);
  const [saving, setSaving] = useState(false);
  const [posting, setPosting] = useState(false);
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const [partyBalance, setPartyBalance] = useState<number | null>(null);
  const [lines, setLines] = useState<AllocLine[]>([blankLine(1)]);
  const gridRef = useRef<DataGridRef>(null);
  const [form, setForm] = useState(() =>
    emptyForm(docType, partyAccountId, partyCode, partyName, defaultCurrencyId)
  );
  const jobStore = useMemo(() => lookupStore('jobs'), []);
  const contactStore = useMemo(() => lookupStore('contacts'), []);
  const departStore = useMemo(() => lookupStore('departments'), []);
  const txnStore = useMemo(() => lookupStore('transaction_types'), []);

  const {
    layoutReady,
    pinned,
    togglePinned,
    applyPinToGrid,
    stateStoringProps,
    saveToolbarOptions,
    resetToolbarOptions,
  } = useErpGridLayout(storageKey, gridRef, true);

  /** Party picker — create/post allowlist. */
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
  /** Cash / contra — view (CoA) allowlist so company banks stay pickable. */
  const cashAccountStore = useMemo(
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
              scope: 'view',
            })
          ).data;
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

  const refreshPartyBalance = useCallback(async (accountId: string | null | undefined) => {
    if (!accountId) {
      setPartyBalance(null);
      return;
    }
    try {
      const res = await apiService.getAccountMovements(String(accountId), { take: 1 });
      const bal = res.summary?.balance;
      setPartyBalance(typeof bal === 'number' ? bal : null);
      setForm((f) => ({
        ...f,
        accAmount: typeof bal === 'number' ? bal : f.accAmount,
      }));
    } catch {
      setPartyBalance(null);
    }
  }, []);

  useEffect(() => {
    setFormView('voucher');
    if (documentId) {
      setEditingId(documentId);
      setMode('form');
    } else {
      setMode(startNew ? 'form' : 'list');
      setEditingId(null);
      if (startNew) {
        setForm(emptyForm(docType, partyAccountId, partyCode, partyName, defaultCurrencyId));
        setLines([blankLine(1)]);
        void refreshPartyBalance(partyAccountId);
      }
    }
    void load();
  }, [
    load,
    docType,
    partyAccountId,
    partyCode,
    partyName,
    startNew,
    refreshPartyBalance,
    documentId,
    defaultCurrencyId,
  ]);

  useEffect(() => {
    void apiService.getCurrencies().then((r) => setCurrencies(r.data || []));
  }, []);

  // Seed blank currency from user default once currencies are known (rates optional).
  useEffect(() => {
    if (!defaultCurrencyId || !currencies.length) return;
    setForm((f) => {
      if (f.currencyId) return f;
      const cur = currencies.find((c) => c.id === defaultCurrencyId);
      if (!cur) return f;
      const rate = cur.exchangeRate != null ? Number(cur.exchangeRate) : null;
      const rate2 = cur.secondaryRate != null ? Number(cur.secondaryRate) : rate;
      return { ...f, currencyId: defaultCurrencyId, currRate: rate, rate2 };
    });
  }, [currencies, defaultCurrencyId]);

  useEffect(() => {
    applyPinToGrid(gridRef.current?.instance());
  }, [pinned, applyPinToGrid, rows, mode]);

  const pinToolbarOptions = useMemo(
    () => pinActionsToolbarOptions(pinned, togglePinned),
    [pinned, togglePinned]
  );

  const openNew = () => {
    setEditingId(null);
    setForm(emptyForm(docType, partyAccountId, partyCode, partyName, defaultCurrencyId));
    setLines([blankLine(1)]);
    void refreshPartyBalance(partyAccountId);
    setMode('form');
  };

  const openEdit = (row: any) => {
    setEditingId(row.id);
    setForm({
      docNo: row.docNo || '',
      refNo: row.refNo || '',
      voucherDate: row.voucherDate || today(),
      partyAccountId: row.partyAccountId || partyAccountId || '',
      partyCode: row.partyCode || partyCode || '',
      partyName: row.partyName || partyName || '',
      partyDisplayName: row.partyDisplayName || row.partyName || '',
      cashAccountId: row.cashAccountId || '',
      cashAccount2Id: row.cashAccount2Id || '',
      currencyId: row.currencyId || '',
      currRate: row.currRate ?? null,
      rate2: row.rate2 ?? null,
      currValue: row.currValue ?? null,
      amount: Number(row.amount) || 0,
      amountFin: row.amountFin ?? null,
      amount2: row.amount2 ?? null,
      amountLc: row.amountLc ?? null,
      accAmount: row.accAmount ?? null,
      dueDate: row.dueDate || '',
      autoNo: row.autoNo !== false,
      job: row.job || '',
      contact: row.contact || '',
      department: row.department || '',
      transactionType: row.transactionType || '',
      note: row.note || '',
      chequeNo: row.chequeNo || '',
      chequeBank: row.chequeBank || '',
      chequeDueDate: row.chequeDueDate || '',
      status: row.status || 'draft',
      postedJournalId: row.postedJournalId || null,
    });
    void (async () => {
      try {
        const full = await apiService.getVoucher(row.id);
        const v = full.data;
        if (v) {
          setForm({
            docNo: v.docNo || '',
            refNo: v.refNo || '',
            voucherDate: v.voucherDate || today(),
            partyAccountId: v.partyAccountId || partyAccountId || '',
            partyCode: v.partyCode || partyCode || '',
            partyName: v.partyName || partyName || '',
            partyDisplayName: v.partyDisplayName || v.partyName || '',
            cashAccountId: v.cashAccountId || '',
            cashAccount2Id: v.cashAccount2Id || '',
            currencyId: v.currencyId || '',
            currRate: v.currRate ?? null,
            rate2: v.rate2 ?? null,
            currValue: v.currValue ?? null,
            amount: Number(v.amount) || 0,
            amountFin: v.amountFin ?? null,
            amount2: v.amount2 ?? null,
            amountLc: v.amountLc ?? null,
            accAmount: v.accAmount ?? null,
            dueDate: v.dueDate || '',
            autoNo: v.autoNo !== false,
            job: v.job || '',
            contact: v.contact || '',
            department: v.department || '',
            transactionType: v.transactionType || '',
            note: v.note || '',
            chequeNo: v.chequeNo || '',
            chequeBank: v.chequeBank || '',
            chequeDueDate: v.chequeDueDate || '',
            status: v.status || 'draft',
            postedJournalId: v.postedJournalId || null,
          });
          void refreshPartyBalance(v.partyAccountId || partyAccountId);
        }
        const ls = (v?.lines || []).map((l: any, i: number) => ({
          lineNo: l.lineNo || i + 1,
          lineType: l.lineType || '',
          lineDate: l.lineDate || today(),
          note: l.note || '',
          docNo: l.docNo || '',
          refNo: l.refNo || '',
          currencyId: l.currencyId || '',
          netAmount: Number(l.netAmount) || 0,
          paidAmount: Number(l.paidAmount) || 0,
        }));
        setLines(ls.length ? ls : [blankLine(1)]);
      } catch {
        setLines([blankLine(1)]);
      }
    })();
    void refreshPartyBalance(row.partyAccountId || partyAccountId);
    setMode('form');
  };

  useEffect(() => {
    if (!documentId) return;
    openEdit({ id: documentId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId]);

  const setField = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
  };

  const applyCurrency = (currencyId: string) => {
    const cur = currencies.find((c) => c.id === currencyId);
    const rate = cur?.exchangeRate != null ? Number(cur.exchangeRate) : null;
    const rate2 = cur?.secondaryRate != null ? Number(cur.secondaryRate) : rate;
    setForm((f) => {
      const amount = Number(f.amount) || 0;
      const r = rate != null && rate > 0 ? rate : f.currRate;
      const r2 = rate2 != null && rate2 > 0 ? rate2 : r;
      const lc = r != null && r > 0 ? Math.round(amount * r * 10000) / 10000 : f.amountLc;
      return {
        ...f,
        currencyId,
        currRate: r,
        rate2: r2,
        currValue: amount || f.currValue,
        amountLc: lc,
      };
    });
  };

  const recomputeLc = (amount: number, currRate: number | null, rate2: number | null) => {
    const r = currRate != null && currRate > 0 ? currRate : rate2 != null && rate2 > 0 ? rate2 : 1;
    return Math.round(amount * r * 10000) / 10000;
  };

  const appendLine = () => {
    let newIndex = 0;
    setLines((prev) => {
      const nextNo = Math.max(0, ...prev.map((l) => l.lineNo)) + 1;
      newIndex = prev.length;
      return [...prev, blankLine(nextNo)];
    });
    return newIndex;
  };

  const linesArrowOpts = useMemo(
    () => ({
      isPosted: Boolean(form.postedJournalId),
      leftmostDataField: 'lineType',
      onAppend: () => appendLine(),
    }),
    [form.postedJournalId]
  );

  /** Save + post to statement in one action (no separate Post button). */
  const save = async () => {
    if (form.postedJournalId) {
      toast.message('Already posted to statement');
      return null;
    }
    const partyId = form.partyAccountId || partyAccountId;
    if (!partyId) {
      toast.error('Select a party account');
      return null;
    }
    setSaving(true);
    setPosting(true);
    try {
      const body = {
        docType,
        partyAccountId: partyId,
        docNo: form.autoNo ? form.docNo || null : form.docNo || null,
        refNo: form.refNo || null,
        voucherDate: form.voucherDate,
        cashAccountId: form.cashAccountId || null,
        cashAccount2Id: form.cashAccount2Id || null,
        currencyId: form.currencyId || null,
        currRate: form.currRate,
        rate2: form.rate2,
        currValue: form.currValue ?? form.amount,
        amount: Number(form.amount) || 0,
        amountFin: form.amountFin,
        amount2: form.amount2,
        amountLc: form.amountLc,
        accAmount: form.accAmount,
        dueDate: form.dueDate || null,
        autoNo: form.autoNo,
        job: form.job || null,
        contact: form.contact || null,
        department: form.department || null,
        transactionType: form.transactionType || null,
        partyDisplayName: form.partyDisplayName || null,
        note: form.note || null,
        chequeNo: form.chequeNo || null,
        chequeBank: form.chequeBank || null,
        chequeDueDate: form.chequeDueDate || form.dueDate || null,
        lines: lines.filter((l) => !isAllocEmpty(l)),
      };
      const res = editingId
        ? await apiService.updateVoucher(editingId, body)
        : await apiService.createVoucher(body);
      setEditingId(res.data.id);
      let saved = res.data;
      setForm((f) => ({
        ...f,
        postedJournalId: saved.postedJournalId || null,
        docNo: saved.docNo || f.docNo,
        status: saved.status || f.status,
        amountLc: saved.amountLc ?? f.amountLc,
        currValue: saved.currValue ?? f.currValue,
        currRate: saved.currRate ?? f.currRate,
        rate2: saved.rate2 ?? f.rate2,
      }));
      if (!saved.postedJournalId) {
        const postedRes = await apiService.postVoucher(saved.id);
        saved = postedRes.data;
        setForm((f) => ({
          ...f,
          postedJournalId: saved.postedJournalId,
          status: saved.status || 'confirmed',
          amountLc: saved.amountLc ?? f.amountLc,
        }));
      }
      toast.success(`${label} saved and posted to statement`);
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
  const posted = Boolean(form.postedJournalId);
  const partySelected = Boolean(form.partyAccountId);

  if (mode === 'form') {
    return (
      <div className="atlas-so-host atlas-voucher-shell">
        <div className="atlas-voucher-tabs">
          <button
            type="button"
            className={cn('atlas-voucher-tab', formView === 'voucher' && 'active')}
            onClick={() => setFormView('voucher')}
          >
            Voucher
          </button>
          <button
            type="button"
            className={cn('atlas-voucher-tab', formView === 'journal' && 'active')}
            onClick={() => setFormView('journal')}
          >
            Journal Entry
          </button>
        </div>

        <div className="atlas-voucher-pane">
          {formView === 'journal' ? (
            <JournalsPage docType="journal_entry" startNew />
          ) : (
        <div className="atlas-so-form atlas-voucher-dense">
          <div className="atlas-so-party-bar flex items-center gap-2 px-2 py-1">
            <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
              {partyLabel}
            </span>
            <div className="atlas-so-party-editor min-w-0 flex-1">
              <SelectBox
                dataSource={accountStore}
                value={form.partyAccountId || null}
                valueExpr="id"
                displayExpr={accountDisplay}
                searchEnabled
                searchTimeout={200}
                showClearButton={!partyAccountId}
                placeholder={partySelected ? ' ' : 'Select account…'}
                stylingMode="outlined"
                height={H}
                onValueChanged={(e) => {
                  const id = e.value || '';
                  if (!id) {
                    setForm((f) => ({
                      ...f,
                      partyAccountId: '',
                      partyCode: '',
                      partyName: '',
                      partyDisplayName: '',
                      accAmount: null,
                    }));
                    setPartyBalance(null);
                    return;
                  }
                  void apiService.getAccount(String(id)).then((r) => {
                    setForm((f) => ({
                      ...f,
                      partyAccountId: r.data.id,
                      partyCode: r.data.code,
                      partyName: r.data.name,
                      partyDisplayName: f.partyDisplayName || r.data.name,
                    }));
                    void refreshPartyBalance(r.data.id);
                  });
                }}
              />
            </div>
            <div className="flex shrink-0 items-baseline gap-1.5 text-[11px]">
              <span className="font-semibold text-brand-ink">{form.partyCode || '—'}</span>
              <span className="max-w-[180px] truncate text-slate-600">
                {form.partyName || form.partyDisplayName || ''}
              </span>
              <span className="tabular-nums text-slate-700">
                Bal{' '}
                <strong>
                  {partyBalance != null
                    ? partyBalance.toLocaleString(undefined, { maximumFractionDigits: 2 })
                    : '—'}
                </strong>
              </span>
            </div>
          </div>

          <div className="atlas-so-header atlas-voucher-header grid grid-cols-[minmax(0,1.2fr)_minmax(240px,0.8fr)] gap-x-3 border-b border-slate-200 px-2 py-1">
            <div className="flex flex-col gap-0">
              {dual(
                field('Type', <TextBox value={label} height={H} stylingMode="outlined" readOnly />),
                <div className="atlas-so-field">
                  <span className="atlas-so-label">Auto No</span>
                  <span className="atlas-so-control flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      className="h-3 w-3 accent-brand-steel"
                      checked={form.autoNo}
                      disabled={posted}
                      onChange={(e) => setField('autoNo', e.target.checked)}
                    />
                    <TextBox
                      value={form.docNo}
                      height={H}
                      stylingMode="outlined"
                      readOnly={form.autoNo && !form.docNo}
                      disabled={posted}
                      className="flex-1"
                      onValueChanged={(e) => setField('docNo', e.value || '')}
                    />
                  </span>
                </div>
              )}
              {dual(
                field(
                  'Ref',
                  <TextBox
                    value={form.refNo}
                    height={H}
                    stylingMode="outlined"
                    disabled={posted}
                    onValueChanged={(e) => setField('refNo', e.value || '')}
                  />
                ),
                field(
                  'Date',
                  <DateBox
                    value={form.voucherDate}
                    height={H}
                    displayFormat={dateFmt}
                    stylingMode="outlined"
                    openOnFieldClick
                    disabled={posted}
                    onValueChanged={(e) => setField('voucherDate', e.value ? todayFrom(e.value) : '')}
                  />
                )
              )}
              {dual(
                field(
                  'Amount',
                  <NumberBox
                    value={form.amount}
                    height={H}
                    width="100%"
                    stylingMode="outlined"
                    format="#,##0.00##"
                    showSpinButtons={false}
                    className="atlas-so-field-full"
                    disabled={posted}
                    onValueChanged={(e) => {
                      const amount = Number(e.value) || 0;
                      setForm((f) => ({
                        ...f,
                        amount,
                        currValue: amount,
                        amountLc: recomputeLc(amount, f.currRate, f.rate2),
                      }));
                    }}
                  />
                ),
                field(
                  'Curr',
                  <SelectBox
                    dataSource={currencies}
                    value={form.currencyId || null}
                    valueExpr="id"
                    displayExpr={(c: Currency) => (c ? c.code : '')}
                    searchEnabled
                    showClearButton
                    height={H}
                    stylingMode="outlined"
                    disabled={posted}
                    onValueChanged={(e) => {
                      if (!e.value) {
                        setField('currencyId', '');
                        return;
                      }
                      applyCurrency(String(e.value));
                    }}
                  />
                )
              )}
              {dual(
                field(
                  'Note',
                  <TextBox
                    value={form.note}
                    height={H}
                    stylingMode="outlined"
                    disabled={posted}
                    onValueChanged={(e) => setField('note', e.value || '')}
                  />
                ),
                field(
                  'Transaction',
                  <SelectBox
                    dataSource={txnStore}
                    value={form.transactionType || null}
                    valueExpr="id"
                    displayExpr="name"
                    searchEnabled
                    searchTimeout={200}
                    acceptCustomValue
                    showClearButton
                    height={H}
                    stylingMode="outlined"
                    disabled={posted}
                    onValueChanged={(e) => setField('transactionType', e.value || '')}
                    onCustomItemCreating={(e) => {
                      const v = String(e.text || '').trim();
                      e.customItem = v ? { id: v, name: v } : null;
                    }}
                  />
                )
              )}
              {dual(
                field(
                  'Job',
                  <SelectBox
                    dataSource={jobStore}
                    value={form.job || null}
                    valueExpr="id"
                    displayExpr="name"
                    searchEnabled
                    searchTimeout={200}
                    acceptCustomValue
                    showClearButton
                    height={H}
                    stylingMode="outlined"
                    disabled={posted}
                    onValueChanged={(e) => setField('job', e.value || '')}
                    onCustomItemCreating={(e) => {
                      const v = String(e.text || '').trim();
                      e.customItem = v ? { id: v, name: v } : null;
                    }}
                  />
                ),
                field(
                  'Contact',
                  <SelectBox
                    dataSource={contactStore}
                    value={form.contact || null}
                    valueExpr="id"
                    displayExpr="name"
                    searchEnabled
                    searchTimeout={200}
                    acceptCustomValue
                    showClearButton
                    height={H}
                    stylingMode="outlined"
                    disabled={posted}
                    onValueChanged={(e) => setField('contact', e.value || '')}
                    onCustomItemCreating={(e) => {
                      const v = String(e.text || '').trim();
                      e.customItem = v ? { id: v, name: v } : null;
                    }}
                  />
                )
              )}
              {dual(
                field(
                  'Depart',
                  <SelectBox
                    dataSource={departStore}
                    value={form.department || null}
                    valueExpr="id"
                    displayExpr="name"
                    searchEnabled
                    searchTimeout={200}
                    acceptCustomValue
                    showClearButton
                    height={H}
                    stylingMode="outlined"
                    disabled={posted}
                    onValueChanged={(e) => setField('department', e.value || '')}
                    onCustomItemCreating={(e) => {
                      const v = String(e.text || '').trim();
                      e.customItem = v ? { id: v, name: v } : null;
                    }}
                  />
                ),
                field(
                  'Acc. Amount',
                  <NumberBox
                    value={form.accAmount ?? undefined}
                    height={H}
                    width="100%"
                    stylingMode="outlined"
                    format="#,##0.00##"
                    showSpinButtons={false}
                    className="atlas-so-field-full"
                    disabled={posted}
                    onValueChanged={(e) => setField('accAmount', e.value ?? null)}
                  />
                )
              )}
              {field(
                'Name',
                <TextBox
                  value={form.partyDisplayName}
                  height={H}
                  stylingMode="outlined"
                  disabled={posted}
                  onValueChanged={(e) => setField('partyDisplayName', e.value || '')}
                />,
                'atlas-so-field-wide'
              )}
              {isCheque
                ? dual(
                    field(
                      'Cheque No',
                      <TextBox
                        value={form.chequeNo}
                        height={H}
                        stylingMode="outlined"
                        disabled={posted}
                        onValueChanged={(e) => setField('chequeNo', e.value || '')}
                      />
                    ),
                    field(
                      'Bank',
                      <TextBox
                        value={form.chequeBank}
                        height={H}
                        stylingMode="outlined"
                        disabled={posted}
                        onValueChanged={(e) => setField('chequeBank', e.value || '')}
                      />
                    )
                  )
                : null}
            </div>

            <div className="atlas-voucher-financial flex flex-col gap-0 rounded border border-slate-200 bg-slate-50/60 px-2 py-1">
              <div className="atlas-so-section-label">{cashSectionLabel}</div>
              {field(
                financialLabel,
                <SelectBox
                  dataSource={cashAccountStore}
                  value={form.cashAccountId || null}
                  valueExpr="id"
                  displayExpr={accountDisplay}
                  searchEnabled
                  searchTimeout={200}
                  showClearButton
                  height={H}
                  stylingMode="outlined"
                  disabled={posted}
                  onValueChanged={(e) => setField('cashAccountId', e.value || '')}
                />
              )}
              {field(
                `${financialLabel} 2`,
                <SelectBox
                  dataSource={cashAccountStore}
                  value={form.cashAccount2Id || null}
                  valueExpr="id"
                  displayExpr={accountDisplay}
                  searchEnabled
                  searchTimeout={200}
                  showClearButton
                  height={H}
                  stylingMode="outlined"
                  disabled={posted}
                  onValueChanged={(e) => setField('cashAccount2Id', e.value || '')}
                />
              )}
              {field(
                'Fin. amt',
                <NumberBox
                  value={form.amountFin ?? undefined}
                  height={H}
                  width="100%"
                  stylingMode="outlined"
                  format="#,##0.00##"
                  showSpinButtons={false}
                  className="atlas-so-field-full"
                  disabled={posted}
                  onValueChanged={(e) => setField('amountFin', e.value ?? null)}
                />
              )}
              {field(
                'Amount 2',
                <NumberBox
                  value={form.amount2 ?? undefined}
                  height={H}
                  width="100%"
                  stylingMode="outlined"
                  format="#,##0.00##"
                  showSpinButtons={false}
                  className="atlas-so-field-full"
                  disabled={posted}
                  onValueChanged={(e) => setField('amount2', e.value ?? null)}
                />
              )}
              {field(
                'Curr. Value',
                <NumberBox
                  value={form.currValue ?? undefined}
                  height={H}
                  width="100%"
                  stylingMode="outlined"
                  format="#,##0.00##"
                  showSpinButtons={false}
                  className="atlas-so-field-full"
                  disabled={posted}
                  onValueChanged={(e) => setField('currValue', e.value ?? null)}
                />
              )}
              {field(
                'Rate 2',
                <NumberBox
                  value={form.rate2 ?? undefined}
                  height={H}
                  width="100%"
                  stylingMode="outlined"
                  showSpinButtons={false}
                  className="atlas-so-field-full"
                  disabled={posted}
                  onValueChanged={(e) => {
                    const rate2 = e.value ?? null;
                    setForm((f) => ({
                      ...f,
                      rate2,
                      currRate: f.currRate != null && f.currRate > 0 ? f.currRate : rate2,
                      amountLc: recomputeLc(
                        Number(f.amount) || 0,
                        f.currRate != null && f.currRate > 0 ? f.currRate : rate2,
                        rate2
                      ),
                    }));
                  }}
                />
              )}
              {field(
                'IN LC',
                <NumberBox
                  value={form.amountLc ?? undefined}
                  height={H}
                  width="100%"
                  stylingMode="outlined"
                  format="#,##0.00##"
                  showSpinButtons={false}
                  className="atlas-so-field-full"
                  disabled={posted}
                  onValueChanged={(e) => setField('amountLc', e.value ?? null)}
                />
              )}
              {field(
                'Due',
                <DateBox
                  value={form.dueDate || form.chequeDueDate || null}
                  height={H}
                  displayFormat={dateFmt}
                  stylingMode="outlined"
                  openOnFieldClick
                  showClearButton
                  disabled={posted}
                  onValueChanged={(e) => {
                    const d = e.value ? todayFrom(e.value) : '';
                    setForm((f) => ({
                      ...f,
                      dueDate: d,
                      chequeDueDate: isCheque ? d : f.chequeDueDate,
                    }));
                  }}
                />
              )}
              {field(
                'Rate',
                <NumberBox
                  value={form.currRate ?? undefined}
                  height={H}
                  width="100%"
                  stylingMode="outlined"
                  showSpinButtons={false}
                  className="atlas-so-field-full"
                  disabled={posted}
                  onValueChanged={(e) => {
                    const currRate = e.value ?? null;
                    setForm((f) => ({
                      ...f,
                      currRate,
                      rate2: f.rate2 != null && f.rate2 > 0 ? f.rate2 : currRate,
                      amountLc: recomputeLc(Number(f.amount) || 0, currRate, f.rate2),
                    }));
                  }}
                />
              )}
            </div>
          </div>

          <div className="atlas-so-body">
            <DataGrid
              dataSource={lines}
              keyExpr="lineNo"
              height="100%"
              width="100%"
              showBorders
              columnAutoWidth={false}
              repaintChangesOnly
              onEditorPreparing={(e) => {
                prepareLinesFilterEditors(e);
                attachLinesArrowOnEditorPreparing(e, linesArrowOpts);
              }}
              onKeyDown={(e) => handleLinesArrowKey(e, linesArrowOpts)}
              onRowRemoving={(e) => {
                e.cancel = lineDeleteCancelFlag(isAllocEmpty(e.data as AllocLine), 'this allocation');
              }}
              onRowRemoved={(e) => {
                const id = (e.data as AllocLine).lineNo;
                setLines((prev) => {
                  const next = prev.filter((l) => l.lineNo !== id);
                  return next.length ? next : [blankLine(1)];
                });
              }}
            >
              <AtlasSoLinesFilter />
              <Editing
                mode="cell"
                allowUpdating={!posted}
                allowAdding={false}
                allowDeleting={!posted}
                useIcons
                confirmDelete={false}
                selectTextOnEditStart={false}
              />
              <Column
                dataField="lineType"
                caption="Type"
                width={90}
                headerCellRender={() =>
                  atlasSoAddLineHeader('Type', () => void appendLine(), {
                    disabled: posted,
                    title: 'Add allocation',
                  })
                }
              />
              <Column dataField="lineDate" caption="Date" width={100} />
              <Column dataField="note" caption="Note" minWidth={140} />
              <Column dataField="docNo" caption="No" width={100} />
              <Column dataField="refNo" caption="Ref" width={100} />
              <Column dataField="currencyId" caption="Currency" width={100}>
                <Lookup dataSource={currencies} valueExpr="id" displayExpr="code" allowClearing />
              </Column>
              <Column
                dataField="netAmount"
                caption="Net"
                dataType="number"
                width={90}
                format="#,##0.00##"
              />
              <Column
                dataField="paidAmount"
                caption="P.Amount"
                dataType="number"
                width={90}
                format="#,##0.00##"
              />
            </DataGrid>
          </div>

          <div className="atlas-so-footer atlas-so-footer-dense">
            <div className="atlas-so-footer-note">
              <label className="atlas-so-footer-note-field">
                <span className="atlas-so-footer-note-label">Note:</span>
                <TextArea
                  value={form.note}
                  height={36}
                  minHeight={36}
                  stylingMode="outlined"
                  autoResizeEnabled={false}
                  disabled={posted}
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
                {posted ? 'Posted' : form.status || 'draft'}
              </span>
              <span className="atlas-so-footer-doc text-[12px] font-semibold text-brand-ink">{label}</span>
              {form.partyCode ? (
                <span className="max-w-[140px] truncate text-[11px] text-slate-600">{form.partyCode}</span>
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
                {(() => {
                  const isNew = !editingId;
                  const canSave =
                    !posted && (isNew ? canCreate : canEdit) && canPost;
                  if (!canSave && !posted) return null;
                  return (
                    <button
                      type="button"
                      disabled={saving || posting || posted || !canSave}
                      onClick={() => void save()}
                      className="rounded bg-brand-ink px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-steel disabled:opacity-50"
                      title="Save and post to account statement"
                    >
                      {saving || posting ? 'Saving…' : posted ? 'Posted' : 'Save'}
                    </button>
                  );
                })()}
              </div>
              <div className="atlas-so-totals atlas-so-totals-table">
                <span className="k">IN LC</span>
                <span className="tabular-nums v">
                  {(Number(form.amountLc) || 0).toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </span>
                <span className="k net">Amount</span>
                <span className="tabular-nums v net">{(Number(form.amount) || 0).toFixed(3)}</span>
              </div>
            </div>
          </div>
        </div>
          )}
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
            <Column dataField="docNo" caption="No" width={120} />
            <Column dataField="voucherDate" caption="Date" dataType="date" width={100} />
            <Column dataField="partyCode" caption="Account" width={110} />
            <Column dataField="partyName" caption="Name" />
            <Column dataField="amount" caption="Amount" dataType="number" format="#,##0.00" width={110} />
            <Column dataField="amountLc" caption="IN LC" dataType="number" format="#,##0.00" width={110} />
            <Column dataField="status" caption="Status" width={90} />
            <Column dataField="currencyCode" caption="Curr" width={70} />
            <Column dataField="cashAccountCode" caption="Cash" width={100} />
            {isCheque ? <Column dataField="chequeNo" caption="Cheque" width={100} /> : null}
            <Column dataField="note" caption="Note" />
            <Column type="buttons" width={88} fixed={pinned} fixedPosition="right" caption="Actions">
              <GridButton icon="edit" hint="Edit" onClick={(e) => openEdit(e.row?.data)} />
              {canDelete ? (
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
