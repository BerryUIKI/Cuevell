import { assetContentUrl, type WorkspaceAsset } from '../../api/workspace';
import { openDraft } from '../../chat/openDraft';
import { referenceFromAsset } from '../../chat/references';
import { useUiText } from '../../i18n/useUiText';
import { go } from '../../router/router';
import { useCanvasStore } from '../../stores/useCanvasStore';
import { useCreativeStore } from '../../stores/useCreativeStore';
import { Button } from '../ui/Button';

export function MediaActions({ asset }: { asset: WorkspaceAsset }) {
  const ui = useUiText();
  const busy = useCreativeStore((state) => state.isGenerating);
  if (!asset.file_exists || asset.media_type !== 'image' || asset.mime_type?.startsWith('video/')) return null;
  const { width, height } = asset;
  const image = width && height && width > 0 && height > 0 ? {
    assetId: asset.id, imageUrl: assetContentUrl(asset.id), label: asset.filename, width, height,
  } : null;
  function addToCanvas() {
    if (!image) return;
    const canvas = useCanvasStore.getState();
    const { x, y, zoom } = canvas.viewport;
    const position = { x: (80 - x) / zoom, y: (80 - y) / zoom };
    while (canvas.nodes.some((node) => node.position.x === position.x && node.position.y === position.y)) {
      position.x += 32;
      position.y += 32;
    }
    const id = crypto.randomUUID();
    canvas.onNodesChange([{ type: 'add', item: { id, type: 'imageCard', data: image, position } }]);
    canvas.setSelectedNodeId(id);
    go('canvas');
  }
  return (
    <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label={asset.filename}>
      <Button size="sm" variant="outline" onClick={() => openDraft(asset.filename, '', referenceFromAsset(asset))}>
        {ui('ui_route_chat')}
      </Button>
      {image && <>
        <Button size="sm" variant="outline" onClick={addToCanvas}>{ui('ui_media_add_canvas')}</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => {
          const native = useCreativeStore.getState();
          if (native.isGenerating) return;
          if (native.nativeReference && native.nativeReference.assetId !== image.assetId
            && !window.confirm(ui('aw_replace_image'))) return;
          native.setNativeReference(image);
          go('native');
        }}>{ui('ui_media_native_ref')}</Button>
      </>}
    </div>
  );
}
