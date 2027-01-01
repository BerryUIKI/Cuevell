import { useRef, useState } from 'react';
import { useUiText } from '../../i18n/useUiText';
import { useSettingsStore, validLanguages } from '../../stores/useSettingsStore';
import { useThemeStore, type ThemePreference } from '../../theme/theme';
import { Button } from '../ui/Button';

interface Snapshot {
  version: 1;
  theme: ThemePreference;
  language: typeof validLanguages[number];
}

export function snapshot(): Snapshot {
  return { version: 1, theme: useThemeStore.getState().preference, language: useSettingsStore.getState().language };
}

export function readSnapshot(text: string): Snapshot | null {
  try {
    const data: unknown = JSON.parse(text);
    if (!data || typeof data !== 'object' || Object.keys(data).length !== 3 ||
        !('version' in data) || data.version !== 1 || !('theme' in data) || !('language' in data)) return null;
    const language = validLanguages.find((value) => value === data.language);
    const theme = data.theme;
    if (!language || (theme !== 'system' && theme !== 'light' && theme !== 'dark')) return null;
    return { version: 1, theme, language };
  } catch { return null; }
}

function download() {
  const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot())], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'cuevell-preferences.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function PreferenceBackup() {
  const ui = useUiText();
  const [preview, setPreview] = useState<Snapshot | null>(null);
  const [status, setStatus] = useState<'invalid' | 'restored' | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const request = useRef(0);
  async function inspect(input: HTMLInputElement) {
    const id = ++request.current;
    const selected = input.files?.[0];
    input.value = '';
    setPreview(null);
    setStatus(null);
    if (!selected) return;
    const data = selected.size <= 4096 ? await selected.text().then(readSnapshot).catch(() => null) : null;
    if (id !== request.current) return;
    if (data) setPreview(data);
    else setStatus('invalid');
  }
  return (
    <section className="space-y-4 rounded-card border border-line bg-panel p-6 text-text">
      <h2 className="text-lg font-bold">{ui('ui_backup_heading')}</h2>
      <p className="text-sm text-secondary">{ui('ui_backup_scope')}</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={download}>{ui('ui_backup_export')}</Button>
        <Button variant="outline" onClick={() => file.current?.click()}>{ui('ui_backup_select')}</Button>
        <input hidden ref={file} type="file" accept=".json" onChange={(event) => void inspect(event.currentTarget)} />
      </div>
      {preview && <>
        <p>{ui('ui_backup_preview', { theme: preview.theme, language: preview.language })}</p>
        <Button onClick={() => {
          useSettingsStore.getState().setLanguage(preview.language);
          useThemeStore.getState().setPreference(preview.theme);
          setPreview(null);
          setStatus('restored');
        }}>{ui('ui_backup_restore')}</Button>
        <Button variant="ghost" onClick={() => setPreview(null)}>{ui('ui_cancel')}</Button>
      </>}
      {status && <p role="status">{ui(status === 'invalid' ? 'ui_backup_invalid' : 'ui_backup_done')}</p>}
    </section>
  );
}
