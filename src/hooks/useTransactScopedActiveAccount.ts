import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { ActiveAccount } from '../contexts/ActiveAccountContext';
import { apiService } from '../services/apiService';

export type TransactScopedActiveAccount = {
  /** Sticky account only when allowed for create/post; else null. */
  account: ActiveAccount | null;
  /** True once the transact-scope check finished (or no sticky account). */
  ready: boolean;
  /** Sticky was present but blocked for party/create preselect. */
  blocked: ActiveAccount | null;
};

/**
 * Sticky CoA ActiveAccount may be view-only. For voucher/SO/PO/journal party
 * preselect, require account_transact (API ?scope=transact).
 */
export function useTransactScopedActiveAccount(
  sticky: ActiveAccount | null
): TransactScopedActiveAccount {
  const [ready, setReady] = useState(!sticky);
  const [account, setAccount] = useState<ActiveAccount | null>(null);
  const [blocked, setBlocked] = useState<ActiveAccount | null>(null);
  const toastedForId = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!sticky?.id) {
      setAccount(null);
      setBlocked(null);
      setReady(true);
      return;
    }

    setReady(false);
    setAccount(null);
    setBlocked(null);

    (async () => {
      try {
        await apiService.getAccount(sticky.id, { scope: 'transact' });
        if (cancelled) return;
        setAccount(sticky);
        setBlocked(null);
      } catch (e: any) {
        if (cancelled) return;
        const code = e?.code || e?.data?.code;
        const status = e?.status || e?.statusCode;
        const denied =
          code === 'SCOPE_DENIED' || status === 403 || /SCOPE_DENIED|not allowed for create/i.test(String(e?.message || ''));
        setAccount(null);
        setBlocked(denied ? sticky : null);
        if (denied && toastedForId.current !== sticky.id) {
          toastedForId.current = sticky.id;
          toast.message(
            `Account ${sticky.code} is view-only — not allowed as party for create/post. Pick an account in your create/post scope.`,
            { duration: 6500 }
          );
        }
      } finally {
        if (!cancelled) setReady(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [sticky?.id, sticky?.code, sticky?.name]);

  return { account, ready, blocked };
}
