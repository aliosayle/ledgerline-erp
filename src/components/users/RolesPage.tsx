import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import { PermissionMatrix } from './PermissionMatrix';

type Role = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissionNames: string[];
  userCount: number;
};

export function RolesPage() {
  const [roles, setRoles] = useState<Role[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [perms, setPerms] = useState<Set<string>>(new Set());
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [creating, setCreating] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [saving, setSaving] = useState(false);

  const selected = useMemo(
    () => roles.find((r) => r.id === selectedId) || null,
    [roles, selectedId]
  );

  const load = useCallback(async () => {
    try {
      const res = await apiService.getRoles();
      setRoles(res.data);
      setSelectedId((prev) => prev || (res.data[0]?.id ?? null));
    } catch (e: any) {
      toast.error(e.message || 'Failed to load roles');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!selected) {
      setPerms(new Set());
      setName('');
      setDescription('');
      return;
    }
    setPerms(new Set(selected.permissionNames || []));
    setName(selected.name);
    setDescription(selected.description || '');
  }, [selected]);

  const save = async () => {
    if (!selected) return;
    setSaving(true);
    try {
      await apiService.updateRole(selected.id, {
        name,
        description,
        permissionNames: [...perms],
      });
      toast.success('Role updated');
      await load();
    } catch (e: any) {
      toast.error(e.message || 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const create = async () => {
    if (!newCode.trim() || !newName.trim()) {
      toast.error('Code and name required');
      return;
    }
    setSaving(true);
    try {
      const res = await apiService.createRole({
        code: newCode.trim(),
        name: newName.trim(),
        permissionNames: [],
      });
      toast.success('Role created');
      setCreating(false);
      setNewCode('');
      setNewName('');
      await load();
      setSelectedId(res.data.id);
    } catch (e: any) {
      toast.error(e.message || 'Create failed');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!selected || selected.isSystem) return;
    if (!window.confirm(`Delete role “${selected.name}”?`)) return;
    setSaving(true);
    try {
      await apiService.deleteRole(selected.id);
      toast.success('Role deleted');
      setSelectedId(null);
      await load();
    } catch (e: any) {
      toast.error(e.message || 'Delete failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="h-full flex min-h-0 bg-slate-50">
      <div className="w-64 border-r border-slate-200 bg-white flex flex-col min-h-0">
        <div className="p-2 border-b border-slate-200 flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-600 uppercase tracking-wide">Roles</span>
          <button
            type="button"
            className="text-xs px-2 py-1 rounded border border-slate-200 hover:bg-slate-50"
            onClick={() => setCreating((v) => !v)}
          >
            New
          </button>
        </div>
        {creating && (
          <div className="p-2 border-b border-slate-200 space-y-1.5 bg-slate-50">
            <input
              className="w-full text-xs border border-slate-300 rounded px-2 py-1"
              placeholder="code (e.g. warehouse)"
              value={newCode}
              onChange={(e) => setNewCode(e.target.value)}
            />
            <input
              className="w-full text-xs border border-slate-300 rounded px-2 py-1"
              placeholder="Display name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <button
              type="button"
              className="w-full text-xs py-1.5 rounded bg-slate-900 text-white disabled:opacity-50"
              disabled={saving}
              onClick={() => void create()}
            >
              Create
            </button>
          </div>
        )}
        <div className="flex-1 overflow-auto">
          {roles.map((r) => (
            <button
              key={r.id}
              type="button"
              className={`w-full text-left px-3 py-2 border-b border-slate-100 text-sm ${
                selectedId === r.id ? 'bg-slate-100 font-medium' : 'hover:bg-slate-50'
              }`}
              onClick={() => setSelectedId(r.id)}
            >
              <div className="text-slate-900">{r.name}</div>
              <div className="text-[11px] text-slate-500">
                {r.code}
                {r.isSystem ? ' · system' : ''} · {r.userCount} user
                {r.userCount === 1 ? '' : 's'}
              </div>
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 min-w-0 flex flex-col min-h-0">
        {!selected ? (
          <div className="p-4 text-sm text-slate-500">Select a role</div>
        ) : (
          <>
            <div className="p-3 border-b border-slate-200 bg-white space-y-2">
              <div className="flex flex-wrap gap-2 items-end">
                <label className="flex-1 min-w-[140px]">
                  <span className="block text-[11px] text-slate-500 mb-0.5">Name</span>
                  <input
                    className="w-full text-sm border border-slate-300 rounded px-2 py-1.5"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <label className="flex-[2] min-w-[180px]">
                  <span className="block text-[11px] text-slate-500 mb-0.5">Description</span>
                  <input
                    className="w-full text-sm border border-slate-300 rounded px-2 py-1.5"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="text-sm px-3 py-1.5 rounded bg-slate-900 text-white disabled:opacity-50"
                  disabled={saving}
                  onClick={() => void save()}
                >
                  Save
                </button>
                {!selected.isSystem && (
                  <button
                    type="button"
                    className="text-sm px-3 py-1.5 rounded border border-red-300 text-red-700 hover:bg-red-50 disabled:opacity-50"
                    disabled={saving}
                    onClick={() => void remove()}
                  >
                    Delete
                  </button>
                )}
              </div>
              <div className="text-[11px] text-slate-500">
                Code <span className="font-mono">{selected.code}</span>
                {selected.isSystem ? ' (system — protected)' : ''}
              </div>
            </div>
            <div className="flex-1 overflow-auto p-3">
              <PermissionMatrix selected={perms} onChange={setPerms} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
