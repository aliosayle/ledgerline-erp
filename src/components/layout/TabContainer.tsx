import { useEffect, useRef, useState } from 'react';
import { Columns2, Rows2, X } from 'lucide-react';
import { useTabs } from '../../contexts/TabContext';
import { cn } from '../../lib/utils';

type MenuState = { tabId: string; x: number; y: number } | null;

export function TabContainer() {
  const {
    tabs,
    activeTabId,
    tileLayout,
    setActiveTab,
    closeTab,
    tileTab,
    clearTile,
    setFocusedPane,
    swapTiledTabs,
  } = useTabs();
  const [menu, setMenu] = useState<MenuState>(null);
  const menuRef = useRef<HTMLDivElement>(null);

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

  // If persisted split references missing tabs, fall back gracefully in UI
  const isSplit = tileLayout.mode === 'split' && primary && secondary;

  const openMenu = (e: React.MouseEvent, tabId: string) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ tabId, x: e.clientX, y: e.clientY });
  };

  const otherTabs = (tabId: string) => tabs.filter((t) => t.id !== tabId);

  return (
    <div className="flex flex-1 flex-col min-h-0">
      <div className="flex items-center gap-0.5 border-b border-slate-200 bg-slate-100/80 px-1 overflow-x-auto shrink-0">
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
              className={cn(
                'group flex items-center gap-1.5 border border-b-0 px-2.5 py-1.5 text-xs whitespace-nowrap transition',
                isActiveStrip
                  ? 'bg-white border-slate-200 text-brand-navy'
                  : 'bg-transparent border-transparent text-brand-slate hover:bg-white/70',
                inPrimary && 'ring-1 ring-inset ring-brand-teal/40',
                inSecondary && 'ring-1 ring-inset ring-brand-navy/30'
              )}
            >
              <span>{tab.title}</span>
              {tab.closable !== false && (
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(tab.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.stopPropagation();
                      closeTab(tab.id);
                    }
                  }}
                  className="rounded p-0.5 opacity-50 hover:opacity-100 hover:bg-slate-100"
                >
                  <X className="h-3 w-3" />
                </span>
              )}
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

      {isSplit ? (
        <div
          className={cn(
            'flex flex-1 min-h-0 bg-slate-200/60',
            tileLayout.direction === 'horizontal' ? 'flex-row' : 'flex-col'
          )}
        >
          <Pane
            focused={tileLayout.focusedPane === 'primary'}
            onFocus={() => setFocusedPane('primary')}
            title={primary!.title}
          >
            {primary!.component}
          </Pane>
          <div
            className={cn(
              'bg-slate-300/80 shrink-0',
              tileLayout.direction === 'horizontal' ? 'w-1 cursor-col-resize' : 'h-1 cursor-row-resize'
            )}
            aria-hidden
          />
          <Pane
            focused={tileLayout.focusedPane === 'secondary'}
            onFocus={() => setFocusedPane('secondary')}
            title={secondary!.title}
          >
            {secondary!.component}
          </Pane>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-auto bg-white p-2">
          {(primary ?? tabs.find((t) => t.id === activeTabId))?.component ?? null}
        </div>
      )}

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
                  closeTab(menu.tabId);
                  setMenu(null);
                }}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Pane({
  children,
  focused,
  onFocus,
  title,
}: {
  children: React.ReactNode;
  focused: boolean;
  onFocus: () => void;
  title: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-1 flex-col min-h-0 min-w-0 bg-white',
        focused ? 'ring-2 ring-inset ring-brand-teal/50' : 'ring-0'
      )}
      onMouseDown={onFocus}
    >
      <div className="shrink-0 border-b border-slate-100 px-2 py-0.5 text-[10px] uppercase tracking-wide text-slate-400">
        {title}
      </div>
      <div className="flex-1 min-h-0 overflow-auto p-2">{children}</div>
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
