import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

type TabWeight = 'light' | 'heavy';

type TabPanelCtx = {
  tabId: string;
  active: boolean;
};

const TabPanelContext = createContext<TabPanelCtx | null>(null);

/** Per-panel identity + whether this shell tab is currently visible. */
export function TabPanelProvider({
  tabId,
  active,
  children,
}: {
  tabId: string;
  active: boolean;
  children: ReactNode;
}) {
  const value = useMemo(() => ({ tabId, active }), [tabId, active]);
  return <TabPanelContext.Provider value={value}>{children}</TabPanelContext.Provider>;
}

export function useTabPanel() {
  return useContext(TabPanelContext);
}

/** True when this page's shell tab is visible (keep-alive show). */
export function useTabActive() {
  return useTabPanel()?.active ?? true;
}

type WeightRegistry = {
  setTabWeight: (tabId: string, weight: TabWeight) => void;
  getTabWeight: (tabId: string) => TabWeight;
  weights: Record<string, TabWeight>;
};

const WeightContext = createContext<WeightRegistry | null>(null);

export function TabWeightProvider({ children }: { children: ReactNode }) {
  const [weights, setWeights] = useState<Record<string, TabWeight>>({});

  const setTabWeight = useCallback((tabId: string, weight: TabWeight) => {
    setWeights((prev) => {
      if (prev[tabId] === weight) return prev;
      return { ...prev, [tabId]: weight };
    });
  }, []);

  const getTabWeight = useCallback(
    (tabId: string): TabWeight => weights[tabId] || 'light',
    [weights]
  );

  const value = useMemo(
    () => ({ setTabWeight, getTabWeight, weights }),
    [setTabWeight, getTabWeight, weights]
  );

  return <WeightContext.Provider value={value}>{children}</WeightContext.Provider>;
}

export function useTabWeightRegistry() {
  const ctx = useContext(WeightContext);
  if (!ctx) throw new Error('useTabWeightRegistry requires TabWeightProvider');
  return ctx;
}

/**
 * Mark the current shell tab as light/heavy for LRU keep-alive eviction.
 * Call from pages that hold large client datasets (e.g. full account ledger).
 */
export function useTabWeight(weight: TabWeight) {
  const panel = useTabPanel();
  const registry = useContext(WeightContext);

  useEffect(() => {
    if (!panel?.tabId || !registry) return;
    registry.setTabWeight(panel.tabId, weight);
    return () => {
      registry.setTabWeight(panel.tabId, 'light');
    };
  }, [panel?.tabId, weight, registry]);
}
