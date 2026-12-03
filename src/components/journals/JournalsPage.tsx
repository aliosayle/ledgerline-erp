import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import DataGrid, {
  Column,
  ColumnChooser,
  ColumnChooserSearch,
  ColumnChooserSelection,
  Editing,
  FilterRow,
  HeaderFilter,
  Lookup,
  Paging,
  Scrolling,
  SearchPanel,
  Selection,
  Summary,
  TotalItem,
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
import DropDownButton from 'devextreme-react/drop-down-button';
import DxPopup from 'devextreme-react/popup';
import CustomStore from 'devextreme/data/custom_store';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { Account, Currency } from '../../types';
import {
  AtlasSoLinesFilter,
  atlasSoAddLineHeader,
  atlasSoField,
  attachLinesArrowOnEditorPreparing,
  glAccountLookupDisplayExpr,
  glLineDisplayValue,
  lineDeleteCancelFlag,
  handleLinesArrowKey,
  isGlLineEmpty,
  normalizeAccountId,
  prepareLinesFilterEditors,
} from '../../lib/atlasSoForm';
import {
  ErpGridChrome,
  erpGridProps,
  onErpGridExporting,
  pinActionsToolbarOptions,
  useErpGridLayout,
} from '../../lib/erpDataGrid';
import { showAtlasConfirm } from '../../lib/atlasConfirm';
import { setTabCloseGuard } from '../../lib/tabCloseGuard';
import { cn } from '../../lib/utils';
import { useAuth } from '../../contexts/AuthContext';
import { useUserPreferences } from '../../contexts/UserPreferencesContext';

type JournalDocType = 'journal_entry' | 'opening_entry' | 'multi_credit' | 'multi_debit';

const LABELS: Record<JournalDocType, string> = {
  journal_entry: 'Journal Entry',
  opening_entry: 'Opening Entry',
  multi_credit: 'Multi Credit',
  multi_debit: 'Multi Debit',
};

const PREF_JE_COLUMNS = 'je_line_columns';
const H = 22;

function dual(a: ReactNode, b?: ReactNode) {
  return (
    <div className="atlas-so-dual">
      {a}
      {b || <span />}
    </div>
  );
}

/** Minerva-like JE line columns (chooser + `je_line_columns` pref). */
const DEFAULT_COL_VISIBLE: Record<string, boolean> = {
  accountId: true,
  accountName: true,
  currencyCode: true,
  note: true,
  refNo: false,
  debit: true,
  credit: true,
  debitLc: true,
  creditLc: true,
  debit2: false,
  credit2: false,
  job: false,
  department: false,
  contact: false,
  dueDate: false,
  currRate: false,
  rate2: false,
  lineDate: false,
  amount2: false,
};

type JeLine = {
  lineNo: number;
  accountId: string;
  accountCode: string;
  accountName: string;
  currencyId: string;
  currencyCode: string;
  currRate: number | null;
  rate2: number | null;
  debit: number;
  credit: number;
  debitLc: number;
  creditLc: number;
  debit2: number;
  credit2: number;
  amount2: number;
  refNo: string;
  note: string;
  job: string;
  contact: string;
  department: string;
  dueDate: string;
  lineDate: string;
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

function blankLine(n: number, defaults?: Partial<JeLine>): JeLine {
  const d = today();
  return {
    lineNo: n,
    accountId: defaults?.accountId ?? '',
    accountCode: defaults?.accountCode ?? '',
    accountName: defaults?.accountName ?? '',
    currencyId: defaults?.currencyId ?? '',
    currencyCode: defaults?.currencyCode ?? '',
    currRate: defaults?.currRate ?? null,
    rate2: defaults?.rate2 ?? null,
    debit: defaults?.debit ?? 0,
    credit: defaults?.credit ?? 0,
    debitLc: defaults?.debitLc ?? 0,
    creditLc: defaults?.creditLc ?? 0,
    debit2: defaults?.debit2 ?? 0,
    credit2: defaults?.credit2 ?? 0,
    amount2: defaults?.amount2 ?? 0,
    refNo: defaults?.refNo ?? '',
    note: defaults?.note ?? '',
    job: defaults?.job ?? '',
    contact: defaults?.contact ?? '',
    department: defaults?.department ?? '',
    dueDate: defaults?.dueDate ?? d,
    lineDate: defaults?.lineDate ?? d,
  };
}

type JeHeaderCarry = {
  job: string;
  currRate: number | null;
  rate2: number | null;
  journalDate: string;
};

/**
 * Minerva-style new JE line: copy the whole previous row.
 * Acc# / Cur / Job / Depart / Contact / rates / dates / Note / REF and amounts
 * (Debit/Credit/LC/2/Amount 2) when present on the source row.
 */
function carryForwardFromPrev(prev: JeLine | undefined, header: JeHeaderCarry): Partial<JeLine> {
  const headerDate = header.journalDate || today();
  if (!prev) {
    return {
      job: header.job || '',
      currRate: header.currRate,
      rate2: header.rate2,
      lineDate: headerDate,
      dueDate: headerDate,
    };
  }
  return {
    accountId: prev.accountId || '',
    accountCode: prev.accountCode || '',
    accountName: prev.accountName || '',
    currencyId: prev.currencyId || '',
    currencyCode: prev.currencyCode || '',
    currRate: prev.currRate ?? header.currRate,
    rate2: prev.rate2 ?? header.rate2,
    job: prev.job || header.job || '',
    department: prev.department || '',
    contact: prev.contact || '',
    dueDate: prev.dueDate || headerDate,
    lineDate: prev.lineDate || headerDate,
    note: prev.note || '',
    refNo: prev.refNo || '',
    debit: Number(prev.debit) || 0,
    credit: Number(prev.credit) || 0,
    debitLc: Number(prev.debitLc) || 0,
    creditLc: Number(prev.creditLc) || 0,
    debit2: Number(prev.debit2) || 0,
    credit2: Number(prev.credit2) || 0,
    amount2: Number(prev.amount2) || 0,
  };
}

function isJeLineEmpty(row: JeLine) {
  return (
    isGlLineEmpty(row) &&
    !String(row.refNo || '').trim() &&
    !String(row.currencyId || '').trim() &&
    !(Number(row.debit) || 0) &&
    !(Number(row.credit) || 0)
  );
}

function recomputeLine(
  line: JeLine,
  patch: Partial<JeLine>,
  autoExchange: boolean
): JeLine {
  const next = { ...line, ...patch };
  const debit = Number(next.debit) || 0;
  const credit = Number(next.credit) || 0;
  const rate =
    next.currRate != null && Number(next.currRate) > 0
      ? Number(next.currRate)
      : next.rate2 != null && Number(next.rate2) > 0
        ? Number(next.rate2)
        : 1;
  const rate2 =
    next.rate2 != null && Number(next.rate2) > 0 ? Number(next.rate2) : rate;
  if (autoExchange) {
    next.debitLc = Math.round(debit * rate * 10000) / 10000;
    next.creditLc = Math.round(credit * rate * 10000) / 10000;
    const fx2 = rate2 > 0 ? rate / rate2 : 1;
    next.debit2 = Math.round(debit * fx2 * 10000) / 10000;
    next.credit2 = Math.round(credit * fx2 * 10000) / 10000;
    next.amount2 = Math.round((next.debit2 - next.credit2) * 10000) / 10000;
  } else if (patch.amount2 == null) {
    next.amount2 = Math.round(((Number(next.debit2) || 0) - (Number(next.credit2) || 0)) * 10000) / 10000;
  }
  return next;
}

const UTILITIES = [
  { id: 'delete_all', text: 'Delete All Records' },
  { id: 'insert_other', text: 'Insert From Other Journal Entry' },
] as const;

export function JournalsPage({
  docType,
  controlAccountId,
  controlAccountCode,
  controlAccountName,
  startNew = false,
  documentId = null,
}: {
  docType: JournalDocType;
  controlAccountId?: string;
  controlAccountCode?: string;
  controlAccountName?: string;
  /** Open on blank New form (sidebar document ops). */
  startNew?: boolean;
  /** Open this document in form mode (Journals list → Details). */
  documentId?: string | null;
}) {
  const { hasAnyPermission } = useAuth();
  const { prefs } = useUserPreferences();
  const dateFmt = prefs.date_display_format;
  const canCreate = hasAnyPermission(['journals:create'] as any);
  const canEdit = hasAnyPermission(['journals:edit'] as any);
  const canDelete = hasAnyPermission(['journals:delete'] as any);
  const canPost = hasAnyPermission(['journals:post'] as any);
  const label = LABELS[docType];
  const isMulti = docType === 'multi_credit' || docType === 'multi_debit';
  const storageKey = `ledgerline-journals-${docType}-grid-v1`;
  const [rows, setRows] = useState<any[]>([]);
  const [mode, setMode] = useState<'list' | 'form'>(
    documentId || startNew ? 'form' : 'list'
  );
  const [editingId, setEditingId] = useState<string | null>(documentId || null);
  const [saving, setSaving] = useState(false);
  const [posting, setPosting] = useState(false);
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const [colVisible, setColVisible] = useState<Record<string, boolean>>({ ...DEFAULT_COL_VISIBLE });
  const [colsReady, setColsReady] = useState(false);
  const [accInfo, setAccInfo] = useState<{
    code: string;
    name: string;
    currency: string;
    balance: number | null;
    defaultBank: string;
  } | null>(null);
  const [insertOpen, setInsertOpen] = useState(false);
  const [insertSourceId, setInsertSourceId] = useState<string | null>(null);
  const [accWindowOpen, setAccWindowOpen] = useState(false);
  const [accWindowRows, setAccWindowRows] = useState<Account[]>([]);
  const [accWindowLoading, setAccWindowLoading] = useState(false);
  const [accWindowSelected, setAccWindowSelected] = useState<Account | null>(null);
  const accWindowGridRef = useRef<DataGridRef>(null);
  const gridRef = useRef<DataGridRef>(null);
  const linesGridRef = useRef<DataGridRef>(null);
  const [header, setHeader] = useState({
    docNo: '',
    journalDate: today(),
    note: '',
    controlAccountId: controlAccountId || '',
    controlAccountCode: controlAccountCode || '',
    controlAccountName: controlAccountName || '',
    job: '',
    transactionType: prefs.default_transaction_type || 'ALL',
    currency2Id: prefs.default_currency_id || '',
    autoExchange: true,
    currRate: null as number | null,
    rate2: null as number | null,
    status: 'draft',
    postedJournalId: null as string | null,
  });
  const [lines, setLines] = useState<JeLine[]>([blankLine(1)]);
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const headerRef = useRef(header);
  headerRef.current = header;
  const accountCacheRef = useRef(new Map<string, Account>());
  const colSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  const rememberAccounts = useCallback((list: Account[]) => {
    for (const a of list) {
      if (a?.id) accountCacheRef.current.set(String(a.id), a);
    }
  }, []);

  const syncLine = useCallback((lineNo: number, patch: Partial<JeLine>) => {
    setLines((prev) => {
      const next = prev.map((l) =>
        l.lineNo === lineNo ? recomputeLine(l, patch, headerRef.current.autoExchange) : l
      );
      linesRef.current = next;
      return next;
    });
  }, []);

  const refreshAccInfo = useCallback(async (account: Account | null | undefined) => {
    if (!account?.id) {
      setAccInfo(null);
      return;
    }
    setAccInfo({
      code: account.code || '',
      name: account.name || '',
      currency: account.currencyCode || '',
      balance: account.balance ?? null,
      defaultBank: account.defaultBank || account.bankInfo || '',
    });
    try {
      const res = await apiService.getAccount(String(account.id));
      const a = res.data as Account;
      if (!a?.id) return;
      accountCacheRef.current.set(String(a.id), a);
      let balance = a.balance ?? null;
      try {
        const mov = await apiService.getAccountMovements(String(a.id), { take: 1 });
        if (mov.summary?.balance != null) balance = Number(mov.summary.balance);
      } catch {
        /* keep CoA balance */
      }
      setAccInfo({
        code: a.code || '',
        name: a.name || '',
        currency: a.currencyCode || '',
        balance,
        defaultBank: a.defaultBank || a.bankInfo || '',
      });
    } catch {
      /* keep stub */
    }
  }, []);

  const applyCurrencyFromAccount = useCallback(
    (rowData: Record<string, unknown>, account: Account | undefined) => {
      if (!account) return;
      const preferredId = prefs.default_currency_id || '';
      const curId = account.currencyId || preferredId || '';
      const cur = currencies.find((c) => c.id === curId);
      const rate = cur?.exchangeRate != null ? Number(cur.exchangeRate) : headerRef.current.currRate;
      const rate2 =
        cur?.secondaryRate != null
          ? Number(cur.secondaryRate)
          : headerRef.current.rate2 != null
            ? headerRef.current.rate2
            : rate;
      rowData.currencyId = curId;
      rowData.currencyCode = cur?.code || account.currencyCode || '';
      rowData.currRate = rate ?? null;
      rowData.rate2 = rate2 ?? null;
      if (!rowData.job && (account.defaultJob || headerRef.current.job)) {
        rowData.job = account.defaultJob || headerRef.current.job;
      }
      if (!rowData.department && account.defaultDepartment) {
        rowData.department = account.defaultDepartment;
      }
    },
    [currencies, prefs.default_currency_id]
  );

  const applyAccountToLine = useCallback(
    (rowData: Record<string, unknown>, accountValue: unknown) => {
      const id = normalizeAccountId(accountValue);
      const lineNo = Number(rowData.lineNo) || 0;
      rowData.accountId = id;
      if (!id) {
        rowData.accountCode = '';
        rowData.accountName = '';
        rowData.currencyId = '';
        rowData.currencyCode = '';
        if (lineNo) syncLine(lineNo, { accountId: '', accountCode: '', accountName: '', currencyId: '', currencyCode: '' });
        void refreshAccInfo(null);
        return;
      }

      const fromObj =
        accountValue && typeof accountValue === 'object'
          ? (accountValue as Account)
          : undefined;
      const cached = accountCacheRef.current.get(id) || fromObj;
      if (cached?.code) {
        rowData.accountCode = cached.code || '';
        rowData.accountName = cached.name || '';
        if (cached.id) accountCacheRef.current.set(String(cached.id), cached);
        applyCurrencyFromAccount(rowData, cached);
        void refreshAccInfo(cached);
      }

      const patch: Partial<JeLine> = {
        accountId: id,
        accountCode: String(rowData.accountCode || ''),
        accountName: String(rowData.accountName || ''),
        currencyId: String(rowData.currencyId || ''),
        currencyCode: String(rowData.currencyCode || ''),
        currRate: (rowData.currRate as number | null) ?? null,
        rate2: (rowData.rate2 as number | null) ?? null,
        job: String(rowData.job || ''),
        department: String(rowData.department || ''),
      };
      if (lineNo) syncLine(lineNo, patch);

      if (cached?.code && cached.currencyId) return;
      void apiService.getAccount(id).then((r) => {
        const a = r.data as Account;
        if (!a?.id) return;
        accountCacheRef.current.set(String(a.id), a);
        const extras: Record<string, unknown> = {};
        applyCurrencyFromAccount(extras, a);
        setLines((prev) => {
          const next = prev.map((l) =>
            l.accountId === id || (lineNo && l.lineNo === lineNo)
              ? recomputeLine(
                  l,
                  {
                    accountId: a.id,
                    accountCode: a.code || '',
                    accountName: a.name || '',
                    currencyId: String(extras.currencyId || l.currencyId || ''),
                    currencyCode: String(extras.currencyCode || l.currencyCode || ''),
                    currRate: (extras.currRate as number | null) ?? l.currRate,
                    rate2: (extras.rate2 as number | null) ?? l.rate2,
                    job: String(extras.job || l.job || ''),
                    department: String(extras.department || l.department || ''),
                  },
                  headerRef.current.autoExchange
                )
              : l
          );
          linesRef.current = next;
          return next;
        });
        void refreshAccInfo(a);
      });
    },
    [applyCurrencyFromAccount, refreshAccInfo, syncLine]
  );

  const accountStore = useMemo(
    () =>
      new CustomStore({
        key: 'id',
        useDefaultSearch: false,
        byKey: async (key: string) => {
          const id = String(key || '').trim();
          const cached = accountCacheRef.current.get(id);
          if (cached) return cached;
          const res = await apiService.getAccount(id);
          if (res.data?.id) accountCacheRef.current.set(String(res.data.id), res.data);
          return res.data;
        },
        load: async (opts) => {
          const q = String(opts.searchValue ?? '').trim();
          const list = (
            await apiService.searchAccounts(q, {
              limit: 40,
              postableOnly: true,
              scope: 'transact',
            })
          ).data;
          rememberAccounts(list || []);
          return list;
        },
      }),
    [rememberAccounts]
  );

  const accountDisplay = useCallback(
    (a: Account | string | null | undefined) => glAccountLookupDisplayExpr(a, accountCacheRef.current),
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

  const loadCurrencies = useCallback(async () => {
    try {
      const res = await apiService.getCurrencies();
      setCurrencies(res.data || []);
    } catch {
      /* ignore */
    }
  }, []);

  const loadColumnPrefs = useCallback(async () => {
    try {
      const res = await apiService.getUserPreference(PREF_JE_COLUMNS);
      const visible = (res.data?.value as any)?.visible;
      if (visible && typeof visible === 'object') {
        setColVisible({ ...DEFAULT_COL_VISIBLE, ...visible });
      }
    } catch {
      /* defaults */
    } finally {
      setColsReady(true);
    }
  }, []);

  const persistColumnPrefs = useCallback((next: Record<string, boolean>) => {
    if (colSaveTimer.current) clearTimeout(colSaveTimer.current);
    colSaveTimer.current = setTimeout(() => {
      void apiService.setUserPreference(PREF_JE_COLUMNS, { visible: next }).catch(() => {
        /* non-blocking */
      });
    }, 400);
  }, []);

  useEffect(() => {
    void loadCurrencies();
    void loadColumnPrefs();
  }, [loadCurrencies, loadColumnPrefs]);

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
          journalDate: today(),
          note: '',
          controlAccountId: controlAccountId || '',
          controlAccountCode: controlAccountCode || '',
          controlAccountName: controlAccountName || '',
          job: '',
          transactionType: prefs.default_transaction_type || 'ALL',
          currency2Id: prefs.default_currency_id || '',
          autoExchange: true,
          currRate: null,
          rate2: null,
          status: 'draft',
          postedJournalId: null,
        });
        const blank = [blankLine(1)];
        linesRef.current = blank;
        setLines(blank);
        setAccInfo(null);
      }
    }
    void load();
  }, [
    load,
    docType,
    controlAccountId,
    controlAccountCode,
    controlAccountName,
    startNew,
    documentId,
    prefs.default_transaction_type,
    prefs.default_currency_id,
  ]);

  useEffect(() => {
    applyPinToGrid(gridRef.current?.instance());
  }, [pinned, applyPinToGrid, rows, mode]);

  // Seed header Curr2 / rates from user default, else secondary / base masters.
  useEffect(() => {
    if (!currencies.length) return;
    setHeader((h) => {
      if (h.currency2Id) return h;
      const preferred =
        (prefs.default_currency_id &&
          currencies.find((c) => c.id === prefs.default_currency_id && c.isActive !== false)) ||
        null;
      const secondary =
        preferred ||
        currencies.find((c) => !c.isBase && c.isActive) ||
        currencies.find((c) => c.isActive);
      const base = currencies.find((c) => c.isBase) || secondary;
      if (!secondary && !base) return h;
      const seed = secondary || base;
      return {
        ...h,
        currency2Id: h.currency2Id || seed?.id || '',
        currRate: h.currRate ?? (seed?.exchangeRate != null ? Number(seed.exchangeRate) : null),
        rate2:
          h.rate2 ??
          (seed?.secondaryRate != null
            ? Number(seed.secondaryRate)
            : seed?.exchangeRate != null
              ? Number(seed.exchangeRate)
              : null),
      };
    });
  }, [currencies, prefs.default_currency_id]);

  const pinToolbarOptions = useMemo(
    () => pinActionsToolbarOptions(pinned, togglePinned),
    [pinned, togglePinned]
  );

  const openNew = () => {
    setEditingId(null);
    setHeader({
      docNo: '',
      journalDate: today(),
      note: '',
      controlAccountId: controlAccountId || '',
      controlAccountCode: controlAccountCode || '',
      controlAccountName: controlAccountName || '',
      job: '',
      transactionType: prefs.default_transaction_type || 'ALL',
      currency2Id: prefs.default_currency_id || '',
      autoExchange: true,
      currRate: null,
      rate2: null,
      status: 'draft',
      postedJournalId: null,
    });
    const blank = [blankLine(1)];
    linesRef.current = blank;
    setLines(blank);
    setAccInfo(null);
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
        controlAccountCode: j.controlAccountCode || controlAccountCode || '',
        controlAccountName: j.controlAccountName || controlAccountName || '',
        job: j.job || '',
        transactionType: j.transactionType || 'ALL',
        currency2Id: j.currency2Id || '',
        autoExchange: j.autoExchange != null ? Boolean(j.autoExchange) : true,
        currRate: j.currRate ?? null,
        rate2: j.rate2 ?? null,
        status: j.status || 'draft',
        postedJournalId: j.postedJournalId || null,
      });
      const nextLines: JeLine[] = (j.lines || []).length
        ? (j.lines as any[]).map((l, i) => ({
            lineNo: l.lineNo || i + 1,
            accountId: l.accountId || '',
            accountCode: l.accountCode || '',
            accountName: l.accountName || '',
            currencyId: l.currencyId || '',
            currencyCode: l.currencyCode || '',
            currRate: l.currRate ?? null,
            rate2: l.rate2 ?? null,
            debit: Number(l.debit) || 0,
            credit: Number(l.credit) || 0,
            debitLc: Number(l.debitLc) || 0,
            creditLc: Number(l.creditLc) || 0,
            debit2: Number(l.debit2) || 0,
            credit2: Number(l.credit2) || 0,
            amount2: Number(l.amount2) || 0,
            refNo: l.refNo || '',
            note: l.note || '',
            job: l.job || '',
            contact: l.contact || '',
            department: l.department || '',
            dueDate: l.dueDate || j.journalDate || today(),
            lineDate: l.lineDate || j.journalDate || today(),
          }))
        : [blankLine(1)];
      for (const l of nextLines) {
        if (l?.accountId) {
          accountCacheRef.current.set(String(l.accountId), {
            id: String(l.accountId),
            code: l.accountCode || '',
            name: l.accountName || '',
          } as Account);
        }
      }
      linesRef.current = nextLines;
      setLines(nextLines);
      setMode('form');
      if (nextLines[0]?.accountId) {
        void refreshAccInfo(accountCacheRef.current.get(String(nextLines[0].accountId)));
      } else {
        setAccInfo(null);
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
  };

  /** Save + post to statement in one action (no separate Post button). */
  const save = async () => {
    if (header.postedJournalId) {
      toast.message('Already posted to statement');
      return null;
    }
    setSaving(true);
    setPosting(true);
    try {
      const body = {
        docType,
        entryMode: docType,
        docNo: header.docNo || null,
        journalDate: header.journalDate,
        note: header.note || null,
        controlAccountId: header.controlAccountId || null,
        job: header.job || null,
        transactionType: header.transactionType || 'ALL',
        currency2Id: header.currency2Id || null,
        autoExchange: header.autoExchange,
        currRate: header.currRate,
        rate2: header.rate2,
        lines: linesRef.current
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
      let saved = res.data;
      setHeader((h) => ({
        ...h,
        docNo: saved.docNo || h.docNo,
        postedJournalId: saved.postedJournalId || null,
        status: saved.status || h.status,
      }));
      if (!saved.postedJournalId) {
        const postedRes = await apiService.postJournal(saved.id);
        saved = postedRes.data;
        setHeader((h) => ({
          ...h,
          postedJournalId: saved.postedJournalId,
          status: saved.status || 'confirmed',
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

  const posted = Boolean(header.postedJournalId);
  const sumD = lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
  const sumC = lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
  const sumDLc = lines.reduce((s, l) => s + (Number(l.debitLc) || 0), 0);
  const sumCLc = lines.reduce((s, l) => s + (Number(l.creditLc) || 0), 0);
  const linesBalanced = Math.abs(sumD - sumC) <= 0.001;

  const appendLine = () => {
    const cur = linesRef.current;
    const nextNo = Math.max(0, ...cur.map((l) => l.lineNo)) + 1;
    const prev = cur.length ? cur[cur.length - 1] : undefined;
    const carried = carryForwardFromPrev(prev, headerRef.current);
    const newLine = recomputeLine(
      blankLine(nextNo, carried),
      {},
      headerRef.current.autoExchange
    );
    const next = [...cur, newLine];
    linesRef.current = next;
    setLines(next);
    if (carried.accountId) {
      const cached = accountCacheRef.current.get(String(carried.accountId));
      if (cached) void refreshAccInfo(cached);
    }
    return cur.length;
  };

  const linesArrowOpts = {
    isPosted: posted,
    leftmostDataField: 'accountId',
    // Enter opens these SelectBox/lookup columns (also auto-detected via atlasLinesNav).
    lookupDataFields: ['accountId', 'currencyCode', 'job', 'department', 'contact'],
    onAppend: appendLine,
  };

  const colOn = (key: string) => colVisible[key] !== false;

  const onLinesOptionChanged = (e: any) => {
    if (e?.fullName?.startsWith?.('columns[') && e.name === 'columns' && e.value != null) {
      /* DX column visibility changes also fire via columnOption */
    }
    if (typeof e?.fullName === 'string' && e.fullName.includes('visible') && e.name === 'columns') {
      const grid = linesGridRef.current?.instance();
      if (!grid) return;
      const next = { ...colVisible };
      for (const key of Object.keys(DEFAULT_COL_VISIBLE)) {
        try {
          const vis = grid.columnOption(key, 'visible');
          if (typeof vis === 'boolean') next[key] = vis;
        } catch {
          /* skip */
        }
      }
      setColVisible(next);
      persistColumnPrefs(next);
    }
  };

  const formDirty = useMemo(() => {
    if (mode !== 'form' || posted) return false;
    if (String(header.note || '').trim()) return true;
    if (String(header.docNo || '').trim()) return true;
    if (String(header.job || '').trim()) return true;
    return lines.some((l) => !isJeLineEmpty(l));
  }, [mode, posted, header.note, header.docNo, header.job, lines]);

  useEffect(() => {
    if (mode !== 'form') {
      setTabCloseGuard(`/accounts/ops/${docType}`, null);
      setTabCloseGuard(`/journals/doc/journal/${docType}`, null);
      return;
    }
    const keys = [`/accounts/ops/${docType}`, `/journals/doc/journal/${docType}`];
    const guard = {
      confirmClose: async () => {
        if (!formDirty || posted) return true;
        return showAtlasConfirm({
          title: 'Discard journal entry?',
          message: 'This journal entry has unsaved data. Close the tab and discard?',
          confirmText: 'Discard',
          cancelText: 'Keep editing',
          danger: true,
        });
      },
    };
    for (const k of keys) setTabCloseGuard(k, guard);
    return () => {
      for (const k of keys) setTabCloseGuard(k, null);
    };
  }, [mode, docType, formDirty, posted]);

  const runUtility = async (id: string) => {
    if (posted) {
      toast.message('Posted journals are locked');
      return;
    }
    if (id === 'delete_all') {
      const ok = await showAtlasConfirm({
        title: 'Delete all lines?',
        message: 'Delete all records on this journal entry?',
        confirmText: 'Delete all',
        cancelText: 'Cancel',
        danger: true,
      });
      if (!ok) return;
      const blank = [
        blankLine(1, {
          job: header.job,
          currRate: header.currRate,
          rate2: header.rate2,
        } as Partial<JeLine>),
      ];
      blank[0].job = header.job || '';
      blank[0].currRate = header.currRate;
      blank[0].rate2 = header.rate2;
      blank[0].lineDate = header.journalDate || today();
      blank[0].dueDate = header.journalDate || today();
      linesRef.current = blank;
      setLines(blank);
      setAccInfo(null);
      toast.success('All lines cleared');
      return;
    }
    if (id === 'insert_other') {
      setInsertSourceId(null);
      setInsertOpen(true);
    }
  };

  const confirmInsertFromOther = async () => {
    if (!insertSourceId) {
      toast.message('Pick a journal entry');
      return;
    }
    try {
      const res = await apiService.getJournal(insertSourceId);
      const srcLines = (res.data?.lines || []) as any[];
      if (!srcLines.length) {
        toast.message('Source journal has no lines');
        return;
      }
      const start = Math.max(0, ...linesRef.current.map((l) => l.lineNo));
      const mapped: JeLine[] = srcLines.map((l, i) => ({
        lineNo: start + i + 1,
        accountId: l.accountId || '',
        accountCode: l.accountCode || '',
        accountName: l.accountName || '',
        currencyId: l.currencyId || '',
        currencyCode: l.currencyCode || '',
        currRate: l.currRate ?? header.currRate,
        rate2: l.rate2 ?? header.rate2,
        debit: Number(l.debit) || 0,
        credit: Number(l.credit) || 0,
        debitLc: Number(l.debitLc) || 0,
        creditLc: Number(l.creditLc) || 0,
        debit2: Number(l.debit2) || 0,
        credit2: Number(l.credit2) || 0,
        amount2: Number(l.amount2) || 0,
        refNo: l.refNo || '',
        note: l.note || '',
        job: l.job || header.job || '',
        contact: l.contact || '',
        department: l.department || '',
        dueDate: l.dueDate || header.journalDate || today(),
        lineDate: header.journalDate || today(),
      }));
      for (const l of mapped) {
        if (l.accountId) {
          accountCacheRef.current.set(String(l.accountId), {
            id: String(l.accountId),
            code: l.accountCode,
            name: l.accountName,
          } as Account);
        }
      }
      const keep = linesRef.current.filter((l) => !isJeLineEmpty(l));
      const next = [...keep, ...mapped];
      linesRef.current = next;
      setLines(next);
      setInsertOpen(false);
      toast.success(`Inserted ${mapped.length} line(s)`);
    } catch (e: any) {
      toast.error(e.message || 'Insert failed');
    }
  };

  const loadAccWindowRows = useCallback(async (q = '') => {
    setAccWindowLoading(true);
    try {
      // Fast searchable first page for Acc Window; fall back to full CoA when empty query.
      let rows: Account[] = [];
      try {
        const searched = await apiService.searchAccounts(q, {
          limit: q ? 200 : 500,
          postableOnly: !q,
          scope: 'transact',
          activeOnly: true,
        });
        rows = (searched.data || []) as Account[];
      } catch {
        rows = [];
      }
      if (!q && rows.length < 50) {
        const all = await apiService.getAccounts();
        rows = ((all.data || []) as Account[]).filter((a) => a?.isActive !== false);
      }
      rememberAccounts(rows);
      setAccWindowRows(rows);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load accounts');
      setAccWindowRows([]);
    } finally {
      setAccWindowLoading(false);
    }
  }, [rememberAccounts]);

  const openAccWindow = () => {
    const focusedId =
      linesRef.current.find((l) => l.accountId)?.accountId ||
      (accInfo?.code
        ? [...accountCacheRef.current.values()].find((a) => a.code === accInfo.code)?.id
        : null) ||
      null;
    const focused = focusedId ? accountCacheRef.current.get(String(focusedId)) || null : null;
    setAccWindowSelected(focused);
    if (focused) void refreshAccInfo(focused);
    setAccWindowOpen(true);
    void loadAccWindowRows();
  };

  const applyAccWindowSelection = (row: Account | null) => {
    if (!row?.id) return;
    accountCacheRef.current.set(String(row.id), row);
    void refreshAccInfo(row);
    // If the focused / first empty line has no account yet, fill it.
    const cur = linesRef.current;
    const target =
      cur.find((l) => !String(l.accountId || '').trim()) ||
      cur[0];
    if (target && !posted) {
      const patchRow: Record<string, unknown> = { ...target, lineNo: target.lineNo };
      applyAccountToLine(patchRow, row);
    }
    setAccWindowOpen(false);
  };

  const infoRow = (k: string, v: ReactNode) => (
    <div className="flex items-baseline gap-1.5 text-[10px] leading-[1.25]">
      <span className="w-14 shrink-0 text-slate-500">{k}</span>
      <span className="min-w-0 truncate font-medium text-brand-ink">{v || '—'}</span>
    </div>
  );

  if (mode === 'form') {
    return (
      <div className="atlas-so-host">
        <div className="atlas-so-form">
          <div className="atlas-so-header atlas-voucher-dense atlas-je-header grid grid-cols-12 items-start gap-x-3 gap-y-0 border-b border-slate-200 px-3 py-1">
            <div className="col-span-5 flex flex-col gap-px">
              <div className="atlas-so-section-label !mb-0.5 !pb-0">Document</div>
              {isMulti
                ? dual(
                    field(
                      'Control',
                      <SelectBox
                        dataSource={accountStore}
                        value={header.controlAccountId || null}
                        valueExpr="id"
                        displayExpr={accountDisplay}
                        searchEnabled
                        searchTimeout={200}
                        showClearButton
                        placeholder="Control account…"
                        stylingMode="outlined"
                        height={H}
                        onValueChanged={(e) => {
                          const id = e.value || '';
                          setField('controlAccountId', id);
                          if (!id) {
                            setField('controlAccountCode', '');
                            setField('controlAccountName', '');
                            return;
                          }
                          void apiService.getAccount(String(id)).then((r) => {
                            setHeader((h) => ({
                              ...h,
                              controlAccountId: r.data.id,
                              controlAccountCode: r.data.code,
                              controlAccountName: r.data.name,
                            }));
                          });
                        }}
                      />
                    ),
                    field(
                      'Name',
                      <TextBox
                        value={
                          header.controlAccountCode
                            ? `${header.controlAccountCode}${
                                header.controlAccountName ? ` — ${header.controlAccountName}` : ''
                              }`
                            : ''
                        }
                        height={H}
                        stylingMode="outlined"
                        readOnly
                      />
                    )
                  )
                : null}
              {dual(
                field(
                  'Date',
                  <DateBox
                    value={header.journalDate}
                    height={H}
                    displayFormat={dateFmt}
                    stylingMode="outlined"
                    openOnFieldClick
                    onValueChanged={(e) => setField('journalDate', e.value ? todayFrom(e.value) : '')}
                  />
                ),
                field('Type', <TextBox value={label} height={H} stylingMode="outlined" readOnly />)
              )}
              {dual(
                field(
                  'No',
                  <TextBox
                    value={header.docNo}
                    height={H}
                    stylingMode="outlined"
                    onValueChanged={(e) => setField('docNo', e.value || '')}
                  />
                ),
                field(
                  'Job',
                  <SelectBox
                    dataSource={jobStore}
                    value={header.job || null}
                    valueExpr="id"
                    displayExpr={(r: any) => (r?.name ? `${r.id} — ${r.name}` : r?.id || '')}
                    searchEnabled
                    showClearButton
                    stylingMode="outlined"
                    height={H}
                    onValueChanged={(e) => setField('job', e.value || '')}
                  />
                )
              )}
              {dual(
                field(
                  'Transaction',
                  <SelectBox
                    dataSource={txnStore}
                    value={header.transactionType || 'ALL'}
                    valueExpr="id"
                    displayExpr={(r: any) => r?.name || r?.id || ''}
                    searchEnabled
                    stylingMode="outlined"
                    height={H}
                    onValueChanged={(e) => setField('transactionType', e.value || 'ALL')}
                  />
                ),
                field(
                  'Curr 2',
                  <SelectBox
                    dataSource={currencies}
                    value={header.currency2Id || null}
                    valueExpr="id"
                    displayExpr={(c: Currency) =>
                      c ? `${c.code}${c.exchangeRate != null ? ` · ${c.exchangeRate}` : ''}` : ''
                    }
                    searchEnabled
                    showClearButton
                    stylingMode="outlined"
                    height={H}
                    onValueChanged={(e) => {
                      const id = e.value || '';
                      const cur = currencies.find((c) => c.id === id);
                      setHeader((h) => ({
                        ...h,
                        currency2Id: id,
                        currRate: cur?.exchangeRate != null ? Number(cur.exchangeRate) : h.currRate,
                        rate2:
                          cur?.secondaryRate != null
                            ? Number(cur.secondaryRate)
                            : cur?.exchangeRate != null
                              ? Number(cur.exchangeRate)
                              : h.rate2,
                      }));
                    }}
                  />
                )
              )}
            </div>

            <div className="col-span-4 flex flex-col gap-px pt-4">
              {dual(
                field(
                  'Rate',
                  <NumberBox
                    value={header.currRate ?? undefined}
                    height={H}
                    stylingMode="outlined"
                    format="#,##0.####"
                    onValueChanged={(e) => setField('currRate', e.value ?? null)}
                  />
                ),
                field(
                  'Rate 2',
                  <NumberBox
                    value={header.rate2 ?? undefined}
                    height={H}
                    stylingMode="outlined"
                    format="#,##0.####"
                    onValueChanged={(e) => setField('rate2', e.value ?? null)}
                  />
                )
              )}
              {dual(
                field(
                  'Auto Ex.',
                  <SelectBox
                    items={[
                      { id: true, text: 'On' },
                      { id: false, text: 'Off' },
                    ]}
                    value={header.autoExchange}
                    valueExpr="id"
                    displayExpr="text"
                    height={H}
                    stylingMode="outlined"
                    onValueChanged={(e) => {
                      const on = Boolean(e.value);
                      setField('autoExchange', on);
                      if (on) {
                        setLines((prev) => {
                          const next = prev.map((l) => recomputeLine(l, {}, true));
                          linesRef.current = next;
                          return next;
                        });
                      }
                    }}
                  />
                ),
                field(
                  'Status',
                  <TextBox
                    value={posted ? 'Posted' : header.status || 'draft'}
                    height={H}
                    stylingMode="outlined"
                    readOnly
                  />
                )
              )}
            </div>

            <div className="col-span-3 rounded border border-slate-200 bg-slate-50/80 px-2 py-1 leading-tight">
              <div className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                Acc Info
              </div>
              {infoRow('Acc #', accInfo?.code)}
              {infoRow('Account', accInfo?.name)}
              {infoRow('Currency', accInfo?.currency)}
              {infoRow(
                'Balance',
                accInfo?.balance != null
                  ? accInfo.balance.toLocaleString(undefined, { maximumFractionDigits: 2 })
                  : null
              )}
              {infoRow('Default bank', accInfo?.defaultBank)}
            </div>
          </div>

          <div className="atlas-so-body atlas-je-lines">
            {colsReady ? (
            <DataGrid
              ref={linesGridRef}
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
                enterKeyDirection: 'column',
              }}
              onEditorPreparing={(e) => {
                prepareLinesFilterEditors(e);
                attachLinesArrowOnEditorPreparing(e, linesArrowOpts);
              }}
              onKeyDown={(e) => handleLinesArrowKey(e, linesArrowOpts)}
              onFocusedCellChanged={(e) => {
                const row = e.row?.data as JeLine | undefined;
                if (row?.accountId) {
                  void refreshAccInfo(accountCacheRef.current.get(String(row.accountId)));
                }
              }}
              onOptionChanged={onLinesOptionChanged}
              onRowUpdated={(e) => {
                setLines((prev) => {
                  const next = prev.map((l) =>
                    l.lineNo === e.data.lineNo
                      ? recomputeLine(e.data as JeLine, {}, headerRef.current.autoExchange)
                      : l
                  );
                  linesRef.current = next;
                  return next;
                });
              }}
              onRowInserted={(e) => {
                const nextNo = Math.max(0, ...linesRef.current.map((l) => l.lineNo)) + 1;
                setLines((prev) => {
                  const next = [
                    ...prev,
                    recomputeLine(
                      { ...blankLine(nextNo), ...(e.data as JeLine), lineNo: nextNo },
                      {},
                      headerRef.current.autoExchange
                    ),
                  ];
                  linesRef.current = next;
                  return next;
                });
              }}
              onRowRemoving={(e) => {
                e.cancel = lineDeleteCancelFlag(isJeLineEmpty(e.data as JeLine));
              }}
              onRowRemoved={(e) =>
                setLines((prev) => {
                  const next = prev.filter((l) => l.lineNo !== e.data.lineNo);
                  const out = next.length
                    ? next
                    : [
                        blankLine(1, {
                          job: headerRef.current.job,
                          currRate: headerRef.current.currRate,
                          rate2: headerRef.current.rate2,
                        } as Partial<JeLine>),
                      ];
                  if (out.length === 1 && isJeLineEmpty(out[0])) {
                    out[0].job = headerRef.current.job || '';
                    out[0].currRate = headerRef.current.currRate;
                    out[0].rate2 = headerRef.current.rate2;
                  }
                  linesRef.current = out;
                  return out;
                })
              }
            >
              <ColumnChooser enabled mode="select" height={420} title="Columns">
                <ColumnChooserSearch
                  enabled
                  timeout={200}
                  editorOptions={{ placeholder: 'Search columns…', mode: 'text' }}
                />
                <ColumnChooserSelection allowSelectAll selectByClick />
              </ColumnChooser>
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
                dataField="accountId"
                caption="Acc #"
                cssClass="atlas-je-acc-col"
                minWidth={220}
                width={240}
                visible
                allowHiding={false}
                calculateDisplayValue={glLineDisplayValue}
                selectedFilterOperation="contains"
                filterOperations={['contains', 'startswith', '=']}
                calculateFilterExpression={(filterValue: string, selectedFilterOperation?: string) => {
                  if (filterValue == null || filterValue === '') return null;
                  const op = selectedFilterOperation || 'contains';
                  return [
                    ['accountCode', op, filterValue],
                    'or',
                    ['accountName', op, filterValue],
                  ];
                }}
                headerCellRender={() =>
                  atlasSoAddLineHeader('Acc #', () => void appendLine(), {
                    disabled: posted,
                    title: 'Add line',
                    columnsTitle: 'Columns',
                    onColumns: () => {
                      linesGridRef.current?.instance()?.showColumnChooser();
                    },
                  })
                }
                setCellValue={(rowData, value) =>
                  applyAccountToLine(rowData as Record<string, unknown>, value)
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
                minWidth={140}
                allowEditing={false}
                visible={colOn('accountName')}
              />
              <Column
                dataField="currencyId"
                caption="Currency Id"
                visible={false}
                showInColumnChooser={false}
              />
              <Column dataField="currencyCode" caption="Cur" width={70} visible={colOn('currencyCode')}>
                <Lookup
                  dataSource={currencies}
                  valueExpr="code"
                  displayExpr="code"
                  allowClearing
                />
              </Column>
              <Column dataField="note" caption="Note" minWidth={140} visible={colOn('note')} />
              <Column dataField="refNo" caption="REF" width={90} visible={colOn('refNo')} />
              {docType !== 'multi_credit' ? (
                <Column
                  dataField="debit"
                  caption="Debit"
                  dataType="number"
                  width={96}
                  format="#,##0.00"
                  visible={colOn('debit')}
                  setCellValue={(rowData, value) => {
                    const rd = rowData as JeLine;
                    Object.assign(
                      rd,
                      recomputeLine(
                        rd,
                        { debit: Number(value) || 0 },
                        headerRef.current.autoExchange
                      )
                    );
                  }}
                />
              ) : null}
              {docType !== 'multi_debit' ? (
                <Column
                  dataField="credit"
                  caption="Credit"
                  dataType="number"
                  width={96}
                  format="#,##0.00"
                  visible={colOn('credit')}
                  setCellValue={(rowData, value) => {
                    const rd = rowData as JeLine;
                    Object.assign(
                      rd,
                      recomputeLine(
                        rd,
                        { credit: Number(value) || 0 },
                        headerRef.current.autoExchange
                      )
                    );
                  }}
                />
              ) : null}
              <Column
                dataField="debitLc"
                caption="Debit LC"
                dataType="number"
                width={100}
                format="#,##0.00"
                allowEditing={!header.autoExchange}
                visible={colOn('debitLc')}
              />
              <Column
                dataField="creditLc"
                caption="Credit LC"
                dataType="number"
                width={100}
                format="#,##0.00"
                allowEditing={!header.autoExchange}
                visible={colOn('creditLc')}
              />
              <Column
                dataField="debit2"
                caption="Debit 2"
                dataType="number"
                width={96}
                format="#,##0.00"
                allowEditing={!header.autoExchange}
                visible={colOn('debit2')}
              />
              <Column
                dataField="credit2"
                caption="Credit 2"
                dataType="number"
                width={96}
                format="#,##0.00"
                allowEditing={!header.autoExchange}
                visible={colOn('credit2')}
              />
              <Column dataField="job" caption="Job" width={100} visible={colOn('job')}>
                <Lookup
                  dataSource={jobStore}
                  valueExpr="id"
                  displayExpr={(r: any) => r?.id || ''}
                  allowClearing
                />
              </Column>
              <Column dataField="department" caption="Depart" width={100} visible={colOn('department')}>
                <Lookup
                  dataSource={departStore}
                  valueExpr="id"
                  displayExpr={(r: any) => r?.id || ''}
                  allowClearing
                />
              </Column>
              <Column dataField="contact" caption="Contact" width={110} visible={colOn('contact')}>
                <Lookup
                  dataSource={contactStore}
                  valueExpr="id"
                  displayExpr={(r: any) => r?.id || ''}
                  allowClearing
                />
              </Column>
              <Column
                dataField="dueDate"
                caption="Due"
                dataType="date"
                width={100}
                format={dateFmt}
                visible={colOn('dueDate')}
              />
              <Column
                dataField="currRate"
                caption="Rate"
                dataType="number"
                width={80}
                format="#,##0.####"
                visible={colOn('currRate')}
                setCellValue={(rowData, value) => {
                  const rd = rowData as JeLine;
                  Object.assign(
                    rd,
                    recomputeLine(
                      rd,
                      { currRate: value == null ? null : Number(value) },
                      headerRef.current.autoExchange
                    )
                  );
                }}
              />
              <Column
                dataField="rate2"
                caption="Rate 2"
                dataType="number"
                width={80}
                format="#,##0.####"
                visible={colOn('rate2')}
                setCellValue={(rowData, value) => {
                  const rd = rowData as JeLine;
                  Object.assign(
                    rd,
                    recomputeLine(
                      rd,
                      { rate2: value == null ? null : Number(value) },
                      headerRef.current.autoExchange
                    )
                  );
                }}
              />
              <Column
                dataField="lineDate"
                caption="Date"
                dataType="date"
                width={100}
                format={dateFmt}
                visible={colOn('lineDate')}
              />
              <Column
                dataField="amount2"
                caption="Amount 2"
                dataType="number"
                width={100}
                format="#,##0.00"
                allowEditing={!header.autoExchange}
                visible={colOn('amount2')}
              />
            </DataGrid>
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-slate-500">
                Loading columns…
              </div>
            )}
          </div>

          <div className="atlas-so-footer atlas-so-footer-dense">
            <div className="atlas-so-footer-note flex min-w-0 items-center gap-2">
              <DropDownButton
                text="Utilities"
                stylingMode="outlined"
                height={28}
                elementAttr={{ class: 'atlas-je-utilities-btn' }}
                dropDownOptions={{ width: 260 }}
                items={[...UTILITIES]}
                keyExpr="id"
                displayExpr="text"
                onItemClick={(e) => {
                  void runUtility(String(e.itemData?.id || ''));
                }}
              />
              <label className="atlas-so-footer-note-field min-w-0 flex-1">
                <span className="atlas-so-footer-note-label">Note:</span>
                <TextArea
                  value={header.note}
                  height={28}
                  minHeight={28}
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
            </div>
            <div className="atlas-so-footer-cluster">
              <div className="atlas-so-footer-buttons atlas-je-footer-actions">
                <button
                  type="button"
                  onClick={() => {
                    setMode('list');
                    setEditingId(null);
                  }}
                  className="atlas-je-footer-btn atlas-je-footer-btn-ghost"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={openAccWindow}
                  className="atlas-je-footer-btn atlas-je-footer-btn-ghost"
                  title="Account window"
                >
                  Acc Window
                </button>
                {(() => {
                  const isNew = !editingId;
                  const canSave = !posted && (isNew ? canCreate : canEdit) && canPost;
                  if (!canSave && !posted) return null;
                  return (
                    <button
                      type="button"
                      disabled={saving || posting || posted || !canSave}
                      onClick={() => void save()}
                      className="atlas-je-footer-btn atlas-je-footer-btn-primary"
                      title="Save and post to account statement"
                    >
                      {saving || posting ? 'Saving…' : posted ? 'Posted' : 'Save'}
                    </button>
                  );
                })()}
              </div>
              <div className="atlas-so-totals atlas-so-totals-table">
                <span className="k">Debit</span>
                <span className="tabular-nums v">{sumD.toFixed(3)}</span>
                <span className="k">Credit</span>
                <span className="tabular-nums v">{sumC.toFixed(3)}</span>
                <span className="k">Debit LC</span>
                <span className="tabular-nums v">{sumDLc.toFixed(3)}</span>
                <span className="k">Credit LC</span>
                <span className="tabular-nums v">{sumCLc.toFixed(3)}</span>
                <span className="k net atlas-je-balance-label">
                  <span
                    className={cn(
                      'atlas-je-balance-dot',
                      linesBalanced ? 'atlas-je-balance-dot--ok' : 'atlas-je-balance-dot--bad'
                    )}
                    title={linesBalanced ? 'Balanced' : 'Out of balance'}
                    aria-label={linesBalanced ? 'Balanced' : 'Out of balance'}
                  />
                  Diff
                </span>
                <span
                  className={cn(
                    'tabular-nums v net',
                    !linesBalanced && !isMulti ? 'text-red-600' : linesBalanced ? 'text-emerald-700' : ''
                  )}
                >
                  {(sumD - sumC).toFixed(3)}
                  {isMulti ? ' +c' : ''}
                </span>
              </div>
            </div>
          </div>
        </div>

        <DxPopup
          visible={insertOpen}
          onHiding={() => setInsertOpen(false)}
          showTitle
          title="Insert From Other Journal Entry"
          width={420}
          height="auto"
          dragEnabled
        >
          <div className="flex flex-col gap-3 p-3">
            <SelectBox
              dataSource={rows.filter((r) => r.id !== editingId)}
              value={insertSourceId}
              valueExpr="id"
              displayExpr={(r: any) =>
                r ? `${r.docNo || r.id.slice(0, 8)} · ${r.journalDate || ''} · ${r.note || ''}`.trim() : ''
              }
              searchEnabled
              stylingMode="outlined"
              placeholder="Select journal…"
              onValueChanged={(e) => setInsertSourceId(e.value || null)}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold"
                onClick={() => setInsertOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="rounded bg-brand-ink px-3 py-1.5 text-xs font-semibold text-white"
                onClick={() => void confirmInsertFromOther()}
              >
                Insert lines
              </button>
            </div>
          </div>
        </DxPopup>

        <DxPopup
          visible={accWindowOpen}
          onHiding={() => setAccWindowOpen(false)}
          showTitle
          title="Acc Window"
          width={960}
          height={580}
          dragEnabled
          resizeEnabled
        >
          <div className="flex h-full min-h-0 flex-col gap-2 p-2">
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="text-[11px] text-slate-600">
                {accWindowLoading
                  ? 'Loading accounts…'
                  : `${accWindowRows.length.toLocaleString()} accounts · double-click or Use to pick`}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  className="atlas-je-footer-btn atlas-je-footer-btn-ghost"
                  disabled={!accWindowSelected?.id}
                  onClick={() => applyAccWindowSelection(accWindowSelected)}
                >
                  Use
                </button>
                <button
                  type="button"
                  className="atlas-je-footer-btn atlas-je-footer-btn-ghost"
                  onClick={() => setAccWindowOpen(false)}
                >
                  Close
                </button>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden rounded border border-slate-200">
              <DataGrid
                ref={accWindowGridRef}
                dataSource={accWindowRows}
                keyExpr="id"
                height="100%"
                width="100%"
                showBorders
                hoverStateEnabled
                focusedRowEnabled
                focusedRowKey={accWindowSelected?.id || undefined}
                selectedRowKeys={accWindowSelected?.id ? [accWindowSelected.id] : []}
                onSelectionChanged={(e) => {
                  const row = (e.selectedRowsData?.[0] as Account | undefined) || null;
                  setAccWindowSelected(row);
                }}
                onRowDblClick={(e) => applyAccWindowSelection(e.data as Account)}
                onFocusedRowChanged={(e) => {
                  const row = e.row?.data as Account | undefined;
                  if (row) setAccWindowSelected(row);
                }}
              >
                <Selection mode="single" />
                <Toolbar>
                  <GridItem name="searchPanel" />
                  <GridItem
                    widget="dxButton"
                    location="after"
                    options={{
                      icon: 'refresh',
                      hint: 'Reload accounts',
                      onClick: () => void loadAccWindowRows(''),
                    }}
                  />
                </Toolbar>
                <SearchPanel
                  visible
                  width={280}
                  placeholder="Search Acc # / name…"
                  searchTimeout={250}
                />
                <FilterRow visible />
                <HeaderFilter visible />
                <Scrolling mode="virtual" />
                <Paging enabled={false} />
                <Column dataField="code" caption="Acc #" width={110} sortOrder="asc" />
                <Column dataField="name" caption="Name" minWidth={200} />
                <Column dataField="currencyCode" caption="Curr" width={70} />
                <Column
                  dataField="debit"
                  caption="Debit"
                  dataType="number"
                  width={110}
                  format="#,##0.00"
                />
                <Column
                  dataField="credit"
                  caption="Credit"
                  dataType="number"
                  width={110}
                  format="#,##0.00"
                />
                <Column
                  dataField="balance"
                  caption="Balance"
                  dataType="number"
                  width={120}
                  format="#,##0.00"
                />
                <Column dataField="defaultBank" caption="Default bank" width={120} visible={false} />
                <Summary>
                  <TotalItem
                    column="balance"
                    summaryType="sum"
                    valueFormat="#,##0.00"
                    displayFormat="{0}"
                  />
                  <TotalItem
                    column="code"
                    summaryType="count"
                    displayFormat="{0} rows"
                  />
                </Summary>
              </DataGrid>
            </div>
            <div className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5">
              {infoRow('Acc #', accWindowSelected?.code || accInfo?.code)}
              {infoRow('Account', accWindowSelected?.name || accInfo?.name)}
              {infoRow(
                'Currency',
                accWindowSelected?.currencyCode || accInfo?.currency
              )}
              {infoRow(
                'Balance',
                (accWindowSelected?.balance ?? accInfo?.balance) != null
                  ? Number(accWindowSelected?.balance ?? accInfo?.balance).toLocaleString(undefined, {
                      maximumFractionDigits: 2,
                    })
                  : null
              )}
              {infoRow(
                'Default bank',
                accWindowSelected?.defaultBank ||
                  accWindowSelected?.bankInfo ||
                  accInfo?.defaultBank
              )}
            </div>
          </div>
        </DxPopup>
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
            onExporting={(e) => void onErpGridExporting(e, `journals-${docType}`)}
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
            <Column dataField="journalDate" caption="Date" dataType="date" width={100} />
            <Column dataField="status" caption="Status" width={90} />
            <Column dataField="job" caption="Job" width={90} />
            <Column dataField="transactionType" caption="Txn" width={70} />
            <Column dataField="controlAccountCode" caption="Control" width={110} />
            <Column dataField="note" caption="Note" />
            <Column type="buttons" width={88} fixed={pinned} fixedPosition="right" caption="Actions">
              <GridButton icon="edit" hint="Edit" onClick={(e) => void openEdit(e.row?.data)} />
              {canDelete ? (
                <GridButton
                  icon="trash"
                  hint="Delete"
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
