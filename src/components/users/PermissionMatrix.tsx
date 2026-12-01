import { useMemo } from 'react';
import { MATRIX_GROUPS } from '../../lib/permissionAliases';

type Props = {
  selected: Set<string>;
  roleGranted?: Set<string>;
  onChange: (next: Set<string>) => void;
  readOnly?: boolean;
  /** Filter groups/resources/verbs (case-insensitive). */
  filter?: string;
  className?: string;
};

export function PermissionMatrix({
  selected,
  roleGranted,
  onChange,
  readOnly,
  filter = '',
  className,
}: Props) {
  const toggle = (name: string) => {
    if (readOnly) return;
    const next = new Set(selected);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    onChange(next);
  };

  const grantAllInResource = (resource: string, verbs: string[]) => {
    if (readOnly) return;
    const next = new Set(selected);
    for (const v of verbs) next.add(`${resource}:${v}`);
    onChange(next);
  };

  const clearResource = (resource: string, verbs: string[]) => {
    if (readOnly) return;
    const next = new Set(selected);
    for (const v of verbs) next.delete(`${resource}:${v}`);
    onChange(next);
  };

  const q = filter.trim().toLowerCase();

  const groups = useMemo(() => {
    if (!q) return MATRIX_GROUPS;
    return MATRIX_GROUPS.map((group) => {
      const resources = group.resources
        .map((res) => {
          const verbs = res.verbs.filter((verb) => {
            const name = `${res.resource}:${verb}`;
            return (
              verb.toLowerCase().includes(q) ||
              name.toLowerCase().includes(q) ||
              res.label.toLowerCase().includes(q) ||
              res.resource.toLowerCase().includes(q) ||
              group.label.toLowerCase().includes(q)
            );
          });
          // If group/resource label matches, show all verbs for that resource
          const labelHit =
            group.label.toLowerCase().includes(q) ||
            res.label.toLowerCase().includes(q) ||
            res.resource.toLowerCase().includes(q);
          return {
            ...res,
            verbs: labelHit ? res.verbs : verbs,
          };
        })
        .filter((res) => res.verbs.length > 0);
      return { ...group, resources };
    }).filter((g) => g.resources.length > 0);
  }, [q]);

  return (
    <div className={className || 'space-y-4 overflow-auto pr-1'}>
      {groups.length === 0 ? (
        <div className="text-sm text-slate-500 py-6 text-center">No permissions match “{filter.trim()}”.</div>
      ) : (
        groups.map((group) => (
          <div key={group.id} className="mb-4 last:mb-0">
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">
              {group.label}
            </div>
            <div className="space-y-3">
              {group.resources.map((res) => (
                <div key={res.resource} className="border border-slate-200 rounded-md p-2 bg-white">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <div className="text-sm font-medium text-slate-800">{res.label}</div>
                    {!readOnly && (
                      <div className="flex gap-1">
                        <button
                          type="button"
                          className="text-[11px] px-1.5 py-0.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-50"
                          onClick={() => grantAllInResource(res.resource, res.verbs)}
                        >
                          All
                        </button>
                        <button
                          type="button"
                          className="text-[11px] px-1.5 py-0.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-50"
                          onClick={() => clearResource(res.resource, res.verbs)}
                        >
                          Clear
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-x-3 gap-y-1">
                    {res.verbs.map((verb) => {
                      const name = `${res.resource}:${verb}`;
                      const checked = selected.has(name);
                      const fromRole = roleGranted?.has(name) && !checked;
                      return (
                        <label
                          key={name}
                          className={`inline-flex items-center gap-1 text-xs ${
                            fromRole ? 'text-sky-700' : 'text-slate-700'
                          } ${readOnly ? 'cursor-default' : 'cursor-pointer'}`}
                          title={fromRole ? 'Granted by role (add as direct to pin)' : name}
                        >
                          <input
                            type="checkbox"
                            className="rounded border-slate-300"
                            checked={checked || !!fromRole}
                            disabled={readOnly}
                            onChange={() => toggle(name)}
                          />
                          <span>{verb}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))
      )}
    </div>
  );
}
