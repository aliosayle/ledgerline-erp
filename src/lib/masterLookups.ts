import CustomStore from 'devextreme/data/custom_store';
import apiService from '../services/apiService';

export type MasterLookupKind = 'jobs' | 'contacts' | 'departments' | 'transaction_types';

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
