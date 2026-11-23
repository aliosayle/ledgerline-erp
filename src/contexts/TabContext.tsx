import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';

export interface TabItem {
  id: string;
  title: string;
  path: string;
  component: React.ReactNode;
  closable?: boolean;
  icon?: string;
}

export type TileLayout =
  | { mode: 'single' }
  | {
      mode: 'split';
      direction: 'horizontal' | 'vertical';
      primaryId: string;
      secondaryId: string;
      /** Which pane receives the next tab click / focus chrome */
      focusedPane: 'primary' | 'secondary';
    };

interface TabContextType {
  tabs: TabItem[];
  activeTabId: string | null;
  tileLayout: TileLayout;
  addTab: (tab: Omit<TabItem, 'id'> & { id?: string }) => void;
  closeTab: (id: string) => void;
  setActiveTab: (id: string) => void;
  /** Tile `tabId` to a side relative to the currently focused/active tab. */
  tileTab: (
    tabId: string,
    placement: 'left' | 'right' | 'above' | 'below'
  ) => void;
  clearTile: () => void;
  setFocusedPane: (pane: 'primary' | 'secondary') => void;
  swapTiledTabs: () => void;
}

const TabContext = createContext<TabContextType | undefined>(undefined);

const TILE_STORAGE_KEY = 'ledgerline-tab-tile-layout';

function loadTileLayout(): TileLayout {
  try {
    const raw = localStorage.getItem(TILE_STORAGE_KEY);
    if (!raw) return { mode: 'single' };
    const parsed = JSON.parse(raw) as TileLayout;
    if (parsed?.mode === 'split' && parsed.primaryId && parsed.secondaryId) {
      return parsed;
    }
  } catch {
    /* ignore */
  }
  return { mode: 'single' };
}

function saveTileLayout(layout: TileLayout) {
  try {
    if (layout.mode === 'single') localStorage.removeItem(TILE_STORAGE_KEY);
    else localStorage.setItem(TILE_STORAGE_KEY, JSON.stringify(layout));
  } catch {
    /* ignore */
  }
}

export function TabProvider({ children }: { children: React.ReactNode }) {
  const [tabs, setTabs] = useState<TabItem[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [tileLayout, setTileLayout] = useState<TileLayout>(() => loadTileLayout());

  const updateTile = useCallback((next: TileLayout) => {
    setTileLayout(next);
    saveTileLayout(next);
  }, []);

  const clearTile = useCallback(() => {
    updateTile({ mode: 'single' });
  }, [updateTile]);

  const addTab = useCallback((tab: Omit<TabItem, 'id'> & { id?: string }) => {
    setTabs((prev) => {
      const existing = prev.find((t) => t.path === tab.path);
      if (existing) {
        setActiveTabId(existing.id);
        setTileLayout((layout) => {
          if (layout.mode !== 'split') return layout;
          // Focus the pane that already shows this tab, or replace focused pane.
          if (layout.primaryId === existing.id) {
            const next = { ...layout, focusedPane: 'primary' as const };
            saveTileLayout(next);
            return next;
          }
          if (layout.secondaryId === existing.id) {
            const next = { ...layout, focusedPane: 'secondary' as const };
            saveTileLayout(next);
            return next;
          }
          const next =
            layout.focusedPane === 'primary'
              ? { ...layout, primaryId: existing.id }
              : { ...layout, secondaryId: existing.id };
          saveTileLayout(next);
          return next;
        });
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
      setTileLayout((layout) => {
        if (layout.mode !== 'split') return layout;
        const updated =
          layout.focusedPane === 'primary'
            ? { ...layout, primaryId: id }
            : { ...layout, secondaryId: id };
        saveTileLayout(updated);
        return updated;
      });
      return [...prev, next];
    });
  }, []);

  const closeTab = useCallback(
    (id: string) => {
      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === id);
        if (idx < 0) return prev;
        const next = prev.filter((t) => t.id !== id);

        setTileLayout((layout) => {
          if (layout.mode !== 'split') return layout;
          if (layout.primaryId !== id && layout.secondaryId !== id) return layout;
          const remaining =
            layout.primaryId === id ? layout.secondaryId : layout.primaryId;
          const fallback = { mode: 'single' as const };
          saveTileLayout(fallback);
          setActiveTabId(remaining);
          return fallback;
        });

        setActiveTabId((current) => {
          if (current !== id) return current;
          const fallback = next[Math.max(0, idx - 1)];
          return fallback?.id ?? null;
        });
        return next;
      });
    },
    []
  );

  const setActiveTab = useCallback((id: string) => {
    setActiveTabId(id);
    setTileLayout((layout) => {
      if (layout.mode !== 'split') return layout;
      if (layout.primaryId === id) {
        const next = { ...layout, focusedPane: 'primary' as const };
        saveTileLayout(next);
        return next;
      }
      if (layout.secondaryId === id) {
        const next = { ...layout, focusedPane: 'secondary' as const };
        saveTileLayout(next);
        return next;
      }
      // Replace focused pane with clicked tab
      const next =
        layout.focusedPane === 'primary'
          ? { ...layout, primaryId: id }
          : { ...layout, secondaryId: id };
      saveTileLayout(next);
      return next;
    });
  }, []);

  const tileTab = useCallback(
    (tabId: string, placement: 'left' | 'right' | 'above' | 'below') => {
      setTabs((currentTabs) => {
        const target = currentTabs.find((t) => t.id === tabId);
        if (!target) return currentTabs;

        setActiveTabId((activeId) => {
          const anchorId =
            activeId && activeId !== tabId
              ? activeId
              : currentTabs.find((t) => t.id !== tabId)?.id;
          if (!anchorId) return activeId;

          const direction =
            placement === 'left' || placement === 'right' ? 'horizontal' : 'vertical';

          let primaryId = anchorId;
          let secondaryId = tabId;
          if (placement === 'left' || placement === 'above') {
            primaryId = tabId;
            secondaryId = anchorId;
          }

          updateTile({
            mode: 'split',
            direction,
            primaryId,
            secondaryId,
            focusedPane: 'primary',
          });
          return tabId;
        });

        return currentTabs;
      });
    },
    [updateTile]
  );

  const setFocusedPane = useCallback((pane: 'primary' | 'secondary') => {
    setTileLayout((layout) => {
      if (layout.mode !== 'split') return layout;
      const next = { ...layout, focusedPane: pane };
      saveTileLayout(next);
      setActiveTabId(pane === 'primary' ? layout.primaryId : layout.secondaryId);
      return next;
    });
  }, []);

  const swapTiledTabs = useCallback(() => {
    setTileLayout((layout) => {
      if (layout.mode !== 'split') return layout;
      const next: TileLayout = {
        ...layout,
        primaryId: layout.secondaryId,
        secondaryId: layout.primaryId,
      };
      saveTileLayout(next);
      return next;
    });
  }, []);

  const value = useMemo(
    () => ({
      tabs,
      activeTabId,
      tileLayout,
      addTab,
      closeTab,
      setActiveTab,
      tileTab,
      clearTile,
      setFocusedPane,
      swapTiledTabs,
    }),
    [
      tabs,
      activeTabId,
      tileLayout,
      addTab,
      closeTab,
      setActiveTab,
      tileTab,
      clearTile,
      setFocusedPane,
      swapTiledTabs,
    ]
  );

  return <TabContext.Provider value={value}>{children}</TabContext.Provider>;
}

export function useTabs() {
  const ctx = useContext(TabContext);
  if (!ctx) throw new Error('useTabs must be used within TabProvider');
  return ctx;
}
