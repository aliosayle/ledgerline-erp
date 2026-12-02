import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Eye, EyeOff, RotateCcw, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  useUserPreferences,
  type SidebarNavPref,
} from '../../contexts/UserPreferencesContext';
import {
  ADMIN_NAV_PATH,
  mainNavItems,
  settingsNavItems,
  type NavItem,
} from '../../lib/navRegistry';
import { useAuth } from '../../contexts/AuthContext';
import { cn } from '../../lib/utils';

type Props = {
  open: boolean;
  onClose: () => void;
};

type Row = {
  path: string;
  label: string;
  locked?: boolean;
};

function buildDefaultRows(visibleMain: NavItem[], showAdmin: boolean): Row[] {
  const rows: Row[] = visibleMain.map((item) => ({
    path: item.path,
    label: item.label,
    locked: item.path === '/dashboard',
  }));
  if (showAdmin) {
    rows.push({ path: ADMIN_NAV_PATH, label: 'Administration' });
  }
  return rows;
}

function applyPrefOrder(rows: Row[], pref: SidebarNavPref): Row[] {
  const byPath = new Map(rows.map((r) => [r.path, r]));
  const ordered: Row[] = [];
  for (const path of pref.order || []) {
    const row = byPath.get(path);
    if (row) {
      ordered.push(row);
      byPath.delete(path);
    }
  }
  for (const row of rows) {
    if (byPath.has(row.path)) ordered.push(row);
  }
  return ordered;
}

export function SidebarCustomizeModal({ open, onClose }: Props) {
  const { prefs, ready, setPref } = useUserPreferences();
  const { hasAnyPermission, isAdmin } = useAuth();
  const [order, setOrder] = useState<Row[]>([]);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);

  const visibleMain = useMemo(() => {
    return mainNavItems.filter((item) => {
      if (item.adminOnly && !isAdmin()) return false;
      if (!item.requiredPermissions?.length) return true;
      return hasAnyPermission(item.requiredPermissions as any) || isAdmin();
    });
  }, [hasAnyPermission, isAdmin]);

  const showAdmin = useMemo(() => {
    return settingsNavItems.some((item) => {
      if (item.adminOnly && !isAdmin()) return false;
      if (!item.requiredPermissions?.length) return true;
      return hasAnyPermission(item.requiredPermissions as any) || isAdmin();
    });
  }, [hasAnyPermission, isAdmin]);

  useEffect(() => {
    if (!open) return;
    const base = buildDefaultRows(visibleMain, showAdmin);
    setOrder(applyPrefOrder(base, prefs.sidebar_nav));
    setHidden(new Set((prefs.sidebar_nav.hidden || []).filter((p) => p !== '/dashboard')));
  }, [open, prefs.sidebar_nav, visibleMain, showAdmin]);

  if (!open) return null;

  const move = (index: number, dir: -1 | 1) => {
    const next = index + dir;
    if (next < 0 || next >= order.length) return;
    setOrder((prev) => {
      const copy = [...prev];
      const tmp = copy[index];
      copy[index] = copy[next];
      copy[next] = tmp;
      return copy;
    });
  };

  const toggleHidden = (path: string, locked?: boolean) => {
    if (locked) return;
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const reset = () => {
    setOrder(buildDefaultRows(visibleMain, showAdmin));
    setHidden(new Set());
  };

  const save = async () => {
    setSaving(true);
    try {
      const value: SidebarNavPref = {
        order: order.map((r) => r.path),
        hidden: [...hidden].filter((p) => p !== '/dashboard'),
      };
      await setPref('sidebar_nav', value);
      toast.success('Sidebar layout saved');
      onClose();
    } catch (e: any) {
      toast.error(e?.message || 'Failed to save sidebar layout');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4">
      <button type="button" className="absolute inset-0 cursor-default" aria-label="Close" onClick={onClose} />
      <div className="relative z-10 flex w-full max-w-md flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <div>
            <div className="text-sm font-semibold text-slate-900">Customize sidebar</div>
            <div className="text-xs text-slate-500">Reorder sections and hide ones you rarely use.</div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[min(60vh,420px)] space-y-1 overflow-y-auto px-3 py-3">
          {order.map((row, index) => {
            const isHidden = hidden.has(row.path);
            return (
              <div
                key={row.path}
                className={cn(
                  'flex items-center gap-2 rounded-lg border px-2.5 py-2',
                  isHidden
                    ? 'border-slate-100 bg-slate-50 text-slate-400'
                    : 'border-slate-200 bg-white text-slate-800'
                )}
              >
                <div className="flex shrink-0 flex-col gap-0.5">
                  <button
                    type="button"
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                    className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30"
                    title="Move up"
                    aria-label={`Move ${row.label} up`}
                  >
                    <ChevronUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={index === order.length - 1}
                    onClick={() => move(index, 1)}
                    className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30"
                    title="Move down"
                    aria-label={`Move ${row.label} down`}
                  >
                    <ChevronDown className="h-3.5 w-3.5" />
                  </button>
                </div>
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{row.label}</span>
                <button
                  type="button"
                  disabled={row.locked}
                  onClick={() => toggleHidden(row.path, row.locked)}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium',
                    row.locked
                      ? 'cursor-not-allowed text-slate-300'
                      : isHidden
                        ? 'bg-slate-200/80 text-slate-600 hover:bg-slate-300/70'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  )}
                  title={row.locked ? 'Dashboard stays visible' : isHidden ? 'Show' : 'Hide'}
                >
                  {isHidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  {row.locked ? 'Always' : isHidden ? 'Hidden' : 'Shown'}
                </button>
              </div>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">
          <button
            type="button"
            onClick={reset}
            disabled={saving || !ready}
            className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-200/70"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-200/70"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void save()}
              disabled={saving || !ready}
              className="rounded-md bg-brand-ink px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-ink/90 disabled:opacity-60"
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
