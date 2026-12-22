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

jest.mock('src/components/confirm-dialog', () => ({
  ConfirmDialog: () => null,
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

  it('does not open the editor when the text cannot be loaded', async () => {
    mockGetSupportNote.mockRejectedValue(new Error('Note not found'));
    render(<NoteList notes={[note()]} onChange={jest.fn()} />);

    fireEvent.click(screen.getByTitle('Edit'));

    expect(await screen.findByText('Note not found')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Speichern' })).not.toBeInTheDocument();
  });
});
