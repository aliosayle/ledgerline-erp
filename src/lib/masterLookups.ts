import CustomStore from 'devextreme/data/custom_store';
import apiService from '../services/apiService';

export type MasterLookupKind = 'jobs' | 'contacts' | 'departments' | 'transaction_types';

type StabilizedEl = HTMLElement & { __atlasSelectStabilize?: boolean };

/**
 * Stop dropdown-arrow mousedown/click from bubbling to a wrapping <label>
 * or the field (openOnFieldClick), which toggles the list closed again.
 * Attach once per SelectBox/DropDownEditor root element.
 */
export function stabilizeSelectDropdownOpen(element: Element | null | undefined) {
  const el = element as StabilizedEl | null;
  if (!el || el.__atlasSelectStabilize) return;
  el.__atlasSelectStabilize = true;
  const stopIfArrow = (ev: Event) => {
    const t = ev.target as HTMLElement | null;
    if (t?.closest?.('.dx-dropdowneditor-button, .dx-dropdowneditor-icon, .dx-clear-button-area')) {
      ev.stopPropagation();
    }
  };
  // Bubble phase: DX button handlers run first; label/field must not see the gesture.
  el.addEventListener('mousedown', stopIfArrow, false);
  el.addEventListener('click', stopIfArrow, false);
}

/** DX onInitialized / editorOptions.onInitialized hook. */
export function masterSelectInitialized(e: { element?: Element | null; component?: unknown }) {
  stabilizeSelectDropdownOpen(e?.element ?? null);
}

/** Merge onto SelectBox / editorOptions so arrow-click stays open. */
export function withMasterSelectStability<T extends Record<string, any>>(props: T): T {
  const prevInit = props.onInitialized;
  return {
    ...props,
    onInitialized: (e: any) => {
      masterSelectInitialized(e);
      if (typeof prevInit === 'function') prevInit(e);
    },
  };
}

/** Searchable DX CustomStore for voucher/job/contact/department lookups (value = name). */
export function masterLookupStore(kind: MasterLookupKind) {
  return new CustomStore({
    key: 'id',
    useDefaultSearch: false,
    byKey: async (key: string) => ({ id: String(key), name: String(key) }),
    load: async (opts) => {
      const q = String(opts.searchValue ?? '').trim();
      return (await apiService.getLookups(kind, q || undefined)).data || [];
    },
  });
}

export function masterLookupDisplay(r: { id?: string; name?: string } | string | null | undefined) {
  if (!r) return '';
  if (typeof r === 'string') return r;
  return String(r.name || r.id || '');
}

/** Site/warehouse lookup (value = site_code). */
export function siteLookupStore() {
  return new CustomStore({
    key: 'code',
    useDefaultSearch: false,
    byKey: async (key: string) => {
      const code = String(key || '').trim();
      if (!code) return { id: '', code: '', name: '' };
      const rows = (await apiService.searchSites(code, 20)).data || [];
      return rows.find((r) => r.code === code) || rows[0] || { id: code, code, name: code };
    },
    load: async (opts) => {
      const q = String(opts.searchValue ?? '').trim();
      return (await apiService.searchSites(q, 80)).data || [];
    },
  });
}

export function siteLookupDisplay(
  s: { code?: string; name?: string; id?: string } | string | null | undefined
) {
  if (!s) return '';
  if (typeof s === 'string') return s;
  const name = String(s.name || '').trim();
  const code = String(s.code || s.id || '').trim();
  if (name && code && name !== code) return `${code} — ${name}`;
  return name || code;
}

/** MASDAR / Source lookup (value = Minerva DETDESCR id / source_id). */
export function stockSourceLookupStore() {
  return new CustomStore({
    key: 'id',
    useDefaultSearch: false,
    byKey: async (key: string) => {
      const id = String(key || '').trim();
      if (!id) return { id: '', name: '' };
      const rows = (await apiService.getStockSourceLookups(id)).data || [];
      return rows.find((r) => String(r.id) === id) || { id, name: id };
    },
    load: async (opts) => {
      const q = String(opts.searchValue ?? '').trim();
      return (await apiService.getStockSourceLookups(q || undefined)).data || [];
    },
  });
}
