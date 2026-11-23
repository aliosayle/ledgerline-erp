import { X } from 'lucide-react';
import { useTabs } from '../../contexts/TabContext';
import { cn } from '../../lib/utils';

export function TabContainer() {
  const { tabs, activeTabId, setActiveTab, closeTab } = useTabs();
  const active = tabs.find((t) => t.id === activeTabId);

  return (
    <div className="flex flex-1 flex-col min-h-0">
      <div className="flex items-center gap-0.5 border-b border-slate-200 bg-slate-100/80 px-1 overflow-x-auto shrink-0">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={cn(
              'group flex items-center gap-1.5 border border-b-0 px-2.5 py-1.5 text-xs whitespace-nowrap transition',
              tab.id === activeTabId
                ? 'bg-white border-slate-200 text-brand-navy'
                : 'bg-transparent border-transparent text-brand-slate hover:bg-white/70'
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
        ))}
      </div>
      <div className="flex-1 min-h-0 overflow-auto bg-white p-2">
        {active?.component ?? null}
      </div>
    </div>
  );
}
