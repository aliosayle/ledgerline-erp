const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3010/api/v1';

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

  getAuditLogs() {
    return this.request<{ success: boolean; data: any[] }>('/audit-logs');
  }

  getCurrencies() {
    return this.request<{ success: boolean; data: any[] }>('/currencies');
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

  deleteAccount(id: string) {
    return this.request<{ success: boolean }>(`/accounts/${id}`, { method: 'DELETE' });
  }
}

export const apiService = new ApiService();
export default apiService;
