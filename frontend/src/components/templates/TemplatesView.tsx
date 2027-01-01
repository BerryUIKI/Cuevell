import { useState } from 'react';
import { openDraft } from '../../chat/openDraft';
import { useUiText } from '../../i18n/useUiText';
import { Button } from '../ui/Button';

const templates = [
  { id: 'product', version: 1, title: 'ui_template_product', text: 'ui_template_product_text' },
  { id: 'coast', version: 1, title: 'ui_template_coast', text: 'ui_template_coast_text' },
  { id: 'poster', version: 1, title: 'ui_template_poster', text: 'ui_template_poster_text' },
] as const;

export function TemplatesView() {
  const ui = useUiText();
  const [subject, setSubject] = useState('');
  return (
    <main className="mx-auto w-full max-w-5xl overflow-auto px-6 py-10">
      <h1 className="font-display text-3xl font-bold text-text">{ui('ui_templates_title')}</h1>
      <label className="my-6 block text-sm text-secondary">
        {ui('ui_template_subject')}
        <input className="cv-focus-ring mt-2 block w-full rounded-control border border-line bg-panel p-3 text-text"
          value={subject} onChange={(event) => setSubject(event.target.value)} />
      </label>
      <div className="grid gap-4 lg:grid-cols-3">
        {templates.map(({ id, title, version, text }) => {
          const prompt = ui(text, { subject: subject.trim() || ui('ui_template_example') });
          return (
            <article key={id} className="flex flex-col gap-4 rounded-card border border-line bg-panel p-5">
              <small className="font-data text-secondary">{ui('ui_template_version', { id, version })}</small>
              <h2 className="text-lg font-medium text-text">{ui(title)}</h2>
              <p className="flex-1 break-words text-sm leading-relaxed text-secondary">{prompt}</p>
              <Button onClick={() => openDraft(ui(title), prompt)}>{ui('ui_template_open')}</Button>
            </article>
          );
        })}
      </div>
    </main>
  );
}
