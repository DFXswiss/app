import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NoteList } from 'src/components/compliance/note-list';
import { SupportNoteInfo } from 'src/hooks/compliance.hook';

const mockGetSupportNote = jest.fn();
const mockUpdateSupportNote = jest.fn();
const mockDeleteSupportNote = jest.fn();
const mockNavigate = jest.fn();

jest.mock('src/hooks/compliance.hook', () => ({
  useCompliance: () => ({
    getSupportNote: mockGetSupportNote,
    updateSupportNote: mockUpdateSupportNote,
    deleteSupportNote: mockDeleteSupportNote,
  }),
}));

jest.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}));

// The dialog's buttons are always rendered, so a confirmation without a chosen note can be tested as well.
jest.mock('src/components/confirm-dialog', () => ({
  ConfirmDialog: ({
    isOpen,
    isLoading,
    onConfirm,
    onCancel,
  }: {
    isOpen: boolean;
    isLoading?: boolean;
    onConfirm: () => void;
    onCancel: () => void;
  }) => (
    <div data-testid="confirm-dialog" data-open={String(isOpen)} data-loading={String(!!isLoading)}>
      <button type="button" onClick={onConfirm}>
        Confirm delete
      </button>
      <button type="button" onClick={onCancel}>
        Cancel delete
      </button>
    </div>
  ),
}));

const note = (fields: Partial<SupportNoteInfo> = {}): SupportNoteInfo => ({
  id: 5,
  department: 'Support' as never,
  authorMail: 'staff@example.com',
  subject: 'Subject',
  isOwn: true,
  isAdmin: false,
  created: '2026-01-01T00:00:00.000Z',
  updated: '2026-01-01T00:00:00.000Z',
  ...fields,
});

describe('NoteList', () => {
  beforeEach(() => {
    mockGetSupportNote.mockReset();
    mockUpdateSupportNote.mockReset().mockResolvedValue({});
    mockDeleteSupportNote.mockReset();
  });

  // The notes of an account record, and the notes list before the backend drops the text, carry the text.
  it('shows the text a note carries without loading it', () => {
    render(<NoteList notes={[note({ content: 'Inline text' })]} onChange={jest.fn()} />);

    expect(screen.getByText('Inline text')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Text anzeigen' })).not.toBeInTheDocument();
    expect(mockGetSupportNote).not.toHaveBeenCalled();
  });

  // The notes list returns no text: it is loaded from the single note on request.
  it('loads the text of a note without one from the single note', async () => {
    mockGetSupportNote.mockResolvedValue(note({ content: 'Loaded text' }));
    render(<NoteList notes={[note()]} onChange={jest.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Text anzeigen' }));

    expect(await screen.findByText('Loaded text')).toBeInTheDocument();
    expect(mockGetSupportNote).toHaveBeenCalledWith(5);
  });

  it('shows an empty text for a single note without one', async () => {
    mockGetSupportNote.mockResolvedValue(note());
    render(<NoteList notes={[note()]} onChange={jest.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Text anzeigen' }));

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Text anzeigen' })).not.toBeInTheDocument());
  });

  it('shows the error when the single note cannot be loaded', async () => {
    mockGetSupportNote.mockRejectedValue(new Error('Note not found'));
    render(<NoteList notes={[note()]} onChange={jest.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Text anzeigen' }));

    expect(await screen.findByText('Note not found')).toBeInTheDocument();
  });

  it('shows a generic error for a failure without a message', async () => {
    mockGetSupportNote.mockRejectedValue('offline');
    render(<NoteList notes={[note()]} onChange={jest.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Text anzeigen' }));

    expect(await screen.findByText('Failed to load note')).toBeInTheDocument();
  });

  // Editing a note without its text loads the text first, so the form never starts empty and saving keeps working.
  it('loads the text before editing and saves the edited text', async () => {
    const onChange = jest.fn();
    mockGetSupportNote.mockResolvedValue(note({ content: 'Loaded text' }));
    render(<NoteList notes={[note()]} onChange={onChange} />);

    fireEvent.click(screen.getByTitle('Edit'));

    const textarea = await screen.findByDisplayValue('Loaded text');
    fireEvent.change(textarea, { target: { value: 'Edited text ' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    });

    expect(mockUpdateSupportNote).toHaveBeenCalledWith(5, 'Edited text', { subject: 'Subject' });
    expect(onChange).toHaveBeenCalled();
    expect(screen.getByText('Edited text')).toBeInTheDocument();
  });

  it('edits a note that carries its text without loading it', async () => {
    render(<NoteList notes={[note({ content: 'Inline text' })]} onChange={jest.fn()} />);

    fireEvent.click(screen.getByTitle('Edit'));

    expect(await screen.findByDisplayValue('Inline text')).toBeInTheDocument();
    expect(mockGetSupportNote).not.toHaveBeenCalled();
  });

  // A late text load must not take over the editor of a note the staff member opened after it.
  it('ignores a late text load when another note was opened for editing meanwhile', async () => {
    let resolveA: (value: SupportNoteInfo) => void = () => undefined;
    mockGetSupportNote.mockReturnValue(new Promise((resolve) => (resolveA = resolve)));
    render(<NoteList notes={[note({ id: 1 }), note({ id: 2, content: 'Text B' })]} onChange={jest.fn()} />);

    const [editA, editB] = screen.getAllByTitle('Edit');
    fireEvent.click(editA);
    fireEvent.click(editB);
    const textarea = await screen.findByDisplayValue('Text B');
    fireEvent.change(textarea, { target: { value: 'Typed in B' } });

    await act(async () => resolveA(note({ id: 1, content: 'Text A' })));

    expect(screen.getByDisplayValue('Typed in B')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('Text A')).not.toBeInTheDocument();
    expect(screen.getByText('Text A')).toBeInTheDocument();
  });

  it('ignores a late text load when the editing was cancelled meanwhile', async () => {
    let resolveA: (value: SupportNoteInfo) => void = () => undefined;
    mockGetSupportNote.mockReturnValue(new Promise((resolve) => (resolveA = resolve)));
    render(<NoteList notes={[note({ id: 1 }), note({ id: 2, content: 'Text B' })]} onChange={jest.fn()} />);

    const [editA, editB] = screen.getAllByTitle('Edit');
    fireEvent.click(editA);
    fireEvent.click(editB);
    fireEvent.click(await screen.findByRole('button', { name: 'Abbrechen' }));
    await act(async () => resolveA(note({ id: 1, content: 'Text A' })));

    expect(screen.queryByRole('button', { name: 'Speichern' })).not.toBeInTheDocument();
    expect(screen.getByText('Text A')).toBeInTheDocument();
  });

  it('clears a load error when a later load succeeds', async () => {
    mockGetSupportNote
      .mockRejectedValueOnce(new Error('Note not found'))
      .mockResolvedValueOnce(note({ content: 'Text' }));
    render(<NoteList notes={[note()]} onChange={jest.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Text anzeigen' }));
    expect(await screen.findByText('Note not found')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Text anzeigen' }));

    expect(await screen.findByText('Text')).toBeInTheDocument();
    expect(screen.queryByText('Note not found')).not.toBeInTheDocument();
  });

  // Each running load keeps its own note's loading state.
  it('keeps the loading state of a note while another note finishes loading', async () => {
    const resolvers: Record<number, (value: SupportNoteInfo) => void> = {};
    mockGetSupportNote.mockImplementation((id: number) => new Promise((resolve) => (resolvers[id] = resolve)));
    render(<NoteList notes={[note({ id: 1 }), note({ id: 2 })]} onChange={jest.fn()} />);

    const [showA, showB] = screen.getAllByRole('button', { name: 'Text anzeigen' });
    fireEvent.click(showA);
    fireEvent.click(showB);
    await act(async () => resolvers[1](note({ id: 1, content: 'Text A' })));

    expect(screen.getByText('Text A')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Lädt…' })).toBeDisabled();
    expect(screen.getAllByTitle('Edit')[1]).toBeDisabled();

    await act(async () => resolvers[2](note({ id: 2, content: 'Text B' })));
    expect(screen.getByText('Text B')).toBeInTheDocument();
  });

  it('saves a note without a subject as one without a subject', async () => {
    render(<NoteList notes={[note({ content: 'Text', subject: undefined })]} onChange={jest.fn()} />);

    fireEvent.click(screen.getByTitle('Edit'));
    await screen.findByDisplayValue('Text');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    });

    expect(mockUpdateSupportNote).toHaveBeenCalledWith(5, 'Text', { subject: undefined });
  });

  it('keeps the editor open and shows the error when saving fails', async () => {
    mockUpdateSupportNote.mockRejectedValue(new Error('Forbidden'));
    const onChange = jest.fn();
    render(<NoteList notes={[note({ content: 'Text' })]} onChange={onChange} />);

    fireEvent.click(screen.getByTitle('Edit'));
    await screen.findByDisplayValue('Text');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    });

    expect(screen.getByText('Forbidden')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('shows a generic error for a failed save without a message', async () => {
    mockUpdateSupportNote.mockRejectedValue('offline');
    render(<NoteList notes={[note({ content: 'Text' })]} onChange={jest.fn()} />);

    fireEvent.click(screen.getByTitle('Edit'));
    await screen.findByDisplayValue('Text');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    });

    expect(screen.getByText('Failed to update note')).toBeInTheDocument();
  });

  it('cannot save an empty text', async () => {
    render(<NoteList notes={[note({ content: 'Text' })]} onChange={jest.fn()} />);

    fireEvent.click(screen.getByTitle('Edit'));
    fireEvent.change(await screen.findByDisplayValue('Text'), { target: { value: '   ' } });

    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(mockUpdateSupportNote).not.toHaveBeenCalled();
  });

  it('shows the empty message, or the default one, when there are no notes', () => {
    const { rerender } = render(<NoteList notes={[]} emptyMessage="Nothing here" onChange={jest.fn()} />);
    expect(screen.getByText('Nothing here')).toBeInTheDocument();

    rerender(<NoteList notes={[]} onChange={jest.fn()} />);
    expect(screen.getByText('Keine Notizen vorhanden.')).toBeInTheDocument();
  });

  it('shows the edited mark, and links the account with its name', () => {
    render(
      <NoteList
        notes={[note({ content: 'Text', updated: '2026-01-02T00:00:00.000Z', userDataId: 7, userName: 'Acme AG' })]}
        showUserDataIdLink
        onChange={jest.fn()}
      />,
    );

    expect(screen.getByText('(bearbeitet)')).toBeInTheDocument();
    expect(screen.getByText('(Acme AG)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'UserData #7' }));
    expect(mockNavigate).toHaveBeenCalledWith('/support/user/7');
  });

  it('links an account without a name, and offers no actions on a note of another author', () => {
    render(
      <NoteList
        notes={[note({ content: 'Text', userDataId: 7, isOwn: false, isAdmin: false })]}
        showUserDataIdLink
        onChange={jest.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: 'UserData #7' })).toBeInTheDocument();
    expect(screen.queryByTitle('Edit')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Delete')).not.toBeInTheDocument();
  });

  it('deletes a note after the confirmation', async () => {
    const onChange = jest.fn();
    mockDeleteSupportNote.mockResolvedValue(undefined);
    render(<NoteList notes={[note({ content: 'Text' })]} onChange={onChange} />);

    fireEvent.click(screen.getByTitle('Delete'));
    expect(screen.getByTestId('confirm-dialog')).toHaveAttribute('data-open', 'true');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' }));
    });

    expect(mockDeleteSupportNote).toHaveBeenCalledWith(5);
    expect(onChange).toHaveBeenCalled();
    expect(screen.getByTestId('confirm-dialog')).toHaveAttribute('data-open', 'false');
    expect(screen.getByTestId('confirm-dialog')).toHaveAttribute('data-loading', 'false');
  });

  it('shows the error of a failed delete, or a generic one', async () => {
    mockDeleteSupportNote.mockRejectedValueOnce(new Error('Forbidden')).mockRejectedValueOnce('offline');
    render(<NoteList notes={[note({ content: 'Text' })]} onChange={jest.fn()} />);

    fireEvent.click(screen.getByTitle('Delete'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' }));
    });
    expect(screen.getByText('Forbidden')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' }));
    });
    expect(screen.getByText('Failed to delete note')).toBeInTheDocument();
  });

  it('deletes nothing without a chosen note, and closes the dialog on cancel', async () => {
    render(<NoteList notes={[note({ content: 'Text' })]} onChange={jest.fn()} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' }));
    });
    expect(mockDeleteSupportNote).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTitle('Delete'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel delete' }));
    expect(screen.getByTestId('confirm-dialog')).toHaveAttribute('data-open', 'false');
  });

  it('changes the subject while editing', async () => {
    render(<NoteList notes={[note({ content: 'Text' })]} onChange={jest.fn()} />);

    fireEvent.click(screen.getByTitle('Edit'));
    fireEvent.change(await screen.findByDisplayValue('Subject'), { target: { value: 'New subject' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    });

    expect(mockUpdateSupportNote).toHaveBeenCalledWith(5, 'Text', { subject: 'New subject' });
  });

  // The lock: while a save runs, no second save and no other editor can start, so its answer closes only its own form.
  it('locks saving and editing while a save runs', async () => {
    let resolveSave: () => void = () => undefined;
    mockUpdateSupportNote.mockReturnValue(new Promise<void>((resolve) => (resolveSave = resolve)));
    const onChange = jest.fn();
    render(
      <NoteList notes={[note({ id: 1, content: 'Text A' }), note({ id: 2, content: 'Text B' })]} onChange={onChange} />,
    );

    fireEvent.click(screen.getAllByTitle('Edit')[0]);
    await screen.findByDisplayValue('Text A');
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled();
    expect(screen.getByTitle('Edit')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(mockUpdateSupportNote).toHaveBeenCalledTimes(1);

    await act(async () => resolveSave());

    expect(screen.queryByRole('button', { name: 'Speichern' })).not.toBeInTheDocument();
    expect(screen.getAllByTitle('Edit')[1]).toBeEnabled();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  // Edit on A (text still loading), then Save on B: A's late text opens no editor, and B's answer closes only B's form.
  it('opens no editor for a text load that was pending when a save started', async () => {
    let resolveLoad: (value: SupportNoteInfo) => void = () => undefined;
    let resolveSave: () => void = () => undefined;
    mockGetSupportNote.mockReturnValue(new Promise((resolve) => (resolveLoad = resolve)));
    mockUpdateSupportNote.mockReturnValue(new Promise<void>((resolve) => (resolveSave = resolve)));
    const onChange = jest.fn();
    render(<NoteList notes={[note({ id: 1 }), note({ id: 2, content: 'Text B' })]} onChange={onChange} />);

    fireEvent.click(screen.getAllByTitle('Edit')[1]);
    await screen.findByDisplayValue('Text B');
    fireEvent.click(screen.getByTitle('Edit'));
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await act(async () => resolveLoad(note({ id: 1, content: 'Text A' })));
    expect(screen.queryByDisplayValue('Text A')).not.toBeInTheDocument();
    expect(screen.getByText('Text A')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Text B')).toBeInTheDocument();

    await act(async () => resolveSave());
    expect(mockUpdateSupportNote).toHaveBeenCalledWith(2, 'Text B', { subject: 'Subject' });
    expect(screen.queryByRole('button', { name: 'Speichern' })).not.toBeInTheDocument();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('reloads after a save that succeeds after Cancel, without reopening or closing a form', async () => {
    let resolveSave: () => void = () => undefined;
    mockUpdateSupportNote.mockReturnValue(new Promise<void>((resolve) => (resolveSave = resolve)));
    const onChange = jest.fn();
    render(<NoteList notes={[note({ content: 'Text' })]} onChange={onChange} />);

    fireEvent.click(screen.getByTitle('Edit'));
    fireEvent.change(await screen.findByDisplayValue('Text'), { target: { value: 'Saved text' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    await act(async () => resolveSave());

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Speichern' })).not.toBeInTheDocument();
  });

  it('shows no message for a save that fails after Cancel', async () => {
    let rejectSave: (e: Error) => void = () => undefined;
    mockUpdateSupportNote.mockReturnValue(new Promise<void>((_, reject) => (rejectSave = reject)));
    render(<NoteList notes={[note({ content: 'Text' })]} onChange={jest.fn()} />);

    fireEvent.click(screen.getByTitle('Edit'));
    await screen.findByDisplayValue('Text');
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    await act(async () => rejectSave(new Error('Forbidden')));

    expect(screen.queryByText('Forbidden')).not.toBeInTheDocument();
    expect(screen.getByTitle('Edit')).toBeEnabled();
  });

  // A late load failure of one note must not replace the message of a newer save of another note.
  it('keeps a newer save error when a pending text load fails late', async () => {
    let rejectLoad: (e: Error) => void = () => undefined;
    mockGetSupportNote.mockReturnValue(new Promise((_, reject) => (rejectLoad = reject)));
    mockUpdateSupportNote.mockRejectedValue(new Error('Forbidden'));
    render(<NoteList notes={[note({ id: 1 }), note({ id: 2, content: 'Text B' })]} onChange={jest.fn()} />);

    fireEvent.click(screen.getAllByTitle('Edit')[0]);
    fireEvent.click(screen.getAllByTitle('Edit')[1]);
    await screen.findByDisplayValue('Text B');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    });
    expect(screen.getByText('Forbidden')).toBeInTheDocument();

    await act(async () => rejectLoad(new Error('Note not found')));

    expect(screen.getByText('Forbidden')).toBeInTheDocument();
    expect(screen.queryByText('Note not found')).not.toBeInTheDocument();
  });

  // A failure an action overtook still shows when that action shows or clears no message of its own.
  it('shows a late load error when the newer action has no message of its own', async () => {
    let rejectLoad: (e: Error) => void = () => undefined;
    mockGetSupportNote.mockReturnValue(new Promise((_, reject) => (rejectLoad = reject)));
    render(<NoteList notes={[note({ id: 1 }), note({ id: 2, content: 'Text B' })]} onChange={jest.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Text anzeigen' }));
    fireEvent.click(screen.getAllByTitle('Edit')[1]);
    await screen.findByDisplayValue('Text B');
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    await act(async () => rejectLoad(new Error('Note not found')));

    expect(screen.getByText('Note not found')).toBeInTheDocument();
  });

  // A delete owns the message too: a text load answering late does not replace the delete's error.
  it('keeps a newer delete error when a pending text load fails late', async () => {
    let rejectLoad: (e: Error) => void = () => undefined;
    mockGetSupportNote.mockReturnValue(new Promise((_, reject) => (rejectLoad = reject)));
    mockDeleteSupportNote.mockRejectedValue(new Error('Forbidden'));
    render(<NoteList notes={[note({ id: 1 }), note({ id: 2, content: 'Text B' })]} onChange={jest.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Text anzeigen' }));
    fireEvent.click(screen.getAllByTitle('Delete')[1]);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' }));
    });
    expect(screen.getByText('Forbidden')).toBeInTheDocument();

    await act(async () => rejectLoad(new Error('Note not found')));

    expect(screen.getByText('Forbidden')).toBeInTheDocument();
    expect(screen.queryByText('Note not found')).not.toBeInTheDocument();
  });

  // Of two overlapping text loads, the newer one owns the message, whichever answers first.
  it('keeps the error of the newer of two text loads', async () => {
    const rejecters: Record<number, (e: Error) => void> = {};
    mockGetSupportNote.mockImplementation((id: number) => new Promise((_, reject) => (rejecters[id] = reject)));
    render(<NoteList notes={[note({ id: 1 }), note({ id: 2 })]} onChange={jest.fn()} />);

    const [showA, showB] = screen.getAllByRole('button', { name: 'Text anzeigen' });
    fireEvent.click(showA);
    fireEvent.click(showB);
    await act(async () => rejecters[2](new Error('Note B not found')));
    await act(async () => rejecters[1](new Error('Note A not found')));

    expect(screen.getByText('Note B not found')).toBeInTheDocument();
    expect(screen.queryByText('Note A not found')).not.toBeInTheDocument();
  });

  it('does not open the editor when the text cannot be loaded', async () => {
    mockGetSupportNote.mockRejectedValue(new Error('Note not found'));
    render(<NoteList notes={[note()]} onChange={jest.fn()} />);

    fireEvent.click(screen.getByTitle('Edit'));

    expect(await screen.findByText('Note not found')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Speichern' })).not.toBeInTheDocument();
  });
});
