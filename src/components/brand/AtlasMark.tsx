import { cn } from '../../lib/utils';

/** Cache-busted ATLAS mark — hard-refresh friendly. */
const MARK_SRC = '/brand/atlas-mark-192.png?v=1';

export function AtlasMark({
  className,
  size = 40,
  alt = 'ATLAS ERP',
}: {
  className?: string;
  size?: number;
  alt?: string;
}) {
  return (
    <img
      src={MARK_SRC}
      alt={alt}
      width={size}
      height={size}
      draggable={false}
      className={cn('shrink-0 rounded-lg object-cover shadow-sm', className)}
    />
  );
}

export function AtlasWordmark({
  className,
  compact = false,
}: {
  className?: string;
  compact?: boolean;
}) {
  return (
    <div className={cn('min-w-0 leading-tight', className)}>
      <div
        className={cn(
          'font-display font-semibold tracking-tight text-inherit truncate',
          compact ? 'text-sm' : 'text-base'
        )}
      >
        ATLAS <span className="font-medium opacity-80">ERP</span>
      </div>
    </div>
  );
}
