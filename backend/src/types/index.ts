export type TimeWindowLimitsDto = {
  resource: 'stock' | 'accounts';
  createBackdateDays: number | null;
  updateMaxAgeDays: number | null;
  viewHistoryDays: number | null;
};

export interface User {
  id: string;
  username: string;
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  role: string;
  /** Effective permission names from DB (roles ∪ direct). */
  permissions: string[];
  /** Server-computed from DB — never trust client for elevation. */
  isAdmin?: boolean;
  roleCodes?: string[];
  /** Effective time windows for create/update/view (UX + client hints). */
  timeWindows?: TimeWindowLimitsDto[];
  isActive: boolean;
  department?: string | null;
  phoneNumber?: string | null;
  avatar?: string | null;
  lastLogin?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface UserSession {
  token: string;
  user: User;
}

/** JWT carries identity only. Authorization always reloads from DB. */
export interface JwtPayload {
  userId: string;
  username: string;
  /** @deprecated Ignored for authz — kept optional for old tokens. */
  role?: string;
  /** @deprecated Ignored for authz — kept optional for old tokens. */
  permissions?: string[];
}
