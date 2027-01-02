import { useEffect, useMemo, useRef, useState } from 'react';
import { Ellipsis, Image, MessageCircle, Plus, Search, Trash2, X } from 'lucide-react';
import { useUiText, type UiMessageKey } from '../../i18n/useUiText';
import { Button } from '../ui/Button';
import { Input } from '../ui/Field';
import { Modal } from '../ui/Modal';
import { ContextualSidebar } from '../shell/ContextualSidebar';
import { formatRelativeTime } from '../../i18n/format';
import type { ChatConversation } from '../../chat/types';
import { cn } from '../../utils/cn';

interface ChatSidebarProps {
  conversations: ChatConversation[];
  activeId: string | null;
  /** Overlay drawer for narrow windows (<= 900px). */
  overlay: boolean;
  onClose?: () => void;
  onNew: () => void;
  onSession?: () => void;
  onSelect: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
}

function matchesConversation(conversation: ChatConversation, query: string): boolean {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return true;
  if ((conversation.title || '').toLowerCase().includes(normalized)) return true;
  return conversation.messages.some((message) => message.content.toLowerCase().includes(normalized));
}

function displayTitle(conversation: ChatConversation, untitled: string): string {
  return conversation.title.trim() || untitled;
}

/**
 * Left contextual sidebar from the Chat study: New chat button, search and
 * the conversation list (`Conversations`, active row tinted with `--hover`).
 * Each row has a keyboard reachable actions menu (Rename / Delete).
 */
export function ChatSidebar({ conversations, activeId, overlay, onClose, onNew, onSession, onSelect, onRename, onDelete }: ChatSidebarProps) {
  const ui = useUiText();
  const [query, setQuery] = useState('');
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<ChatConversation | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ChatConversation | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuFor) return;
    const onPointer = (event: PointerEvent) => {
      if (menuRef.current && event.target instanceof Node && !menuRef.current.contains(event.target)) setMenuFor(null);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenuFor(null); };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuFor]);

  const sorted = useMemo(
    () => conversations.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [conversations],
  );
  const visible = useMemo(() => sorted.filter((conversation) => matchesConversation(conversation, query)), [sorted, query]);
  const untitled = ui('ui_chat_title_untitled');

  const openRename = (conversation: ChatConversation) => {
    setMenuFor(null);
    setRenameTarget(conversation);
    setRenameValue(displayTitle(conversation, untitled));
  };
  const submitRename = () => {
    if (!renameTarget) return;
    const next = renameValue.trim();
    if (next) onRename(renameTarget.id, next);
    setRenameTarget(null);
  };

  return (
    <>
      <ContextualSidebar
        ariaLabel={ui('ui_chat_sidebar_label')}
        title={overlay ? ui('ui_chat_conversations') : undefined}
        overlay={overlay}
        onClose={overlay ? onClose : undefined}
      >
        <div className="p-[15px] pt-[21px]">
          <Button
            variant="outline"
            icon={Plus}
            onClick={onNew}
            className="h-[42px] w-full justify-center rounded-control bg-panel font-[550]"
          >
            {ui('ui_chat_new')}
          </Button>

          {onSession && <Button variant="ghost" icon={Plus} className="mt-1 w-full" onClick={onSession}>{ui('ui_chat_session_new')}</Button>}
          <div className="relative mt-3">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-secondary" aria-hidden="true" strokeWidth={1.75} />
            <Input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label={ui('ui_chat_search_label')}
              placeholder={ui('ui_chat_search_placeholder')}
              className="h-9 rounded-control bg-panel pl-8 pr-8 text-[13px]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label={ui('ui_chat_search_clear')}
                className="cv-focus-ring absolute right-1.5 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-[7px] text-secondary hover:text-text"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" strokeWidth={1.75} />
              </button>
            )}
          </div>

          <p className="mb-2 mt-[23px] block px-1.5 text-xs text-secondary">{ui('ui_chat_conversations')}</p>
          {visible.length === 0 ? (
            <p className="px-1.5 py-2 text-[13px] text-secondary">
              {query ? ui('ui_chat_search_empty', { query: query.trim() }) : ui('ui_chat_history_empty')}
            </p>
          ) : (
            <ul className="space-y-0.5">
              {visible.map((conversation) => {
                const HistoryIcon = conversation.session ? MessageCircle : Image;
                const active = conversation.id === activeId;
                const title = displayTitle(conversation, conversation.session ? ui('ui_chat_session_new') : untitled);
                return (
                  <li key={conversation.id} className="relative">
                    <div
                      className={cn(
                        'group flex items-center rounded-control transition-colors duration-fast',
                        active ? 'bg-hover' : 'hover:bg-hover',
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => { onSelect(conversation.id); if (overlay && onClose) onClose(); }}
                        aria-current={active ? 'page' : undefined}
                        data-context={conversation.session ? 'session' : 'independent'}
                        title={conversation.title ? `${title} · ${formatRelativeTime(conversation.updatedAt)}` : title}
                        className="cv-focus-ring flex min-w-0 flex-1 items-center gap-2 rounded-control px-2.5 py-2.5 text-left text-[14px] font-[450] text-text"
                      >
                        <HistoryIcon className="h-4 w-4 shrink-0 text-secondary" aria-hidden="true" strokeWidth={1.75} />
                        <span className="min-w-0 flex-1 truncate">{title}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setMenuFor(menuFor === conversation.id ? null : conversation.id)}
                        aria-label={ui('ui_chat_actions', { title })}
                        aria-haspopup="menu"
                        aria-expanded={menuFor === conversation.id}
                        className={cn(
                          'cv-focus-ring mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-secondary transition-opacity duration-fast hover:bg-line/60 hover:text-text focus-visible:opacity-100',
                          menuFor === conversation.id ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
                        )}
                      >
                        <Ellipsis className="h-4 w-4" aria-hidden="true" strokeWidth={1.75} />
                      </button>
                    </div>
                    {menuFor === conversation.id && (
                      <div
                        ref={menuRef}
                        role="menu"
                        aria-label={ui('ui_chat_actions', { title })}
                        className="absolute right-1 top-[calc(100%+2px)] z-30 w-[148px] rounded-control border border-line bg-panel p-1 shadow-[var(--shadow-dialog)]"
                      >
                        <MenuItem icon={MessageCircle} label={ui('ui_chat_rename')} onClick={() => openRename(conversation)} />
                        <MenuItem icon={Trash2} label={ui('ui_chat_delete')} danger onClick={() => { setMenuFor(null); setDeleteTarget(conversation); }} />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </ContextualSidebar>

      {renameTarget && (
        <Modal title={ui('ui_chat_rename_title')} onClose={() => setRenameTarget(null)}>
          <form
            onSubmit={(event) => { event.preventDefault(); submitRename(); }}
            className="space-y-3"
          >
            <Input
              autoFocus
              value={renameValue}
              onChange={(event) => setRenameValue(event.target.value)}
              aria-label={ui('ui_chat_rename_label')}
              maxLength={80}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setRenameTarget(null)}>{ui('ui_cancel')}</Button>
              <Button type="submit" variant="primary" disabled={!renameValue.trim()}>{ui('ui_chat_rename_save')}</Button>
            </div>
          </form>
        </Modal>
      )}

      {deleteTarget && (
        <Modal
          title={ui('ui_chat_delete_title')}
          onClose={() => setDeleteTarget(null)}
          role="alertdialog"
          describedBy="chat-delete-description"
        >
          <p id="chat-delete-description" className="text-sm leading-relaxed text-secondary">
            {ui('ui_chat_delete_body', { title: displayTitle(deleteTarget, untitled) })}
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>{ui('ui_chat_delete_cancel')}</Button>
            <Button
              variant="danger"
              onClick={() => { onDelete(deleteTarget.id); setDeleteTarget(null); }}
            >
              {ui('ui_chat_delete_confirm')}
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}

function MenuItem({ icon: Icon, label, onClick, danger }: { icon: typeof MessageCircle; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={cn(
        'cv-focus-ring flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-left text-[13px] transition-colors duration-fast hover:bg-hover',
        danger ? 'text-danger' : 'text-text',
      )}
    >
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" strokeWidth={1.75} />
      <span>{label}</span>
    </button>
  );
}

export type SidebarKey = UiMessageKey;
