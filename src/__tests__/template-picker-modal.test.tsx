import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MutableRefObject, ReactElement } from 'react';
import { TemplatePickerModal } from '../components/support-templates/template-picker-modal';
import { LayoutContextProvider } from '../contexts/layout.context';
import { SupportIssueTemplateInfo } from '../hooks/support-templates.hook';
import { TokenContext } from '../util/template-placeholders';

let mockListTemplates: jest.Mock;

jest.mock('../hooks/support-templates.hook', () => ({
  ...jest.requireActual('../hooks/support-templates.hook'),
  useTemplates: () => ({ listTemplates: mockListTemplates }),
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key }),
}));

jest.mock('../util/compliance-helpers', () => ({ formatDateTime: (value: string) => value }));

jest.mock('../components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <p data-testid="error-hint">{message}</p>,
}));

function template(id: number, name: string, isOwn: boolean, de: string, en?: string): SupportIssueTemplateInfo {
  return { id, name, isOwn, contents: { de, en }, authorMail: 'a@example.com', isAdmin: false } as SupportIssueTemplateInfo;
}

const TXS = [
  { id: 1, uid: 'A', created: '2026-01-01T00:00:00Z' },
  { id: 2, created: '2026-02-01T00:00:00Z' },
] as unknown as TokenContext['transactions'];

interface Props {
  isOpen?: boolean;
  context?: TokenContext;
  copyMode?: boolean;
  actionLabel?: string;
  onClose?: () => void;
  onInsert?: (text: string) => void;
}

function picker(props: Props = {}): ReactElement {
  return (
    <TemplatePickerModal
      isOpen={props.isOpen ?? true}
      context={props.context ?? {}}
      copyMode={props.copyMode}
      actionLabel={props.actionLabel}
      onClose={props.onClose ?? jest.fn()}
      onInsert={props.onInsert ?? jest.fn()}
    />
  );
}

// The real Modal portals into the layout root, as in the app.
function renderInLayout(ui: ReactElement): { rerender: (next: ReactElement) => void } {
  const rootRef: MutableRefObject<HTMLDivElement | null> = { current: null };
  const empty: MutableRefObject<HTMLDivElement | null> = { current: null };
  const wrap = (node: ReactElement) => (
    <>
      <div ref={rootRef} />
      <LayoutContextProvider modalRootRef={empty} scrollRef={empty} rootRef={rootRef}>
        {node}
      </LayoutContextProvider>
    </>
  );
  const view = render(wrap(ui));
  return { rerender: (next) => view.rerender(wrap(next)) };
}

async function open(templates: SupportIssueTemplateInfo[], props: Props = {}): Promise<{
  rerender: (next: ReactElement) => void;
}> {
  mockListTemplates = jest.fn().mockResolvedValue(templates);
  let view: { rerender: (next: ReactElement) => void } | undefined;
  await act(async () => {
    view = renderInLayout(picker(props));
  });
  return view as { rerender: (next: ReactElement) => void };
}

function dialog(): HTMLElement {
  return screen.getByRole('dialog', { name: 'Vorlage auswählen' });
}

function action(name: string): HTMLElement {
  return within(dialog()).getByRole('button', { name });
}

function preview(): HTMLElement {
  return within(dialog()).getByText(/^Vorschau/).parentElement as HTMLElement;
}

describe('TemplatePickerModal', () => {
  beforeEach(() => localStorage.clear());

  it('renders nothing and loads nothing while closed', () => {
    mockListTemplates = jest.fn();
    renderInLayout(picker({ isOpen: false }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockListTemplates).not.toHaveBeenCalled();
  });

  it('shows the loading list, then the own templates with the first one selected, in a named dialog', async () => {
    let resolve: (items: SupportIssueTemplateInfo[]) => void = () => undefined;
    mockListTemplates = jest.fn(() => new Promise((r) => (resolve = r)));
    renderInLayout(picker());
    expect(dialog()).toHaveClass('bg-white', 'max-w-6xl');
    expect(within(dialog()).getByText('Lade...')).toBeInTheDocument();
    expect(within(dialog()).getByText('Bitte links eine Vorlage auswählen.')).toBeInTheDocument();

    await act(async () => resolve([template(2, 'Beta', true, 'Hallo B'), template(1, 'Alpha', false, 'Hallo A')]));
    // only own templates by default: no section headers, Beta selected
    expect(within(dialog()).queryByText('Meine Vorlagen')).not.toBeInTheDocument();
    expect(within(dialog()).queryByText('Alpha')).not.toBeInTheDocument();
    expect(within(preview()).getByText('Hallo B')).toBeInTheDocument();
    expect(within(dialog()).getByRole('checkbox')).toBeChecked();
  });

  it('shows both sections without the own-only filter and keeps a selection when the list reloads', async () => {
    localStorage.setItem('support.template.onlyOwn', 'false');
    const templates = [template(1, 'Alpha', false, 'Hallo A'), template(2, 'Beta', true, 'Hallo B')];
    const view = await open(templates);
    expect(within(dialog()).getByText('Meine Vorlagen')).toBeInTheDocument();
    expect(within(dialog()).getByText('Andere Vorlagen')).toBeInTheDocument();
    expect(within(preview()).getByText('Hallo A')).toBeInTheDocument();

    fireEvent.click(within(dialog()).getByRole('button', { name: /Beta/ }));
    mockListTemplates = jest.fn().mockResolvedValue(templates);
    await act(async () => view.rerender(picker()));
    expect(mockListTemplates).toHaveBeenCalledTimes(1);
    expect(within(preview()).getByText('Hallo B')).toBeInTheDocument();
  });

  it('re-picks a visible template when the own-only filter hides the selection', async () => {
    localStorage.setItem('support.template.onlyOwn', 'false');
    await open([template(1, 'Alpha', false, 'Hallo A'), template(2, 'Beta', true, 'Hallo B')]);
    expect(within(preview()).getByText('Hallo A')).toBeInTheDocument();
    fireEvent.click(within(dialog()).getByRole('checkbox'));
    expect(within(preview()).getByText('Hallo B')).toBeInTheDocument();
  });

  it('selects nothing when the own-only filter leaves no template', async () => {
    localStorage.setItem('support.template.onlyOwn', 'false');
    await open([template(1, 'Alpha', false, 'Hallo A')]);
    fireEvent.click(within(dialog()).getByRole('checkbox'));
    expect(within(dialog()).getByText('Keine Vorlagen gefunden')).toBeInTheDocument();
    expect(within(dialog()).getByText('Bitte links eine Vorlage auswählen.')).toBeInTheDocument();
    expect(action('Einfügen')).toBeDisabled();
  });

  it('starts without a selection when no own template exists', async () => {
    await open([template(1, 'Alpha', false, 'Hallo A')]);
    expect(within(dialog()).getByText('Keine Vorlagen gefunden')).toBeInTheDocument();
  });

  it.each([
    [new Error('boom'), 'boom'],
    ['nope', 'Failed to load templates'],
  ])('names a failed load (%p)', async (failure, text) => {
    mockListTemplates = jest.fn().mockRejectedValue(failure);
    await act(async () => {
      renderInLayout(picker());
    });
    expect(screen.getByTestId('error-hint')).toHaveTextContent(text);
  });

  it('filters by name, German and English text', async () => {
    await open([
      template(1, 'Gruss', true, 'Hallo', 'Hello'),
      template(2, 'Kündigung', true, 'Vertrag beendet'),
      template(3, 'Andere', true, 'Text'),
    ]);
    const search = within(dialog()).getByPlaceholderText('Vorlage suchen...');
    fireEvent.change(search, { target: { value: 'gruss' } });
    expect(within(dialog()).getAllByRole('listitem')).toHaveLength(1);
    fireEvent.change(search, { target: { value: 'vertrag' } });
    expect(within(dialog()).getByRole('button', { name: /Kündigung/ })).toBeInTheDocument();
    fireEvent.change(search, { target: { value: 'hello' } });
    expect(within(dialog()).getByRole('button', { name: /Gruss/ })).toBeInTheDocument();
    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(within(dialog()).getByText('Keine Vorlagen gefunden')).toBeInTheDocument();
  });

  it.each([
    [{ issue: { account: { language: { symbol: 'EN' } } } }, 'English'],
    [{ userData: { language: { symbol: 'en' } } }, 'English'],
    [{ userData: { language: { symbol: 'DE' } } }, 'Deutsch'],
  ])('starts in the customer language of %j and marks it', async (context, language) => {
    await open([template(1, 'Gruss', true, 'Hallo', 'Hello')], { context: context as unknown as TokenContext });
    const marked = within(dialog()).getByTitle('Sprache des Kunden');
    expect(marked).toHaveTextContent(language);
    expect(marked).toHaveClass('bg-dfxBlue-800');
    expect(preview()).toHaveTextContent(`Vorschau (${language}):`);
  });

  it('falls back to German where the English text is missing and says so', async () => {
    await open([template(1, 'Nur DE', true, 'Nur Deutsch'), template(2, 'Leer', true, '', 'Only English')], {
      context: { userData: { language: { symbol: 'EN' } } } as unknown as TokenContext,
    });
    expect(within(dialog()).getAllByText('(kein EN)')).toHaveLength(1);
    expect(preview()).toHaveTextContent('Variante in English fehlt – Deutsch wird verwendet.');
    expect(within(preview()).getByText('Nur Deutsch')).toBeInTheDocument();

    // German requested, German text empty: the empty text, no fallback warning.
    fireEvent.click(within(dialog()).getByRole('button', { name: /^Deutsch/ }));
    fireEvent.click(within(dialog()).getByRole('button', { name: /Leer/ }));
    expect(preview()).not.toHaveTextContent('fehlt');
    expect(within(dialog()).getAllByText('(kein DE)')).toHaveLength(1);
  });

  it('inserts a plain template, names its missing values and closes', async () => {
    const onInsert = jest.fn();
    const onClose = jest.fn();
    await open([template(1, 'Mail', true, 'Hallo $userData.mail')], { onInsert, onClose });
    expect(preview()).toHaveTextContent('Es fehlen Werte für:$userData.mail');
    expect(preview()).not.toHaveTextContent('Auswahl-Dialog');

    fireEvent.click(action('Einfügen'));
    expect(onInsert).toHaveBeenCalledWith('Hallo $userData.mail');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('marks a transaction placeholder for the choice when inserting, with its own action label', async () => {
    const onInsert = jest.fn();
    await open([template(1, 'Tx', true, 'Tx $transaction.id')], { context: { transactions: TXS }, onInsert });
    expect(preview()).toHaveTextContent('Tx [Auswahl beim Einfügen]');
    expect(preview()).toHaveTextContent('beim Einfügen wird ein Auswahl-Dialog geöffnet');
    fireEvent.click(action('Ausfüllen'));
    expect(onInsert).toHaveBeenCalledWith('Tx $transaction.id');
  });

  it('uses a given action label', async () => {
    await open([template(1, 'Plain', true, 'Hallo')], { actionLabel: 'Übernehmen' });
    expect(action('Übernehmen')).toBeEnabled();
  });

  it('copies a resolved template in copyMode', async () => {
    const onInsert = jest.fn();
    await open([template(1, 'Plain', true, 'Hallo $userData.mail')], {
      copyMode: true,
      context: { userData: { mail: 'x@example.com' } } as unknown as TokenContext,
      onInsert,
    });
    expect(within(preview()).getByText('Hallo x@example.com')).toBeInTheDocument();
    fireEvent.click(action('Kopieren'));
    expect(onInsert).toHaveBeenCalledWith('Hallo x@example.com');
  });

  it('lets the clerk choose the transaction in copyMode, then copies the resolved text', async () => {
    const onInsert = jest.fn();
    await open([template(1, 'Tx', true, 'Tx $transaction.id')], {
      copyMode: true,
      context: { transactions: TXS },
      onInsert,
    });
    expect(preview()).toHaveTextContent('beim Ausfüllen wird ein Auswahl-Dialog geöffnet');

    fireEvent.click(action('Ausfüllen'));
    const choice = screen.getByRole('dialog', { name: 'Transaktion auswählen' });
    fireEvent.click(within(choice).getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByRole('dialog', { name: 'Transaktion auswählen' })).not.toBeInTheDocument();

    fireEvent.click(action('Ausfüllen'));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Transaktion auswählen' })).getAllByRole('row')[2]);
    expect(within(preview()).getByText('Tx 2')).toBeInTheDocument();
    fireEvent.click(action('Kopieren'));
    expect(onInsert).toHaveBeenCalledWith('Tx 2');
  });

  it('closes only the transaction choice with Escape and keeps the picker with its state', async () => {
    const onClose = jest.fn();
    await open([template(1, 'Tx', true, 'Tx $transaction.id'), template(2, 'Other', true, 'Other text')], {
      copyMode: true,
      context: { transactions: TXS },
      onClose,
    });
    fireEvent.change(within(dialog()).getByPlaceholderText('Vorlage suchen...'), { target: { value: 'tx' } });
    fireEvent.click(action('Ausfüllen'));
    expect(screen.getByRole('dialog', { name: 'Transaktion auswählen' })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Transaktion auswählen' })).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(within(dialog()).getByPlaceholderText('Vorlage suchen...')).toHaveValue('tx');
    expect(within(preview()).getByText('Tx $transaction.id')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('says which placeholder the chosen transaction cannot fill and lets the clerk edit it', async () => {
    const onInsert = jest.fn();
    await open([template(1, 'Uid', true, 'Uid $transaction.uid')], {
      copyMode: true,
      context: { transactions: TXS },
      onInsert,
    });
    fireEvent.click(action('Ausfüllen'));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Transaktion auswählen' })).getAllByRole('row')[2]);
    expect(preview()).toHaveTextContent('Die gewählte Transaktion enthält keinen Wert für folgende Platzhalter:');
    expect(action('Kopieren')).toBeDisabled();

    fireEvent.change(within(preview()).getByRole('textbox'), { target: { value: 'Uid $transaction.uid ' } });
    expect(preview()).toHaveTextContent('Noch 1 Platzhalter offen:');
    fireEvent.change(within(preview()).getByRole('textbox'), { target: { value: 'Uid T-2' } });
    expect(preview()).not.toHaveTextContent('Platzhalter');
    fireEvent.click(action('Kopieren'));
    expect(onInsert).toHaveBeenCalledWith('Uid T-2');
  });

  it('edits open placeholders in copyMode without transactions', async () => {
    await open([template(1, 'Mail', true, 'Hallo $userData.mail zu $transaction.id')], { copyMode: true });
    expect(preview()).toHaveTextContent('Noch 2 Platzhalter offen:$userData.mail$transaction.id');
    expect(preview()).not.toHaveTextContent('Auswahl-Dialog');
    expect(action('Kopieren')).toBeDisabled();
  });

  it('resets on close and loads again on the next opening; closes from every way back', async () => {
    const onClose = jest.fn();
    const templates = [template(1, 'Plain', true, 'Hallo')];
    const view = await open(templates, { onClose });
    fireEvent.change(within(dialog()).getByPlaceholderText('Vorlage suchen...'), { target: { value: 'x' } });

    fireEvent.click(within(dialog()).getByTestId('modal-close'));
    fireEvent.click(action('Abbrechen'));
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.mouseDown(screen.getByTestId('modal-backdrop'));
    fireEvent.click(screen.getByTestId('modal-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(4);

    await act(async () => view.rerender(picker({ isOpen: false, onClose })));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await act(async () => view.rerender(picker({ onClose })));
    expect(within(dialog()).getByPlaceholderText('Vorlage suchen...')).toHaveValue('');
    expect(mockListTemplates).toHaveBeenCalledTimes(2);
  });
});
