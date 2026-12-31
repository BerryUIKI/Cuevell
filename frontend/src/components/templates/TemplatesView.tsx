import { LayoutTemplate } from 'lucide-react';
import { useUiText } from '../../i18n/useUiText';

/** Templates route. No template registry exists yet, so this is an honest empty state. */
export function TemplatesView() {
  const ui = useUiText();
  return (
    <div className="mx-auto flex h-full max-w-xl flex-col items-center justify-center px-6 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-control bg-hover text-secondary">
        <LayoutTemplate className="h-7 w-7" aria-hidden="true" strokeWidth={1.75} />
      </span>
      <h1 className="mt-4 font-display text-[26px] font-[730] tracking-[-0.04em] text-text">{ui('ui_templates_title')}</h1>
      <p className="mt-2 text-[15px] leading-relaxed text-secondary">{ui('ui_templates_empty_body')}</p>
      <p className="mt-3 text-xs text-secondary">{ui('ui_templates_from_native')}</p>
    </div>
  );
}
