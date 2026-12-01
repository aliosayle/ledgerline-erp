import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import apiService from '../../services/apiService';

export type ScopeRow = {
  entityType: string;
  scopeMode: 'all' | 'include' | 'include_subtree';
  entityId?: string | null;
  pageResource?: string | null;
};

type EntityKind = 'account' | 'stock_item' | 'department' | 'job' | 'contact' | 'site';

type Hit = { id: string; label: string; isHeader?: boolean };

type Props = {
  entityType: EntityKind;
  label: string;
  scopes: ScopeRow[];
  onChange: (next: ScopeRow[]) => void;
};

function modeFor(scopes: ScopeRow[], entityType: string): 'all' | 'include' | 'none' {
  const rows = scopes.filter((s) => s.entityType === entityType && !s.pageResource);
  if (!rows.length) return 'none';
  if (rows.some((r) => r.scopeMode === 'all')) return 'all';
  return 'include';
}

function masterKindFor(entityType: EntityKind): 'jobs' | 'departments' | 'contacts' | null {
  if (entityType === 'job') return 'jobs';
  if (entityType === 'department') return 'departments';
  if (entityType === 'contact') return 'contacts';
  return null;
}

export function EntityScopePicker({ entityType, label, scopes, onChange }: Props) {
  const mode = modeFor(scopes, entityType);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);
  const [searching, setSearching] = useState(false);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [subtreeIds, setSubtreeIds] = useState<Set<string>>(new Set());

  const selectedIds = useMemo(() => {
    return new Set(
      scopes
        .filter(
          (s) =>
            s.entityType === entityType &&
            !s.pageResource &&
            s.scopeMode !== 'all' &&
            s.entityId
        )
        .map((s) => s.entityId as string)
    );
  }, [scopes, entityType]);

  useEffect(() => {
    const next = new Set<string>();
    for (const s of scopes) {
      if (
        s.entityType === entityType &&
        !s.pageResource &&
        s.scopeMode === 'include_subtree' &&
        s.entityId
      ) {
        next.add(s.entityId);
      }
    }
    setSubtreeIds(next);
  }, [scopes, entityType]);

  const setMode = (m: 'all' | 'include' | 'none') => {
    const others = scopes.filter((s) => s.entityType !== entityType || s.pageResource);
    if (m === 'none') {
      onChange(others);
      return;
    }
    if (m === 'all') {
      onChange([...others, { entityType, scopeMode: 'all', entityId: null }]);
      return;
    }
    const includes = scopes.filter(
      (s) => s.entityType === entityType && s.scopeMode !== 'all' && !s.pageResource
    );
    onChange([...others, ...includes]);
  };

  const rebuildIncludeScopes = (ids: Set<string>, subtrees: Set<string>) => {
    const others = scopes.filter((s) => s.entityType !== entityType || s.pageResource);
    const rows: ScopeRow[] = [];
    for (const id of ids) {
      rows.push({
        entityType,
        scopeMode: subtrees.has(id) ? 'include_subtree' : 'include',
        entityId: id,
      });
    }
    onChange([...others, ...rows]);
  };

  const toggleId = (id: string, hitLabel?: string) => {
    const next = new Set(selectedIds);
    const nextSub = new Set(subtreeIds);
    if (next.has(id)) {
      next.delete(id);
      nextSub.delete(id);
    } else {
      next.add(id);
      if (hitLabel) setLabels((prev) => ({ ...prev, [id]: hitLabel }));
    }
    rebuildIncludeScopes(next, nextSub);
  };

  const toggleSubtree = (id: string) => {
    const nextSub = new Set(subtreeIds);
    if (nextSub.has(id)) nextSub.delete(id);
    else nextSub.add(id);
    setSubtreeIds(nextSub);
    rebuildIncludeScopes(selectedIds, nextSub);
  };

  const search = useCallback(async () => {
    setSearching(true);
    try {
      if (entityType === 'account') {
        const res = await apiService.searchAccounts(q, { limit: 80 });
        setHits(
          (res.data || []).map((a: any) => ({
            id: a.id,
            label: `${a.code} — ${a.name}`,
            isHeader: Boolean(a.isHeader),
          }))
        );
      } else if (entityType === 'stock_item') {
        const res = await apiService.searchStockItems(q, { limit: 80 });
        setHits(
          (res.data || []).map((i: any) => ({
            id: i.id,
            label: `${i.itemCode || i.code || ''} — ${i.description || i.name || ''}`,
          }))
        );
      } else if (entityType === 'site') {
        const res = await apiService.searchSites(q, 80);
        setHits(
          (res.data || []).map((s: any) => ({
            id: s.id || s.code,
            label: String(s.code || s.name || s.id),
          }))
        );
      } else {
        const kind = masterKindFor(entityType);
        if (!kind) {
          setHits([]);
          return;
        }
        const res = await apiService.getMasters(kind);
        const term = q.trim().toLowerCase();
        const rows = (res.data || [])
          .filter((d: any) => {
            if (!term) return true;
            return (
              String(d.code || '')
                .toLowerCase()
                .includes(term) ||
              String(d.name || '')
                .toLowerCase()
                .includes(term)
            );
          })
          .slice(0, 80);
        setHits(
          rows.map((d: any) => ({
            id: d.id,
            label: `${d.code || ''} — ${d.name || ''}`,
          }))
        );
      }
    } catch (e: any) {
      toast.error(e.message || 'Search failed');
    } finally {
      setSearching(false);
    }
  }, [entityType, q]);

  useEffect(() => {
    if (mode !== 'include') return;
    const t = window.setTimeout(() => void search(), 250);
    return () => window.clearTimeout(t);
  }, [q, mode, search]);

  // Resolve labels for already-selected ids (best-effort)
  useEffect(() => {
    if (mode !== 'include' || !selectedIds.size) return;
    const missing = [...selectedIds].filter((id) => !labels[id]);
    if (!missing.length) return;
    void (async () => {
      const next: Record<string, string> = {};
      if (entityType === 'account') {
        for (const id of missing.slice(0, 40)) {
          try {
            const res = await apiService.getAccount(id);
            next[id] = `${res.data.code} — ${res.data.name}`;
          } catch {
            next[id] = id.slice(0, 8);
          }
        }
      } else if (entityType === 'site') {
        for (const id of missing) next[id] = id;
      } else {
        for (const id of missing) next[id] = id.slice(0, 8);
      }
      setLabels((prev) => ({ ...prev, ...next }));
    })();
  }, [mode, selectedIds, entityType, labels]);

  const selectAllFiltered = () => {
    if (!hits.length) return;
    if (!window.confirm(`Add ${hits.length} search result(s) to ${label} scope?`)) return;
    const next = new Set(selectedIds);
    const nextLabels: Record<string, string> = {};
    for (const h of hits) {
      next.add(h.id);
      nextLabels[h.id] = h.label;
    }
    setLabels((prev) => ({ ...prev, ...nextLabels }));
    rebuildIncludeScopes(next, subtreeIds);
  };

  const clearSelected = () => {
    rebuildIncludeScopes(new Set(), new Set());
  };

  return (
    <div className="border border-slate-200 rounded-md p-3 bg-white space-y-2">
      <div className="text-sm font-medium text-slate-800">{label}</div>
      <div className="flex gap-3 text-xs">
        {(['all', 'include', 'none'] as const).map((m) => (
          <label key={m} className="inline-flex items-center gap-1 cursor-pointer">
            <input
              type="radio"
              name={`scope-${entityType}`}
              checked={mode === m}
              onChange={() => setMode(m)}
            />
            {m === 'all' ? 'All' : m === 'include' ? 'Selected' : 'None'}
          </label>
        ))}
      </div>

      {mode === 'include' && (
        <div className="space-y-2">
          <div className="flex gap-2">
            <input
              className="flex-1 text-xs border border-slate-300 rounded px-2 py-1.5"
              placeholder={`Search ${label.toLowerCase()}…`}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <button
              type="button"
              className="text-xs px-2 py-1 rounded border border-slate-300 hover:bg-slate-50"
              onClick={() => void search()}
              disabled={searching}
            >
              {searching ? '…' : 'Search'}
            </button>
          </div>
          <div className="flex gap-2 text-[11px]">
            <button
              type="button"
              className="px-2 py-1 rounded border border-slate-300 hover:bg-slate-50"
              onClick={selectAllFiltered}
              disabled={!hits.length}
            >
              Select all filtered ({hits.length})
            </button>
            <button
              type="button"
              className="px-2 py-1 rounded border border-slate-300 hover:bg-slate-50"
              onClick={clearSelected}
              disabled={!selectedIds.size}
            >
              Clear selected
            </button>
            <span className="self-center text-slate-500">{selectedIds.size} selected</span>
          </div>

          <div className="max-h-40 overflow-auto border border-slate-100 rounded text-xs">
            {hits.map((h) => (
              <div
                key={h.id}
                className="flex items-center gap-2 px-2 py-1 border-b border-slate-50 hover:bg-slate-50"
              >
                <input
                  type="checkbox"
                  checked={selectedIds.has(h.id)}
                  onChange={() => toggleId(h.id, h.label)}
                />
                <span className="flex-1 truncate" title={h.label}>
                  {h.label}
                </span>
                {entityType === 'account' && selectedIds.has(h.id) && (
                  <label className="inline-flex items-center gap-1 text-[10px] text-slate-600 shrink-0">
                    <input
                      type="checkbox"
                      checked={subtreeIds.has(h.id)}
                      onChange={() => toggleSubtree(h.id)}
                    />
                    +children
                  </label>
                )}
              </div>
            ))}
            {!hits.length && (
              <div className="px-2 py-3 text-slate-400">Type to search…</div>
            )}
          </div>

          {selectedIds.size > 0 && (
            <div className="text-[11px] text-slate-600">
              Selected:{' '}
              {[...selectedIds]
                .slice(0, 12)
                .map((id) => labels[id] || id.slice(0, 8))
                .join('; ')}
              {selectedIds.size > 12 ? ` (+${selectedIds.size - 12} more)` : ''}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
