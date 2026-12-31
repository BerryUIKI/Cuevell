import { useThemeStore } from '../../theme/theme';
import { cn } from '../../utils/cn';

interface BrandMarkProps {
  className?: string;
  /** Accessible label; pass empty string when a nearby label names Cuevell. */
  label?: string;
}

/**
 * Cuevell mark. Brand guidance: use the primary (blue/deep) mark on light
 * surfaces and the reverse (white) mark on dark surfaces; the mark keeps its
 * aspect ratio and clear space.
 */
export function BrandMark({ className, label = 'Cuevell' }: BrandMarkProps) {
  const resolved = useThemeStore((state) => state.resolved);
  const fill = resolved === 'dark' ? '#FFFFFF' : undefined;
  return (
    <svg
      viewBox="0 0 100 90"
      className={cn('h-[27px] w-auto shrink-0', className)}
      role={label ? 'img' : undefined}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      <path fill={fill ?? '#0038FF'} d="M0 58V40Q0 31 7 24L23 8Q31 0 42 0H100L74 26Q71 29 67 29H56Q53 29 49 31Z" />
      <path fill={fill ?? '#08086B'} d="M0 63L29 47L50 60Q53 62 57 62H68Q72 62 75 65L100 90H36Q28 90 21 83L4 67Q1 64 0 63" />
    </svg>
  );
}
