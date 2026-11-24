import {
  useEffect,
  useRef,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
} from 'react';
import DataGrid from 'devextreme/ui/data_grid';
import { TabPanelProvider } from '../../contexts/TabPanelContext';
import { cn } from '../../lib/utils';

function refreshDxDimensions(root: HTMLElement) {
  root.querySelectorAll('.dx-datagrid').forEach((node) => {
    try {
      const inst = DataGrid.getInstance(node as HTMLElement) as
        | { updateDimensions?: () => void; repaint?: () => void }
        | undefined;
      inst?.updateDimensions?.();
    } catch {
      /* ignore */
    }
  });
}

/**
 * Keep-alive shell tab panel: stays mounted while `alive`, toggles visibility.
 * On show, asks DevExtreme grids to remeasure (display:none breaks sizes).
 */
export function KeepAlivePanel({
  tabId,
  visible,
  alive,
  children,
  className,
  style,
}: {
  tabId: string;
  visible: boolean;
  /** When false, panel is not rendered (disposed / LRU). */
  alive: boolean;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!alive || !visible) return;
    const el = ref.current;
    if (!el) return;
    const t = window.requestAnimationFrame(() => {
      refreshDxDimensions(el);
      // Second pass after layout settles (pager / sticky headers).
      window.setTimeout(() => refreshDxDimensions(el), 50);
    });
    return () => window.cancelAnimationFrame(t);
  }, [alive, visible, tabId]);

  if (!alive) return null;

  return (
    <div
      ref={ref}
      className={cn(
        'min-h-0 min-w-0',
        visible ? 'flex flex-1 flex-col' : 'hidden',
        className
      )}
      style={style}
      hidden={!visible}
      {...(!visible ? ({ inert: '' } as HTMLAttributes<HTMLDivElement>) : {})}
      aria-hidden={!visible}
      data-tab-id={tabId}
      data-tab-active={visible ? '1' : '0'}
    >
      <TabPanelProvider tabId={tabId} active={visible}>
        {children}
      </TabPanelProvider>
    </div>
  );
}
