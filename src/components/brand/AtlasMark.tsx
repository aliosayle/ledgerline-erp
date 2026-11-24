import { cn } from '../../lib/utils';

/** Cache-busted ATLAS mark — bump ?v= when assets change. */
const MARK_SRC = '/brand/atlas-mark.svg?v=2';
const MARK_PNG = '/brand/atlas-mark-192.png?v=2';

export function AtlasMark({
  className,
  size = 40,
  alt = 'ATLAS ERP',
  /** Prefer SVG for crisp chrome; PNG fallback for environments that block SVG img. */
  raster = false,
}: {
  className?: string;
  size?: number;
  alt?: string;
  raster?: boolean;
}) {
  return (
    <img
      src={raster ? MARK_PNG : MARK_SRC}
      alt={alt}
      width={size}
      height={size}
      draggable={false}
      className={cn('shrink-0 rounded-brand object-cover', className)}
    />
  );
}

export function AtlasWordmark({
  className,
  compact = false,
  tone = 'dark',
}: {
  className?: string;
  compact?: boolean;
  tone?: 'dark' | 'light';
}) {
  return (
    <div className={cn('min-w-0 leading-none', className)}>
      <div
        className={cn(
          'font-display font-semibold tracking-[0.04em] truncate',
          compact ? 'text-[15px]' : 'text-xl',
          tone === 'light' ? 'text-white' : 'text-brand-ink'
        )}
      >
        ATLAS
        <span
          className={cn(
            'ml-1.5 font-medium tracking-[0.12em]',
            compact ? 'text-[11px]' : 'text-sm',
            tone === 'light' ? 'text-white/70' : 'text-brand-steel'
          )}
        >
          ERP
        </span>
      </div>
    </div>
  );
}
