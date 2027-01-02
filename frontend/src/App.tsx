import { useUiText } from './i18n/useUiText';
import { lazy, Suspense, useEffect, useRef, useState, useCallback } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { ComfyStatus, RuntimeStatus } from './components/titlebar/Titlebar';
import { NodePalette } from './components/canvas/NodePalette';
import { FlowCanvas } from './components/canvas/FlowCanvas';
import { CreationDock } from './components/canvas/CreationDock';
import { FirstImageGuide } from './components/canvas/FirstImageGuide';
import { InpaintModal } from './components/canvas/InpaintModal';
import { UpscaleModal } from './components/canvas/UpscaleModal';
import { VideoModal } from './components/canvas/VideoModal';
import { EnvironmentManagerModal, type EnvironmentManagerTab } from './components/manager/EnvironmentManagerModal';
import { AddEngineModal } from './components/launcher/AddEngineModal';
import { DeploymentDrawer } from './components/launcher/DeploymentDrawer';
import { EngineConfigModal } from './components/launcher/EngineConfigModal';
import { EngineLogViewer } from './components/launcher/EngineLogViewer';
import { EngineNotInstalledModal } from './components/launcher/EngineNotInstalledModal';
import { EngineRemovalDialog } from './components/launcher/EngineRemovalDialog';
import { openEngineDirectory } from './api/engineLifecycle';
import { fetchWithSession } from './api/session';
import { useVisiblePolling } from './hooks/useVisiblePolling';
import { SetupWizardModal } from './components/launcher/SetupWizardModal';
import { ExitConfirmDialog, RunningEngineItem } from './components/launcher/ExitConfirmDialog';
import { FloatingDownloadWidget } from './components/hub/FloatingDownloadWidget';
import { DownloadManagerDrawer } from './components/hub/DownloadManagerDrawer';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { AppHeader } from './components/shell/AppHeader';
import { NavRail } from './components/shell/NavRail';
import { StatusBar } from './components/shell/StatusBar';
import { NewTabDialog, SearchDialog, TasksDialog } from './components/shell/ShellDialogs';
import { CanvasToolbar } from './components/shell/CanvasToolbar';
import { EngineHubView } from './components/shell/EngineHubView';
import { go, normalizeInitialHash, useRoute, type RouteLocation } from './router/router';
import type { RouteId } from './router/routes';
import { HomeView } from './components/home/HomeView';
import { ChatView } from './components/chat/ChatView';
import { NativeView } from './components/native/NativeView';
import { MediaView } from './components/assets/MediaView';
import { AssetsView } from './components/assets/AssetsView';
import { TemplatesView } from './components/templates/TemplatesView';
import { AgentAlerts } from './components/work/AgentAlerts';
import { WorkView } from './components/work/WorkView';
import { useCanvasStore } from './stores/useCanvasStore';
import { useCreativeStore } from './stores/useCreativeStore';
import { useEngineStore, type EngineInstance } from './stores/useEngineStore';
import { useSettingsStore } from './stores/useSettingsStore';
import { useNavigationStore } from './stores/useNavigationStore';
import { useTabStore } from './stores/useTabStore';
import { useProjectStore } from './stores/useProjectStore';
import { formatDateTime } from './i18n/format';
import { useCreationSetupStore } from './stores/useCreationSetupStore';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

const AgentPanel = lazy(() => import('./components/agent/AgentPanel').then((module) => ({ default: module.AgentPanel })));
const SettingsView = lazy(() => import('./components/settings/SettingsView').then((module) => ({ default: module.SettingsView })));


export default function App() {
  const ui = useUiText();
  const route = useRoute();
  const lastSurface = useRef<RouteLocation | null>(null);
  const fullAgent = route.id === 'work';
  useEffect(() => {
    if (route.id !== 'work') lastSurface.current = route;
  }, [route]);

  const leaveAgent = (dock: boolean) => {
    setShowAgentPanel(dock);
    const previous = lastSurface.current;
    if (fullAgent) go(previous?.id ?? 'home', { query: Object.fromEntries(previous?.query ?? []) });
  };
  const [backendOnline, setBackendOnline] = useState<boolean>(false);
  const [comfyStatus, setComfyStatus] = useState<ComfyStatus | null>(null);
  const [runtimeStatus, setRuntimeStatus] = useState<RuntimeStatus | null>(null);
  const [showNodePalette, setShowNodePalette] = useState<boolean>(false);
  const [showManagerModal, setShowManagerModal] = useState<boolean>(false);
  const [managerInitialTab, setManagerInitialTab] = useState<EnvironmentManagerTab>('overview');
  const [showAgentPanel, setShowAgentPanel] = useState<boolean>(false);
  const [showAddEngineModal, setShowAddEngineModal] = useState<boolean>(false);
  const [addEngineInitialTab, setAddEngineInitialTab] = useState<'detected' | 'browse' | 'install'>('detected');
  const [showDeploymentDrawer, setShowDeploymentDrawer] = useState<boolean>(false);
  const [deploymentEngineType, setDeploymentEngineType] = useState<'comfyui' | 'webui'>('comfyui');
  const [deploymentMirror, setDeploymentMirror] = useState<string | undefined>();
  const [selectedConfigInstance, setSelectedConfigInstance] = useState<EngineInstance | null>(null);
  const [selectedLogInstance, setSelectedLogInstance] = useState<EngineInstance | null>(null);
  const [removalTarget, setRemovalTarget] = useState<EngineInstance | null>(null);
  const [engineNotice, setEngineNotice] = useState<string | null>(null);
  const [notInstalledTarget, setNotInstalledTarget] = useState<EngineInstance | null>(null);
  const [notInstalledError] = useState<string | null>(null);
  const [showExitDialog, setShowExitDialog] = useState<boolean>(false);
  const [showSetupWizard, setShowSetupWizard] = useState<boolean>(false);
  const [modelAccessKind, setModelAccessKind] = useState<'image' | 'llm'>('image');
  const [settingsSection, setSettingsSection] = useState<'general' | 'cloud'>('general');
  const [shellDialog, setShellDialog] = useState<'search' | 'tasks' | 'new-tab' | null>(null);
  const [activeTasksCount, setActiveTasksCount] = useState<number>(0);

  const { instances, fetchInstances, saveEngineConfig } = useEngineStore(useShallow((state) => ({
    instances: state.instances, fetchInstances: state.fetchInstances, saveEngineConfig: state.saveEngineConfig,
  })));
  const { exitPolicy, setExitPolicy } = useSettingsStore(useShallow((state) => ({
    exitPolicy: state.exitPolicy, setExitPolicy: state.setExitPolicy,
  })));
  const syncRoute = useNavigationStore((state) => state.syncRoute);
  const openModelAccess = (kind: 'image' | 'llm' = 'image') => {
    setModelAccessKind(kind);
    setSettingsSection('cloud');
    useNavigationStore.getState().setActiveView('settings');
  };
  const returnToCanvas = () => {
    void useCreationSetupStore.getState().refresh();
    useNavigationStore.getState().setActiveView('canvas');
  };
  const projectId = useProjectStore((state) => state.currentProject?.id);
  const { initProject, flushPendingSave } = useProjectStore(useShallow((state) => ({
    initProject: state.initProject, flushPendingSave: state.flushPendingSave,
  })));

  // Router is the source of truth for the visible route; the navigation store
  // mirrors it so legacy callers keep working.
  useEffect(() => { normalizeInitialHash(); }, []);
  useEffect(() => {
    syncRoute(route.id);
    useTabStore.getState().syncRoute(route.id);
    if (route.id === 'home') {
      useTabStore.setState({ activeTabId: 'home' });
    }
  }, [route, syncRoute]);

  // Initialize active/default durable project on startup
  useEffect(() => {
    initProject();
  }, [initProject]);

  // Flush pending project autosaves when the window/tab is closing
  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      const project = useProjectStore.getState();
      if (project.isDirty || project.isSaving) {
        event.preventDefault();
        event.returnValue = '';
        void flushPendingSave();
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [flushPendingSave]);

  const handleStartDeployment = (type: 'comfyui' | 'webui', mirrorPreset?: string) => {
    setDeploymentEngineType(type);
    setDeploymentMirror(mirrorPreset);
    setShowDeploymentDrawer(true);
  };

  const handleLocateExisting = (type: 'comfyui' | 'webui') => {
    setDeploymentEngineType(type);
    setAddEngineInitialTab('browse');
    setShowAddEngineModal(true);
  };

  const handleOpenEngineDirectory = async (instanceId: string) => {
    try {
      const path = await openEngineDirectory(instanceId);
      setEngineNotice(ui('ui_opened_directory_value', { value1: path }));
    } catch (error) {
      setEngineNotice(error instanceof Error ? error.message : ui('ui_could_not_open_the_engine_directory'));
    }
  };

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { nodeCount, clearCanvas, runWorkflow, isExecuting } = useCanvasStore(useShallow((state) => ({
    nodeCount: state.nodes.length, clearCanvas: state.clearCanvas, runWorkflow: state.runWorkflow, isExecuting: state.isExecuting,
  })));
  const uploadCanvasImage = useCreativeStore((state) => state.uploadCanvasImage);

  const refreshStatus = useCallback(() => {
    void fetchInstances();
    fetch('/health')
      .then((res) => setBackendOnline(res.ok))
      .catch(() => setBackendOnline(false));

    fetch('/api/v1/comfy/status')
      .then((res) => res.json())
      .then((data) => setComfyStatus(data))
      .catch(() => {});

    fetch('/api/v1/runtime/status')
      .then((res) => res.json())
      .then((data) => setRuntimeStatus(data))
      .catch(() => {});
  }, [fetchInstances]);

  useVisiblePolling(refreshStatus, 8000);

  useEffect(() => {
    const handleHash = () => {
      if (window.location.hash === '#manager' || window.location.search.includes('view=manager')) {
        setShowManagerModal(true);
      }
    };
    handleHash();
    window.addEventListener('hashchange', handleHash);

    const handleOpenWizard = () => setShowSetupWizard(true);
    window.addEventListener('open-setup-wizard', handleOpenWizard);

    return () => {
      window.removeEventListener('hashchange', handleHash);
      window.removeEventListener('open-setup-wizard', handleOpenWizard);
    };
  }, []);

  const toggleRuntime = async () => {
    if (runtimeStatus?.running) {
      await fetchWithSession('/api/v1/runtime/stop', { method: 'POST' });
    } else {
      await fetchWithSession('/api/v1/runtime/start', { method: 'POST' });
    }
    refreshStatus();
  };

  // Compute active running managed engines for exit policy prompt
  const getRunningManagedEngines = useCallback((): RunningEngineItem[] => {
    const running: RunningEngineItem[] = [];
    for (const inst of instances) {
      if (
        inst.is_managed &&
        !inst.is_builtin &&
        (inst.status === 'running' || (inst.id === 'comfyui-managed' && runtimeStatus?.running))
      ) {
        running.push({ id: inst.id, name: inst.name });
      }
    }
    if (runtimeStatus?.running && !running.some((e) => e.id === 'comfyui-managed')) {
      running.push({ id: 'comfyui-managed', name: 'ComfyUI Engine' });
    }
    return running;
  }, [instances, runtimeStatus]);

  const checkActiveTasks = useCallback(async (): Promise<number> => {
    try {
      const res = await fetch('/api/v1/tasks/active');
      if (res.ok) {
        const data = await res.json();
        const count = data.active_tasks_count ?? 0;
        setActiveTasksCount(count);
        return count;
      }
    } catch {
      // Fallback: check canvas executing state
    }
    const count = isExecuting ? 1 : 0;
    setActiveTasksCount(count);
    return count;
  }, [isExecuting]);

  // Keep the header Tasks badge current with the active task count.
  useEffect(() => {
    void checkActiveTasks();
    const timer = window.setInterval(() => { if (!document.hidden) void checkActiveTasks(); }, 8000);
    return () => window.clearInterval(timer);
  }, [checkActiveTasks]);

  const closeAppWindow = async (options?: {
    mode?: 'keep_running' | 'stop_owned';
    force?: boolean;
    stopManagedEngines?: boolean;
  }) => {
    try {
      if (!await flushPendingSave()) {
        setEngineNotice(useProjectStore.getState().saveError || 'Project saving failed. Retry saving before closing Cuevell.');
        return;
      }
    } catch (e) {
      console.warn('Failed to flush pending project save before close:', e);
      setEngineNotice('Project saving failed. Retry saving before closing Cuevell.');
      return;
    }

    const mode = options?.mode || 'stop_owned';
    const force = options?.force || false;
    const stopManagedEngines = options?.stopManagedEngines;

    try {
      const isDesktop = isTauri() || (typeof window !== 'undefined' && ('__TAURI_INTERNALS__' in window || '__TAURI__' in window));
      if (isDesktop) {
        const { invoke } = await import('@tauri-apps/api/core');
        try {
          const res = await invoke<{ success: boolean; refused: boolean; message: string }>('close_app', {
            payload: { mode, force, stop_managed_engines: stopManagedEngines },
          });
          if (res && res.refused) {
            console.warn('Backend refused shutdown due to active tasks:', res.message);
            setShowExitDialog(true);
            return;
          }
          return;
        } catch (e) {
          console.warn('invoke close_app failed, falling back to window destroy:', e);
        }
        const appWindow = getCurrentWindow();
        try {
          await appWindow.destroy();
          return;
        } catch {
          await appWindow.close();
          return;
        }
      } else {
        window.close();
      }
    } catch (err) {
      console.error('Failed to close app window:', err);
      try { window.close(); } catch { /* Browser policies may reject script-driven window closure. */ }
    }
  };

  const handleKeepRunning = (remember: boolean) => {
    if (remember) setExitPolicy('keep_running');
    setShowExitDialog(false);
    void closeAppWindow({ mode: 'keep_running' });
  };

  const handleCloseAllAndExit = async (remember: boolean, force = true) => {
    if (remember) setExitPolicy('close_all');
    setShowExitDialog(false);
    void closeAppWindow({ mode: 'stop_owned', force, stopManagedEngines: true });
  };

  const handleCloseRequested = useCallback(async () => {
    const running = getRunningManagedEngines();
    const tasks = await checkActiveTasks();

    if (running.length === 0 && tasks === 0) {
      void closeAppWindow({ mode: 'stop_owned', force: false });
      return;
    }

    if (tasks > 0 || exitPolicy === 'prompt') {
      setShowExitDialog(true);
    } else if (exitPolicy === 'close_all') {
      void handleCloseAllAndExit(false, false);
    } else {
      handleKeepRunning(false);
    }
  }, [getRunningManagedEngines, exitPolicy, checkActiveTasks]);

  // Hook into native Tauri window close button / Alt+F4
  useEffect(() => {
    let unlistenClose: (() => void) | undefined;
    if (isTauri()) {
      getCurrentWindow()
        .onCloseRequested(async (event) => {
          event.preventDefault();
          await handleCloseRequested();
        })
        .then((fn) => { unlistenClose = fn; })
        .catch(() => {});
    }
    return () => { if (unlistenClose) unlistenClose(); };
  }, [handleCloseRequested]);

  // Ctrl+K search, Ctrl+Shift+T restore a closed tab (Home study shortcuts).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && key === 'k') {
        event.preventDefault();
        setShellDialog('search');
      } else if ((event.ctrlKey || event.metaKey) && event.shiftKey && key === 't') {
        const tab = useTabStore.getState().restoreClosed();
        if (tab) {
          event.preventDefault();
          useNavigationStore.getState().setActiveView(tab.route);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void uploadCanvasImage(file);
      e.target.value = '';
    }
  };

  const activeView = route.id;
  const engineHubTab: 'engines' | 'models' | 'comfyui' | 'webui' | null =
    activeView === 'launcher' ? 'engines' : activeView === 'models' || activeView === 'comfyui' || activeView === 'webui' ? activeView : null;

  const canvasWorkspace = (
    <ErrorBoundary fallbackTitle={ui('ui_canvas_rendering_error')} onReset={clearCanvas}>
      <div className="flex h-full w-full flex-col overflow-hidden">
        <CanvasToolbar
          comfyOnline={comfyStatus?.online}
          comfyPort={comfyStatus?.port}
          comfyRunning={runtimeStatus?.running}
          toggleRuntime={() => void toggleRuntime()}
          onImportImage={() => fileInputRef.current?.click()}
          showAgentPanel={showAgentPanel}
          onToggleAgent={() => setShowAgentPanel(!showAgentPanel)}
          showNodePalette={showNodePalette}
          onToggleNodePalette={() => setShowNodePalette(!showNodePalette)}
          onRunWorkflow={runWorkflow}
          isExecuting={isExecuting}
          hasNodes={nodeCount > 0}
          onClearCanvas={clearCanvas}
        />
        <div className="flex min-h-0 flex-1 overflow-hidden relative">
          {showNodePalette && <NodePalette />}
          <main className="relative h-full min-w-0 flex-1">
            <FlowCanvas />
            <FirstImageGuide
              onCloudSetup={openModelAccess}
              onLocalSetup={() => { setManagerInitialTab('engines'); setShowManagerModal(true); }}
              onOpenModels={() => { setManagerInitialTab('models'); setShowManagerModal(true); }}
            />
            <TaskHistoryOverlay />
            <CreationDock
              onCloudSetup={openModelAccess}
              onLocalSetup={() => { setManagerInitialTab('engines'); setShowManagerModal(true); }}
              onOpenModels={() => { setManagerInitialTab('models'); setShowManagerModal(true); }}
            />
          </main>
        </div>
      </div>
    </ErrorBoundary>
  );

  return (
    <div className="cv-app flex h-screen w-screen flex-col overflow-hidden bg-bg text-text select-none">
      {/* Hidden File Input for Image Import */}
      <input type="file" ref={fileInputRef} onChange={handleFileChange} accept="image/*" className="hidden" aria-hidden="true" tabIndex={-1} />

      <AppHeader
        activeCount={activeTasksCount}
        onOpenSearch={() => setShellDialog('search')}
        onOpenTasks={() => setShellDialog('tasks')}
        onOpenNewTab={() => setShellDialog('new-tab')}
        onCloseRequested={() => void handleCloseRequested()}
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <NavRail agentOpen={showAgentPanel || fullAgent} onAgent={() => leaveAgent(!fullAgent && !showAgentPanel)} />
        <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-panel" aria-label={ui(`ui_route_${routeLabelSegment(activeView)}` as Parameters<typeof ui>[0])}>
          <Suspense fallback={<div role="status" className="flex flex-1 items-center justify-center text-sm text-secondary">{ui('ui_loading_workspace')}</div>}>
            {activeView === 'home' && (
              <div className="min-h-0 flex-1 overflow-auto">
                <HomeView />
              </div>
            )}
            {activeView === 'chat' && <ChatView />}
            {activeView === 'native' && <NativeView />}
            {activeView === 'canvas' && canvasWorkspace}
            {activeView === 'work' && <WorkView key={route.raw} focusId={route.query.get('task')} />}
            {activeView === 'media' && <div className="min-h-0 flex-1 overflow-auto"><MediaView /></div>}
            {activeView === 'templates' && <TemplatesView />}
            {activeView === 'assets' && <AssetsView />}
            {activeView === 'project' && (
              <ErrorBoundary fallbackTitle={ui('ui_home_projects')}>
                <ProjectRoute />
              </ErrorBoundary>
            )}
            {activeView === 'settings' && (
              <SettingsView
                key={`settings-${settingsSection}-${modelAccessKind}`}
                initialSection={settingsSection}
                initialProviderKind={modelAccessKind}
                onOpenEnvironmentManager={() => setShowManagerModal(true)}
                onReturnToCanvas={returnToCanvas}
                onOpenEngineHub={(tab) => useNavigationStore.getState().setActiveView(tab === 'engines' ? 'launcher' : 'models')}
              />
            )}
            {engineHubTab && (
              <EngineHubView
                tab={engineHubTab}
                onOpenManager={() => setShowManagerModal(true)}
                onOpenAddEngine={(tab) => { setAddEngineInitialTab(tab); setShowAddEngineModal(true); }}
                onDeployEngine={(type) => handleStartDeployment(type)}
                onOpenDirectory={(id) => void handleOpenEngineDirectory(id)}
              />
            )}
          </Suspense>
        </main>

        {/* Keep the same conversation mounted when the task workspace opens. */}
        {(showAgentPanel || fullAgent) && (
          <aside className={fullAgent
            ? 'z-30 h-full w-[42%] min-w-80 shrink-0 border-l border-line bg-panel'
            : 'z-30 h-full w-96 max-w-full shrink-0 border-l border-line bg-panel shadow-dialog max-lg:absolute max-lg:inset-y-0 max-lg:right-0 max-lg:h-auto'} aria-label={ui('ui_creative_assistant')}>
            <Suspense fallback={<p role="status" className="p-4 text-sm text-secondary">{ui('ui_loading_assistant')}</p>}>
              <AgentPanel key={projectId ?? ''} isOpen inline expanded={fullAgent}
                canvasActive={activeView === 'canvas'}
                onResize={() => {
                  if (fullAgent) leaveAgent(true);
                  else { setShowAgentPanel(true); go('work'); }
                }}
                onOpenCanvas={() => { setShowAgentPanel(true); go('canvas'); }}
                onClose={() => leaveAgent(false)} />
            </Suspense>
          </aside>
        )}
      </div>

      <AgentAlerts key={projectId ?? ''} project={projectId ?? null} />
      <StatusBar backendOnline={backendOnline} />

      {shellDialog === 'search' && <SearchDialog onClose={() => setShellDialog(null)} />}
      {shellDialog === 'tasks' && <TasksDialog onClose={() => setShellDialog(null)} />}
      {shellDialog === 'new-tab' && <NewTabDialog onClose={() => setShellDialog(null)} />}

      {/* Contextual Action Modals */}
      {engineNotice && (
        <div role="status" className="fixed bottom-10 left-20 z-50 max-w-lg rounded-control border border-line bg-panel p-4 text-sm text-text shadow-dialog">
          <p className="break-all">{engineNotice}</p>
          <button onClick={() => setEngineNotice(null)} className="mt-2 rounded-control bg-hover px-3 py-1 text-[13px]">{ui('ui_dismiss')}</button>
        </div>
      )}
      {removalTarget && (
        <EngineRemovalDialog
          key={removalTarget.id}
          instance={instances.find((instance) => instance.id === removalTarget.id) ?? removalTarget}
          onClose={() => setRemovalTarget(null)}
          onCompleted={() => { void fetchInstances(); refreshStatus(); }}
        />
      )}
      <InpaintModal key={`inpaint-${projectId}`} />
      <UpscaleModal key={`upscale-${projectId}`} />
      <VideoModal key={`video-${projectId}`} />
      <EnvironmentManagerModal
        isOpen={showManagerModal}
        initialTab={managerInitialTab}
        onClose={() => { setShowManagerModal(false); setManagerInitialTab('overview'); }}
      />
      <AddEngineModal
        isOpen={showAddEngineModal}
        initialTab={addEngineInitialTab}
        initialEngineType={deploymentEngineType}
        onClose={() => setShowAddEngineModal(false)}
        onStartDeployment={handleStartDeployment}
      />
      <DeploymentDrawer
        isOpen={showDeploymentDrawer}
        engineType={deploymentEngineType}
        mirrorPreset={deploymentMirror}
        onClose={() => setShowDeploymentDrawer(false)}
      />
      <EngineNotInstalledModal
        isOpen={!!notInstalledTarget}
        instance={notInstalledTarget}
        errorMessage={notInstalledError}
        onClose={() => { setNotInstalledTarget(null); }}
        onDeploy={(type) => handleStartDeployment(type)}
        onLocate={(type) => handleLocateExisting(type)}
      />
      <SetupWizardModal
        isOpen={showSetupWizard}
        onClose={() => setShowSetupWizard(false)}
        onNavigateToAgent={() => { setShowSetupWizard(false); setShowAgentPanel(true); }}
      />
      <EngineConfigModal
        isOpen={!!selectedConfigInstance}
        instance={selectedConfigInstance ? instances.find((i) => i.id === selectedConfigInstance.id) || selectedConfigInstance : null}
        onClose={() => setSelectedConfigInstance(null)}
        onSave={async (instanceId, config) => await saveEngineConfig(instanceId, config)}
      />
      <EngineLogViewer isOpen={!!selectedLogInstance} instance={selectedLogInstance} onClose={() => setSelectedLogInstance(null)} />
      <ExitConfirmDialog
        isOpen={showExitDialog}
        runningEngines={getRunningManagedEngines()}
        activeTasksCount={activeTasksCount}
        onKeepRunning={handleKeepRunning}
        onCloseAllAndExit={handleCloseAllAndExit}
        onCancel={() => setShowExitDialog(false)}
      />

      {/* Model Hub Download Manager & Floating Widget (MH-M5) */}
      <FloatingDownloadWidget />
      <DownloadManagerDrawer />
    </div>
  );
}

function routeLabelSegment(route: RouteId): string {
  return route;
}

/** Project route: lists durable projects and switches the active project. */
function ProjectRoute() {
  const ui = useUiText();
  const { projects, currentProject, openProject, fetchProjects } = useProjectStore(useShallow((state) => ({
    projects: state.projects, currentProject: state.currentProject, openProject: state.openProject, fetchProjects: state.fetchProjects,
  })));
  useEffect(() => { void fetchProjects(); }, [fetchProjects]);
  const open = async (projectId: string) => {
    const ok = await openProject(projectId);
    if (ok) useNavigationStore.getState().setActiveView('canvas');
  };
  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <div className="mx-auto w-full max-w-[960px] px-6 py-8 md:px-10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-[34px] font-[730] leading-tight tracking-[-0.05em] text-text">{ui('ui_home_projects')}</h1>
            <p className="mt-1 text-[13px] text-secondary">{ui('ui_home_empty_projects_hint')}</p>
          </div>
          <button
            type="button"
            onClick={() => useProjectStore.setState({ isManagerModalOpen: true })}
            className="cv-focus-ring rounded-control bg-text px-4 py-2 text-sm font-medium text-panel"
          >
            {ui('ui_open_project_manager_switch_create_or_rename_projects')}
          </button>
        </div>
        {projects.length === 0 ? (
          <p className="mt-8 rounded-card border border-dashed border-line px-6 py-12 text-center text-sm text-secondary">{ui('ui_home_empty_projects')}</p>
        ) : (
          <ul className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {projects.map((project) => (
              <li key={project.id}>
                <button
                  type="button"
                  onClick={() => void open(project.id)}
                  aria-current={currentProject?.id === project.id ? 'true' : undefined}
                  className={`cv-focus-ring flex w-full flex-col items-start gap-1 rounded-card border px-4 py-4 text-left transition-colors duration-fast ${
                    currentProject?.id === project.id ? 'border-focus bg-hover' : 'border-line bg-panel hover:bg-hover'
                  }`}
                >
                  <span className="w-full truncate text-[15px] font-[560] text-text">{project.name || ui('ui_home_untitled_project')}</span>
                  <span className="text-[13px] text-secondary">{ui('ui_home_project_subtitle')} · {project.updated_at ? formatDateTime(project.updated_at) : ''}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function TaskHistoryOverlay() {
  const projectId = useProjectStore((state) => state.currentProject?.id);
  const [TaskHistory, setTaskHistory] = useState<React.ComponentType | null>(null);
  useEffect(() => {
    let active = true;
    void import('./components/project/TaskHistory').then((module) => { if (active) setTaskHistory(() => module.TaskHistory); });
    return () => { active = false; };
  }, []);
  if (!TaskHistory || !projectId) return null;
  return <TaskHistory />;
}
