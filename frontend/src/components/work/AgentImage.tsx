import { useState } from 'react';
import { request } from '../../api/agentWorkspace';
import { assetContentUrl, type WorkspaceAsset } from '../../api/workspace';
import { useUiText } from '../../i18n/useUiText';
import { MediaActions } from '../assets/MediaActions';
import { Button } from '../ui/Button';

interface Props {
  id: string;
  project: string | null;
}

export function AgentImage({ id, project }: Props) {
  const ui = useUiText();
  const [asset, setAsset] = useState<WorkspaceAsset | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  function unavailable() {
    setAsset(null);
    setFailed(true);
  }
  async function preview() {
    setBusy(true);
    setFailed(false);
    try {
      const record = await request<WorkspaceAsset>('assets/' + encodeURIComponent(id));
      // Managed local renders may live in the unscoped library.
      if (record.id !== id || !record.file_exists || record.media_type !== 'image'
        || record.mime_type?.startsWith('video/') || (record.project_id != null && record.project_id !== project)) {
        unavailable();
        return;
      }
      setAsset(record);
    } catch {
      unavailable();
    } finally {
      setBusy(false);
    }
  }
  if (!asset) return (
    <div>
      {failed && <p role="alert" className="text-danger">{ui('aw_missing_asset')}</p>}
      <Button size="sm" disabled={busy} onClick={() => void preview()}>
        {ui(busy ? 'ui_loading_workspace' : 'aw_preview')}
      </Button>
    </div>
  );
  return (
    <div>
      <a download href={assetContentUrl(id)} className="underline">
        <img alt={asset.filename} className="max-h-80 rounded-control" src={assetContentUrl(id)} onError={unavailable} />
        {ui('aw_download')}
      </a>
      <MediaActions asset={asset} />
    </div>
  );
}
