import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import { PermissionMatrix } from './PermissionMatrix';

type RoleOption = { id: string; code: string; name: string; description?: string | null };

type ScopeRow = {
  entityType: string;
  scopeMode: 'all' | 'include' | 'include_subtree';
  entityId?: string | null;
  pageResource?: string | null;
};

type Props = {
  userId: string;
  username: string;
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
};

const ENTITY_TYPES = [
  { id: 'account', label: 'Accounts' },
  { id: 'stock_item', label: 'Stock items' },
  { id: 'department', label: 'Departments' },
] as const;

export function UserAccessDrawer({ userId, username, open, onClose, onSaved }: Props) {
  const [tab, setTab] = useState<'roles' | 'matrix' | 'scopes' | 'preview'>('roles');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [allRoles, setAllRoles] = useState<Array<RoleOption & { permissionNames?: string[] }>>([]);
  const [selectedRoleIds, setSelectedRoleIds] = useState<Set<string>>(new Set());
  const [directPerms, setDirectPerms] = useState<Set<string>>(new Set());
  const [rolePerms, setRolePerms] = useState<Set<string>>(new Set());
  const [scopes, setScopes] = useState<ScopeRow[]>([]);
  const [effective, setEffective] = useState<string[]>([]);
  const [effectiveIsAdmin, setEffectiveIsAdmin] = useState(false);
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
      setEffective(access.effectivePermissions || []);
      setEffectiveIsAdmin(!!access.effectiveIsAdmin);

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

  const scopeModeFor = (entityType: string): 'all' | 'include' | 'none' => {
    const rows = scopes.filter((s) => s.entityType === entityType && !s.pageResource);
    if (!rows.length) return 'none';
    if (rows.some((r) => r.scopeMode === 'all')) return 'all';
    return 'include';
  };

  const setScopeMode = (entityType: string, mode: 'all' | 'include' | 'none') => {
    const others = scopes.filter((s) => s.entityType !== entityType || s.pageResource);
    if (mode === 'none') {
      setScopes(others);
      return;
    }
    if (mode === 'all') {
      setScopes([...others, { entityType, scopeMode: 'all', entityId: null }]);
      return;
    }
    // include — keep existing include rows or start empty allowlist
    const includes = scopes.filter(
      (s) => s.entityType === entityType && s.scopeMode !== 'all' && !s.pageResource
    );
    setScopes([...others, ...(includes.length ? includes : [])]);
  };

  const save = async () => {
    setSaving(true);
    try {
      const res = await apiService.updateUserAccess(userId, {
        roleIds: [...selectedRoleIds],
        directPermissionNames: [...directPerms],
        scopes,
      });
      setEffective(res.data.effectivePermissions || []);
      setEffectiveIsAdmin(!!res.data.effectiveIsAdmin);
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
        { id: 'preview' as const, label: 'Preview' },
      ] as const,
    []
  );

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30">
      <button type="button" className="flex-1 cursor-default" aria-label="Close" onClick={onClose} />
      <div className="w-full max-w-xl h-full bg-slate-50 shadow-xl border-l border-slate-200 flex flex-col">
        <div className="px-4 py-3 border-b border-slate-200 bg-white flex items-center justify-between">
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

        <div className="px-4 pt-2 flex gap-1 border-b border-slate-200 bg-white">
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

        <div className="flex-1 overflow-auto p-4">
          {loading ? (
            <div className="text-sm text-slate-500">Loading…</div>
          ) : tab === 'roles' ? (
            <div className="space-y-3">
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
            <div>
              <div className="text-xs text-slate-500 mb-2">
                Direct grants on top of roles. Sky tint = from role (not stored as direct until checked).
              </div>
              <PermissionMatrix
                selected={directPerms}
                roleGranted={rolePerms}
                onChange={setDirectPerms}
              />
            </div>
          ) : tab === 'scopes' ? (
            <div className="space-y-3">
              <div className="text-xs text-slate-500">
                Global entity scopes (v1). Empty = fail closed for scoped resources. Use All or Selected
                (include list / subtree in later tighten).
              </div>
              {ENTITY_TYPES.map((et) => {
                const mode = scopeModeFor(et.id);
                return (
                  <div key={et.id} className="border border-slate-200 rounded-md p-3 bg-white">
                    <div className="text-sm font-medium text-slate-800 mb-2">{et.label}</div>
                    <div className="flex gap-3 text-xs">
                      {(['all', 'include', 'none'] as const).map((m) => (
                        <label key={m} className="inline-flex items-center gap-1 cursor-pointer">
                          <input
                            type="radio"
                            name={`scope-${et.id}`}
                            checked={mode === m}
                            onChange={() => setScopeMode(et.id, m)}
                          />
                          {m === 'all' ? 'All' : m === 'include' ? 'Selected' : 'None'}
                        </label>
                      ))}
                    </div>
                    {mode === 'include' && (
                      <div className="mt-2 text-[11px] text-amber-700">
                        Selected mode is ready in the API. Bulk CoA/item pickers land with Phase 3 scope
                        enforcement UI; until then assign via role defaults (All) or leave None.
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="space-y-2">
              <div className="text-sm">
                Admin (server):{' '}
                <span className="font-medium">{effectiveIsAdmin ? 'yes' : 'no'}</span>
              </div>
              <div className="text-xs text-slate-500">
                {selectedRoleIds.size} role(s) · {directPerms.size} direct · {scopes.length} scope
                row(s)
              </div>
              <div className="max-h-[50vh] overflow-auto border border-slate-200 rounded bg-white p-2 text-[11px] font-mono text-slate-700">
                {(effective.length ? effective : [...directPerms].sort()).map((p) => (
                  <div key={p}>{p}</div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="px-4 py-3 border-t border-slate-200 bg-white flex justify-end gap-2">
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
