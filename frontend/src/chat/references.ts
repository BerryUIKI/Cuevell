/**
 * Mapping helpers between backend assets/results and explicit chat references.
 * A result only becomes a reference through a deliberate user action.
 */
import { assetContentUrl } from '../api/workspace';
import type { ChatConversation, ChatReference, ChatResult } from './types';

/** Content URL for a result: documented `image_url`/`video_url`, else the asset route. */
export function resultMediaUrl(result: ChatResult): string {
  if (result.videoUrl) return result.videoUrl;
  if (result.imageUrl) return result.imageUrl;
  if (result.assetId) return assetContentUrl(result.assetId);
  return '';
}

/** Whether a result can be referenced in a generation (needs a managed asset id). */
export function canReferenceResult(result: ChatResult): boolean {
  return typeof result.assetId === 'string' && result.assetId.length > 0;
}

/** Build a reference from a result of a specific conversation. */
export function referenceFromResult(
  result: ChatResult,
  sourceConversationId: string,
  name: string,
): ChatReference | null {
  if (!result.assetId) return null;
  return {
    assetId: result.assetId,
    name,
    previewUrl: resultMediaUrl(result),
    sourceConversationId,
    width: result.width ?? null,
    height: result.height ?? null,
  };
}

/** A reference from a workspace asset record (e.g. the reference picker). */
export function referenceFromAsset(asset: {
  id: string;
  filename: string;
  width?: number | null;
  height?: number | null;
}): ChatReference {
  return {
    assetId: asset.id,
    name: asset.filename,
    previewUrl: assetContentUrl(asset.id),
    width: asset.width ?? null,
    height: asset.height ?? null,
  };
}

export interface ConversationCreation {
  conversationId: string;
  conversationTitle: string;
  messageId: string;
  resultIndex: number;
  result: ChatResult;
  /** 1-based label within the conversation (`result` order). */
  label: string;
  createdAt: string;
  /** Selected or not, mirroring the study's `selected` outline. */
  selected?: boolean;
}

/**
 * All results of one conversation, newest message first, in task order.
 * Only this conversation's own results are returned.
 */
export function conversationCreations(conversation: ChatConversation): ConversationCreation[] {
  const creations: ConversationCreation[] = [];
  for (const message of conversation.messages) {
    if (!message.job) continue;
    const results = message.job.tasks
      .slice()
      .sort((a, b) => a.index - b.index)
      .filter((task) => task.result && (task.status === 'succeeded' || task.status === 'cached'));
    results.forEach((task, position) => {
      if (!task.result) return;
      creations.push({
        conversationId: conversation.id,
        conversationTitle: conversation.title,
        messageId: message.id,
        resultIndex: task.index,
        result: task.result,
        label: String(position + 1).padStart(2, '0'),
        createdAt: message.createdAt,
      });
    });
  }
  return creations.reverse();
}

/** Stable selection key for a creation. */
export function creationKey(creation: Pick<ConversationCreation, 'messageId' | 'resultIndex'>): string {
  return `${creation.messageId}:${creation.resultIndex}`;
}
