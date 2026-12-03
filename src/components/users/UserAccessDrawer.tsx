import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { TimeWindowLimits } from '../../types';
import { formatTimeWindowLabel } from '../../lib/timeWindows';
import { PermissionMatrix } from './PermissionMatrix';
import { EntityScopePicker, type ScopeRow } from './EntityScopePicker';

type RoleOption = { id: string; code: string; name: string; description?: string | null };

type Props = {
  userId: string;
  username: string;
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
};

type TwDraft = {
  resource: 'stock' | 'accounts';
  enabled: boolean;
  createBackdateDays: string;
  updateMaxAgeDays: string;
  viewHistoryDays: string;
};

function twFromApi(rows: TimeWindowLimits[] | undefined, resource: 'stock' | 'accounts'): TwDraft {
  const hit = rows?.find((r) => r.resource === resource);
  if (!hit) {
    return {
      resource,
      enabled: false,
      createBackdateDays: '',
      updateMaxAgeDays: '',
      viewHistoryDays: '',
    };
  }
  return {
    resource,
    enabled: true,
    createBackdateDays: hit.createBackdateDays == null ? '' : String(hit.createBackdateDays),
    updateMaxAgeDays: hit.updateMaxAgeDays == null ? '' : String(hit.updateMaxAgeDays),
    viewHistoryDays: hit.viewHistoryDays == null ? '' : String(hit.viewHistoryDays),
  };
}

function parseDaysField(raw: string): number | null {
  const t = raw.trim();
  if (t === '') return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.floor(n);
}

function draftsToPayload(drafts: TwDraft[]): TimeWindowLimits[] {
  return drafts
    .filter((d) => d.enabled)
    .map((d) => ({
      resource: d.resource,
      createBackdateDays: parseDaysField(d.createBackdateDays),
      updateMaxAgeDays: parseDaysField(d.updateMaxAgeDays),
      viewHistoryDays: parseDaysField(d.viewHistoryDays),
    }));
}

export function UserAccessDrawer({ userId, username, open, onClose, onSaved }: Props) {
  const [tab, setTab] = useState<'roles' | 'matrix' | 'scopes' | 'time' | 'preview'>('roles');
  const [permFilter, setPermFilter] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [allRoles, setAllRoles] = useState<Array<RoleOption & { permissionNames?: string[] }>>([]);
  const [selectedRoleIds, setSelectedRoleIds] = useState<Set<string>>(new Set());
  const [directPerms, setDirectPerms] = useState<Set<string>>(new Set());
  const [rolePerms, setRolePerms] = useState<Set<string>>(new Set());
  const [scopes, setScopes] = useState<ScopeRow[]>([]);
  const [timeWindows, setTimeWindows] = useState<TwDraft[]>([
    twFromApi(undefined, 'stock'),
    twFromApi(undefined, 'accounts'),
  ]);
  const [effective, setEffective] = useState<string[]>([]);
  const [effectiveIsAdmin, setEffectiveIsAdmin] = useState(false);
  const [effectiveTimeWindows, setEffectiveTimeWindows] = useState<TimeWindowLimits[]>([]);
  const [cloneFromId, setCloneFromId] = useState('');
  const [users, setUsers] = useState<Array<{ id: string; username: string }>>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [rolesRes, accessRes, usersRes] = await Promise.all([
        apiService.getRoles(),
        apiService.getUserAccess(userId),
        apiService.getUsers(),
      ]);
      const roleList = rolesRes.data.map((r: any) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        description: r.description,
        permissionNames: r.permissionNames || [],
      }));
      setAllRoles(roleList);
      const access = accessRes.data;
      const selectedIds = new Set<string>((access.roles || []).map((r: any) => r.id));
      setSelectedRoleIds(selectedIds);
      setDirectPerms(new Set(access.directPermissionNames || []));
      setScopes(
        (access.scopes || []).map((s: any) => ({
          entityType: s.entityType,
          scopeMode: s.scopeMode,
          entityId: s.entityId,
          pageResource: s.pageResource,
        }))
      );
      const twRows = (access.timeWindows || []) as TimeWindowLimits[];
      setTimeWindows([twFromApi(twRows, 'stock'), twFromApi(twRows, 'accounts')]);
      setEffective(access.effectivePermissions || []);
      setEffectiveIsAdmin(!!access.effectiveIsAdmin);
      setEffectiveTimeWindows((access.effectiveTimeWindows || []) as TimeWindowLimits[]);

      const roleGranted = new Set<string>();
      for (const role of roleList) {
        if (selectedIds.has(role.id)) {
          for (const n of role.permissionNames || []) roleGranted.add(n);
        }
      }
      setRolePerms(roleGranted);
      setUsers(
        (usersRes.data || [])
          .filter((u: any) => u.id !== userId)
          .map((u: any) => ({ id: u.id, username: u.username }))
      );
    } catch (e: any) {
      toast.error(e.message || 'Failed to load access');
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  useEffect(() => {
    const roleGranted = new Set<string>();
    for (const role of allRoles) {
      if (!selectedRoleIds.has(role.id)) continue;
      for (const n of role.permissionNames || []) roleGranted.add(n);
    }
    setRolePerms(roleGranted);
  }, [selectedRoleIds, allRoles]);

  const save = async () => {
    setSaving(true);
    try {
      const res = await apiService.updateUserAccess(userId, {
        roleIds: [...selectedRoleIds],
        directPermissionNames: [...directPerms],
        scopes,
        timeWindows: draftsToPayload(timeWindows),
      });
      setEffective(res.data.effectivePermissions || []);
      setEffectiveIsAdmin(!!res.data.effectiveIsAdmin);
      setEffectiveTimeWindows((res.data.effectiveTimeWindows || []) as TimeWindowLimits[]);
      const savedTw = (res.data.timeWindows || []) as TimeWindowLimits[];
      setTimeWindows([twFromApi(savedTw, 'stock'), twFromApi(savedTw, 'accounts')]);
      toast.success('Access saved');
      onSaved?.();
    } catch (e: any) {
      toast.error(e.message || 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const clone = async () => {
    if (!cloneFromId) return;
    setSaving(true);
    try {
      await apiService.cloneUserAccess(userId, cloneFromId);
      toast.success('Access cloned');
      await load();
      onSaved?.();
    } catch (e: any) {
      toast.error(e.message || 'Clone failed');
    } finally {
      setSaving(false);
    }
  };

  const tabs = useMemo(
    () =>
      [
        { id: 'roles' as const, label: 'Roles' },
        { id: 'matrix' as const, label: 'Pages & verbs' },
        { id: 'scopes' as const, label: 'Scopes' },
        { id: 'time' as const, label: 'Time windows' },
        { id: 'preview' as const, label: 'Preview' },
      ] as const,
    []
  );

  const setTwField = (
    resource: 'stock' | 'accounts',
    field: keyof TwDraft,
    value: string | boolean
  ) => {
    setTimeWindows((prev) =>
      prev.map((row) => (row.resource === resource ? { ...row, [field]: value } : row))
    );
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30">
      <button type="button" className="flex-1 cursor-default" aria-label="Close" onClick={onClose} />
      <div className="flex h-full w-full max-w-xl flex-col bg-slate-50 shadow-xl border-l border-slate-200">
        <div className="shrink-0 px-4 py-3 border-b border-slate-200 bg-white flex items-center justify-between">
          <div>
            <div className="text-sm font-semibold text-slate-900">Edit access</div>
            <div className="text-xs text-slate-500">{username}</div>
          </div>
          <button
            type="button"
            className="text-slate-500 hover:text-slate-800 text-sm px-2 py-1"
            onClick={onClose}
          >
            Close
          </button>
        </div>

        <div className="shrink-0 px-4 pt-2 flex gap-1 border-b border-slate-200 bg-white">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`px-3 py-2 text-xs font-medium border-b-2 -mb-px ${
                tab === t.id
                  ? 'border-slate-800 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Fills viewport between tabs and Cancel/Save; scrolls inside */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-4">
          {loading ? (
            <div className="text-sm text-slate-500">Loading…</div>
          ) : tab === 'roles' ? (
            <div className="min-h-0 flex-1 space-y-3 overflow-auto pr-0.5">
              <div className="text-xs text-slate-500">
                Multi-role union. Assigning a role copies its default scopes when the user has none
                for that entity type.
              </div>
              {allRoles.map((role) => {
                const checked = selectedRoleIds.has(role.id);
                return (
                  <label
                    key={role.id}
                    className="flex items-start gap-2 p-2 rounded border border-slate-200 bg-white cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={checked}
                      onChange={() => {
                        const next = new Set(selectedRoleIds);
                        if (next.has(role.id)) next.delete(role.id);
                        else next.add(role.id);
                        setSelectedRoleIds(next);
                      }}
                    />
                    <div>
                      <div className="text-sm font-medium text-slate-800">{role.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {role.code}
                        {role.description ? ` — ${role.description}` : ''}
                      </div>
                    </div>
                  </label>
                );
              })}
              <div className="pt-3 border-t border-slate-200">
                <div className="text-xs font-medium text-slate-700 mb-1">Clone from user</div>
                <div className="flex gap-2">
                  <select
                    className="flex-1 text-sm border border-slate-300 rounded px-2 py-1.5 bg-white"
                    value={cloneFromId}
                    onChange={(e) => setCloneFromId(e.target.value)}
                  >
                    <option value="">Select user…</option>
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.username}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="text-sm px-3 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50"
                    disabled={!cloneFromId || saving}
                    onClick={() => void clone()}
                  >
                    Clone
                  </button>
                </div>
              </div>
            </div>
          ) : tab === 'matrix' ? (
            <div className="flex min-h-0 flex-1 flex-col gap-2">
              <div className="shrink-0 text-xs text-slate-500">
                Direct grants on top of roles. Sky tint = from role (not stored as direct until
                checked).
              </div>
              <div className="shrink-0">
                <label className="sr-only" htmlFor="access-perm-search">
                  Search permissions
                </label>
                <input
                  id="access-perm-search"
                  type="search"
                  value={permFilter}
                  onChange={(e) => setPermFilter(e.target.value)}
                  placeholder="Search permissions (page, verb, resource…)"
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-800 placeholder:text-slate-400 focus:border-slate-500 focus:outline-none focus:ring-1 focus:ring-slate-400"
                  autoComplete="off"
                />
              </div>
              <PermissionMatrix
                selected={directPerms}
                roleGranted={rolePerms}
                onChange={setDirectPerms}
                filter={permFilter}
                className="min-h-0 flex-1 space-y-4 overflow-auto pr-1"
              />
            </div>
          ) : tab === 'scopes' ? (
            <div className="min-h-0 flex-1 space-y-3 overflow-auto pr-0.5">
              <div className="text-xs text-slate-500">
                Empty (None) = fail closed. Account scopes are orthogonal: <strong>view</strong> gates
                Chart of Accounts; <strong>create/post</strong> gates voucher/journal/SO/PO party.
                If create/post is unset, it falls back to the view scope (legacy).
              </div>
              <EntityScopePicker
                entityType="account"
                label="Accounts — view (Chart of Accounts)"
                scopes={scopes}
                onChange={setScopes}
              />
              <EntityScopePicker
                entityType="account_transact"
                label="Accounts — create / post (party on vouchers & docs)"
                scopes={scopes}
                onChange={setScopes}
              />
              <EntityScopePicker
                entityType="stock_item"
                label="Stock items"
                scopes={scopes}
                onChange={setScopes}
              />
              <EntityScopePicker
                entityType="department"
                label="Departments"
                scopes={scopes}
                onChange={setScopes}
              />
              <EntityScopePicker
                entityType="job"
                label="Jobs"
                scopes={scopes}
                onChange={setScopes}
              />
              <EntityScopePicker
                entityType="contact"
                label="Contacts"
                scopes={scopes}
                onChange={setScopes}
              />
              <EntityScopePicker
                entityType="site"
                label="Sites"
                scopes={scopes}
                onChange={setScopes}
              />
            </div>
          ) : tab === 'time' ? (
            <div className="min-h-0 flex-1 space-y-4 overflow-auto pr-0.5">
              <div className="text-xs text-slate-500">
                Day counts from today. Empty field = unlimited. Unchecked resource = inherit role
                defaults (stock clerk / cashier seed: create 2d, update 5d, view 365d). View window
                hides old movement rows but qty / Free / on-hand / running balances still use full
                history on the server.
              </div>
              {timeWindows.map((tw) => (
                <div
                  key={tw.resource}
                  className="rounded border border-slate-200 bg-white p-3 space-y-2"
                >
                  <label className="flex items-center gap-2 text-sm font-medium text-slate-800">
                    <input
                      type="checkbox"
                      checked={tw.enabled}
                      onChange={(e) => setTwField(tw.resource, 'enabled', e.target.checked)}
                    />
                    {tw.resource === 'stock' ? 'Stock (ops + movements)' : 'Accounts (vouchers / journals + movements)'}
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        ['createBackdateDays', 'Create backdate (days)'],
                        ['updateMaxAgeDays', 'Update max age (days)'],
                        ['viewHistoryDays', 'View history (days)'],
                      ] as const
                    ).map(([field, label]) => (
                      <label key={field} className="text-[11px] text-slate-600 space-y-1">
                        <span>{label}</span>
                        <input
                          type="number"
                          min={0}
                          disabled={!tw.enabled}
                          className="w-full rounded border border-slate-300 px-2 py-1.5 text-sm disabled:bg-slate-100"
                          value={tw[field]}
                          placeholder="∞"
                          onChange={(e) => setTwField(tw.resource, field, e.target.value)}
                        />
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col gap-2">
              <div className="shrink-0 text-sm">
                Admin (server):{' '}
                <span className="font-medium">{effectiveIsAdmin ? 'yes' : 'no'}</span>
              </div>
              <div className="shrink-0 text-xs text-slate-500">
                {selectedRoleIds.size} role(s) · {directPerms.size} direct · {scopes.length} scope
                row(s) · {draftsToPayload(timeWindows).length} time window(s)
              </div>
              <div className="shrink-0 rounded border border-slate-200 bg-white p-2 text-[11px] text-slate-700 space-y-1">
                <div className="font-medium text-slate-800">Effective time windows</div>
                {effectiveIsAdmin ? (
                  <div>Admin — unlimited</div>
                ) : effectiveTimeWindows.length ? (
                  effectiveTimeWindows.map((w) => (
                    <div key={w.resource}>
                      {w.resource}: create {formatTimeWindowLabel(w.createBackdateDays)} · update{' '}
                      {formatTimeWindowLabel(w.updateMaxAgeDays)} · view{' '}
                      {formatTimeWindowLabel(w.viewHistoryDays)}
                    </div>
                  ))
                ) : (
                  <div>Unlimited (no role/user windows)</div>
                )}
              </div>
              <div className="min-h-0 flex-1 overflow-auto border border-slate-200 rounded bg-white p-2 text-[11px] font-mono text-slate-700">
                {(effective.length ? effective : [...directPerms].sort()).map((p) => (
                  <div key={p}>{p}</div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="shrink-0 px-4 py-3 border-t border-slate-200 bg-white flex justify-end gap-2">
          <button
            type="button"
            className="text-sm px-3 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="text-sm px-3 py-1.5 rounded bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
            disabled={saving || loading}
            onClick={() => void save()}
          >
            {saving ? 'Saving…' : 'Save access'}
          </button>
        </div>
      </div>
    </div>
  );
}
