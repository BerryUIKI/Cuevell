import { cn } from '../../utils/cn';

export interface ArtProps {
  imageUrl: string | null;
  alt?: string;
  className?: string;
  /** Overlay badge content (e.g. `◷ 3 / 5`). */
  badge?: string;
  /** Compact folder tile for Projects rows. */
  variant?: 'art' | 'folder';
  rounded?: 'art' | 'list' | 'folder';
}

/**
 * Home study artwork: 1.76 aspect thumbnail with 16px radius, dark scrim
 * badge at the lower-left, and a neutral placeholder when no image exists.
 */
export function Art({ imageUrl, alt = '', className, badge, variant = 'art', rounded = 'art' }: ArtProps) {
  const radius = rounded === 'list' ? 'rounded-[8px]' : rounded === 'folder' ? 'rounded-[9px]' : 'rounded-[16px]';
  return (
    <div
      className={cn(
        'relative overflow-hidden bg-hover',
        variant === 'folder' ? 'aspect-[1.4] w-[54px] shrink-0' : 'aspect-[1.76] w-full',
        radius,
        className,
      )}
    >
      {imageUrl ? (
        <img src={imageUrl} alt={alt} loading="lazy" decoding="async" className="h-full w-full object-cover" />
      ) : (
        <Placeholder />
      )}
      {badge && (
        <span className="absolute bottom-[11px] left-[11px] rounded-[7px] bg-[color:var(--scrim-thumb)] px-2 py-1 font-data text-xs leading-none text-white">
          {badge}
        </span>
      )}
    </div>
  );
}

function Placeholder() {
  return (
    <div aria-hidden="true" className="flex h-full w-full items-center justify-center bg-hover">
      <svg viewBox="0 0 24 24" className="h-7 w-7 text-secondary opacity-50" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
        <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
        <circle cx="9" cy="9" r="2" />
        <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
      </svg>
    </div>
  );
}
