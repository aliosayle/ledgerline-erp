/**
 * In-app tab close guards (showAtlasConfirm), not browser beforeunload.
 * Pages register while dirty; TabContainer asks before closing.
 */

export type TabCloseGuard = {
  /** Return true to allow close, false to keep the tab. */
  confirmClose: () => Promise<boolean>;
};

const guards = new Map<string, TabCloseGuard>();

/** Register a guard keyed by tab path (exact match, or longest path prefix). */
export function setTabCloseGuard(path: string, guard: TabCloseGuard | null) {
  const key = String(path || '').trim();
  if (!key) return;
  if (!guard) guards.delete(key);
  else guards.set(key, guard);
}

/** Find the best matching guard for a tab path. */
export function getTabCloseGuard(path: string): TabCloseGuard | null {
  const p = String(path || '');
  if (!p) return null;
  if (guards.has(p)) return guards.get(p) || null;
  let best: string | null = null;
  for (const key of guards.keys()) {
    if (p === key || p.startsWith(`${key}/`) || p.startsWith(`${key}?`)) {
      if (!best || key.length > best.length) best = key;
    }
  }
  return best ? guards.get(best) || null : null;
}

/** Prompt if a guard is registered; true = ok to close. */
export async function confirmTabClose(path: string): Promise<boolean> {
  const guard = getTabCloseGuard(path);
  if (!guard) return true;
  return guard.confirmClose();
}
