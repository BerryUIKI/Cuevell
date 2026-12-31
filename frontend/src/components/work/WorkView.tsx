import { useUiText } from '../../i18n/useUiText';
import { Layers } from 'lucide-react';
import { go } from '../../router/router';
import { Button } from '../ui/Button';

/** Phase-1 placeholder for Work (Global Agents), which is out of scope. */
export function WorkView() {
  const ui = useUiText();
  return (
    <div className="mx-auto flex h-full max-w-xl flex-col items-center justify-center px-6 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-control bg-hover text-secondary">
        <Layers className="h-7 w-7" aria-hidden="true" strokeWidth={1.75} />
      </span>
      <h1 className="mt-4 font-display text-[26px] font-[730] tracking-[-0.04em] text-text">{ui('ui_route_placeholder_title')}</h1>
      <p className="mt-2 text-[15px] leading-relaxed text-secondary">{ui('ui_route_placeholder_body')}</p>
      <p className="mt-3 inline-flex items-center rounded-full border border-line px-3 py-1 text-xs text-secondary">{ui('ui_route_work_status')}</p>
      <Button variant="outline" className="mt-5" onClick={() => go('canvas')}>{ui('ui_native_open_canvas')}</Button>
    </div>
  );
}
