import { extensionForMime } from '../utils/media';
import type { ChatResult } from './types';
import { resultMediaUrl } from './references';

/**
 * Download a generated result from its documented content URL. Uses the same
 * blob + anchor approach as the canvas export helper.
 */
export async function downloadChatResult(result: ChatResult, baseName: string): Promise<void> {
  const url = resultMediaUrl(result);
  if (!url) throw new Error('No media URL');
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const blob = await response.blob();
  const extension = extensionForMime(blob.type || result.mimeType || 'image/png');
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = `${baseName}${extension}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}
