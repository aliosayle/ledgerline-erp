/** Prefer same-origin `/api/v1` (Vite proxies to Express) so LAN hosts work. */
function resolveApiBase(): string {
  const env = import.meta.env.VITE_API_BASE_URL as string | undefined;
  if (env && env.trim()) return env.replace(/\/$/, '');
  if (typeof window !== 'undefined' && window.location?.hostname) {
    const { protocol, hostname } = window.location;
    // Dev: talk to API on same host, port 3010 (works for localhost and LAN IPs)
    if (hostname === 'localhost' || hostname === '127.0.0.1') {
      return `${protocol}//${hostname}:3010/api/v1`;
    }
    return `${protocol}//${hostname}:3010/api/v1`;
  }
  return '/api/v1';
}

const API_BASE = resolveApiBase();

class ApiService {
  private token: string | null = localStorage.getItem('ledgerline_token');

  setToken(token: string | null) {
    this.token = token;
    if (token) localStorage.setItem('ledgerline_token', token);
    else localStorage.removeItem('ledgerline_token');
  }

  getToken() {
    return this.token;
  }

  private async request<T>(path: string, options: RequestInit = {}): Promise<T> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(options.headers as Record<string, string> | undefined),
    };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;

    const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json.error || `Request failed (${res.status})`);
    }
    return json as T;
  }

  login(username: string, password: string) {
    return this.request<{ success: boolean; data: { token: string; user: any } }>(
      '/auth/login',
      { method: 'POST', body: JSON.stringify({ username, password }) }
    );
  }

  profile() {
    return this.request<{ success: boolean; data: { user: any } }>('/auth/profile');
  }

  getUsers() {
    return this.request<{ success: boolean; data: any[] }>('/users');
  }

  createUser(body: any) {
    return this.request<{ success: boolean; data: any }>('/users', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  updateUser(id: string, body: any) {
    return this.request<{ success: boolean; data: any }>(`/users/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  }

  getPermissions() {
    return this.request<{ success: boolean; data: any[] }>('/users/permissions/catalog');
  }

  getRoles() {
    return this.request<{ success: boolean; data: any[] }>('/roles');
  }

  getRole(id: string) {
    return this.request<{ success: boolean; data: any }>(`/roles/${encodeURIComponent(id)}`);
  }

  createRole(body: any) {
    return this.request<{ success: boolean; data: any }>('/roles', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  updateRole(id: string, body: any) {
    return this.request<{ success: boolean; data: any }>(`/roles/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  }

  deleteRole(id: string) {
    return this.request<{ success: boolean }>(`/roles/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }

  getUserAccess(userId: string) {
    return this.request<{ success: boolean; data: any }>(
      `/users/${encodeURIComponent(userId)}/access`
    );
  }

  updateUserAccess(userId: string, body: any) {
    return this.request<{ success: boolean; data: any }>(
      `/users/${encodeURIComponent(userId)}/access`,
      { method: 'PUT', body: JSON.stringify(body) }
    );
  }

  cloneUserAccess(toUserId: string, fromUserId: string) {
    return this.request<{ success: boolean; data: any }>(
      `/users/${encodeURIComponent(toUserId)}/access/clone`,
      { method: 'POST', body: JSON.stringify({ fromUserId }) }
    );
  }

  getAuditLogs() {
    return this.request<{ success: boolean; data: any[] }>('/audit-logs');
  }

  getCurrencies() {
    return this.request<{ success: boolean; data: any[] }>('/currencies');
  }

  getCurrencyRateHistory(id: string) {
    return this.request<{ success: boolean; data: any[] }>(
      `/currencies/${encodeURIComponent(id)}/history`
    );
  }

  createCurrency(body: any) {
    return this.request<{ success: boolean; data: any }>('/currencies', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  updateCurrency(id: string, body: any) {
    return this.request<{ success: boolean; data: any }>(`/currencies/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  }

  deleteCurrency(id: string) {
    return this.request<{ success: boolean }>(`/currencies/${id}`, { method: 'DELETE' });
  }

  getAccounts() {
    return this.request<{ success: boolean; data: any[] }>('/accounts');
  }

  getAccount(id: string, opts?: { scope?: 'view' | 'transact' }) {
    const params = new URLSearchParams();
    if (opts?.scope) params.set('scope', opts.scope);
    const qs = params.toString();
    return this.request<{ success: boolean; data: any }>(
      `/accounts/${encodeURIComponent(id)}${qs ? `?${qs}` : ''}`
    );
  }

  searchAccounts(
    q: string,
    opts?: {
      limit?: number;
      excludeId?: string | null;
      postableOnly?: boolean;
      /** Override active filter (postable defaults to active-only). */
      activeOnly?: boolean;
      /** view = CoA browse; transact = create/post party picker */
      scope?: 'view' | 'transact';
    }
  ) {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (opts?.limit) params.set('limit', String(opts.limit));
    if (opts?.excludeId) params.set('excludeId', opts.excludeId);
    if (opts?.postableOnly) params.set('postableOnly', '1');
    if (opts?.activeOnly === true) params.set('activeOnly', '1');
    if (opts?.activeOnly === false) params.set('activeOnly', '0');
    if (opts?.scope) params.set('scope', opts.scope);
    const qs = params.toString();
    return this.request<{ success: boolean; data: any[] }>(`/accounts/search${qs ? `?${qs}` : ''}`);
  }

  createAccount(body: any) {
    return this.request<{ success: boolean; data: any }>('/accounts', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  updateAccount(id: string, body: any) {
    return this.request<{ success: boolean; data: any }>(`/accounts/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  }

  deactivateAccount(id: string) {
    return this.request<{ success: boolean; data: any }>(
      `/accounts/${encodeURIComponent(id)}/deactivate`,
      { method: 'POST' }
    );
  }

  activateAccount(id: string) {
    return this.request<{ success: boolean; data: any }>(
      `/accounts/${encodeURIComponent(id)}/activate`,
      { method: 'POST' }
    );
  }

  deleteAccount(id: string) {
    return this.request<{ success: boolean }>(`/accounts/${id}`, { method: 'DELETE' });
  }

  async downloadAccountStatementPdf(
    accountId: string,
    opts?: {
      from?: string | null;
      to?: string | null;
      includeChildren?: boolean;
      q?: string | null;
      /** Movement ids from the grid-filtered set — uses POST when present. */
      ids?: string[] | null;
      filterNote?: string | null;
    }
  ) {
    const headers: Record<string, string> = {};
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    const ids = Array.isArray(opts?.ids)
      ? opts!.ids!.map((id) => String(id || '').trim()).filter(Boolean)
      : [];
    const urlBase = `${API_BASE}/accounts/${encodeURIComponent(accountId)}/statement.pdf`;
    let res: Response;
    if (ids.length) {
      headers['Content-Type'] = 'application/json';
      res = await fetch(urlBase, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          from: opts?.from || null,
          to: opts?.to || null,
          includeChildren: Boolean(opts?.includeChildren),
          q: opts?.q || null,
          ids,
          filterNote: opts?.filterNote || null,
        }),
      });
    } else {
      const params = new URLSearchParams();
      if (opts?.from) params.set('from', opts.from);
      if (opts?.to) params.set('to', opts.to);
      if (opts?.includeChildren) params.set('includeChildren', '1');
      if (opts?.q) params.set('q', opts.q);
      if (opts?.filterNote) params.set('filterNote', opts.filterNote);
      const qs = params.toString();
      res = await fetch(`${urlBase}${qs ? `?${qs}` : ''}`, { headers });
    }
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      throw new Error((json as any).error || `Statement failed (${res.status})`);
    }
    const blob = await res.blob();
    const disposition = res.headers.get('Content-Disposition') || '';
    const match = /filename="([^"]+)"/i.exec(disposition);
    const filename = match?.[1] || `account-statement-${accountId}.pdf`;
    return { blob, filename };
  }

  getAccountMovements(
    accountId: string,
    opts?: {
      includeChildren?: boolean;
      from?: string | null;
      to?: string | null;
      q?: string | null;
      skip?: number;
      take?: number;
      sortField?: string;
      sortOrder?: 'asc' | 'desc';
    }
  ) {
    const params = new URLSearchParams();
    if (opts?.includeChildren) params.set('includeChildren', '1');
    if (opts?.from) params.set('from', opts.from);
    if (opts?.to) params.set('to', opts.to);
    if (opts?.q) params.set('q', opts.q);
    if (opts?.skip != null) params.set('skip', String(opts.skip));
    if (opts?.take != null) params.set('take', String(opts.take));
    if (opts?.sortField) {
      params.set('sort', `${opts.sortField}:${opts.sortOrder || 'asc'}`);
    }
    const qs = params.toString();
    return this.request<{
      success: boolean;
      account: any;
      rows: any[];
      totalCount: number;
      summary: {
        debit: number;
        credit: number;
        balance: number;
        debitLc: number;
        creditLc: number;
        balanceLc: number;
        count: number;
      };
    }>(`/accounts/${encodeURIComponent(accountId)}/movements${qs ? `?${qs}` : ''}`);
  }

  getMovementStats() {
    return this.request<{
      success: boolean;
      data: { count: number; from: string | null; to: string | null };
    }>('/accounts/movements/stats');
  }

  getGridLayout(gridKey: string) {
    return this.request<{ success: boolean; data: any | null }>(
      `/grid-layouts/${encodeURIComponent(gridKey)}`
    );
  }

  saveGridLayout(gridKey: string, layout: Record<string, unknown>) {
    return this.request<{ success: boolean; data: any }>(
      `/grid-layouts/${encodeURIComponent(gridKey)}`,
      { method: 'PUT', body: JSON.stringify(layout) }
    );
  }

  deleteGridLayout(gridKey: string) {
    return this.request<{ success: boolean }>(
      `/grid-layouts/${encodeURIComponent(gridKey)}`,
      { method: 'DELETE' }
    );
  }

  getUserPreferences() {
    return this.request<{
      success: boolean;
      data: Array<{ key: string; value: unknown; isDefault: boolean }>;
    }>(`/user-preferences`);
  }

  getUserPreference(prefKey: string) {
    return this.request<{
      success: boolean;
      data: { key: string; value: unknown; isDefault: boolean };
    }>(`/user-preferences/${encodeURIComponent(prefKey)}`);
  }

  setUserPreference(prefKey: string, value: unknown) {
    return this.request<{
      success: boolean;
      data: { key: string; value: unknown; isDefault: boolean };
    }>(`/user-preferences/${encodeURIComponent(prefKey)}`, {
      method: 'PUT',
      body: JSON.stringify({ value }),
    });
  }

  getSalesOrders(opts?: {
    customerAccountId?: string | null;
    customerCode?: string | null;
    docType?: string | null;
    status?: string | null;
    limit?: number;
  }) {
    const params = new URLSearchParams();
    if (opts?.customerAccountId) params.set('customerAccountId', opts.customerAccountId);
    if (opts?.customerCode) params.set('customerCode', opts.customerCode);
    if (opts?.docType) params.set('docType', opts.docType);
    if (opts?.status) params.set('status', opts.status);
    if (opts?.limit) params.set('limit', String(opts.limit));
    const qs = params.toString();
    return this.request<{ success: boolean; data: any[] }>(
      `/sales-orders${qs ? `?${qs}` : ''}`
    );
  }

  getSalesOrder(id: string) {
    return this.request<{ success: boolean; data: any }>(
      `/sales-orders/${encodeURIComponent(id)}`
    );
  }

  createSalesOrder(body: any) {
    return this.request<{ success: boolean; data: any }>('/sales-orders', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  updateSalesOrder(id: string, body: any) {
    return this.request<{ success: boolean; data: any }>(
      `/sales-orders/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(body) }
    );
  }

  postSalesOrder(id: string) {
    return this.request<{ success: boolean; data: any }>(
      `/sales-orders/${encodeURIComponent(id)}/post`,
      { method: 'POST' }
    );
  }

  deleteSalesOrder(id: string) {
    return this.request<{ success: boolean }>(
      `/sales-orders/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
  }

  getStockItems() {
    return this.request<{ success: boolean; data: any[] }>('/stock-items');
  }

  searchStockItems(q: string, opts?: { limit?: number }) {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (opts?.limit != null) params.set('limit', String(opts.limit));
    const qs = params.toString();
    return this.request<{ success: boolean; data: any[] }>(
      `/stock-items/search${qs ? `?${qs}` : ''}`
    );
  }

  getStockItem(id: string) {
    return this.request<{ success: boolean; data: any }>(
      `/stock-items/${encodeURIComponent(id)}`
    );
  }

  getStockItemByCode(itemCode: string) {
    return this.request<{ success: boolean; data: any }>(
      `/stock-items/by-code/${encodeURIComponent(itemCode)}`
    );
  }

  createStockItem(body: any) {
    return this.request<{ success: boolean; data: any }>('/stock-items', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  updateStockItem(id: string, body: any) {
    return this.request<{ success: boolean; data: any }>(
      `/stock-items/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(body) }
    );
  }

  deleteStockItem(id: string) {
    return this.request<{ success: boolean }>(
      `/stock-items/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
  }

  getStockMovements(opts?: {
    itemCode?: string;
    docId?: string;
    limit?: number;
    siteCode?: string;
  }) {
    const params = new URLSearchParams();
    if (opts?.itemCode) params.set('itemCode', opts.itemCode);
    if (opts?.docId) params.set('docId', opts.docId);
    if (opts?.limit != null) params.set('limit', String(opts.limit));
    if (opts?.siteCode) params.set('siteCode', opts.siteCode);
    const qs = params.toString();
    return this.request<{ success: boolean; data: any[] }>(
      `/stock-items/movements${qs ? `?${qs}` : ''}`
    );
  }

  getStockItemMovements(
    itemCode: string,
    /** Omit / null = full history (no LIMIT). Positive number still honored server-side. */
    limit?: number | null,
    opts?: { siteCode?: string | null }
  ) {
    const params = new URLSearchParams();
    if (limit != null && Number(limit) > 0) params.set('limit', String(limit));
    if (opts?.siteCode) params.set('siteCode', opts.siteCode);
    const qs = params.toString();
    return this.request<{ success: boolean; data: any[] }>(
      `/stock-items/by-code/${encodeURIComponent(itemCode)}/movements${qs ? `?${qs}` : ''}`
    );
  }

  resolveStockMovementDocument(opts: {
    docId?: string | null;
    docNo?: string | null;
    docFamily?: string | null;
    docType?: string | null;
  }) {
    const params = new URLSearchParams();
    if (opts.docId) params.set('docId', opts.docId);
    if (opts.docNo) params.set('docNo', opts.docNo);
    if (opts.docFamily) params.set('docFamily', opts.docFamily);
    if (opts.docType) params.set('docType', opts.docType);
    const qs = params.toString();
    return this.request<{
      success: boolean;
      data: {
        family: 'sales' | 'purchase' | 'stock';
        docType: string;
        id: string;
        docNo: string | null;
        label: string;
        sourceId: string | null;
        editable: boolean;
      } | null;
    }>(`/stock-items/movements/resolve-document${qs ? `?${qs}` : ''}`);
  }

  getStockItemSites(itemCode: string) {
    return this.request<{ success: boolean; data: any[] }>(
      `/stock-items/by-code/${encodeURIComponent(itemCode)}/sites`
    );
  }

  searchSites(q = '', limit = 80) {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    params.set('limit', String(limit));
    return this.request<{ success: boolean; data: Array<{ id: string; code: string; name: string }> }>(
      `/stock-items/sites/search?${params.toString()}`
    );
  }

  getStockItemPendingTransfers(itemCode: string, limit = 200) {
    return this.request<{ success: boolean; data: any[] }>(
      `/stock-items/by-code/${encodeURIComponent(itemCode)}/pending-transfers?limit=${limit}`
    );
  }

  getIntpriceSites(opts?: { activeOnly?: boolean }) {
    const params = new URLSearchParams();
    if (opts?.activeOnly === false) params.set('activeOnly', '0');
    const qs = params.toString();
    return this.request<{ success: boolean; data: any[] }>(
      `/stock-items/intprice-sites${qs ? `?${qs}` : ''}`
    );
  }

  upsertIntpriceSite(body: {
    siteCode: string;
    siteName: string;
    isActive?: boolean;
    sortOrder?: number;
    source?: string;
  }) {
    return this.request<{ success: boolean; data: { id: string } }>(
      '/stock-items/intprice-sites',
      { method: 'POST', body: JSON.stringify(body) }
    );
  }

  getStockItemSitePrices(itemCode: string) {
    return this.request<{ success: boolean; data: any[] }>(
      `/stock-items/by-code/${encodeURIComponent(itemCode)}/site-prices`
    );
  }

  updateStockItemSitePrice(
    itemCode: string,
    siteCode: string,
    body: { price: number; note?: string | null; historyNote?: string | null }
  ) {
    return this.request<{ success: boolean; data: any }>(
      `/stock-items/by-code/${encodeURIComponent(itemCode)}/site-prices/${encodeURIComponent(siteCode)}`,
      { method: 'PUT', body: JSON.stringify(body) }
    );
  }

  getStockItemSitePriceHistory(
    itemCode: string,
    opts?: { siteCode?: string; limit?: number }
  ) {
    const params = new URLSearchParams();
    if (opts?.siteCode) params.set('siteCode', opts.siteCode);
    if (opts?.limit != null) params.set('limit', String(opts.limit));
    const qs = params.toString();
    return this.request<{ success: boolean; data: any[] }>(
      `/stock-items/by-code/${encodeURIComponent(itemCode)}/site-price-history${qs ? `?${qs}` : ''}`
    );
  }

  getStockDocuments(opts?: { docType?: string; limit?: number }) {
    const params = new URLSearchParams();
    if (opts?.docType) params.set('docType', opts.docType);
    if (opts?.limit != null) params.set('limit', String(opts.limit));
    const qs = params.toString();
    return this.request<{ success: boolean; data: any[] }>(
      `/stock-documents${qs ? `?${qs}` : ''}`
    );
  }

  getStockDocument(id: string) {
    return this.request<{ success: boolean; data: any }>(
      `/stock-documents/${encodeURIComponent(id)}`
    );
  }

  createStockDocument(body: any) {
    return this.request<{ success: boolean; data: any }>('/stock-documents', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  updateStockDocument(id: string, body: any) {
    return this.request<{ success: boolean; data: any }>(
      `/stock-documents/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(body) }
    );
  }

  postStockDocument(id: string) {
    return this.request<{ success: boolean; data: any }>(
      `/stock-documents/${encodeURIComponent(id)}/post`,
      { method: 'POST' }
    );
  }

  deleteStockDocument(id: string) {
    return this.request<{ success: boolean }>(
      `/stock-documents/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
  }

  cancelSalesOrder(id: string) {
    return this.request<{ success: boolean; data: any }>(
      `/sales-orders/${encodeURIComponent(id)}/cancel`,
      { method: 'POST' }
    );
  }

  cancelPurchaseOrder(id: string) {
    return this.request<{ success: boolean; data: any }>(
      `/purchase-orders/${encodeURIComponent(id)}/cancel`,
      { method: 'POST' }
    );
  }

  getLookups(kind: 'jobs' | 'contacts' | 'departments' | 'transaction_types', q?: string) {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    const qs = params.toString();
    return this.request<{ success: boolean; data: { id: string; name: string }[] }>(
      `/lookups/${encodeURIComponent(kind)}${qs ? `?${qs}` : ''}`
    );
  }

  getWarehouseMasters(opts?: { activeOnly?: boolean }) {
    const params = new URLSearchParams();
    if (opts?.activeOnly) params.set('activeOnly', '1');
    const qs = params.toString();
    return this.request<{ success: boolean; data: any[] }>(
      `/masters/warehouses${qs ? `?${qs}` : ''}`
    );
  }
  createWarehouseMaster(body: any) {
    return this.request<{ success: boolean; data: any }>(`/masters/warehouses`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }
  updateWarehouseMaster(id: string, body: any) {
    return this.request<{ success: boolean; data: any }>(
      `/masters/warehouses/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(body) }
    );
  }
  deleteWarehouseMaster(id: string) {
    return this.request<{ success: boolean }>(
      `/masters/warehouses/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
  }

  getStockSources(opts?: { activeOnly?: boolean; q?: string }) {
    const params = new URLSearchParams();
    if (opts?.activeOnly) params.set('activeOnly', '1');
    if (opts?.q) params.set('q', opts.q);
    const qs = params.toString();
    return this.request<{ success: boolean; data: any[] }>(
      `/masters/stock-sources${qs ? `?${qs}` : ''}`
    );
  }
  getStockSourceLookups(q?: string) {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    const qs = params.toString();
    return this.request<{ success: boolean; data: { id: string; name: string; code?: string }[] }>(
      `/masters/stock-sources/lookups${qs ? `?${qs}` : ''}`
    );
  }
  createStockSource(body: any) {
    return this.request<{ success: boolean; data: any }>(`/masters/stock-sources`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }
  updateStockSource(id: string, body: any) {
    return this.request<{ success: boolean; data: any }>(
      `/masters/stock-sources/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(body) }
    );
  }
  deleteStockSource(id: string) {
    return this.request<{ success: boolean }>(
      `/masters/stock-sources/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
  }

  getMasters(kind: 'jobs' | 'departments' | 'contacts' | 'transaction_scopes') {
    return this.request<{ success: boolean; data: any[] }>(
      `/masters/${encodeURIComponent(kind)}`
    );
  }

  createMaster(kind: 'jobs' | 'departments' | 'contacts' | 'transaction_scopes', body: any) {
    return this.request<{ success: boolean; data: any }>(`/masters/${encodeURIComponent(kind)}`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  updateMaster(
    kind: 'jobs' | 'departments' | 'contacts' | 'transaction_scopes',
    id: string,
    body: any
  ) {
    return this.request<{ success: boolean; data: any }>(
      `/masters/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(body) }
    );
  }

  deleteMaster(kind: 'jobs' | 'departments' | 'contacts' | 'transaction_scopes', id: string) {
    return this.request<{ success: boolean }>(
      `/masters/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
  }

  getCategories(opts?: { kind?: 'item' | 'account' | 'price'; activeOnly?: boolean }) {
    const params = new URLSearchParams();
    if (opts?.kind) params.set('kind', opts.kind);
    if (opts?.activeOnly) params.set('activeOnly', '1');
    const qs = params.toString();
    return this.request<{ success: boolean; data: any[] }>(
      `/categories${qs ? `?${qs}` : ''}`
    );
  }

  createCategory(body: any) {
    return this.request<{ success: boolean; data: any }>(`/categories`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  updateCategory(id: string, body: any) {
    return this.request<{ success: boolean; data: any }>(
      `/categories/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(body) }
    );
  }

  deleteCategory(id: string) {
    return this.request<{ success: boolean }>(`/categories/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }

  getSubcategories(opts?: { categoryId?: string; activeOnly?: boolean }) {
    const params = new URLSearchParams();
    if (opts?.categoryId) params.set('categoryId', opts.categoryId);
    if (opts?.activeOnly) params.set('activeOnly', '1');
    const qs = params.toString();
    return this.request<{ success: boolean; data: any[] }>(
      `/categories/subcategories${qs ? `?${qs}` : ''}`
    );
  }

  createSubcategory(body: any) {
    return this.request<{ success: boolean; data: any }>(`/categories/subcategories`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  updateSubcategory(id: string, body: any) {
    return this.request<{ success: boolean; data: any }>(
      `/categories/subcategories/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(body) }
    );
  }

  deleteSubcategory(id: string) {
    return this.request<{ success: boolean }>(
      `/categories/subcategories/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
  }

  getVouchers(opts?: { partyAccountId?: string | null; docType?: string | null; limit?: number }) {
    const params = new URLSearchParams();
    if (opts?.partyAccountId) params.set('partyAccountId', opts.partyAccountId);
    if (opts?.docType) params.set('docType', opts.docType);
    if (opts?.limit) params.set('limit', String(opts.limit));
    const qs = params.toString();
    return this.request<{ success: boolean; data: any[] }>(`/vouchers${qs ? `?${qs}` : ''}`);
  }
  getVoucher(id: string) {
    return this.request<{ success: boolean; data: any }>(`/vouchers/${encodeURIComponent(id)}`);
  }
  createVoucher(body: any) {
    return this.request<{ success: boolean; data: any }>('/vouchers', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }
  updateVoucher(id: string, body: any) {
    return this.request<{ success: boolean; data: any }>(`/vouchers/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  }
  postVoucher(id: string) {
    return this.request<{ success: boolean; data: any }>(
      `/vouchers/${encodeURIComponent(id)}/post`,
      { method: 'POST' }
    );
  }
  deleteVoucher(id: string) {
    return this.request<{ success: boolean }>(`/vouchers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }

  getPurchaseOrders(opts?: {
    supplierAccountId?: string | null;
    docType?: string | null;
    limit?: number;
  }) {
    const params = new URLSearchParams();
    if (opts?.supplierAccountId) params.set('supplierAccountId', opts.supplierAccountId);
    if (opts?.docType) params.set('docType', opts.docType);
    if (opts?.limit) params.set('limit', String(opts.limit));
    const qs = params.toString();
    return this.request<{ success: boolean; data: any[] }>(
      `/purchase-orders${qs ? `?${qs}` : ''}`
    );
  }
  getPurchaseOrder(id: string) {
    return this.request<{ success: boolean; data: any }>(
      `/purchase-orders/${encodeURIComponent(id)}`
    );
  }
  createPurchaseOrder(body: any) {
    return this.request<{ success: boolean; data: any }>('/purchase-orders', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }
  updatePurchaseOrder(id: string, body: any) {
    return this.request<{ success: boolean; data: any }>(
      `/purchase-orders/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(body) }
    );
  }
  postPurchaseOrder(id: string) {
    return this.request<{ success: boolean; data: any }>(
      `/purchase-orders/${encodeURIComponent(id)}/post`,
      { method: 'POST' }
    );
  }
  deletePurchaseOrder(id: string) {
    return this.request<{ success: boolean }>(
      `/purchase-orders/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
  }

  getJournals(opts?: { docType?: string | null; limit?: number }) {
    const params = new URLSearchParams();
    if (opts?.docType) params.set('docType', opts.docType);
    if (opts?.limit) params.set('limit', String(opts.limit));
    const qs = params.toString();
    return this.request<{ success: boolean; data: any[] }>(`/journals${qs ? `?${qs}` : ''}`);
  }
  getJournalLedger(opts?: {
    from?: string | null;
    to?: string | null;
    docType?: number | null;
    q?: string | null;
    skip?: number;
    take?: number;
    sort?: string | null;
  }) {
    const params = new URLSearchParams();
    if (opts?.from) params.set('from', opts.from);
    if (opts?.to) params.set('to', opts.to);
    if (opts?.docType != null) params.set('docType', String(opts.docType));
    if (opts?.q) params.set('q', opts.q);
    if (opts?.skip != null) params.set('skip', String(opts.skip));
    if (opts?.take != null) params.set('take', String(opts.take));
    if (opts?.sort) params.set('sort', opts.sort);
    const qs = params.toString();
    return this.request<{ success: boolean; rows: any[]; totalCount: number }>(
      `/journal-ledger${qs ? `?${qs}` : ''}`
    );
  }
  getJournalLedgerTypes() {
    return this.request<{
      success: boolean;
      data: { docType: number; label: string; count: number }[];
    }>('/journal-ledger/types');
  }
  getJournalLedgerById(journalId: string) {
    return this.request<{ success: boolean; journalId: string | null; rows: any[] }>(
      `/journal-ledger/${encodeURIComponent(journalId)}`
    );
  }
  resolveJournalDocument(opts: {
    journalId: string;
    transNo?: string | null;
    docType?: number | null;
  }) {
    const params = new URLSearchParams();
    if (opts.transNo) params.set('transNo', opts.transNo);
    if (opts.docType != null) params.set('docType', String(opts.docType));
    const qs = params.toString();
    return this.request<{
      success: boolean;
      data: {
        family: 'sales' | 'purchase' | 'voucher' | 'journal';
        docType: string;
        id: string;
        docNo: string | null;
        label: string;
      } | null;
    }>(`/journal-ledger/${encodeURIComponent(opts.journalId)}/document${qs ? `?${qs}` : ''}`);
  }
  getJournal(id: string) {
    return this.request<{ success: boolean; data: any }>(`/journals/${encodeURIComponent(id)}`);
  }

  async downloadJournalPrintPdf(id: string) {
    const headers: Record<string, string> = {};
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    const res = await fetch(
      `${API_BASE}/journals/${encodeURIComponent(id)}/print.pdf`,
      { headers }
    );
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      throw new Error((json as any).error || `Print failed (${res.status})`);
    }
    const blob = await res.blob();
    const disposition = res.headers.get('Content-Disposition') || '';
    const match = /filename="([^"]+)"/i.exec(disposition);
    const filename = match?.[1] || `journal-entry-${id}.pdf`;
    return { blob, filename };
  }
  createJournal(body: any) {
    return this.request<{ success: boolean; data: any }>('/journals', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }
  updateJournal(id: string, body: any) {
    return this.request<{ success: boolean; data: any }>(`/journals/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  }
  postJournal(id: string) {
    return this.request<{ success: boolean; data: any }>(
      `/journals/${encodeURIComponent(id)}/post`,
      { method: 'POST' }
    );
  }
  deleteJournal(id: string) {
    return this.request<{ success: boolean }>(`/journals/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }

  getMinervaSyncStatus() {
    return this.request<{
      success: boolean;
      data: {
        activeJob: any | null;
        recentJobs: any[];
        watermark: { ok: boolean; exitCode: number | null; output: string };
      };
    }>('/minerva-sync/status');
  }

  getMinervaSyncJob(id: string) {
    return this.request<{ success: boolean; data: any }>(
      `/minerva-sync/jobs/${encodeURIComponent(id)}`
    );
  }

  getActiveMinervaSyncJob() {
    return this.request<{ success: boolean; data: any | null }>('/minerva-sync/jobs/active');
  }

  startMinervaSync(body?: {
    slice?: string;
    dryRun?: boolean;
    includeSites?: boolean;
    sinceId?: number | null;
    limit?: number | null;
  }) {
    return this.request<{ success: boolean; data: any }>('/minerva-sync/run', {
      method: 'POST',
      body: JSON.stringify(body || { slice: 'movements,docs' }),
    });
  }

  getCompanyInfo(opts?: { seed?: boolean }) {
    const seed = opts?.seed === false ? '0' : '1';
    return this.request<{ success: boolean; data: any }>(`/company-info?seed=${seed}`);
  }

  updateCompanyInfo(body: Record<string, unknown>) {
    return this.request<{ success: boolean; data: any }>('/company-info', {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  }

  importCompanyInfoFromMinerva() {
    return this.request<{ success: boolean; data: any; import?: any }>(
      '/company-info/import-minerva',
      { method: 'POST', body: JSON.stringify({}) }
    );
  }

  async getCompanyInfoLogoBlob(): Promise<Blob> {
    const headers: Record<string, string> = {};
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    const res = await fetch(`${API_BASE}/company-info/logo`, { headers });
    if (!res.ok) throw new Error('No logo');
    return res.blob();
  }
}

export const apiService = new ApiService();
export default apiService;
