import type { JSX } from 'react';
import { useRef, useState } from 'react';
import { MdDelete, MdEdit } from 'react-icons/md';
import { useNavigate } from 'react-router-dom';
import { ConfirmDialog } from 'src/components/confirm-dialog';
import { SupportNoteInfo, useCompliance } from 'src/hooks/compliance.hook';
import { formatDateTime } from 'src/util/compliance-helpers';
import { deptBadge } from './note-utils';

interface Props {
  notes: SupportNoteInfo[];
  showUserDataIdLink?: boolean;
  emptyMessage?: string;
  onChange: () => void;
}

export function NoteList({ notes, showUserDataIdLink, emptyMessage, onChange }: Readonly<Props>): JSX.Element {
  const navigate = useNavigate();
  const { getSupportNote, updateSupportNote, deleteSupportNote } = useCompliance();

  const [editingId, setEditingId] = useState<number>();
  const [editSubject, setEditSubject] = useState('');
  const [editContent, setEditContent] = useState('');
  const [error, setError] = useState<string>();

  // The notes list returns no text: a note's text is loaded from the single note when it is shown or edited
  const [loadedTexts, setLoadedTexts] = useState<Record<number, string>>({});
  const [loadingIds, setLoadingIds] = useState<ReadonlySet<number>>(new Set());

  // Raised on every Edit, Save and Cancel: the answer of a text load opens the editor only if none of them came meanwhile
  const editAttempt = useRef(0);
  const [isSaving, setIsSaving] = useState(false);

  const [deleteId, setDeleteId] = useState<number>();
  const [isDeleting, setIsDeleting] = useState(false);

  // The message belongs to the newest action that shows or clears one (a text load, a save, a delete): each takes the
  // next ticket when it starts, and its answer shows a message only while that ticket is still the newest
  const messageTicket = useRef(0);

  function takeMessage(): number {
    setError(undefined);
    return ++messageTicket.current;
  }

  function showMessage(ticket: number, e: unknown, fallback: string): void {
    if (ticket === messageTicket.current) setError(e instanceof Error ? e.message : fallback);
  }

  function textOf(note: SupportNoteInfo): string | undefined {
    return note.content ?? loadedTexts[note.id];
  }

  function setLoading(id: number, loading: boolean): void {
    setLoadingIds((ids) => {
      const next = new Set(ids);
      if (loading) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function loadText(note: SupportNoteInfo): Promise<string | undefined> {
    const known = textOf(note);
    if (known != null) return known;

    const ticket = takeMessage();
    setLoading(note.id, true);
    try {
      const { content } = await getSupportNote(note.id);
      const text = content ?? '';
      setLoadedTexts((texts) => ({ ...texts, [note.id]: text }));
      return text;
    } catch (e: unknown) {
      showMessage(ticket, e, 'Failed to load note');
      return undefined;
    } finally {
      setLoading(note.id, false);
    }
  }

  async function startEdit(note: SupportNoteInfo): Promise<void> {
    const attempt = ++editAttempt.current;
    const text = await loadText(note);
    if (text == null || attempt !== editAttempt.current) return;

    setEditingId(note.id);
    setEditSubject(note.subject ?? '');
    setEditContent(text);
  }

  function cancelEdit(): void {
    editAttempt.current++;
    setEditingId(undefined);
  }

  // Only reachable with a text and no save running: the save button is disabled while the text is empty, and every
  // Save and Edit button while a save runs (the lock). A save raises the attempt number, so a text load still pending
  // from an earlier Edit opens no editor: while the attempt number is unchanged, the open form is the saved note's own.
  // After a Cancel the answer neither closes a form nor shows a message.
  async function handleUpdate(id: number): Promise<void> {
    const attempt = ++editAttempt.current;
    const ticket = takeMessage();
    setIsSaving(true);
    try {
      const content = editContent.trim();
      await updateSupportNote(id, content, { subject: editSubject.trim() || undefined });
      setLoadedTexts((texts) => ({ ...texts, [id]: content }));
      if (attempt === editAttempt.current) setEditingId(undefined);
      onChange();
    } catch (e: unknown) {
      if (attempt === editAttempt.current) showMessage(ticket, e, 'Failed to update note');
    } finally {
      setIsSaving(false);
    }
  }

  async function confirmDelete(): Promise<void> {
    if (deleteId == null) return;
    const ticket = takeMessage();
    setIsDeleting(true);
    try {
      await deleteSupportNote(deleteId);
      setDeleteId(undefined);
      onChange();
    } catch (e: unknown) {
      showMessage(ticket, e, 'Failed to delete note');
    } finally {
      setIsDeleting(false);
    }
  }

  if (notes.length === 0) {
    return (
      <div className="bg-white rounded-lg shadow-sm p-4 text-center text-dfxGray-700 text-sm">
        {emptyMessage ?? 'Keine Notizen vorhanden.'}
      </div>
    );
  }

  return (
    <>
      {error && <p className="text-sm text-dfxRed-100">{error}</p>}
      {notes.map((note) => {
        const canModify = note.isOwn || note.isAdmin;
        const isEditing = editingId === note.id;
        const text = textOf(note);
        const isLoading = loadingIds.has(note.id);
        return (
          <div key={note.id} className="bg-white rounded-lg shadow-sm p-3 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 text-xs text-dfxGray-700 flex-wrap">
                {deptBadge(note.department)}
                <span>{note.authorMail}</span>
                <span>·</span>
                <span>{formatDateTime(note.created)}</span>
                {note.updated && note.updated !== note.created && (
                  <>
                    <span>·</span>
                    <span title={`Updated: ${formatDateTime(note.updated)}`}>(bearbeitet)</span>
                  </>
                )}
                {showUserDataIdLink && note.userDataId != null && (
                  <>
                    <span>·</span>
                    <button
                      type="button"
                      className="text-dfxBlue-300 underline hover:text-dfxBlue-800"
                      onClick={() => navigate(`/support/user/${note.userDataId}`)}
                    >
                      UserData #{note.userDataId}
                    </button>
                    {note.userName && <span>({note.userName})</span>}
                  </>
                )}
              </div>
              {canModify && !isEditing && (
                <div className="flex gap-1">
                  <button
                    type="button"
                    className="p-1 text-dfxBlue-800 hover:bg-dfxGray-300 rounded transition-colors"
                    onClick={() => startEdit(note)}
                    disabled={isLoading || isSaving}
                    title="Edit"
                  >
                    <MdEdit size={16} />
                  </button>
                  <button
                    type="button"
                    className="p-1 text-dfxRed-100 hover:bg-dfxRed-100/20 rounded transition-colors"
                    onClick={() => setDeleteId(note.id)}
                    title="Delete"
                  >
                    <MdDelete size={16} />
                  </button>
                </div>
              )}
            </div>
            {isEditing ? (
              <>
                <input
                  type="text"
                  className="w-full px-3 py-2 text-sm border border-dfxGray-400 rounded bg-white text-dfxBlue-800"
                  value={editSubject}
                  onChange={(e) => setEditSubject(e.target.value)}
                  placeholder="Betreff (optional)"
                  maxLength={256}
                />
                <textarea
                  className="w-full px-3 py-2 text-sm border border-dfxGray-400 rounded bg-white text-dfxBlue-800 min-h-[80px]"
                  value={editContent}
                  onChange={(e) => setEditContent(e.target.value)}
                />
                <div className="flex gap-2 justify-end">
                  <button
                    type="button"
                    className="px-3 py-1 text-xs text-dfxBlue-800 bg-dfxGray-300 rounded hover:bg-dfxGray-400 transition-colors"
                    onClick={cancelEdit}
                  >
                    Abbrechen
                  </button>
                  <button
                    type="button"
                    className="px-3 py-1 text-xs font-medium bg-dfxBlue-800 text-white rounded hover:bg-dfxBlue-800/80 transition-colors disabled:opacity-50"
                    onClick={() => handleUpdate(note.id)}
                    disabled={!editContent.trim() || isSaving}
                  >
                    Speichern
                  </button>
                </div>
              </>
            ) : (
              <>
                {note.subject && <p className="text-sm font-semibold text-dfxBlue-800 text-left">{note.subject}</p>}
                {text != null ? (
                  <p className="text-sm text-dfxBlue-800 whitespace-pre-wrap text-left">{text}</p>
                ) : (
                  <button
                    type="button"
                    className="self-start text-xs text-dfxBlue-300 underline hover:text-dfxBlue-800 disabled:opacity-50"
                    onClick={() => loadText(note)}
                    disabled={isLoading}
                  >
                    {isLoading ? 'Lädt…' : 'Text anzeigen'}
                  </button>
                )}
              </>
            )}
          </div>
        );
      })}
      <ConfirmDialog
        isOpen={deleteId != null}
        title="Notiz löschen"
        message="Möchtest du diese Notiz wirklich löschen?"
        confirmLabel="Löschen"
        cancelLabel="Abbrechen"
        destructive
        isLoading={isDeleting}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteId(undefined)}
      />
    </>
  );
}
