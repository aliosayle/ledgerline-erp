import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from 'react';
import { TabWeightProvider } from './TabPanelContext';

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
  /** Tab ids whose panels are currently mounted (keep-alive). */
  aliveTabIds: string[];
  /** Last activation timestamps for LRU. */
  lastActiveAt: Record<string, number>;
  addTab: (tab: Omit<TabItem, 'id'> & { id?: string; remount?: boolean }) => void;
  closeTab: (id: string) => void;
  setActiveTab: (id: string) => void;
  /** Ensure a tab panel is mounted (re-alive after LRU dispose). */
  ensureTabAlive: (id: string) => void;
  /** Unmount a keep-alive panel without closing the strip tab (LRU). */
  disposeTabAlive: (id: string) => void;
  touchTab: (id: string) => void;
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

/** Max simultaneously keep-alive tabs marked heavy (large client datasets). */
export const HEAVY_ALIVE_CAP = 2;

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

function now() {
  return Date.now();
}

export function TabProvider({ children }: { children: React.ReactNode }) {
  const [tabs, setTabs] = useState<TabItem[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [tileLayout, setTileLayout] = useState<TileLayout>(() => loadTileLayout());
  const [aliveTabIds, setAliveTabIds] = useState<string[]>([]);
  const [lastActiveAt, setLastActiveAt] = useState<Record<string, number>>({});

  const touchTab = useCallback((id: string) => {
    setLastActiveAt((prev) => ({ ...prev, [id]: now() }));
  }, []);

  const ensureTabAlive = useCallback((id: string) => {
    setAliveTabIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  }, []);

  const disposeTabAlive = useCallback((id: string) => {
    setAliveTabIds((prev) => prev.filter((x) => x !== id));
  }, []);

  const updateTile = useCallback((next: TileLayout) => {
    setTileLayout(next);
    saveTileLayout(next);
  }, []);

  const clearTile = useCallback(() => {
    updateTile({ mode: 'single' });
  }, [updateTile]);

  const activate = useCallback(
    (id: string) => {
      setActiveTabId(id);
      ensureTabAlive(id);
      touchTab(id);
    },
    [ensureTabAlive, touchTab]
  );

  const addTab = useCallback(
    (tab: Omit<TabItem, 'id'> & { id?: string; remount?: boolean }) => {
      setTabs((prev) => {
        const existing = prev.find((t) => t.path === tab.path);
        if (existing && !tab.remount) {
          activate(existing.id);
          setTileLayout((layout) => {
            if (layout.mode !== 'split') return layout;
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
        activate(id);
        setTileLayout((layout) => {
          if (layout.mode !== 'split') return layout;
          // Remount: keep the same pane slot if this path was tiled.
          if (existing && layout.primaryId === existing.id) {
            const updated = { ...layout, primaryId: id, focusedPane: 'primary' as const };
            saveTileLayout(updated);
            return updated;
          }
          if (existing && layout.secondaryId === existing.id) {
            const updated = { ...layout, secondaryId: id, focusedPane: 'secondary' as const };
            saveTileLayout(updated);
            return updated;
          }
          const updated =
            layout.focusedPane === 'primary'
              ? { ...layout, primaryId: id }
              : { ...layout, secondaryId: id };
          saveTileLayout(updated);
          return updated;
        });
        if (existing) {
          // Drop keep-alive for the old instance so the New form remounts cleanly.
          setAliveTabIds((alive) => {
            const without = alive.filter((x) => x !== existing.id);
            return without.includes(id) ? without : [...without, id];
          });
          return prev.map((t) => (t.id === existing.id ? next : t));
        }
        return [...prev, next];
      });
    },
    [activate]
  );

  const closeTab = useCallback((id: string) => {
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === id);
      if (idx < 0) return prev;
      const next = prev.filter((t) => t.id !== id);

      setAliveTabIds((alive) => alive.filter((x) => x !== id));
      setLastActiveAt((prevAt) => {
        if (!(id in prevAt)) return prevAt;
        const copy = { ...prevAt };
        delete copy[id];
        return copy;
      });

      setTileLayout((layout) => {
        if (layout.mode !== 'split') return layout;
        if (layout.primaryId !== id && layout.secondaryId !== id) return layout;
        const remaining =
          layout.primaryId === id ? layout.secondaryId : layout.primaryId;
        const fallback = { mode: 'single' as const };
        saveTileLayout(fallback);
        setActiveTabId(remaining);
        ensureTabAlive(remaining);
        touchTab(remaining);
        return fallback;
      });

      setActiveTabId((current) => {
        if (current !== id) return current;
        const fallback = next[Math.max(0, idx - 1)];
        if (fallback) {
          ensureTabAlive(fallback.id);
          touchTab(fallback.id);
        }
        return fallback?.id ?? null;
      });
      return next;
    });
  }, [ensureTabAlive, touchTab]);

  const setActiveTab = useCallback(
    (id: string) => {
      activate(id);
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
        const next =
          layout.focusedPane === 'primary'
            ? { ...layout, primaryId: id }
            : { ...layout, secondaryId: id };
        saveTileLayout(next);
        return next;
      });
    },
    [activate]
  );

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

          ensureTabAlive(primaryId);
          ensureTabAlive(secondaryId);
          touchTab(tabId);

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
    [updateTile, ensureTabAlive, touchTab]
  );

  const setFocusedPane = useCallback(
    (pane: 'primary' | 'secondary') => {
      setTileLayout((layout) => {
        if (layout.mode !== 'split') return layout;
        const next = { ...layout, focusedPane: pane };
        saveTileLayout(next);
        const id = pane === 'primary' ? layout.primaryId : layout.secondaryId;
        setActiveTabId(id);
        ensureTabAlive(id);
        touchTab(id);
        return next;
      });
    },
    [ensureTabAlive, touchTab]
  );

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
      aliveTabIds,
      lastActiveAt,
      addTab,
      closeTab,
      setActiveTab,
      ensureTabAlive,
      disposeTabAlive,
      touchTab,
      tileTab,
      clearTile,
      setFocusedPane,
      swapTiledTabs,
    }),
    [
      tabs,
      activeTabId,
      tileLayout,
      aliveTabIds,
      lastActiveAt,
      addTab,
      closeTab,
      setActiveTab,
      ensureTabAlive,
      disposeTabAlive,
      touchTab,
      tileTab,
      clearTile,
      setFocusedPane,
      swapTiledTabs,
    ]
  );

  return (
    <TabWeightProvider>
      <TabContext.Provider value={value}>{children}</TabContext.Provider>
    </TabWeightProvider>
  );
}

export function useTabs() {
  const ctx = useContext(TabContext);
  if (!ctx) throw new Error('useTabs must be used within TabProvider');
  return ctx;
}

/** Visible tab ids for current single/split layout. */
export function visibleTabIds(
  activeTabId: string | null,
  tileLayout: TileLayout
): string[] {
  if (tileLayout.mode === 'split') {
    return [tileLayout.primaryId, tileLayout.secondaryId].filter(Boolean);
  }
  return activeTabId ? [activeTabId] : [];
}
