import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DataGrid, {
  Column,
  ColumnChooser,
  ColumnChooserSearch,
  ColumnChooserSelection,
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
  glLineDisplayValue,
  handleLinesArrowKey,
  lineDeleteCancelFlag,
  prepareLinesFilterEditors,
} from '../../lib/atlasSoForm';
import {
  ErpGridChrome,
  erpGridProps,
  onErpGridExporting,
  pinActionsToolbarOptions,
  useErpGridLayout,
} from '../../lib/erpDataGrid';
import { ErpPageSearchBar, useErpGridPageSearch } from '../../lib/erpGridPageSearch';
import { JournalsPage } from '../journals/JournalsPage';
import { masterSelectInitialized } from '../../lib/masterLookups';
import { cn } from '../../lib/utils';
import { useAuth } from '../../contexts/AuthContext';
import { useUserPreferences } from '../../contexts/UserPreferencesContext';
import type { ReactNode } from 'react';

const H = 22;
const PREF_PAYMENT_COLUMNS = 'payment_line_columns';

/** Payment debit-line columns (chooser + `payment_line_columns` pref). */
const DEFAULT_PAYMENT_COL_VISIBLE: Record<string, boolean> = {
  accountId: true,
  accountName: false,
  note: true,
  refNo: false,
  currencyId: true,
  currRate: true,
  debit: true,
  amountLc: true,
};

function readPaymentColumnVisibility(grid: {
  columnOption: (field: string, opt: string) => unknown;
}): Record<string, boolean> {
  const next = { ...DEFAULT_PAYMENT_COL_VISIBLE };
  for (const key of Object.keys(DEFAULT_PAYMENT_COL_VISIBLE)) {
    try {
      const vis = grid.columnOption(key, 'visible');
      if (typeof vis === 'boolean') next[key] = vis;
    } catch {
      /* skip */
    }
  }
  return next;
}

function dual(a: ReactNode, b?: ReactNode) {
  return (
    <div className="atlas-so-dual">
      {a}
      {b || <span />}
    </div>
  );
}

function ratesFromCurrency(cur: Currency | undefined, fallbackRate: number | null) {
  const currRate =
    cur?.exchangeRate != null && Number(cur.exchangeRate) > 0
      ? Number(cur.exchangeRate)
      : fallbackRate != null && fallbackRate > 0
        ? fallbackRate
        : null;
  const rate2 =
    cur?.secondaryRate != null && Number(cur.secondaryRate) > 0
      ? Number(cur.secondaryRate)
      : currRate;
  return { currRate, rate2 };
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

/** Receipt-family: party is Credit Account; Payment-family (legacy single): party is Debit Account. */
function partyIsCredit(docType: VoucherDocType) {
  return docType === 'receipt' || docType === 'receipt_cheque' || docType === 'credit_note';
}

/** Payment / Pay Check use multi-debit grid (header = paying credit account). */
function isMultiPaymentDoc(docType: VoucherDocType) {
  return docType === 'payment' || docType === 'payment_cheque';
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

/** Multi-payment debit row (account + amount). */
type DebitLine = {
  lineNo: number;
  accountId: string;
  accountCode: string;
  accountName: string;
  currencyId: string;
  currencyCode: string;
  currRate: number | null;
  note: string;
  refNo: string;
  debit: number;
  amountLc: number;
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

function blankDebitLine(n: number, defaults?: Partial<DebitLine>): DebitLine {
  return {
    lineNo: n,
    accountId: defaults?.accountId ?? '',
    accountCode: defaults?.accountCode ?? '',
    accountName: defaults?.accountName ?? '',
    currencyId: defaults?.currencyId ?? '',
    currencyCode: defaults?.currencyCode ?? '',
    currRate: defaults?.currRate ?? null,
    note: defaults?.note ?? '',
    refNo: defaults?.refNo ?? '',
    debit: defaults?.debit ?? 0,
    amountLc: defaults?.amountLc ?? 0,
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

function isDebitLineEmpty(row: DebitLine) {
  return (
    !String(row.accountId || '').trim() &&
    !String(row.accountCode || '').trim() &&
    !String(row.note || '').trim() &&
    !String(row.refNo || '').trim() &&
    !(Number(row.debit) || 0)
  );
}

function carryDebitFromPrev(prev: DebitLine | undefined, headerRate: number | null): Partial<DebitLine> {
  if (!prev) return { currRate: headerRate };
  return {
    currencyId: prev.currencyId || '',
    currencyCode: prev.currencyCode || '',
    currRate: prev.currRate ?? headerRate,
    note: prev.note || '',
    refNo: prev.refNo || '',
  };
}

function recomputeDebitLc(debit: number, rate: number | null) {
  const r = rate != null && rate > 0 ? rate : 1;
  return Math.round(debit * r * 10000) / 10000;
}

function emptyForm(
  docType: VoucherDocType,
  partyAccountId: string | null | undefined,
  partyCode: string | null | undefined,
  partyName: string | null | undefined,
  currencyId: string | null | undefined = ''
) {
  const multi = isMultiPaymentDoc(docType);
  return {
    docNo: '',
    refNo: '',
    voucherDate: today(),
    // Multi-payment: sticky active account seeds the *paying* (credit) account.
    partyAccountId: multi ? '' : partyAccountId || '',
    partyCode: multi ? '' : partyCode || '',
    partyName: multi ? '' : partyName || '',
    partyDisplayName: multi ? '' : partyName || '',
    cashAccountId: multi ? partyAccountId || '' : '',
    cashAccountCode: multi ? partyCode || '' : '',
    cashAccountName: multi ? partyName || '' : '',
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
    sourceOrderId: '' as string,
    sourceId: null as string | null,
  };
}

export function VouchersPage({
  docType,
  partyAccountId = null,
  partyCode = null,
  partyName = null,
  startNew = false,
  documentId = null,
  sourceOrderId = null,
}: {
  docType: VoucherDocType;
  partyAccountId?: string | null;
  partyCode?: string | null;
  partyName?: string | null;
  /** Open on blank New form (sidebar document ops). */
  startNew?: boolean;
  /** Open this document in form mode (Journals list → Details). */
  documentId?: string | null;
  /** Link receipt/payment to a Sales Order hub */
  sourceOrderId?: string | null;
}) {
  const { hasAnyPermission } = useAuth();
  const { prefs } = useUserPreferences();
  const dateFmt = prefs.date_display_format;
  const defaultCurrencyId = prefs.default_currency_id || '';
  const defaultPayingAccountId = prefs.default_paying_account_id || '';
  const canCreate = hasAnyPermission(['vouchers:create'] as any);
  const canEdit = hasAnyPermission(['vouchers:edit'] as any);
  const canDelete = hasAnyPermission(['vouchers:delete'] as any);
  const canPost = hasAnyPermission(['vouchers:post'] as any);
  const label = LABELS[docType] || docType;
  const isCheque = docType.includes('cheque');
  const multiPayment = isMultiPaymentDoc(docType);
  const partyCredit = partyIsCredit(docType);
  const partyLabel = multiPayment
    ? 'Paying Account'
    : partyCredit
      ? 'Credit Account'
      : 'Debit Account';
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
  const [debitLines, setDebitLines] = useState<DebitLine[]>([blankDebitLine(1)]);
  const [colsReady, setColsReady] = useState(!isMultiPaymentDoc(docType));
  const gridRef = useRef<DataGridRef>(null);
  const linesGridRef = useRef<DataGridRef>(null);
  const debitLinesRef = useRef<DebitLine[]>([blankDebitLine(1)]);
  const accountCacheRef = useRef<Map<string, Account>>(new Map());
  const currenciesRef = useRef<Currency[]>([]);
  const colVisibleRef = useRef<Record<string, boolean>>({ ...DEFAULT_PAYMENT_COL_VISIBLE });
  const colSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [form, setForm] = useState(() =>
    emptyForm(docType, partyAccountId, partyCode, partyName, defaultCurrencyId)
  );
  const formRef = useRef(form);
  formRef.current = form;
  debitLinesRef.current = debitLines;
  currenciesRef.current = currencies;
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
  const pageSearch = useErpGridPageSearch(gridRef);
  const listSearchPlaceholder = `Search ${label}…`;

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
        const next = emptyForm(docType, partyAccountId, partyCode, partyName, defaultCurrencyId);
        if (sourceOrderId) next.sourceOrderId = sourceOrderId;
        setForm(next);
        setLines([blankLine(1)]);
        const starter = [
          blankDebitLine(1, {
            currencyId: next.currencyId || '',
            currRate: next.currRate,
          }),
        ];
        setDebitLines(starter);
        debitLinesRef.current = starter;
        if (!multiPayment) void refreshPartyBalance(partyAccountId);
        // Multi-payment Acc Info binds to first debit once lines are entered.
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
    sourceOrderId,
  ]);

  useEffect(() => {
    void apiService.getCurrencies().then((r) => setCurrencies(r.data || []));
  }, []);

  const loadColumnPrefs = useCallback(async () => {
    if (!multiPayment) {
      setColsReady(true);
      return;
    }
    try {
      const res = await apiService.getUserPreference(PREF_PAYMENT_COLUMNS);
      const raw = res.data?.value as
        | { visible?: Record<string, boolean> }
        | Record<string, boolean>
        | null;
      const visible =
        raw && typeof raw === 'object' && (raw as { visible?: unknown }).visible
          ? (raw as { visible: Record<string, boolean> }).visible
          : raw && typeof raw === 'object'
            ? (raw as Record<string, boolean>)
            : null;
      if (visible && typeof visible === 'object') {
        colVisibleRef.current = { ...DEFAULT_PAYMENT_COL_VISIBLE, ...visible };
      } else {
        colVisibleRef.current = { ...DEFAULT_PAYMENT_COL_VISIBLE };
      }
    } catch {
      colVisibleRef.current = { ...DEFAULT_PAYMENT_COL_VISIBLE };
    } finally {
      setColsReady(true);
    }
  }, [multiPayment]);

  const persistColumnPrefs = useCallback((next: Record<string, boolean>) => {
    colVisibleRef.current = next;
    if (colSaveTimer.current) clearTimeout(colSaveTimer.current);
    colSaveTimer.current = setTimeout(() => {
      void apiService
        .setUserPreference(PREF_PAYMENT_COLUMNS, { visible: { ...colVisibleRef.current } })
        .catch(() => {});
    }, 300);
  }, []);

  useEffect(() => {
    void loadColumnPrefs();
    return () => {
      if (colSaveTimer.current) clearTimeout(colSaveTimer.current);
    };
  }, [loadColumnPrefs]);

  const colOn = (key: string) => colVisibleRef.current[key] !== false;

  const onLinesOptionChanged = (e: any) => {
    if (typeof e?.fullName === 'string' && e.fullName.includes('visible') && e.name === 'columns') {
      const grid = linesGridRef.current?.instance();
      if (!grid) return;
      persistColumnPrefs(readPaymentColumnVisibility(grid));
    }
  };

  const currencyFieldsFromAccount = useCallback(
    (account: Account | undefined | null) => {
      if (!account) return null;
      const preferredId = defaultCurrencyId || '';
      const curId = account.currencyId || preferredId || '';
      const list = currenciesRef.current;
      const cur =
        list.find((c) => c.id === curId) ||
        list.find((c) => c.code === account.currencyCode) ||
        null;
      const rates = ratesFromCurrency(cur || undefined, formRef.current.currRate);
      return {
        currencyId: cur?.id || curId || formRef.current.currencyId || '',
        currencyCode: cur?.code || account.currencyCode || '',
        currRate: rates.currRate,
        rate2: rates.rate2,
      };
    },
    [defaultCurrencyId]
  );

  /** Acc Info / Bal / Acc. Amount track the first debit line (not the paying account). */
  const syncAccInfoFromFirstDebit = useCallback(
    (rows?: DebitLine[]) => {
      const list = rows || debitLinesRef.current;
      const first = list.find((l) => l.accountId || l.accountCode);
      if (!first?.accountId) {
        setPartyBalance(null);
        setForm((f) => ({ ...f, accAmount: null }));
        return;
      }
      void refreshPartyBalance(first.accountId);
    },
    [refreshPartyBalance]
  );

  const applyPayingAccount = useCallback(
    (account: Account) => {
      const money = currencyFieldsFromAccount(account);
      setForm((f) => ({
        ...f,
        cashAccountId: account.id,
        cashAccountCode: account.code || '',
        cashAccountName: account.name || '',
        ...(money
          ? {
              currencyId: money.currencyId || f.currencyId,
              currRate: money.currRate ?? f.currRate,
              rate2: money.rate2 ?? f.rate2,
            }
          : {}),
      }));
      if (money?.currRate != null) {
        setDebitLines((prev) => {
          const next = prev.map((l) => {
            if (l.accountId) return l;
            const rate = money.currRate;
            return {
              ...l,
              currencyId: l.currencyId || money.currencyId,
              currencyCode: l.currencyCode || money.currencyCode,
              currRate: l.currRate != null && l.currRate > 0 ? l.currRate : rate,
              amountLc: recomputeDebitLc(
                Number(l.debit) || 0,
                l.currRate != null && l.currRate > 0 ? l.currRate : rate
              ),
            };
          });
          debitLinesRef.current = next;
          return next;
        });
      }
      // Acc Info stays on first debit — do not bind Bal to paying cash.
    },
    [currencyFieldsFromAccount]
  );

  /** Sticky CoA wins; else Settings default paying account. */
  const seedPayingAccount = useCallback(async () => {
    if (!multiPayment) return;
    if (partyAccountId) {
      // emptyForm already seeded sticky into cash*; fill rates/name if needed.
      try {
        const r = await apiService.getAccount(String(partyAccountId));
        if (r.data?.id) applyPayingAccount(r.data);
      } catch {
        /* keep sticky codes */
      }
      return;
    }
    // Prefer in-memory prefs; fall back to API (Settings may have saved in another tab).
    let payingId = defaultPayingAccountId || '';
    if (!payingId) {
      try {
        const pref = await apiService.getUserPreference('default_paying_account_id');
        const v = pref.data?.value;
        payingId = v != null && v !== '' ? String(v) : '';
      } catch {
        payingId = '';
      }
    }
    if (!payingId) return;
    // Skip only when a different paying account is already chosen (user override).
    if (
      formRef.current.cashAccountId &&
      formRef.current.cashAccountId !== payingId &&
      formRef.current.cashAccountCode
    ) {
      return;
    }
    try {
      const r = await apiService.getAccount(String(payingId));
      if (r.data?.id) applyPayingAccount(r.data);
    } catch {
      /* ignore */
    }
  }, [multiPayment, partyAccountId, defaultPayingAccountId, applyPayingAccount]);

  useEffect(() => {
    if (!multiPayment || mode !== 'form' || editingId) return;
    void seedPayingAccount();
  }, [multiPayment, mode, editingId, seedPayingAccount]);

  // Seed currency + rates once currencies are known (also fill rates when id already set).
  useEffect(() => {
    if (!currencies.length) return;
    let seededRate: number | null = null;
    let seededCurrencyId = '';
    let seededCode = '';
    setForm((f) => {
      const id = f.currencyId || defaultCurrencyId;
      if (!id) return f;
      const cur = currencies.find((c) => c.id === id);
      if (!cur) return f;
      const rate = cur.exchangeRate != null ? Number(cur.exchangeRate) : null;
      const rate2 = cur.secondaryRate != null ? Number(cur.secondaryRate) : rate;
      if (f.currencyId === id && f.currRate != null && f.rate2 != null) return f;
      seededRate = f.currRate != null && f.currRate > 0 ? f.currRate : rate;
      seededCurrencyId = id;
      seededCode = cur.code || '';
      return {
        ...f,
        currencyId: id,
        currRate: seededRate,
        rate2: f.rate2 != null && f.rate2 > 0 ? f.rate2 : rate2,
      };
    });
    if (multiPayment && seededRate != null) {
      setDebitLines((prev) => {
        const next = prev.map((l) => {
          if (l.currRate != null && l.currRate > 0 && l.currencyId) return l;
          const rate = l.currRate != null && l.currRate > 0 ? l.currRate : seededRate;
          return {
            ...l,
            currencyId: l.currencyId || seededCurrencyId,
            currencyCode: l.currencyCode || seededCode,
            currRate: rate,
            amountLc: recomputeDebitLc(Number(l.debit) || 0, rate),
          };
        });
        debitLinesRef.current = next;
        return next;
      });
    }
  }, [currencies, defaultCurrencyId, multiPayment]);

  useEffect(() => {
    applyPinToGrid(gridRef.current?.instance());
  }, [pinned, applyPinToGrid, rows, mode]);

  const pinToolbarOptions = useMemo(
    () => pinActionsToolbarOptions(pinned, togglePinned),
    [pinned, togglePinned]
  );

  const openNew = () => {
    setEditingId(null);
    const next = emptyForm(docType, partyAccountId, partyCode, partyName, defaultCurrencyId);
    setForm(next);
    setLines([blankLine(1)]);
    const starter = [
      blankDebitLine(1, {
        currencyId: next.currencyId || '',
        currRate: next.currRate,
      }),
    ];
    setDebitLines(starter);
    debitLinesRef.current = starter;
    if (multiPayment) {
      setPartyBalance(null);
      setForm((f) => ({ ...f, accAmount: null }));
    } else {
      void refreshPartyBalance(partyAccountId);
    }
    setMode('form');
    void seedPayingAccount();
  };

  const mapVoucherToForm = (v: any) => ({
    docNo: v.docNo || '',
    refNo: v.refNo || '',
    voucherDate: v.voucherDate || today(),
    partyAccountId: v.partyAccountId || partyAccountId || '',
    partyCode: v.partyCode || partyCode || '',
    partyName: v.partyName || partyName || '',
    partyDisplayName: v.partyDisplayName || v.partyName || '',
    cashAccountId: v.cashAccountId || (multiPayment ? partyAccountId || '' : ''),
    cashAccountCode: v.cashAccountCode || (multiPayment ? partyCode || '' : ''),
    cashAccountName: v.cashAccountName || (multiPayment ? partyName || '' : ''),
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
    sourceOrderId: v.sourceOrderId || sourceOrderId || '',
    sourceId: v.sourceId || null,
  });

  const openEdit = (row: any) => {
    setEditingId(row.id);
    setForm(mapVoucherToForm(row));
    void (async () => {
      try {
        const full = await apiService.getVoucher(row.id);
        const v = full.data;
        if (v) {
          const mapped = mapVoucherToForm(v);
          setForm(mapped);
          if (!multiPayment) {
            void refreshPartyBalance(v.partyAccountId || partyAccountId);
          }
          if (multiPayment && mapped.cashAccountId && !mapped.cashAccountName) {
            void apiService.getAccount(String(mapped.cashAccountId)).then((r) => {
              if (!r.data?.id) return;
              setForm((f) => ({
                ...f,
                cashAccountCode: r.data.code || f.cashAccountCode,
                cashAccountName: r.data.name || f.cashAccountName,
              }));
            });
          }
        }
        const rawLines = v?.lines || [];
        if (multiPayment) {
          const headerAmt = Number(v?.amount ?? row.amount) || 0;
          const headerLc = Number(v?.amountLc ?? row.amountLc) || 0;
          const hasDebitAccts = rawLines.some((l: any) => l.accountId || l.accountCode);
          const lineAmt = (l: any) =>
            Number(l.paidAmount) || Number(l.netAmount) || Number(l.debit) || 0;
          const linesHaveAmt = rawLines.some((l: any) => lineAmt(l) > 0);
          if (hasDebitAccts && (linesHaveAmt || headerAmt <= 0)) {
            const dls: DebitLine[] = rawLines.map((l: any, i: number) => {
              const debit = lineAmt(l) || (rawLines.length === 1 ? headerAmt : 0);
              return {
                lineNo: l.lineNo || i + 1,
                accountId: l.accountId || '',
                accountCode: l.accountCode || '',
                accountName: l.accountName || '',
                currencyId: l.currencyId || v?.currencyId || '',
                currencyCode: l.currencyCode || '',
                currRate: l.currRate ?? v?.currRate ?? null,
                note: l.note || '',
                refNo: l.refNo || '',
                debit,
                amountLc:
                  l.amountLc != null
                    ? Number(l.amountLc)
                    : recomputeDebitLc(debit, l.currRate ?? v?.currRate ?? null),
              };
            });
            const next = dls.length ? dls : [blankDebitLine(1)];
            setDebitLines(next);
            debitLinesRef.current = next;
            syncDebitTotals(next);
            syncAccInfoFromFirstDebit(next);
          } else {
            // Legacy / Minerva header-only: party was the single debit — seed from header amount.
            const seed: DebitLine[] = [
              blankDebitLine(1, {
                accountId: v?.partyAccountId || row.partyAccountId || '',
                accountCode: v?.partyCode || row.partyCode || '',
                accountName: v?.partyName || row.partyName || '',
                currencyId: v?.currencyId || row.currencyId || '',
                currencyCode: v?.currencyCode || '',
                currRate: v?.currRate ?? row.currRate ?? null,
                debit: headerAmt,
                amountLc:
                  headerLc ||
                  recomputeDebitLc(headerAmt, v?.currRate ?? row.currRate ?? null),
              }),
            ];
            setDebitLines(seed);
            debitLinesRef.current = seed;
            syncDebitTotals(seed);
            syncAccInfoFromFirstDebit(seed);
          }
          setLines([blankLine(1)]);
        } else {
          const ls = rawLines.map((l: any, i: number) => ({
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
        }
      } catch {
        setLines([blankLine(1)]);
        const fallback = [blankDebitLine(1)];
        setDebitLines(fallback);
        debitLinesRef.current = fallback;
      }
    })();
    if (!multiPayment) {
      void refreshPartyBalance(row.partyAccountId || partyAccountId);
    }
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
    if (multiPayment) {
      setDebitLines((prev) => {
        const next = prev.map((l) => {
          const lineRate = rate != null && rate > 0 ? rate : l.currRate;
          return {
            ...l,
            currencyId: currencyId || l.currencyId,
            currencyCode: cur?.code || l.currencyCode,
            currRate: lineRate,
            amountLc: recomputeDebitLc(Number(l.debit) || 0, lineRate),
          };
        });
        debitLinesRef.current = next;
        syncDebitTotals(next);
        return next;
      });
    }
  };

  const recomputeLc = (amount: number, currRate: number | null, rate2: number | null) => {
    const r = currRate != null && currRate > 0 ? currRate : rate2 != null && rate2 > 0 ? rate2 : 1;
    return Math.round(amount * r * 10000) / 10000;
  };

  const syncDebitTotals = useCallback((rows: DebitLine[]) => {
    const sum = rows.reduce((s, l) => s + (Number(l.debit) || 0), 0);
    const sumLc = rows.reduce((s, l) => s + (Number(l.amountLc) || 0), 0);
    setForm((f) => ({
      ...f,
      amount: Math.round(sum * 10000) / 10000,
      currValue: Math.round(sum * 10000) / 10000,
      amountLc: Math.round(sumLc * 10000) / 10000,
      amountFin: Math.round(sum * 10000) / 10000,
    }));
  }, []);

  const appendLine = () => {
    let newIndex = 0;
    setLines((prev) => {
      const nextNo = Math.max(0, ...prev.map((l) => l.lineNo)) + 1;
      newIndex = prev.length;
      return [...prev, blankLine(nextNo)];
    });
    return newIndex;
  };

  const appendDebitLine = () => {
    const cur = debitLinesRef.current;
    const prev = cur[cur.length - 1];
    const nextNo = Math.max(0, ...cur.map((l) => l.lineNo)) + 1;
    const carried = carryDebitFromPrev(prev, formRef.current.currRate);
    const row = blankDebitLine(nextNo, {
      ...carried,
      currencyId: carried.currencyId || formRef.current.currencyId || '',
    });
    const next = [...cur, row];
    debitLinesRef.current = next;
    setDebitLines(next);
    return cur.length;
  };

  const deleteFocusedDebitLine = useCallback(() => {
    if (formRef.current.postedJournalId) return;
    const grid = linesGridRef.current?.instance?.();
    let target: DebitLine | undefined;
    try {
      const focused = grid?.option?.('focusedRowKey');
      const keys = grid?.getSelectedRowKeys?.() || [];
      const key = focused ?? keys[0];
      if (key != null) target = debitLinesRef.current.find((l) => l.lineNo === key);
      if (!target) {
        const rowIdx =
          (grid as any)?.getController?.('keyboardNavigation')?.getVisibleRowIndex?.() ??
          (grid as any)?.option?.('focusedRowIndex');
        if (typeof rowIdx === 'number' && rowIdx >= 0) {
          target = grid?.getVisibleRows?.()?.[rowIdx]?.data as DebitLine | undefined;
        }
      }
    } catch {
      /* ignore */
    }
    if (!target) return;
    if (isDebitLineEmpty(target) && debitLinesRef.current.length <= 1) {
      toast.message('Nothing to delete');
      return;
    }
    try {
      grid?.closeEditCell?.();
    } catch {
      /* ignore */
    }
    setDebitLines((prev) => {
      const next = prev.filter((l) => l.lineNo !== target!.lineNo);
      const out = next.length
        ? next
        : [blankDebitLine(1, { currencyId: formRef.current.currencyId, currRate: formRef.current.currRate })];
      debitLinesRef.current = out;
      syncDebitTotals(out);
      syncAccInfoFromFirstDebit(out);
      return out;
    });
  }, [syncDebitTotals, syncAccInfoFromFirstDebit]);

  const applyAccountToDebitLine = useCallback(
    (rowData: Record<string, unknown>, accountValue: unknown) => {
      const id =
        typeof accountValue === 'object' && accountValue
          ? String((accountValue as Account).id || '')
          : String(accountValue || '').trim();
      const lineNo = Number(rowData.lineNo) || 0;
      rowData.accountId = id;
      if (!id) {
        rowData.accountCode = '';
        rowData.accountName = '';
        if (lineNo) {
          setDebitLines((prev) => {
            const next = prev.map((l) =>
              l.lineNo === lineNo ? { ...l, accountId: '', accountCode: '', accountName: '' } : l
            );
            debitLinesRef.current = next;
            syncAccInfoFromFirstDebit(next);
            return next;
          });
        }
        return;
      }
      const fromObj =
        accountValue && typeof accountValue === 'object' ? (accountValue as Account) : undefined;
      const cached = accountCacheRef.current.get(id) || fromObj;
      if (cached?.code) {
        rowData.accountCode = cached.code || '';
        rowData.accountName = cached.name || '';
        if (cached.id) accountCacheRef.current.set(String(cached.id), cached);
      }
      const money = currencyFieldsFromAccount(cached);
      if (money) {
        rowData.currencyId = money.currencyId;
        rowData.currencyCode = money.currencyCode;
        rowData.currRate = money.currRate;
        rowData.amountLc = recomputeDebitLc(Number(rowData.debit) || 0, money.currRate);
      }
      const patch: Partial<DebitLine> = {
        accountId: id,
        accountCode: String(rowData.accountCode || ''),
        accountName: String(rowData.accountName || ''),
        ...(money
          ? {
              currencyId: money.currencyId,
              currencyCode: money.currencyCode,
              currRate: money.currRate,
              amountLc: recomputeDebitLc(Number(rowData.debit) || 0, money.currRate),
            }
          : {}),
      };
      if (lineNo) {
        setDebitLines((prev) => {
          const next = prev.map((l) => (l.lineNo === lineNo ? { ...l, ...patch } : l));
          debitLinesRef.current = next;
          syncDebitTotals(next);
          syncAccInfoFromFirstDebit(next);
          return next;
        });
      }
      const needsFetch = !cached?.code || (cached && !cached.currencyId && !cached.currencyCode);
      if (!needsFetch && cached?.code) {
        syncAccInfoFromFirstDebit();
        return;
      }
      void apiService.getAccount(id).then((r) => {
        const a = r.data as Account;
        if (!a?.id) return;
        accountCacheRef.current.set(String(a.id), a);
        const filled = currencyFieldsFromAccount(a);
        setDebitLines((prev) => {
          const next = prev.map((l) => {
            if (!(l.accountId === id || (lineNo && l.lineNo === lineNo))) return l;
            const rate = filled?.currRate ?? l.currRate;
            return {
              ...l,
              accountId: a.id,
              accountCode: a.code || '',
              accountName: a.name || '',
              currencyId: filled?.currencyId || l.currencyId,
              currencyCode: filled?.currencyCode || l.currencyCode,
              currRate: rate,
              amountLc: recomputeDebitLc(Number(l.debit) || 0, rate),
            };
          });
          debitLinesRef.current = next;
          syncDebitTotals(next);
          syncAccInfoFromFirstDebit(next);
          return next;
        });
      });
    },
    [currencyFieldsFromAccount, syncDebitTotals, syncAccInfoFromFirstDebit]
  );

  const accountDisplay = useCallback(
    (a: Account | null | undefined) => (a ? `${a.code} — ${a.name}` : ''),
    []
  );

  const posted = Boolean(form.postedJournalId);
  /** source_id kept for Minerva trace; imported vouchers are locally editable. */
  const editorsLocked = !(editingId ? canEdit : canCreate);

  const linesArrowOpts = useMemo(
    () => ({
      isPosted: editorsLocked,
      leftmostDataField: multiPayment ? 'accountId' : 'lineType',
      lookupDataFields: multiPayment
        ? ['accountId', 'currencyId', 'job', 'department', 'contact']
        : ['lineType', 'accountId', 'currencyId'],
      onAppend: () => (multiPayment ? appendDebitLine() : appendLine()),
    }),
    [editorsLocked, multiPayment]
  );

  /** Save + post to statement (posted ATLAS vouchers reverse then re-post). */
  const save = async () => {
    if (editorsLocked) {
      toast.message('No permission to edit this voucher');
      return null;
    }
    if (multiPayment) {
      if (!form.cashAccountId) {
        toast.error('Select the paying (credit) account');
        return null;
      }
      const activeDebits = debitLinesRef.current.filter(
        (l) => (l.accountId || l.accountCode) && (Number(l.debit) || 0) > 0
      );
      if (!activeDebits.length) {
        toast.error('Add at least one debit account with amount');
        return null;
      }
    } else {
      const partyId = form.partyAccountId || partyAccountId;
      if (!partyId) {
        toast.error('Select a party account');
        return null;
      }
    }
    setSaving(true);
    setPosting(true);
    try {
      let body: Record<string, unknown>;
      if (multiPayment) {
        const activeDebits = debitLinesRef.current.filter((l) => !isDebitLineEmpty(l));
        const sum = activeDebits.reduce((s, l) => s + (Number(l.debit) || 0), 0);
        const sumLc = activeDebits.reduce((s, l) => s + (Number(l.amountLc) || 0), 0);
        const first = activeDebits.find((l) => l.accountId || l.accountCode);
        body = {
          docType,
          partyAccountId: first?.accountId || null,
          partyCode: first?.accountCode || null,
          docNo: form.autoNo ? form.docNo || null : form.docNo || null,
          refNo: form.refNo || null,
          voucherDate: form.voucherDate,
          cashAccountId: form.cashAccountId || null,
          cashAccount2Id: null,
          currencyId: form.currencyId || null,
          currRate: form.currRate,
          rate2: form.rate2,
          currValue: sum,
          amount: Math.round(sum * 10000) / 10000,
          amountFin: Math.round(sum * 10000) / 10000,
          amount2: null,
          amountLc: Math.round(sumLc * 10000) / 10000,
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
          sourceOrderId: form.sourceOrderId || sourceOrderId || null,
          lines: activeDebits.map((l, i) => ({
            lineNo: i + 1,
            accountId: l.accountId || null,
            accountCode: l.accountCode || null,
            note: l.note || null,
            refNo: l.refNo || null,
            currencyId: l.currencyId || form.currencyId || null,
            currRate: l.currRate ?? form.currRate,
            netAmount: Number(l.debit) || 0,
            paidAmount: Number(l.debit) || 0,
            amountLc: Number(l.amountLc) || recomputeDebitLc(Number(l.debit) || 0, l.currRate ?? form.currRate),
            debit: Number(l.debit) || 0,
          })),
        };
      } else {
        const partyId = form.partyAccountId || partyAccountId;
        body = {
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
          sourceOrderId: form.sourceOrderId || sourceOrderId || null,
          lines: lines.filter((l) => !isAllocEmpty(l)),
        };
      }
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
        amount: saved.amount ?? f.amount,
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
          amount: saved.amount ?? f.amount,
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
  const partySelected = multiPayment
    ? Boolean(form.cashAccountId)
    : Boolean(form.partyAccountId);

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
          {(form.sourceOrderId || sourceOrderId) && (
            <div className="border-b border-amber-200 bg-amber-50 px-2 py-1 text-[11px] text-amber-950">
              Linked to Sales Order{' '}
              <span className="font-semibold">{form.sourceOrderId || sourceOrderId}</span>
            </div>
          )}
          <div className="atlas-so-party-bar flex items-center gap-2 px-2 py-1">
            <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
              {partyLabel}
            </span>
            <div className="atlas-so-party-editor min-w-0 flex-1">
              <SelectBox
                dataSource={multiPayment ? cashAccountStore : accountStore}
                value={
                  multiPayment ? form.cashAccountId || null : form.partyAccountId || null
                }
                valueExpr="id"
                displayExpr={accountDisplay}
                searchEnabled
                searchTimeout={200}
                showClearButton={!partyAccountId}
                placeholder={partySelected ? ' ' : 'Select account…'}
                stylingMode="outlined"
                height={H}
                disabled={editorsLocked}
                onValueChanged={(e) => {
                  const id = e.value || '';
                  if (multiPayment) {
                    if (!id) {
                      setForm((f) => ({
                        ...f,
                        cashAccountId: '',
                        cashAccountCode: '',
                        cashAccountName: '',
                      }));
                      return;
                    }
                    void apiService.getAccount(String(id)).then((r) => {
                      if (r.data?.id) applyPayingAccount(r.data);
                    });
                    return;
                  }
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
              {multiPayment ? (
                <>
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    Acc Info
                  </span>
                  <span className="font-semibold text-brand-ink">
                    {debitLines.find((l) => l.accountId || l.accountCode)?.accountCode || '—'}
                  </span>
                  <span className="max-w-[180px] truncate text-slate-600">
                    {debitLines.find((l) => l.accountId || l.accountCode)?.accountName || ''}
                  </span>
                </>
              ) : (
                <>
                  <span className="font-semibold text-brand-ink">{form.partyCode || '—'}</span>
                  <span className="max-w-[180px] truncate text-slate-600">
                    {form.partyName || form.partyDisplayName || ''}
                  </span>
                </>
              )}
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
                      disabled={editorsLocked}
                      onChange={(e) => setField('autoNo', e.target.checked)}
                    />
                    <TextBox
                      value={form.docNo}
                      height={H}
                      stylingMode="outlined"
                      readOnly={form.autoNo && !form.docNo}
                      disabled={editorsLocked}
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
                    disabled={editorsLocked}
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
                    disabled={editorsLocked}
                    onValueChanged={(e) => setField('voucherDate', e.value ? todayFrom(e.value) : '')}
                  />
                )
              )}
              {dual(
                field(
                  multiPayment ? 'Total' : 'Amount',
                  <NumberBox
                    value={form.amount}
                    height={H}
                    width="100%"
                    stylingMode="outlined"
                    format="#,##0.00##"
                    showSpinButtons={false}
                    className="atlas-so-field-full"
                    disabled={editorsLocked || multiPayment}
                    readOnly={multiPayment}
                    onValueChanged={(e) => {
                      if (multiPayment) return;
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
                    disabled={editorsLocked}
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
                    disabled={editorsLocked}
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
                    disabled={editorsLocked}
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
                    disabled={editorsLocked}
                    onInitialized={masterSelectInitialized}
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
                    disabled={editorsLocked}
                    onInitialized={masterSelectInitialized}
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
                    disabled={editorsLocked}
                    onInitialized={masterSelectInitialized}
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
                    disabled={editorsLocked}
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
                  disabled={editorsLocked}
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
                        disabled={editorsLocked}
                        onValueChanged={(e) => setField('chequeNo', e.value || '')}
                      />
                    ),
                    field(
                      'Bank',
                      <TextBox
                        value={form.chequeBank}
                        height={H}
                        stylingMode="outlined"
                        disabled={editorsLocked}
                        onValueChanged={(e) => setField('chequeBank', e.value || '')}
                      />
                    )
                  )
                : null}
            </div>

            <div className="atlas-voucher-financial flex flex-col gap-0 rounded border border-slate-200 bg-slate-50/60 px-2 py-1">
              <div className="atlas-so-section-label">
                {multiPayment ? 'Rates / LC' : cashSectionLabel}
              </div>
              {!multiPayment ? (
                <>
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
                      disabled={editorsLocked}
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
                      disabled={editorsLocked}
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
                      disabled={editorsLocked}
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
                      disabled={editorsLocked}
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
                      disabled={editorsLocked}
                      onValueChanged={(e) => setField('currValue', e.value ?? null)}
                    />
                  )}
                </>
              ) : null}
              {field(
                'Rate 2',
                <NumberBox
                  value={form.rate2 ?? undefined}
                  height={H}
                  width="100%"
                  stylingMode="outlined"
                  showSpinButtons={false}
                  className="atlas-so-field-full"
                  disabled={editorsLocked}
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
                  disabled={editorsLocked || multiPayment}
                  readOnly={multiPayment}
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
                  disabled={editorsLocked}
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
                  disabled={editorsLocked}
                  onValueChanged={(e) => {
                    const currRate = e.value ?? null;
                    setForm((f) => ({
                      ...f,
                      currRate,
                      rate2: f.rate2 != null && f.rate2 > 0 ? f.rate2 : currRate,
                      amountLc: recomputeLc(Number(f.amount) || 0, currRate, f.rate2),
                    }));
                    if (multiPayment) {
                      setDebitLines((prev) => {
                        const next = prev.map((l) => {
                          const rate = l.currRate != null && l.currRate > 0 ? l.currRate : currRate;
                          return {
                            ...l,
                            currRate: l.currRate != null && l.currRate > 0 ? l.currRate : currRate,
                            amountLc: recomputeDebitLc(Number(l.debit) || 0, rate),
                          };
                        });
                        debitLinesRef.current = next;
                        syncDebitTotals(next);
                        return next;
                      });
                    }
                  }}
                />
              )}
            </div>
          </div>

          <div className="atlas-so-body">
            {multiPayment ? (
              colsReady ? (
              <DataGrid
                ref={linesGridRef}
                className="atlas-je-lines"
                dataSource={debitLines}
                keyExpr="lineNo"
                height="100%"
                width="100%"
                showBorders
                columnAutoWidth={false}
                repaintChangesOnly
                focusedRowEnabled
                keyboardNavigation={{
                  editOnKeyPress: true,
                  enterKeyAction: 'moveFocus',
                  enterKeyDirection: 'row',
                }}
                onEditorPreparing={(e) => {
                  prepareLinesFilterEditors(e);
                  attachLinesArrowOnEditorPreparing(e, linesArrowOpts);
                }}
                onOptionChanged={onLinesOptionChanged}
                onKeyDown={(e) => {
                  const ev = e.event as KeyboardEvent | undefined;
                  const key = String(ev?.key || '');
                  if (
                    !editorsLocked &&
                    (ev?.ctrlKey || ev?.metaKey) &&
                    (key === 'd' || key === 'D') &&
                    !ev?.altKey
                  ) {
                    ev?.preventDefault?.();
                    ev?.stopPropagation?.();
                    ev?.stopImmediatePropagation?.();
                    deleteFocusedDebitLine();
                    return;
                  }
                  handleLinesArrowKey(e, linesArrowOpts);
                }}
                onRowUpdated={(e) => {
                  const row = e.data as DebitLine;
                  window.setTimeout(() => {
                    setDebitLines((prev) => {
                      const next = prev.map((l) => {
                        if (l.lineNo !== row.lineNo) return l;
                        const debit = Number(row.debit) || 0;
                        const rate =
                          row.currRate != null && row.currRate > 0
                            ? row.currRate
                            : formRef.current.currRate;
                        return {
                          ...row,
                          debit,
                          amountLc: recomputeDebitLc(debit, rate),
                        };
                      });
                      debitLinesRef.current = next;
                      syncDebitTotals(next);
                      return next;
                    });
                  }, 0);
                }}
                onRowRemoving={(e) => {
                  e.cancel = lineDeleteCancelFlag(
                    isDebitLineEmpty(e.data as DebitLine),
                    'this debit line'
                  );
                }}
                onRowRemoved={(e) => {
                  const id = (e.data as DebitLine).lineNo;
                  setDebitLines((prev) => {
                    const next = prev.filter((l) => l.lineNo !== id);
                    const out = next.length
                      ? next
                      : [
                          blankDebitLine(1, {
                            currencyId: formRef.current.currencyId,
                            currRate: formRef.current.currRate,
                          }),
                        ];
                    debitLinesRef.current = out;
                    syncDebitTotals(out);
                    syncAccInfoFromFirstDebit(out);
                    return out;
                  });
                }}
              >
                <AtlasSoLinesFilter />
                <ColumnChooser enabled mode="select" height={420} title="Columns">
                  <ColumnChooserSearch enabled editorOptions={{ placeholder: 'Search…' }} />
                  <ColumnChooserSelection allowSelectAll selectByClick />
                </ColumnChooser>
                <Editing
                  mode="cell"
                  allowUpdating={!editorsLocked}
                  allowAdding={false}
                  allowDeleting={!editorsLocked}
                  useIcons
                  confirmDelete={false}
                  selectTextOnEditStart={false}
                />
                <Column
                  dataField="accountId"
                  caption="Acc #"
                  cssClass="atlas-je-acc-col"
                  minWidth={240}
                  width={260}
                  allowHiding={false}
                  calculateDisplayValue={glLineDisplayValue}
                  headerCellRender={() =>
                    atlasSoAddLineHeader('Acc #', () => void appendDebitLine(), {
                      disabled: editorsLocked,
                      title: 'Add debit account',
                      columnsTitle: 'Columns',
                      onColumns: () => {
                        linesGridRef.current?.instance()?.showColumnChooser();
                      },
                    })
                  }
                  setCellValue={(rowData, value) =>
                    applyAccountToDebitLine(rowData as Record<string, unknown>, value)
                  }
                >
                  <Lookup
                    dataSource={accountStore}
                    valueExpr="id"
                    displayExpr={accountDisplay}
                    searchEnabled
                    searchExpr={['code', 'name']}
                    showClearButton
                    allowClearing
                  />
                </Column>
                <Column
                  dataField="accountCode"
                  caption="Code"
                  visible={false}
                  allowEditing={false}
                  showInColumnChooser={false}
                />
                <Column
                  dataField="accountName"
                  caption="Name"
                  width={160}
                  minWidth={120}
                  allowEditing={false}
                  cssClass="atlas-je-cell-locked"
                  defaultVisible={colOn('accountName')}
                />
                <Column
                  dataField="note"
                  caption="Note"
                  minWidth={140}
                  defaultVisible={colOn('note')}
                />
                <Column
                  dataField="refNo"
                  caption="Ref"
                  width={100}
                  defaultVisible={colOn('refNo')}
                />
                <Column
                  dataField="currencyId"
                  caption="Curr"
                  width={90}
                  defaultVisible={colOn('currencyId')}
                  setCellValue={(rowData, value) => {
                    const rd = rowData as DebitLine;
                    const cur = currenciesRef.current.find((c) => c.id === value);
                    const rates = ratesFromCurrency(cur, formRef.current.currRate);
                    rd.currencyId = value || '';
                    rd.currencyCode = cur?.code || '';
                    rd.currRate = rates.currRate;
                    rd.amountLc = recomputeDebitLc(Number(rd.debit) || 0, rates.currRate);
                  }}
                >
                  <Lookup dataSource={currencies} valueExpr="id" displayExpr="code" allowClearing />
                </Column>
                <Column
                  dataField="currRate"
                  caption="Rate"
                  dataType="number"
                  width={80}
                  format="#,##0.####"
                  defaultVisible={colOn('currRate')}
                  setCellValue={(rowData, value) => {
                    const rd = rowData as DebitLine;
                    const rate = value != null ? Number(value) : null;
                    rd.currRate = rate;
                    rd.amountLc = recomputeDebitLc(Number(rd.debit) || 0, rate);
                  }}
                />
                <Column
                  dataField="debit"
                  caption="Debit"
                  dataType="number"
                  width={110}
                  format="#,##0.00##"
                  cssClass="atlas-je-cell-edit"
                  allowHiding={false}
                  defaultVisible={colOn('debit')}
                  setCellValue={(rowData, value) => {
                    const rd = rowData as DebitLine;
                    const debit = Number(value) || 0;
                    rd.debit = debit;
                    rd.amountLc = recomputeDebitLc(debit, rd.currRate ?? formRef.current.currRate);
                  }}
                />
                <Column
                  dataField="amountLc"
                  caption="IN LC"
                  dataType="number"
                  width={110}
                  format="#,##0.00##"
                  allowEditing={false}
                  cssClass="atlas-je-cell-locked"
                  defaultVisible={colOn('amountLc')}
                />
              </DataGrid>
              ) : (
                <div className="p-3 text-xs text-slate-500">Loading columns…</div>
              )
            ) : (
              <DataGrid
                dataSource={lines}
                keyExpr="lineNo"
                height="100%"
                width="100%"
                showBorders
                columnAutoWidth={false}
                repaintChangesOnly
                keyboardNavigation={{
                  editOnKeyPress: true,
                  enterKeyAction: 'moveFocus',
                  enterKeyDirection: 'row',
                }}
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
                  allowUpdating={!editorsLocked}
                  allowAdding={false}
                  allowDeleting={!editorsLocked}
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
                      disabled: editorsLocked,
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
            )}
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
                  disabled={editorsLocked}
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
              {(multiPayment ? form.cashAccountCode : form.partyCode) ? (
                <span className="max-w-[140px] truncate text-[11px] text-slate-600">
                  {multiPayment ? form.cashAccountCode : form.partyCode}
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
                {(() => {
                  const isNew = !editingId;
                  const canSave =
                    !editorsLocked && (isNew ? canCreate : canEdit) && canPost;
                  if (!canSave && !(posted && editorsLocked)) return null;
                  return (
                    <button
                      type="button"
                      disabled={saving || posting || !canSave}
                      onClick={() => void save()}
                      className="rounded bg-brand-ink px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-steel disabled:opacity-50"
                      title={
                        editorsLocked
                          ? 'View only'
                          : posted
                            ? 'Save changes and re-post to statement'
                            : 'Save and post to account statement'
                      }
                    >
                      {saving || posting
                        ? 'Saving…'
                        : editorsLocked && posted
                          ? 'Posted'
                          : 'Save'}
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
      {layoutReady ? (
        <ErpPageSearchBar api={pageSearch} placeholder={listSearchPlaceholder} />
      ) : null}
      <div className={cn('min-h-0 flex-1', !layoutReady && 'opacity-0')}>
        {layoutReady ? (
          <DataGrid
            ref={gridRef}
            {...erpGridProps}
            dataSource={rows}
            keyExpr="id"
            height="100%"
            onRowDblClick={(e) => openEdit(e.data)}
            onContentReady={(e) => {
              applyPinToGrid(e.component);
              pageSearch.onGridContentReady();
            }}
            onExporting={(e) => void onErpGridExporting(e, `vouchers-${docType}`)}
          >
            <ErpGridChrome
              storageKey={storageKey}
              defaultPageSize={50}
              pageSizes={[25, 50, 100, 200, 500]}
              searchPlaceholder={listSearchPlaceholder}
              searchPanelVisible={false}
              stateStoringProps={stateStoringProps}
            />
            <Selection mode="single" />
            <Toolbar>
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
            <Column
              dataField="partyCode"
              caption={multiPayment ? 'Debit' : 'Account'}
              width={110}
            />
            <Column dataField="partyName" caption="Name" />
            <Column dataField="amount" caption="Amount" dataType="number" format="#,##0.00" width={110} />
            <Column dataField="amountLc" caption="IN LC" dataType="number" format="#,##0.00" width={110} />
            <Column dataField="status" caption="Status" width={90} />
            <Column dataField="currencyCode" caption="Curr" width={70} />
            <Column
              dataField="cashAccountCode"
              caption={multiPayment ? 'Paying' : 'Cash'}
              width={100}
            />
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
