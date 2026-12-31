/**
 * Selectable Chat models derived from the real capability sources:
 * `useCreationSetupStore.providers` (`/api/v1/cloud/providers`),
 * `useCreationSetupStore.models` (`/api/v1/models`) and
 * `useEngineStore.instances` (`/api/v1/engines/instances`).
 *
 * Only configured providers that advertise the requested action and running
 * local engines with validated models are offered. Nothing is invented; an
 * empty list is the honest unavailable state.
 */
import {
  localModelAvailable,
  localModelFilename,
  modelsForProvider,
  providerConnection,
  type CreationModel,
  type CreationProvider,
} from '../stores/useCreationSetupStore';
import type { EngineInstance } from '../stores/useEngineStore';
import type { CreativeActionType } from '../types/creative';
import { AUTO_MODEL, type ChatModelOption } from './types';

export interface CapabilitySources {
  providers: CreationProvider[];
  models: CreationModel[];
  engines: EngineInstance[];
}

/** Chat only generates images: text-to-image and reference-based img2img. */
export type ChatAction = Extract<CreativeActionType, 'txt2img' | 'img2img'>;

/** Whether the provider advertises the requested action. */
export function providerSupportsAction(provider: CreationProvider, action: ChatAction): boolean {
  return provider.capabilities.includes(action);
}

/** Local engines support txt2img and img2img (documented creative actions). */
const LOCAL_CHAT_ACTIONS: ChatAction[] = ['txt2img', 'img2img'];

/** Whether a local engine can run the action right now. */
export function engineReadyForAction(engine: EngineInstance, action: ChatAction): boolean {
  return LOCAL_CHAT_ACTIONS.includes(action) && ['comfyui', 'webui'].includes(engine.type) && engine.status === 'running';
}

export function buildChatModelOptions(
  { providers, models, engines }: CapabilitySources,
  action: ChatAction = 'txt2img',
): ChatModelOption[] {
  const options: ChatModelOption[] = [];
  const providerList = Array.isArray(providers) ? providers : [];
  const modelList = Array.isArray(models) ? models : [];
  const engineList = Array.isArray(engines) ? engines : [];
  for (const provider of providerList) {
    if (!provider.is_configured || !providerSupportsAction(provider, action)) continue;
    for (const model of modelsForProvider(provider, action)) {
      const connectionId = providerConnection(provider.id);
      options.push({
        value: `${connectionId}::${model}`,
        connectionId,
        model,
        label: `${provider.name} · ${model}`,
        source: 'cloud',
        uploadDisclosure: provider.upload_disclosure,
        providerRevision: provider.provider_revision,
        credentialRevision: provider.credential_revision,
      });
    }
  }
  for (const engine of engineList) {
    if (!engineReadyForAction(engine, action)) continue;
    const connectionId = engine.connection_id || engine.id;
    const localModels = modelList.filter((model) => localModelAvailable(model, engine.type));
    for (const model of localModels) {
      const filename = localModelFilename(model);
      options.push({
        value: `${connectionId}::${filename}`,
        connectionId,
        model: filename,
        label: `${engine.name} · ${model.name}`,
        source: 'local',
        uploadDisclosure: '',
      });
    }
  }
  return options;
}

/**
 * Resolve a stored settings value (`auto` or `<connectionId>::<model>`) to an
 * option. Auto picks the first available option. Returns null when nothing is
 * available, or when an explicit choice is no longer available.
 */
export function resolveChatModel(settingsModel: string, options: ChatModelOption[]): ChatModelOption | null {
  if (options.length === 0) return null;
  if (!settingsModel || settingsModel === AUTO_MODEL) return options[0];
  return options.find((option) => option.value === settingsModel) ?? null;
}

/**
 * Resolve for display: an explicit stored choice that disappeared falls back to
 * Auto (the first option) so the composer shows what will actually run.
 */
export function effectiveChatModel(settingsModel: string, options: ChatModelOption[]): ChatModelOption | null {
  return resolveChatModel(settingsModel, options) ?? (options.length > 0 ? options[0] : null);
}
