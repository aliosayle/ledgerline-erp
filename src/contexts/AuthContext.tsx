import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { Permission, User } from '../types';
import apiService from '../services/apiService';
import { userHasAnyPermission, userHasPermission } from '../lib/permissionAliases';

interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  login: (username: string, password: string) => Promise<boolean>;
  logout: () => void;
  refreshProfile: () => Promise<void>;
  hasPermission: (permission: Permission) => boolean;
  hasAnyPermission: (permissions: Permission[]) => boolean;
  /** UX hint from server profile — never elevates API access. */
  isAdmin: () => boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const refreshProfile = useCallback(async () => {
    const token = apiService.getToken();
    if (!token) {
      setUser(null);
      return;
    }
    const res = await apiService.profile();
    setUser(res.data.user);
  }, []);

  useEffect(() => {
    const boot = async () => {
      const token = apiService.getToken();
      if (!token) {
        setIsLoading(false);
        return;
      }
      try {
        await refreshProfile();
      } catch {
        apiService.setToken(null);
        setUser(null);
      } finally {
        setIsLoading(false);
      }
    };
    void boot();
  }, [refreshProfile]);

  const login = useCallback(async (username: string, password: string) => {
    setIsLoading(true);
    try {
      const res = await apiService.login(username, password);
      apiService.setToken(res.data.token);
      setUser(res.data.user);
      return true;
    } catch {
      return false;
    } finally {
      setIsLoading(false);
    }
  }, []);

  const logout = useCallback(() => {
    apiService.setToken(null);
    setUser(null);
  }, []);

  /** Prefer server-computed isAdmin; fall back to effective perms from profile (DB-backed). */
  const isAdmin = useCallback(() => {
    if (!user) return false;
    if (user.isAdmin === true) return true;
    return user.role === 'admin' || !!user.permissions?.includes('admin:all');
  }, [user]);

  const hasPermission = useCallback(
    (permission: Permission) => userHasPermission(user?.permissions, permission, isAdmin()),
    [user, isAdmin]
  );

  const hasAnyPermission = useCallback(
    (permissions: Permission[]) =>
      userHasAnyPermission(user?.permissions, permissions, isAdmin()),
    [user, isAdmin]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        login,
        logout,
        refreshProfile,
        hasPermission,
        hasAnyPermission,
        isAdmin,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
