import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import apiService from '../services/apiService';
import { useAuth } from './AuthContext';

export type DateDisplayFormat = 'dd/MM/yyyy' | 'yyyy-MM-dd' | 'MM/dd/yyyy';

export type UserPrefs = {
  coa_hide_main_accounts: boolean;
  default_currency_id: string | null;
  statement_include_children: boolean;
  default_transaction_type: string;
  default_page_size: number;
  date_display_format: DateDisplayFormat;
};

const DEFAULTS: UserPrefs = {
  coa_hide_main_accounts: true,
  default_currency_id: null,
  statement_include_children: false,
  default_transaction_type: 'ALL',
  default_page_size: 25,
  date_display_format: 'dd/MM/yyyy',
};

type Ctx = {
  prefs: UserPrefs;
  ready: boolean;
  refresh: () => Promise<void>;
  setPref: <K extends keyof UserPrefs>(key: K, value: UserPrefs[K]) => Promise<void>;
};

const UserPreferencesContext = createContext<Ctx | undefined>(undefined);

function coercePrefs(
  rows: Array<{ key: string; value: unknown }> | undefined | null
): UserPrefs {
  const map = new Map((rows || []).map((r) => [r.key, r.value]));
  const pageSize = Number(map.get('default_page_size') ?? DEFAULTS.default_page_size);
  const dateFmt = String(map.get('date_display_format') ?? DEFAULTS.date_display_format);
  const allowedDates: DateDisplayFormat[] = ['dd/MM/yyyy', 'yyyy-MM-dd', 'MM/dd/yyyy'];
  const currencyRaw = map.get('default_currency_id');
  return {
    coa_hide_main_accounts: Boolean(
      map.has('coa_hide_main_accounts')
        ? map.get('coa_hide_main_accounts')
        : DEFAULTS.coa_hide_main_accounts
    ),
    default_currency_id:
      currencyRaw == null || currencyRaw === ''
        ? null
        : String(currencyRaw),
    statement_include_children: Boolean(
      map.has('statement_include_children')
        ? map.get('statement_include_children')
        : DEFAULTS.statement_include_children
    ),
    default_transaction_type: String(
      map.get('default_transaction_type') ?? DEFAULTS.default_transaction_type
    ) || 'ALL',
    default_page_size: [25, 50, 100, 200, 500].includes(pageSize) ? pageSize : 25,
    date_display_format: (allowedDates.includes(dateFmt as DateDisplayFormat)
      ? dateFmt
      : DEFAULTS.date_display_format) as DateDisplayFormat,
  };
}

export function UserPreferencesProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [prefs, setPrefs] = useState<UserPrefs>(DEFAULTS);
  const [ready, setReady] = useState(false);

  const refresh = useCallback(async () => {
    if (!user) {
      setPrefs(DEFAULTS);
      setReady(false);
      return;
    }
    try {
      const res = await apiService.getUserPreferences();
      setPrefs(coercePrefs(res.data));
      setReady(true);
    } catch {
      setPrefs(DEFAULTS);
      setReady(true);
    }
  }, [user]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const setPref = useCallback(
    async <K extends keyof UserPrefs>(key: K, value: UserPrefs[K]) => {
      setPrefs((prev) => ({ ...prev, [key]: value }));
      try {
        await apiService.setUserPreference(key, value);
      } catch (e) {
        await refresh();
        throw e;
      }
    },
    [refresh]
  );

  const value = useMemo(
    () => ({ prefs, ready, refresh, setPref }),
    [prefs, ready, refresh, setPref]
  );

  return (
    <UserPreferencesContext.Provider value={value}>{children}</UserPreferencesContext.Provider>
  );
}

export function useUserPreferences() {
  const ctx = useContext(UserPreferencesContext);
  if (!ctx) throw new Error('useUserPreferences must be used within UserPreferencesProvider');
  return ctx;
}

/** Safe optional access when provider may be absent (e.g. login). */
export function useUserPreferencesOptional(): Ctx | null {
  return useContext(UserPreferencesContext) ?? null;
}
