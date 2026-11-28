import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

export type ActiveAccount = {
  id: string;
  code: string;
  name: string;
};

type ActiveAccountContextValue = {
  account: ActiveAccount | null;
  setActiveAccount: (account: ActiveAccount | null) => void;
  clearActiveAccount: () => void;
};

const STORAGE_KEY = 'atlas-active-account';

const ActiveAccountContext = createContext<ActiveAccountContextValue | undefined>(undefined);

function readStored(): ActiveAccount | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ActiveAccount;
    if (parsed?.id && parsed?.code) return parsed;
  } catch {
    /* ignore */
  }
  return null;
}

function writeStored(account: ActiveAccount | null) {
  try {
    if (!account) sessionStorage.removeItem(STORAGE_KEY);
    else sessionStorage.setItem(STORAGE_KEY, JSON.stringify(account));
  } catch {
    /* ignore */
  }
}

export function ActiveAccountProvider({ children }: { children: ReactNode }) {
  const [account, setAccountState] = useState<ActiveAccount | null>(() => readStored());

  const setActiveAccount = useCallback((next: ActiveAccount | null) => {
    setAccountState(next);
    writeStored(next);
  }, []);

  const clearActiveAccount = useCallback(() => {
    setAccountState(null);
    writeStored(null);
  }, []);

  const value = useMemo(
    () => ({ account, setActiveAccount, clearActiveAccount }),
    [account, setActiveAccount, clearActiveAccount]
  );

  return (
    <ActiveAccountContext.Provider value={value}>{children}</ActiveAccountContext.Provider>
  );
}

export function useActiveAccount() {
  const ctx = useContext(ActiveAccountContext);
  if (!ctx) throw new Error('useActiveAccount must be used within ActiveAccountProvider');
  return ctx;
}

/** Safe for optional use outside provider (returns null context). */
export function useActiveAccountOptional() {
  return useContext(ActiveAccountContext);
}
