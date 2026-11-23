import { X } from 'lucide-react';
import { useTabs } from '../../contexts/TabContext';
import { cn } from '../../lib/utils';

export function TabContainer() {
  const { tabs, activeTabId, setActiveTab, closeTab } = useTabs();
  const active = tabs.find((t) => t.id === activeTabId);

  return (
    <div className="flex flex-1 flex-col min-h-0">
      <div className="flex items-center gap-1 border-b border-slate-200/80 bg-white/60 px-2 pt-2 overflow-x-auto">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={cn(
              'group flex items-center gap-2 rounded-t-lg border border-b-0 px-3 py-2 text-sm whitespace-nowrap transition',
              tab.id === activeTabId
                ? 'bg-white border-slate-200 text-brand-navy shadow-sm'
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
                className="rounded p-0.5 opacity-60 hover:opacity-100 hover:bg-slate-100"
              >
                <X className="h-3.5 w-3.5" />
              </span>
            )}
          </button>
        ))}
      </div>
      <div className="flex-1 min-h-0 overflow-auto bg-white/50 p-4">
        {active?.component ?? (
          <div className="text-sm text-brand-slate">Open a page from the sidebar.</div>
        )}
      </div>
    </div>
  );
}
