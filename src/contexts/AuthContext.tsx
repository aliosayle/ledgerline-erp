import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { Permission, User } from '../types';
import apiService from '../services/apiService';

interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  login: (username: string, password: string) => Promise<boolean>;
  logout: () => void;
  hasPermission: (permission: Permission) => boolean;
  hasAnyPermission: (permissions: Permission[]) => boolean;
  isAdmin: () => boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const boot = async () => {
      const token = apiService.getToken();
      if (!token) {
        setIsLoading(false);
        return;
      }
      try {
        const res = await apiService.profile();
        setUser(res.data.user);
      } catch {
        apiService.setToken(null);
        setUser(null);
      } finally {
        setIsLoading(false);
      }
    };
    void boot();
  }, []);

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

  const isAdmin = useCallback(
    () => user?.role === 'admin' || !!user?.permissions?.includes('admin:all'),
    [user]
  );

  const hasPermission = useCallback(
    (permission: Permission) => {
      if (!user) return false;
      if (isAdmin()) return true;
      return user.permissions?.includes(permission) ?? false;
    },
    [user, isAdmin]
  );

  const hasAnyPermission = useCallback(
    (permissions: Permission[]) => permissions.some((p) => hasPermission(p)),
    [hasPermission]
  );

  return (
    <AuthContext.Provider
      value={{ user, isLoading, login, logout, hasPermission, hasAnyPermission, isAdmin }}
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
