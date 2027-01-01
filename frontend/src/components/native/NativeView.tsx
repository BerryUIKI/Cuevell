import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, Loader2, Minus, Plus, Settings2 } from 'lucide-react';
import { useUiText } from '../../i18n/useUiText';
import { useShallow } from 'zustand/react/shallow';
import { useCreativeStore } from '../../stores/useCreativeStore';
import { useCanvasStore } from '../../stores/useCanvasStore';
import { useCreationSetupStore } from '../../stores/useCreationSetupStore';
import { useCreationReadiness, CreationSetup } from '../canvas/CreationSetup';
import { go } from '../../router/router';
import { Button } from '../ui/Button';
import { Field, Input, Select, TextArea } from '../ui/Field';
import { ContextualSidebar } from '../shell/ContextualSidebar';
import type { ImageCardData } from '../../types/creative';

const RATIOS = ['1:1', '3:2', '2:3', '16:9', '9:16'];

/**
 * Native route (phase-1 host). The approved Native study specifies a left
 * Parameters panel and an image stage; the final Native experience is a later
 * phase. This view exposes the existing real creation controls and writes to
 * the same creative/canvas stores used by the Canvas workspace, so nothing is
 * simulated and every setting maps to an existing request field.
 */
export function NativeView() {
  const ui = useUiText();
  const [paramsOpen, setParamsOpen] = useState(true);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const reference = useCreativeStore((state) => state.nativeReference);
  const readiness = useCreationReadiness();
  const refresh = useCreationSetupStore((state) => state.refresh);

  const {
    prompt, setPrompt, negativePrompt, setNegativePrompt, aspectRatio, setAspectRatio,
    steps, setSteps, cfgScale, setCfgScale, seed, setSeed, randomizeSeed,
    isGenerating, executeCreativeAction, error,
  } = useCreativeStore(useShallow((state) => ({
    prompt: state.prompt, setPrompt: state.setPrompt, negativePrompt: state.negativePrompt, setNegativePrompt: state.setNegativePrompt,
    aspectRatio: state.aspectRatio, setAspectRatio: state.setAspectRatio, steps: state.steps, setSteps: state.setSteps,
    cfgScale: state.cfgScale, setCfgScale: state.setCfgScale, seed: state.seed, setSeed: state.setSeed,
    randomizeSeed: state.randomizeSeed, isGenerating: state.isGenerating, executeCreativeAction: state.executeCreativeAction,
    error: state.error,
  })));

  useEffect(() => { void refresh(); }, [refresh]);

  // Most recent image cards on the current project canvas (newest first).
  const cards = useCanvasStore((state) => state.nodes);
  const results = useMemo(
    () => cards
      .filter((node) => node.type === 'imageCard' && !(node.data as unknown as ImageCardData).isGenerating)
      .map((node) => ({ id: node.id, data: node.data as unknown as ImageCardData }))
      .filter((card) => Boolean(card.data.imageUrl || card.data.videoUrl))
      .slice(-8)
      .reverse(),
    [cards],
  );

  const submit = () => {
    if (!prompt.trim() || isGenerating || !readiness.ready) return;
    void executeCreativeAction(undefined, reference);
  };


  return (
    <div className="relative flex h-full min-h-0 border-t-0">
      {paramsOpen && (
        <ContextualSidebar ariaLabel={ui('ui_native_parameters')} overlay={false}>
          <div className="flex h-full flex-col">
            <div className="flex-1 space-y-4 overflow-auto p-4">
              <div className="flex items-center justify-between">
                <h1 className="text-[19px] font-[590] tracking-[-0.02em] text-text">{ui('ui_native_title')}</h1>
                <Button variant="ghost" size="icon-sm" icon={Minus} aria-label={ui('ui_shell_toggle_sidebar')} onClick={() => setParamsOpen(false)} />
              </div>
              <p className="rounded-control border border-line bg-panel px-3 py-2 text-xs text-secondary">{ui('ui_route_native_phase')}</p>

              <div>
                <p className="mb-1.5 text-[13px] font-medium text-text">{ui('ui_native_setup')}</p>
                <div className="rounded-control border border-line bg-panel p-3 text-sm [&_label]:text-[13px] [&_label]:text-secondary [&_select]:mt-1 [&_select]:w-full">
                  <CreationSetup onCloudSetup={() => go('settings')} onLocalSetup={() => go('launcher')} />
                </div>
                {!readiness.ready && !readiness.loading && (
                  <p role="status" className="mt-2 text-xs text-warning">{ui('ui_native_not_ready')}</p>
                )}
              </div>

              {reference && (
                <div className="flex flex-wrap items-center gap-2">
                  <img src={reference.imageUrl} alt={reference.label} className="h-14 w-14 rounded-control object-cover" />
                  <Button size="sm" variant="outline" disabled={isGenerating}
                    onClick={() => useCreativeStore.getState().setNativeReference(null)}>
                    {ui('ui_clear_reference')}
                  </Button>
                </div>
              )}
              <Field label={ui('ui_native_prompt')} htmlFor="native-prompt">
                <TextArea
                  id="native-prompt"
                  rows={5}
                  value={prompt}
                  onChange={(event) => setPrompt(event.target.value)}
                  disabled={isGenerating}
                />
              </Field>

              <Field label={ui('ui_composer_ratio')} htmlFor="native-ratio">
                <Select id="native-ratio" value={aspectRatio} onChange={(event) => setAspectRatio(event.target.value)} wrapperClassName="w-full" className="w-full">
                  {RATIOS.map((ratio) => <option key={ratio} value={ratio}>{ratio}</option>)}
                </Select>
              </Field>

              <div>
                <button
                  type="button"
                  onClick={() => setAdvancedOpen((open) => !open)}
                  aria-expanded={advancedOpen}
                  className="cv-focus-ring flex w-full items-center gap-1.5 rounded-control border-t border-line py-2.5 text-left text-[13px] font-medium text-text"
                >
                  {advancedOpen ? <Minus className="h-3.5 w-3.5" aria-hidden="true" /> : <Plus className="h-3.5 w-3.5" aria-hidden="true" />}
                  {ui('ui_native_advanced')}
                </button>
                {advancedOpen && (
                  <div className="space-y-3 pt-1">
                    <Field label={ui('ui_native_negative')} htmlFor="native-negative">
                      <TextArea id="native-negative" rows={2} value={negativePrompt} onChange={(event) => setNegativePrompt(event.target.value)} />
                    </Field>
                    <div className="grid grid-cols-2 gap-2">
                      <Field label={ui('ui_native_steps')} htmlFor="native-steps">
                        <Input id="native-steps" type="number" min={1} max={100} value={steps} onChange={(event) => setSteps(Number(event.target.value))} className="font-data" />
                      </Field>
                      <Field label={ui('ui_native_cfg')} htmlFor="native-cfg">
                        <Input id="native-cfg" type="number" step=".5" value={cfgScale} onChange={(event) => setCfgScale(Number(event.target.value))} className="font-data" />
                      </Field>
                    </div>
                    <Field label={ui('ui_native_seed')} htmlFor="native-seed">
                      <div className="flex gap-2">
                        <Input id="native-seed" type="number" min={0} value={seed} onChange={(event) => setSeed(Number(event.target.value))} className="font-data" />
                        <Button variant="secondary" onClick={randomizeSeed}>{ui('ui_native_random')}</Button>
                      </div>
                    </Field>
                  </div>
                )}
              </div>
            </div>

            <div className="border-t border-line p-4">
              {error && <p role="alert" className="mb-2 text-xs text-danger">{error}</p>}
              <Button
                variant="primary"
                size="lg"
                onClick={submit}
                disabled={!prompt.trim() || isGenerating || !readiness.ready}
                className="w-full justify-center text-sm font-medium [background:var(--text)] [color:var(--panel)]"
                icon={isGenerating ? Loader2 : undefined}
              >
                {isGenerating ? ui('ui_native_busy') : ui('ui_native_generate')}
              </Button>
            </div>
          </div>
        </ContextualSidebar>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
          {!paramsOpen && (
            <Button variant="ghost" size="icon-sm" icon={Settings2} aria-label={ui('ui_native_parameters')} aria-pressed={paramsOpen} onClick={() => setParamsOpen(true)} />
          )}
          <h2 className="text-[15px] font-medium text-text">{ui('ui_native_result')}</h2>
          <Button variant="ghost" size="sm" iconRight={ArrowUpRight} onClick={() => go('canvas')} className="ml-auto text-[13px] text-secondary hover:text-text">
            {ui('ui_native_open_canvas')}
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-auto p-6">
          {results.length === 0 ? (
            <div className="flex h-full items-center justify-center">
              <p className="max-w-sm text-center text-sm text-secondary">{ui('ui_native_no_result')}</p>
            </div>
          ) : (
            <div className="mx-auto grid max-w-5xl grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {results.map((card) => {
                const media = card.data.videoUrl || card.data.imageUrl;
                return (
                  <figure key={card.id} className="min-w-0">
                    {card.data.videoUrl ? (
                      <video src={card.data.videoUrl} controls className="aspect-[1.51] w-full rounded-control bg-hover object-cover" />
                    ) : (
                      <img src={media} alt={card.data.label || ''} loading="lazy" className="aspect-[1.51] w-full rounded-control bg-hover object-cover" />
                    )}
                    <figcaption className="mt-2 line-clamp-2 text-xs text-secondary">{card.data.label}</figcaption>
                  </figure>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

