import { useState } from 'react';
import { ImageIcon } from 'lucide-react';
import { cn } from '../../utils/cn';

interface ThumbnailProps {
  src: string | null;
  alt?: string;
  className?: string;
  /** `art` fills its container (Home cards); `folder` is the small project tile. */
  variant?: 'art' | 'folder';
}

/** Media preview with an empty-art fallback when no image is available. */
export function Thumbnail({ src, alt = '', className, variant = 'art' }: ThumbnailProps) {
  const [failed, setFailed] = useState(false);
  const base = variant === 'art' ? 'rounded-[16px]' : 'w-[54px] rounded-[9px]';
  if (!src || failed) {
    return (
      <div
        aria-hidden="true"
        className={cn(
          'flex items-center justify-center bg-hover text-secondary',
          variant === 'art' ? 'aspect-[1.76] w-full' : 'aspect-[1.4]',
          base,
          className,
        )}
      >
        <ImageIcon className={variant === 'art' ? 'h-7 w-7 opacity-60' : 'h-5 w-5 opacity-60'} strokeWidth={1.5} />
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className={cn('bg-hover object-cover', variant === 'art' ? 'aspect-[1.76] w-full' : 'aspect-[1.4] shrink-0', base, className)}
    />
  );
}
