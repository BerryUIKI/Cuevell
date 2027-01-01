import { useState } from 'react';
import { request, workspace, type Note } from '../../api/agentWorkspace';
import { useUiText } from '../../i18n/useUiText';
import { useProjectStore } from '../../stores/useProjectStore';
import { Button } from '../ui/Button';
import { Field, Select, TextArea } from '../ui/Field';

interface Props {
  project: string | null;
  notes: Note[];
  run: (operation: () => Promise<void>) => void;
}

export function AgentMemory({ project, notes, run }: Props) {
  const ui = useUiText();
  const projects = useProjectStore((state) => state.projects);
  const [editing, setEditing] = useState<Note | null>(null);
  const [body, setBody] = useState('');
  const [share, setShare] = useState('');
  function edit(note: Note | null) {
    setEditing(note);
    setBody(note?.body ?? '');
    setShare(note?.shared_with ?? '');
  }
  function save() {
    if (share && !window.confirm(ui('aw_confirm_share'))) return;
    const path = editing ? 'notes/' + editing.id + '?revision=' + editing.revision : 'notes';
    run(async () => {
      await request(workspace + path, editing ? 'PUT' : 'POST',
        { project_id: project, body, shared_with: share || null, enabled: true });
      edit(null);
    });
  }
  return (
    <section className="space-y-4">
      <p className="text-sm text-secondary">{ui('aw_memory_hint')}</p>
      <Field label={ui('aw_note')} htmlFor="agent-note">
        <TextArea id="agent-note" value={body} maxLength={2000} onChange={(e) => setBody(e.target.value)} />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <Select aria-label={ui('aw_share')} value={share} onChange={(e) => setShare(e.target.value)}>
          <option value="">{ui('aw_private')}</option>
          {projects.filter((p) => p.id !== project).map((p) =>
            <option key={p.id} value={p.id}>{ui('aw_share_with', { name: p.name })}</option>)}
        </Select>
        <Button variant="primary" disabled={!body.trim()} onClick={save}>{ui('ui_save')}</Button>
        {editing && <Button onClick={() => edit(null)}>{ui('ui_cancel')}</Button>}
      </div>
      {notes.map((note) => {
        const path = workspace + 'notes/' + note.id + '?revision=' + note.revision;
        return (
          <article key={note.id} className="space-y-3 rounded-card border border-line bg-panel p-5">
            <p className="whitespace-pre-wrap break-words">{note.body}</p>
            {note.project_id !== project ? <small>{ui('aw_read_only')}</small> : (
              <div className="flex flex-wrap items-center gap-2">
                {note.shared_with && <small>{ui('aw_share_with', {
                  name: projects.find((p) => p.id === note.shared_with)?.name ?? note.shared_with,
                })}</small>}
                <Button size="sm" onClick={() => edit(note)}>{ui('aw_edit')}</Button>
                <Button size="sm" onClick={() => run(async () => {
                  await request(path, 'PUT', { project_id: project, body: note.body, enabled: !note.enabled, shared_with: null });
                  if (editing?.id === note.id) edit(null);
                })}>{ui(note.enabled ? 'aw_disable' : 'aw_enable')}</Button>
                <Button size="sm" variant="ghost" onClick={() => {
                  if (!window.confirm(ui('aw_delete_confirm'))) return;
                  run(async () => {
                    await request(path + (project ? '&project_id=' + encodeURIComponent(project) : ''), 'DELETE');
                    if (editing?.id === note.id) edit(null);
                  });
                }}>{ui('aw_delete')}</Button>
              </div>
            )}
          </article>
        );
      })}
    </section>
  );
}
