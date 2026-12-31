import { Box } from 'lucide-react';
import { useUiText } from '../../i18n/useUiText';
import { go } from '../../router/router';
import { Button } from '../ui/Button';

/**
 * Assets route. Curated reusable assets (characters, products, scenes, styles)
 * are a later contract; the backend only stores raw media today. This screen
 * therefore shows an honest empty state and links to the real Media library.
 */
export function AssetsView() {
  const ui = useUiText();
  return (
    <div className="mx-auto flex h-full max-w-xl flex-col items-center justify-center px-6 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-control bg-hover text-secondary">
        <Box className="h-7 w-7" aria-hidden="true" strokeWidth={1.75} />
      </span>
      <h1 className="mt-4 font-display text-[26px] font-[730] tracking-[-0.04em] text-text">{ui('ui_assets_title')}</h1>
      <p className="mt-2 text-[15px] leading-relaxed text-secondary">{ui('ui_assets_empty')}</p>
      <Button variant="outline" className="mt-5" onClick={() => go('media')}>{ui('ui_route_media')}</Button>
    </div>
  );
}
