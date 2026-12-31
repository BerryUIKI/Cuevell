import { lazy, Suspense } from 'react';
import { useUiText } from '../../i18n/useUiText';
import { useNavigationStore } from '../../stores/useNavigationStore';
import { SegmentedControl } from '../ui/Segmented';
import { go } from '../../router/router';
import { Button } from '../ui/Button';
import { ArrowLeft } from 'lucide-react';

const LauncherHub = lazy(() => import('../launcher/LauncherHub').then((module) => ({ default: module.LauncherHub })));
const ModelHubView = lazy(() => import('../hub/ModelHubView').then((module) => ({ default: module.ModelHubView })));
const ConnectedEngineView = lazy(() => import('../engine/ConnectedEngineView').then((module) => ({ default: module.ConnectedEngineView })));

type HubTab = 'engines' | 'models' | 'comfyui' | 'webui';

interface EngineHubViewProps {
  tab: HubTab;
  onOpenManager: () => void;
  onOpenAddEngine: (tab: 'detected' | 'browse' | 'install') => void;
  onDeployEngine: (type: 'comfyui' | 'webui') => void;
  onOpenDirectory: (instanceId: string) => void;
}

/**
 * Existing engine and model management relocated under the new shell so no
 * capability is lost: the Engine hub (launcher), Model hub and embedded
 * native engine views keep their previous components and behaviour.
 */
export function EngineHubView({ tab, onOpenManager, onOpenAddEngine, onDeployEngine, onOpenDirectory }: EngineHubViewProps) {
  const ui = useUiText();
  const openEngineView = useNavigationStore((state) => state.openEngineView);
  const selectedIds = useNavigationStore((state) => state.selectedEngineIds);

  const changeTab = (next: HubTab) => {
    if (next === 'comfyui' || next === 'webui') openEngineView(next, selectedIds[next] ?? '');
    else go(next === 'models' ? 'models' : 'launcher');
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-bg px-4 py-3">
        <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={() => go('settings')} className="text-[13px] text-secondary hover:text-text">
          {ui('ui_engine_hub_back')}
        </Button>
        <div className="mx-auto">
          <SegmentedControl
            ariaLabel={ui('ui_engine_hub_nav')}
            value={tab}
            onChange={changeTab}
            options={[
              { value: 'engines', label: ui('ui_route_engines') },
              { value: 'models', label: ui('ui_route_models') },
              { value: 'comfyui', label: ui('ui_route_comfyui') },
              { value: 'webui', label: ui('ui_route_webui') },
            ]}
          />
        </div>
        <span className="hidden text-xs text-secondary sm:inline">{ui('ui_engine_hub_desc')}</span>
      </div>

      <div className="min-h-0 flex-1 overflow-hidden">
        <Suspense fallback={<p role="status" className="p-6 text-sm text-secondary">{ui('ui_loading_workspace')}</p>}>
          {tab === 'engines' && (
            <LauncherHub
              onOpenAddEngine={() => onOpenAddEngine('detected')}
              onDeployEngine={(instance) => onDeployEngine(instance.type === 'webui' ? 'webui' : 'comfyui')}
              onOpenDirectory={(instance) => onOpenDirectory(instance.id)}
              onOpenSetupWizard={onOpenManager}
            />
          )}
          {tab === 'models' && <ModelHubView />}
          {(tab === 'comfyui' || tab === 'webui') && (
            <ConnectedEngineView
              engineType={tab}
              onDeployEngine={() => onDeployEngine(tab)}
              onOpenDirectory={onOpenDirectory}
            />
          )}
        </Suspense>
      </div>
    </div>
  );
}
