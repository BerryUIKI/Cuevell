import { useUiText } from '../../i18n/useUiText';
import { useCreativeStore } from '../../stores/useCreativeStore';
import { modelsForProvider, providerConnection, useCreationSetupStore, type CreationProvider } from '../../stores/useCreationSetupStore';
import type { HubModel } from '../../stores/useModelHubStore';
import { useNavigationStore } from '../../stores/useNavigationStore';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

export function cloudChoices(architecture: string, providers: CreationProvider[], referenced: boolean) {
  const family = architecture.toLowerCase().match(/flux|sdxl/)?.[0];
  if (!family) return [];
  return providers.filter((provider) => provider.is_configured).flatMap((provider) =>
    modelsForProvider(provider, referenced ? 'img2img' : 'txt2img')
      .filter((name) => name.toLowerCase().includes(family))
      .map((name) => ({ provider, name })));
}

export function ModelReview({ model, close, install }: {
  model: HubModel;
  close: () => void;
  install?: () => void;
}) {
  const ui = useUiText();
  const { providers, loading, error, refresh } = useCreationSetupStore();
  const reference = useCreativeStore((state) => state.referenceImage);
  const choices = cloudChoices(model.architecture, providers, Boolean(reference));
  return (
    <Modal title={ui(install ? 'ui_review_download' : 'ui_choose_cloud')} onClose={close}>
      <div className="space-y-4 break-words text-sm text-text">
        <h3 className="font-semibold">{model.name} · {model.version}</h3>
        {install ? <>
          <p>{ui('ui_download_details', { author: model.author, size: Math.ceil(model.size_bytes / 1048576) })}</p>
          <p>{model.sources.map((source) => source.name).join(', ')}</p>
          <p className="break-all font-data">{model.sha256 || ui('ui_no_digest')}</p>
          {model.guidance && <p>{model.guidance}</p>}
          <Button onClick={install}>{ui('ui_start_reviewed_download')}</Button>
        </> : loading ? <p role="status">{ui('ui_loading_workspace')}</p> : error ? (
          <Button onClick={() => void refresh()}>{ui('ui_home_retry')}</Button>
        ) : <>
          <p>{ui('ui_cloud_choice_note')}</p>
          {!choices.length && <p role="status">{ui('ui_no_cloud_choice')}</p>}
          {choices.map(({ provider, name }) => (
            <div key={JSON.stringify([provider.id, name])}>
              <Button variant="outline" onClick={() => {
                useCreativeStore.setState({ connectionId: providerConnection(provider.id), model: name });
                close();
                useNavigationStore.getState().setActiveView('canvas');
              }}>{provider.name} · {name}</Button>
              <p className="mt-1 text-xs text-secondary">{provider.upload_disclosure}</p>
            </div>
          ))}
        </>}
        <Button variant="ghost" onClick={close}>{ui('ui_cancel')}</Button>
      </div>
    </Modal>
  );
}
