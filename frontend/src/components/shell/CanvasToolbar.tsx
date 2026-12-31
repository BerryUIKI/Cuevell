import { useUiText } from '../../i18n/useUiText';
import { useShallow } from 'zustand/react/shallow';
import {
  AlertCircle, CheckCircle2, ChevronDown, Cloud, Folder, Loader2, PanelRight, Play, Save,
  Sparkles, Trash2, Upload, Layers, Cpu, ExternalLink, Power,
} from 'lucide-react';
import { useProjectStore } from '../../stores/useProjectStore';
import { useEngineStore } from '../../stores/useEngineStore';
import { useNavigationStore } from '../../stores/useNavigationStore';
import { go } from '../../router/router';
import { Button } from '../ui/Button';
import { StatusDot } from '../ui/Card';

export interface CanvasToolbarProps {
  comfyOnline?: boolean;
  comfyPort?: number;
  comfyRunning?: boolean;
  toggleRuntime: () => void;
  onImportImage: () => void;
  showAgentPanel: boolean;
  onToggleAgent: () => void;
  showNodePalette: boolean;
  onToggleNodePalette: () => void;
  onRunWorkflow: () => void;
  isExecuting: boolean;
  hasNodes: boolean;
  onClearCanvas: () => void;
}

/**
 * Canvas-local toolbar: project selector and autosave state, canvas actions
 * (import, nodes, run, clear), engine status and the optional agent sidebar
 * toggle. These actions lived in the legacy titlebar; they now sit with the
 * Canvas view so the global header stays a Cuevell workspace header.
 */
export function CanvasToolbar({
  comfyOnline = false, comfyPort, comfyRunning = false, toggleRuntime, onImportImage,
  showAgentPanel, onToggleAgent, showNodePalette, onToggleNodePalette, onRunWorkflow,
  isExecuting, hasNodes, onClearCanvas,
}: CanvasToolbarProps) {
  const ui = useUiText();
  const { currentProject, saveConflict, autosaveStatus, saveProject } = useProjectStore(useShallow((state) => ({
    currentProject: state.currentProject, saveConflict: state.saveConflict, autosaveStatus: state.autosaveStatus,
    saveProject: state.saveProject,
  })));
  const configuredComfyEndpoint = useEngineStore((state) => state.instances.find((instance) =>
    instance.connection_id === 'comfyui-managed' || instance.id === 'comfyui-managed')?.endpoint);
  const nativeComfyUrl = configuredComfyEndpoint || (comfyPort ? `http://127.0.0.1:${comfyPort}` : undefined);
  const openEngineView = useNavigationStore((state) => state.openEngineView);

  const saveTitle = autosaveStatus === 'saving' ? ui('ui_saving_project')
    : autosaveStatus === 'dirty' ? ui('ui_unsaved_changes_click_to_save_or_ctrl_s')
      : autosaveStatus === 'error' ? ui('ui_save_failed_click_to_retry') : ui('ui_project_saved');

  return (
    <div className="flex h-11 shrink-0 flex-wrap items-center gap-1.5 border-b border-line bg-bg px-3" data-no-drag>
      <Button
        variant="outline"
        size="sm"
        icon={Folder}
        onClick={() => go('project')}
        title={ui('ui_open_project_manager_switch_create_or_rename_projects')}
        className="max-w-[190px] border-line bg-panel text-[12px]"
        data-testid="project-manager-btn"
      >
        <span className="truncate">{currentProject ? currentProject.name : ui('ui_projects')}</span>
      </Button>
      <Button
        variant="outline"
        size="sm"
        onClick={saveConflict ? () => go('project') : () => void saveProject()}
        disabled={autosaveStatus === 'saving'}
        title={saveTitle}
        className="border-line bg-panel text-[12px]"
        data-testid="project-save-btn"
      >
        {autosaveStatus === 'saving' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          : autosaveStatus === 'dirty' ? <Save className="h-3.5 w-3.5 text-warning" aria-hidden="true" />
            : autosaveStatus === 'error' ? <AlertCircle className="h-3.5 w-3.5 text-danger" aria-hidden="true" />
              : <CheckCircle2 className="h-3.5 w-3.5 text-success" aria-hidden="true" />}
        <span className="text-[11px]">
          {autosaveStatus === 'saving' ? ui('ui_saving') : autosaveStatus === 'dirty' ? ui('ui_save') : autosaveStatus === 'error' ? ui('ui_error') : ui('ui_saved')}
        </span>
      </Button>

      <Button variant="outline" size="sm" icon={Upload} onClick={onImportImage} title={ui('ui_import_an_image_directly_onto_the_canvas')} className="border-line bg-panel text-[12px]">
        {ui('ui_import')}
      </Button>
      <Button variant="outline" size="sm" icon={Cloud} onClick={() => go('settings')} aria-label={ui('ui_cloud_byok')} title={ui('ui_configure_byok_cloud_providers_openai_fal_ai_siliconflow')} className="hidden border-line bg-panel text-[12px] xl:inline-flex">
        {ui('ui_cloud_byok')}
      </Button>
      <Button variant="outline" size="sm" icon={Cpu} onClick={() => go('launcher')} aria-label={ui('ui_environment')} title={ui('ui_open_environment_manager_engines_models_updates_core')} className="border-line bg-panel text-[12px]">
        <span className="hidden xl:inline">{ui('ui_environment')}</span>
      </Button>

      <Button
        variant={showNodePalette ? 'secondary' : 'outline'}
        size="sm"
        icon={Layers}
        onClick={onToggleNodePalette}
        title={ui('ui_toggle_node_palette_node_graph_mode')}
        aria-pressed={showNodePalette}
        className="border-line bg-panel text-[12px]"
      >
        {ui('ui_nodes')}
      </Button>
      {showNodePalette && (
        <Button variant="primary" size="sm" icon={Play} onClick={onRunWorkflow} disabled={!hasNodes || isExecuting} className="text-[12px]">
          {isExecuting ? ui('ui_running_3') : ui('ui_run_graph')}
        </Button>
      )}
      <Button
        variant={showAgentPanel ? 'secondary' : 'outline'}
        size="sm"
        icon={Sparkles}
        iconRight={PanelRight}
        onClick={onToggleAgent}
        aria-pressed={showAgentPanel}
        title={ui('ui_toggle_ai_creative_agent_natural_language_workflows_comfy')}
        className="border-line bg-panel text-[12px]"
      >
        {ui('ui_agent')}
      </Button>
      <Button variant="outline" size="icon-sm" icon={Trash2} onClick={onClearCanvas} disabled={!hasNodes || isExecuting} title={ui('ui_clear_canvas_objects')} aria-label={ui('ui_clear_canvas_objects')} className="border-line bg-panel text-secondary" />

      <div className="ml-auto flex items-center gap-2 pl-2 text-[11px] text-secondary">
        <span className="inline-flex items-center gap-1.5" title={ui('ui_comfyui_engine_value', { value1: comfyOnline ? 'Online' : 'Standby' })}>
          <StatusDot tone={comfyOnline ? 'success' : 'neutral'} />
          <span className="hidden lg:inline">{comfyOnline ? ui('ui_engine_active') : ui('ui_standby')}</span>
        </span>
        {comfyOnline && nativeComfyUrl && (
          <a href={nativeComfyUrl} target="_blank" rel="noreferrer" title={ui('ui_open_comfyui_native_web_interface_in_a_new')} className="cv-focus-ring rounded p-0.5 hover:text-focus">
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        )}
        {comfyRunning && (
          <button type="button" onClick={toggleRuntime} title={ui('ui_stop_isolated_engine')} aria-label={ui('ui_stop_isolated_engine')} className="cv-focus-ring rounded p-0.5 hover:text-focus">
            <Power className="h-3 w-3 text-success" aria-hidden="true" />
          </button>
        )}
        <Button variant="ghost" size="sm" icon={ChevronDown} onClick={() => openEngineView('comfyui', '')} className="hidden text-[12px] lg:inline-flex">
          {ui('ui_route_comfyui')}
        </Button>
      </div>
    </div>
  );
}
