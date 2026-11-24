import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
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

/**
 * Weight registry lives outside React state so marking a tab heavy does NOT
 * re-render the page that holds the DX grid (toolbar remount → focus steal).
 * TabContainer subscribes via useSyncExternalStore for LRU only.
 */
const weightMap = new Map<string, TabWeight>();
let weightVersion = 0;
const weightListeners = new Set<() => void>();

function emitWeightChange() {
  weightVersion += 1;
  weightListeners.forEach((l) => l());
}

function subscribeWeights(onStoreChange: () => void) {
  weightListeners.add(onStoreChange);
  return () => {
    weightListeners.delete(onStoreChange);
  };
}

function getWeightVersion() {
  return weightVersion;
}

export function getTabWeight(tabId: string): TabWeight {
  return weightMap.get(tabId) || 'light';
}

export function setTabWeight(tabId: string, weight: TabWeight) {
  if (weightMap.get(tabId) === weight) return;
  if (weight === 'light') weightMap.delete(tabId);
  else weightMap.set(tabId, weight);
  emitWeightChange();
}

/** TabContainer: subscribe to weight changes for LRU eviction. */
export function useTabWeightRegistry() {
  const version = useSyncExternalStore(subscribeWeights, getWeightVersion, getWeightVersion);
  const get = useCallback((tabId: string) => getTabWeight(tabId), [version]);
  return {
    version,
    getTabWeight: get,
    weights: Object.fromEntries(weightMap) as Record<string, TabWeight>,
  };
}

/** No-op provider kept so existing TabProvider tree stays valid. */
export function TabWeightProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

/**
 * Mark the current shell tab as light/heavy for LRU keep-alive eviction.
 * Does not subscribe the page to weight React state (avoids grid remount/focus steal).
 */
export function useTabWeight(weight: TabWeight) {
  const panel = useTabPanel();

  useEffect(() => {
    if (!panel?.tabId) return;
    setTabWeight(panel.tabId, weight);
    return () => {
      setTabWeight(panel.tabId, 'light');
    };
  }, [panel?.tabId, weight]);
}
