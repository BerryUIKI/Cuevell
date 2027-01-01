import { openDraft } from '../../chat/openDraft';
import { useUiText } from '../../i18n/useUiText';
import { go } from '../../router/router';
import { useCanvasStore } from '../../stores/useCanvasStore';
import { useCreativeStore } from '../../stores/useCreativeStore';
import { textInput } from '../canvas/textInput';
import { Button } from '../ui/Button';

interface Props {
  title: string;
  text: string;
  prompt: boolean;
}

export function DocumentActions({ title, text, prompt }: Props) {
  const ui = useUiText();
  const busy = useCreativeStore((state) => state.isGenerating);
  const value = prompt ? text.replace(/^# Image prompt\n\n/, '') : text;

  function canvasDraft() {
    const canvas = useCanvasStore.getState();
    const { x, y, zoom } = canvas.viewport;
    const position = { x: (80 - x) / zoom, y: (80 - y) / zoom };
    while (canvas.nodes.some((n) => n.position.x === position.x && n.position.y === position.y)) {
      position.x += 32;
      position.y += 32;
    }
    canvas.addNode({
      ...textInput, title,
      parameters: textInput.parameters.map((param) => ({ ...param, default: value })),
    }, position);
    go('canvas');
  }
  function nativeDraft() {
    const native = useCreativeStore.getState();
    if (native.isGenerating) return;
    if (native.prompt.trim() && native.prompt !== value && !window.confirm(ui('aw_replace'))) return;
    native.setPrompt(value);
    go('native');
  }
  return (
    <div role="group" aria-label={title} className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" onClick={() => openDraft(title, value)}>{ui('aw_open_draft')}</Button>
      <Button size="sm" variant="outline" onClick={canvasDraft}>{ui('ui_media_add_canvas')}</Button>
      {prompt && <Button size="sm" variant="outline" disabled={busy} onClick={nativeDraft}>{ui('aw_native_prompt')}</Button>}
    </div>
  );
}
