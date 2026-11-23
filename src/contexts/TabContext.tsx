import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';

export interface TabItem {
  id: string;
  title: string;
  path: string;
  component: React.ReactNode;
  closable?: boolean;
  icon?: string;
}

interface TabContextType {
  tabs: TabItem[];
  activeTabId: string | null;
  addTab: (tab: Omit<TabItem, 'id'> & { id?: string }) => void;
  closeTab: (id: string) => void;
  setActiveTab: (id: string) => void;
}

const TabContext = createContext<TabContextType | undefined>(undefined);

export function TabProvider({ children }: { children: React.ReactNode }) {
  const [tabs, setTabs] = useState<TabItem[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);

  const addTab = useCallback((tab: Omit<TabItem, 'id'> & { id?: string }) => {
    setTabs((prev) => {
      const existing = prev.find((t) => t.path === tab.path);
      if (existing) {
        setActiveTabId(existing.id);
        return prev;
      }
      const id = tab.id || `tab-${tab.path.replace(/\W+/g, '-')}-${Date.now()}`;
      const next: TabItem = {
        id,
        title: tab.title,
        path: tab.path,
        component: tab.component,
        closable: tab.closable ?? true,
        icon: tab.icon,
      };
      setActiveTabId(id);
      return [...prev, next];
    });
  }, []);

  const closeTab = useCallback((id: string) => {
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === id);
      if (idx < 0) return prev;
      const next = prev.filter((t) => t.id !== id);
      setActiveTabId((current) => {
        if (current !== id) return current;
        const fallback = next[Math.max(0, idx - 1)];
        return fallback?.id ?? null;
      });
      return next;
    });
  }, []);

  const value = useMemo(
    () => ({
      tabs,
      activeTabId,
      addTab,
      closeTab,
      setActiveTab: setActiveTabId,
    }),
    [tabs, activeTabId, addTab, closeTab]
  );

  return <TabContext.Provider value={value}>{children}</TabContext.Provider>;
}

export function useTabs() {
  const ctx = useContext(TabContext);
  if (!ctx) throw new Error('useTabs must be used within TabProvider');
  return ctx;
}
