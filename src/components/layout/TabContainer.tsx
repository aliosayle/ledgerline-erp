import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Columns2, Rows2, X } from 'lucide-react';
import {
  HEAVY_ALIVE_CAP,
  useTabs,
  visibleTabIds,
} from '../../contexts/TabContext';
import { useTabWeightRegistry } from '../../contexts/TabPanelContext';
import { getStockOpCloseGuard } from '../../lib/stockOpBus';
import { confirmTabClose } from '../../lib/tabCloseGuard';
import { cn } from '../../lib/utils';
import { KeepAlivePanel } from './KeepAlivePanel';

type MenuState = { tabId: string; x: number; y: number } | null;

export function TabContainer() {
  const {
    tabs,
    activeTabId,
    tileLayout,
    aliveTabIds,
    lastActiveAt,
    setActiveTab,
    closeTab,
    tileTab,
    clearTile,
    setFocusedPane,
    swapTiledTabs,
    ensureTabAlive,
    disposeTabAlive,
  } = useTabs();
  const { getTabWeight, weights } = useTabWeightRegistry();
  const [menu, setMenu] = useState<MenuState>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const tabsStripRef = useRef<HTMLDivElement>(null);
  const [tabNotch, setTabNotch] = useState<{ left: number; width: number } | null>(null);

  const visibleIds = visibleTabIds(activeTabId, tileLayout);

  // Keep visible tabs mounted; prune closed tabs from alive set.
  useEffect(() => {
    for (const id of visibleIds) {
      ensureTabAlive(id);
    }
    const open = new Set(tabs.map((t) => t.id));
    for (const id of aliveTabIds) {
      if (!open.has(id)) disposeTabAlive(id);
    }
    // visibleIds joined for stable dep; aliveTabIds intentional for prune pass
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleIds.join('|'), tabs, aliveTabIds.join('|'), ensureTabAlive, disposeTabAlive]);

  // Heavy LRU: dispose cold heavy keep-alives above cap.
  useEffect(() => {
    const heavyAlive = aliveTabIds.filter((id) => getTabWeight(id) === 'heavy');
    if (heavyAlive.length <= HEAVY_ALIVE_CAP) return;
    const visible = new Set(visibleIds);
    const cold = heavyAlive
      .filter((id) => !visible.has(id))
      .sort((a, b) => (lastActiveAt[a] || 0) - (lastActiveAt[b] || 0));
    const excess = heavyAlive.length - HEAVY_ALIVE_CAP;
    for (const id of cold.slice(0, excess)) {
      disposeTabAlive(id);
    }
  }, [
    weights,
    aliveTabIds,
    visibleIds.join('|'),
    lastActiveAt,
    getTabWeight,
    disposeTabAlive,
  ]);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(null);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  const primary =
    tileLayout.mode === 'split'
      ? tabs.find((t) => t.id === tileLayout.primaryId)
      : tabs.find((t) => t.id === activeTabId);
  const secondary =
    tileLayout.mode === 'split'
      ? tabs.find((t) => t.id === tileLayout.secondaryId)
      : null;

  const isSplit = tileLayout.mode === 'split' && primary && secondary;

  const openMenu = (e: React.MouseEvent, tabId: string) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ tabId, x: e.clientX, y: e.clientY });
  };

  const otherTabs = (tabId: string) => tabs.filter((t) => t.id !== tabId);

  // White notch outside overflow-x scroll so the strip rule is broken under the active tab.
  useLayoutEffect(() => {
    const measure = () => {
      const strip = tabsStripRef.current;
      if (!strip) {
        setTabNotch(null);
        return;
      }
      const active = strip.querySelector<HTMLElement>('.atlas-shell-tab[data-active-tab="1"]');
      if (!active) {
        setTabNotch(null);
        return;
      }
      const sr = strip.getBoundingClientRect();
      const ar = active.getBoundingClientRect();
      setTabNotch({
        left: Math.round(ar.left - sr.left),
        width: Math.round(ar.width),
      });
    };
    measure();
    const strip = tabsStripRef.current;
    const scroller = strip?.querySelector('.atlas-shell-tabs-scroll');
    window.addEventListener('resize', measure);
    scroller?.addEventListener('scroll', measure, { passive: true });
    return () => {
      window.removeEventListener('resize', measure);
      scroller?.removeEventListener('scroll', measure);
    };
  }, [activeTabId, tabs, tileLayout.mode, tileLayout.primaryId, tileLayout.secondaryId]);

  return (
    <div className="flex flex-1 flex-col min-h-0">
      <div ref={tabsStripRef} className="atlas-shell-tabs relative shrink-0 bg-slate-100/80">
        {/* Full-width rule; active-tab notch (sibling, not inside overflow) covers a segment. */}
        <div className="atlas-shell-tabs-rule pointer-events-none absolute inset-x-0 bottom-0 z-0 h-px bg-slate-200" aria-hidden />
        {tabNotch ? (
          <div
            className="atlas-shell-tab-notch pointer-events-none absolute bottom-0 z-[2] h-[2px] bg-white"
            style={{ left: tabNotch.left, width: tabNotch.width }}
            aria-hidden
          />
        ) : null}
        <div className="atlas-shell-tabs-scroll relative z-[1] flex items-end gap-0.5 overflow-x-auto px-1">
        {tabs.map((tab) => {
          const inPrimary = isSplit && tileLayout.primaryId === tab.id;
          const inSecondary = isSplit && tileLayout.secondaryId === tab.id;
          const isActiveStrip =
            tab.id === activeTabId || inPrimary || inSecondary;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              onContextMenu={(e) => openMenu(e, tab.id)}
              title="Right-click to tile"
              data-active-tab={isActiveStrip ? '1' : '0'}
              className={cn(
                'atlas-shell-tab group relative flex h-8 w-[152px] shrink-0 items-center gap-1 border border-b-0 px-2 text-xs transition',
                isActiveStrip
                  ? 'atlas-shell-tab-active z-[2] border-brand-line bg-white font-semibold text-brand-steel'
                  : 'border-transparent bg-transparent font-medium text-brand-slate hover:bg-white/70',
                inPrimary && 'ring-1 ring-inset ring-brand-steel/40',
                inSecondary && 'ring-1 ring-inset ring-brand-ink/25'
              )}
            >
              <span className="min-w-0 flex-1 truncate text-left" title={tab.title}>
                {tab.title}
              </span>
              <span
                role="button"
                tabIndex={tab.closable === false ? -1 : 0}
                aria-hidden={tab.closable === false ? true : undefined}
                onClick={(e) => {
                  if (tab.closable === false) return;
                  e.stopPropagation();
                  void (async () => {
                    if (tab.path === '/stock') {
                      const guard = getStockOpCloseGuard();
                      if (guard && !(await guard.close())) return;
                    } else if (!(await confirmTabClose(tab.path))) {
                      return;
                    }
                    closeTab(tab.id);
                  })();
                }}
                onKeyDown={(e) => {
                  if (tab.closable === false) return;
                  if (e.key === 'Enter') {
                    e.stopPropagation();
                    void (async () => {
                      if (tab.path === '/stock') {
                        const guard = getStockOpCloseGuard();
                        if (guard && !(await guard.close())) return;
                      } else if (!(await confirmTabClose(tab.path))) {
                        return;
                      }
                      closeTab(tab.id);
                    })();
                  }
                }}
                className={cn(
                  'atlas-shell-tab-close ml-auto flex h-5 w-5 shrink-0 items-center justify-center rounded',
                  tab.closable === false
                    ? 'invisible pointer-events-none'
                    : 'text-brand-slate/70 hover:bg-slate-100 hover:text-brand-ink'
                )}
                title={tab.closable === false ? undefined : 'Close'}
              >
                <X className="h-3.5 w-3.5" />
              </span>
            </button>
          );
        })}

        {isSplit && (
          <div className="ml-auto flex items-center gap-1 pr-1 shrink-0">
            <button
              type="button"
              className="rounded px-1.5 py-1 text-[11px] text-brand-slate hover:bg-white border border-transparent hover:border-slate-200"
              title="Swap panes"
              onClick={() => swapTiledTabs()}
            >
              Swap
            </button>
            <button
              type="button"
              className="rounded px-1.5 py-1 text-[11px] text-brand-slate hover:bg-white border border-transparent hover:border-slate-200"
              title="Exit tiled view"
              onClick={() => clearTile()}
            >
              Exit tile
            </button>
          </div>
        )}
        </div>
      </div>

      <div
        className={cn(
          'atlas-shell-tab-page flex flex-1 min-h-0 bg-white',
          isSplit
            ? cn(
                'bg-slate-200/60',
                tileLayout.direction === 'horizontal' ? 'flex-row' : 'flex-col'
              )
            : 'flex-col'
        )}
      >
        {isSplit && (
          <div
            className={cn(
              'bg-slate-300/80 shrink-0',
              tileLayout.direction === 'horizontal' ? 'w-1' : 'h-1'
            )}
            style={{ order: 1 }}
            aria-hidden
          />
        )}

        {tabs.map((tab) => {
          const isPrimary = isSplit && tileLayout.primaryId === tab.id;
          const isSecondary = isSplit && tileLayout.secondaryId === tab.id;
          const visible = isSplit
            ? Boolean(isPrimary || isSecondary)
            : tab.id === activeTabId;
          const alive = aliveTabIds.includes(tab.id);
          const focused =
            isSplit &&
            ((isPrimary && tileLayout.focusedPane === 'primary') ||
              (isSecondary && tileLayout.focusedPane === 'secondary'));
          const order = isPrimary ? 0 : isSecondary ? 2 : undefined;

          return (
            <KeepAlivePanel
              key={tab.id}
              tabId={tab.id}
              visible={visible}
              alive={alive}
              style={order != null ? { order } : undefined}
              className={cn(
                visible && 'overflow-hidden',
                /* Single-tab: flush to strip so active tab opens into the page */
                visible && !isSplit && 'flex-1 min-h-0 bg-white',
                visible && isSplit && 'flex-1 min-h-0 min-w-0 bg-white px-2 pt-2 pb-0',
                visible && isSplit && focused && 'ring-2 ring-inset ring-brand-steel/45'
              )}
            >
              {isSplit && visible && (
                <div
                  className="shrink-0 border-b border-slate-100 px-2 py-0.5 text-[10px] uppercase tracking-wide text-slate-400"
                  onMouseDown={() =>
                    setFocusedPane(isPrimary ? 'primary' : 'secondary')
                  }
                >
                  {tab.title}
                </div>
              )}
              <div
                className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
                onMouseDown={
                  isSplit && visible
                    ? () => setFocusedPane(isPrimary ? 'primary' : 'secondary')
                    : undefined
                }
              >
                {tab.component}
              </div>
            </KeepAlivePanel>
          );
        })}
      </div>

      {menu && (
        <div
          ref={menuRef}
          className="fixed z-[80] min-w-[180px] rounded-md border border-slate-200 bg-white py-1 text-xs shadow-lg"
          style={{ left: menu.x, top: menu.y }}
        >
          <div className="px-2.5 py-1 text-[10px] uppercase tracking-wide text-slate-400">
            Tile tab
          </div>
          {otherTabs(menu.tabId).length === 0 ? (
            <div className="px-2.5 py-2 text-slate-500">Open another tab first</div>
          ) : (
            <>
              <MenuItem
                icon={<Columns2 className="h-3.5 w-3.5" />}
                label="Tile left"
                onClick={() => {
                  tileTab(menu.tabId, 'left');
                  setMenu(null);
                }}
              />
              <MenuItem
                icon={<Columns2 className="h-3.5 w-3.5" />}
                label="Tile right"
                onClick={() => {
                  tileTab(menu.tabId, 'right');
                  setMenu(null);
                }}
              />
              <MenuItem
                icon={<Rows2 className="h-3.5 w-3.5" />}
                label="Tile above"
                onClick={() => {
                  tileTab(menu.tabId, 'above');
                  setMenu(null);
                }}
              />
              <MenuItem
                icon={<Rows2 className="h-3.5 w-3.5" />}
                label="Tile below"
                onClick={() => {
                  tileTab(menu.tabId, 'below');
                  setMenu(null);
                }}
              />
            </>
          )}
          {tileLayout.mode === 'split' && (
            <>
              <div className="my-1 border-t border-slate-100" />
              <MenuItem
                label="Exit tile"
                onClick={() => {
                  clearTile();
                  setMenu(null);
                }}
              />
            </>
          )}
          {tabs.find((t) => t.id === menu.tabId)?.closable !== false && (
            <>
              <div className="my-1 border-t border-slate-100" />
              <MenuItem
                label="Close tab"
                onClick={() => {
                  void (async () => {
                    const t = tabs.find((x) => x.id === menu.tabId);
                    if (t?.path === '/stock') {
                      const guard = getStockOpCloseGuard();
                      if (guard && !(await guard.close())) return;
                    } else if (t?.path && !(await confirmTabClose(t.path))) {
                      return;
                    }
                    closeTab(menu.tabId);
                    setMenu(null);
                  })();
                }}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}

function MenuItem({
  label,
  onClick,
  icon,
}: {
  label: string;
  onClick: () => void;
  icon?: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-brand-ink hover:bg-slate-50"
      onClick={onClick}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}
