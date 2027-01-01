import { useCallback, useEffect, useState } from 'react';
import { useUiText } from '../../i18n/useUiText';
import { assetContentUrl, listWorkspaceAssets, useVisibleRefresh, type WorkspaceAsset } from '../../api/workspace';
import { MediaActions } from './MediaActions';
import { Button } from '../ui/Button';
import { SegmentedControl } from '../ui/Segmented';
import { formatRelativeTime } from '../../i18n/format';

type MediaFilter = 'all' | 'image' | 'video' | 'missing';

/** Decorative previews are named by the surrounding caption/link. */
const DECORATIVE = '';

/** Media route: the workspace's real generated and uploaded assets. */
export function MediaView() {
  const ui = useUiText();
  const [assets, setAssets] = useState<WorkspaceAsset[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<MediaFilter>('all');

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const list = await listWorkspaceAssets(null, { signal });
      setAssets(list);
      setError(null);
    } catch (cause) {
      if (signal?.aborted) return;
      setError(cause instanceof Error ? cause.message.replace(/^HTTP /, '') : 'Unavailable');
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);
  useVisibleRefresh(() => void load(), 30000);

  const filtered = (assets ?? []).filter((asset) => {
    if (filter === 'all') return true;
    if (filter === 'missing') return !asset.file_exists;
    if (filter === 'video') return asset.media_type === 'video';
    return asset.media_type === 'image';
  });

  return (
    <div className="mx-auto w-full max-w-[1460px] px-6 py-8 md:px-10 lg:px-16">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-[34px] font-[730] leading-tight tracking-[-0.05em] text-text">{ui('ui_media_title')}</h1>
          <p className="mt-1 text-[13px] text-secondary">{ui('ui_media_subtitle')}</p>
        </div>
        <SegmentedControl
          ariaLabel={ui('ui_media_filter_label')}
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: ui('ui_media_filter_all') },
            { value: 'image', label: ui('ui_media_filter_image') },
            { value: 'video', label: ui('ui_media_filter_video') },
            { value: 'missing', label: ui('ui_media_filter_missing') },
          ]}
        />
      </div>

      {error && (
        <div role="alert" className="mt-6 flex items-center justify-between gap-3 rounded-control border border-danger/40 bg-danger/10 px-4 py-2.5 text-[13px] text-text">
          <span>{ui('ui_media_load_error', { status: error })}</span>
          <Button size="sm" variant="outline" onClick={() => void load()}>{ui('ui_home_retry')}</Button>
        </div>
      )}

      {assets !== null && filtered.length === 0 && !error && (
        <p className="mt-10 rounded-card border border-dashed border-line px-6 py-12 text-center text-sm text-secondary">{ui('ui_media_empty')}</p>
      )}

      {filtered.length > 0 && (
        <div className="mt-6 grid grid-cols-1 gap-x-[18px] gap-y-[22px] sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filtered.map((asset) => {
            const isVideo = asset.media_type === 'video' || (asset.mime_type || '').startsWith('video/');
            return (
              <figure key={asset.id} className="min-w-0">
                <a
                  href={assetContentUrl(asset.id)}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={ui('ui_media_open', { name: asset.filename })}
                  className="cv-focus-ring block overflow-hidden rounded-[16px] bg-hover"
                >
                  {isVideo ? (
                    <video src={assetContentUrl(asset.id)} className="aspect-[1.76] w-full bg-hover object-cover" muted preload="metadata" />
                  ) : (
                    <img src={assetContentUrl(asset.id)} alt={DECORATIVE} loading="lazy" className="aspect-[1.76] w-full bg-hover object-cover" />
                  )}
                </a>
                <figcaption className="mt-2 flex items-center gap-2 px-[3px] text-sm">
                  <span className="min-w-0 flex-1 truncate font-[560] text-text">{asset.filename}</span>
                  <span className="shrink-0 text-xs text-secondary">{asset.file_exists ? formatRelativeTime(asset.created_at) : ui('ui_assets_file_missing')}</span>
                </figcaption>
                {asset.width && asset.height ? (
                  <p className="px-[3px] font-data text-xs text-secondary">{ui('ui_assets_dimensions', { width: asset.width, height: asset.height })}</p>
                ) : null}
                <MediaActions asset={asset} />
              </figure>
            );
          })}
        </div>
      )}
    </div>
  );
}
