import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MutableRefObject, ReactElement } from 'react';
import { TemplatePickerContext, TemplatePickerModal } from '../components/support-templates/template-picker-modal';
import { LayoutContextProvider } from '../contexts/layout.context';
import { TransactionInfo } from '../hooks/compliance.hook';
import { ResolvedTemplate, SupportIssueTemplateInfo, TemplatePlaceholder } from '../hooks/support-templates.hook';

let mockListTemplates: jest.Mock;
let mockResolveTemplate: jest.Mock;
let mockCheckPlaceholders: jest.Mock;

jest.mock('../hooks/support-templates.hook', () => ({
  ...jest.requireActual('../hooks/support-templates.hook'),
  useTemplates: () => ({
    listTemplates: mockListTemplates,
    resolveTemplate: mockResolveTemplate,
    checkPlaceholders: mockCheckPlaceholders,
  }),
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key }),
}));

jest.mock('../util/compliance-helpers', () => ({ formatDateTime: (value: string) => value }));

jest.mock('../components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <p data-testid="error-hint">{message}</p>,
}));

function template(id: number, name: string, isOwn: boolean, de: string, en?: string): SupportIssueTemplateInfo {
  return {
    id,
    name,
    isOwn,
    contents: { de, en },
    authorMail: 'a@example.com',
    isAdmin: false,
  } as SupportIssueTemplateInfo;
}

const TXS = [
  { id: 1, uid: 'A', created: '2026-01-01T00:00:00Z' },
  { id: 2, created: '2026-02-01T00:00:00Z' },
] as unknown as TransactionInfo[];

// A stand-in for the API (POST support/template/resolve and /placeholders) over one account and its transactions.
const PLACEHOLDER = /\$(userData|transaction)\.(mail|id|uid)/g;

function placeholders(text: string): TemplatePlaceholder[] {
  const keys = Array.from(new Set(Array.from(text.matchAll(PLACEHOLDER), (m) => m[0].slice(1))));
  return keys.map((key) => ({
    key,
    baseKey: key,
    source: key.startsWith('transaction') ? 'transaction' : 'userData',
    needsSelection: key.startsWith('transaction'),
  }));
}

function fakeApi(account: { mail?: string }, transactions: TransactionInfo[]): void {
  mockResolveTemplate = jest.fn(async (content: string, _target: unknown, transactionId?: number) => {
    const tx = transactionId != null ? transactions.find((t) => t.id === transactionId) : undefined;
    const chosen = tx ?? (transactions.length === 1 ? transactions[0] : undefined);
    const filled = content.replace(PLACEHOLDER, (full, source: string, field: string) => {
      const value = source === 'userData' ? account[field as 'mail'] : chosen?.[field as 'id' | 'uid'];
      return value != null ? String(value) : full;
    });
    const result: ResolvedTemplate = {
      content: filled,
      placeholders: placeholders(filled),
      missing: placeholders(filled).filter((p) => !p.needsSelection),
      requiresTransactionSelection:
        transactionId == null && placeholders(content).some((p) => p.needsSelection) && transactions.length > 1,
    };
    return result;
  });
  mockCheckPlaceholders = jest.fn(async (text: string) => placeholders(text));
}

const ISSUE: TemplatePickerContext = { target: { issueId: 5 }, transactions: [] };

interface Props {
  isOpen?: boolean;
  context?: TemplatePickerContext;
  copyMode?: boolean;
  actionLabel?: string;
  onClose?: () => void;
  onInsert?: (text: string) => void;
}

function picker(props: Props = {}): ReactElement {
  return (
    <TemplatePickerModal
      isOpen={props.isOpen ?? true}
      context={props.context ?? ISSUE}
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
  const wrap = (node: ReactElement): ReactElement => (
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

async function open(
  templates: SupportIssueTemplateInfo[],
  props: Props = {},
): Promise<{ rerender: (next: ReactElement) => void }> {
  mockListTemplates = jest.fn().mockResolvedValue(templates);
  let view: { rerender: (next: ReactElement) => void } | undefined;
  await act(async () => {
    view = renderInLayout(picker(props));
  });
  return view as { rerender: (next: ReactElement) => void };
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });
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
  beforeEach(() => {
    localStorage.clear();
    fakeApi({}, []);
  });

  it('renders nothing and loads nothing while closed', () => {
    mockListTemplates = jest.fn();
    renderInLayout(picker({ isOpen: false }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockListTemplates).not.toHaveBeenCalled();
    expect(mockResolveTemplate).not.toHaveBeenCalled();
  });

  it('shows the loading list, then the own templates with the first one selected, in a named dialog', async () => {
    let resolve: (items: SupportIssueTemplateInfo[]) => void = () => undefined;
    mockListTemplates = jest.fn(() => new Promise((r) => (resolve = r)));
    renderInLayout(picker());
    expect(dialog()).toHaveClass('bg-white', 'max-w-6xl');
    expect(within(dialog()).getByText('Lade...')).toBeInTheDocument();
    expect(within(dialog()).getByText('Bitte links eine Vorlage auswählen.')).toBeInTheDocument();

    await act(async () => resolve([template(2, 'Beta', true, 'Hallo B'), template(1, 'Alpha', false, 'Hallo A')]));
    await settle();
    // only own templates by default: no section headers, Beta selected
    expect(within(dialog()).queryByText('Meine Vorlagen')).not.toBeInTheDocument();
    expect(within(dialog()).queryByText('Alpha')).not.toBeInTheDocument();
    expect(within(preview()).getByText('Hallo B')).toBeInTheDocument();
    expect(within(dialog()).getByRole('checkbox')).toBeChecked();
  });

  it('asks the API to fill the picked text for the target', async () => {
    await open([template(1, 'Mail', true, 'Hallo $userData.mail')]);
    expect(mockResolveTemplate).toHaveBeenCalledWith('Hallo $userData.mail', { issueId: 5 }, undefined);
  });

  it('fills nothing while the target is still unknown and shows the raw text', async () => {
    await open([template(1, 'Mail', true, 'Hallo $userData.mail')], { context: { transactions: [] } });
    expect(mockResolveTemplate).not.toHaveBeenCalled();
    expect(within(preview()).getByText('Hallo $userData.mail')).toBeInTheDocument();
  });

  it.each([
    [new Error('down'), 'down'],
    ['nope', 'Failed to fill template'],
  ])('names a failed fill (%p)', async (failure, text) => {
    mockResolveTemplate = jest.fn().mockRejectedValue(failure);
    await open([template(1, 'Mail', true, 'Hallo $userData.mail')]);
    await settle();
    expect(screen.getByTestId('error-hint')).toHaveTextContent(text);
  });

  it('shows both sections without the own-only filter and keeps a selection when the list reloads', async () => {
    localStorage.setItem('support.template.onlyOwn', 'false');
    const templates = [template(1, 'Alpha', false, 'Hallo A'), template(2, 'Beta', true, 'Hallo B')];
    const view = await open(templates);
    expect(within(dialog()).getByText('Meine Vorlagen')).toBeInTheDocument();
    expect(within(dialog()).getByText('Andere Vorlagen')).toBeInTheDocument();
    expect(within(preview()).getByText('Hallo A')).toBeInTheDocument();

    fireEvent.click(within(dialog()).getByRole('button', { name: /Beta/ }));
    await settle();
    mockListTemplates = jest.fn().mockResolvedValue(templates);
    await act(async () => view.rerender(picker()));
    expect(mockListTemplates).toHaveBeenCalledTimes(1);
    expect(within(preview()).getByText('Hallo B')).toBeInTheDocument();
  });

  it('re-picks a visible template when the own-only filter hides the selection', async () => {
    localStorage.setItem('support.template.onlyOwn', 'false');
    await open([template(1, 'Alpha', false, 'Hallo A'), template(2, 'Beta', true, 'Hallo B')]);
    fireEvent.click(within(dialog()).getByRole('checkbox'));
    await settle();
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
    ['EN', 'English'],
    ['en', 'English'],
    ['DE', 'Deutsch'],
    [undefined, 'Deutsch'],
  ])('starts in the customer language %p and marks it', async (languageSymbol, language) => {
    await open([template(1, 'Gruss', true, 'Hallo', 'Hello')], { context: { ...ISSUE, languageSymbol } });
    await settle();
    const marked = within(dialog()).getByTitle('Sprache des Kunden');
    expect(marked).toHaveTextContent(language);
    expect(marked).toHaveClass('bg-dfxBlue-800');
    expect(preview()).toHaveTextContent(`Vorschau (${language}):`);
  });

  it('falls back to German where the English text is missing and says so', async () => {
    await open([template(1, 'Nur DE', true, 'Nur Deutsch'), template(2, 'Leer', true, '', 'Only English')], {
      context: { ...ISSUE, languageSymbol: 'EN' },
    });
    await settle();
    expect(within(dialog()).getAllByText('(kein EN)')).toHaveLength(1);
    expect(preview()).toHaveTextContent('Variante in English fehlt – Deutsch wird verwendet.');
    expect(within(preview()).getByText('Nur Deutsch')).toBeInTheDocument();

    fireEvent.click(within(dialog()).getByRole('button', { name: /^Deutsch/ }));
    fireEvent.click(within(dialog()).getByRole('button', { name: /Leer/ }));
    await settle();
    expect(preview()).not.toHaveTextContent('fehlt');
    expect(within(dialog()).getAllByText('(kein DE)')).toHaveLength(1);
  });

  it('inserts a plain template, names the values the API cannot fill and closes', async () => {
    const onInsert = jest.fn();
    const onClose = jest.fn();
    await open([template(1, 'Mail', true, 'Hallo $userData.mail')], { onInsert, onClose });
    await settle();
    expect(preview()).toHaveTextContent('Es fehlen Werte für:$userData.mail');
    expect(preview()).not.toHaveTextContent('Auswahl-Dialog');

    fireEvent.click(action('Einfügen'));
    expect(onInsert).toHaveBeenCalledWith('Hallo $userData.mail');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('marks a transaction placeholder for the choice when inserting, with its own action label', async () => {
    fakeApi({}, TXS);
    const onInsert = jest.fn();
    await open([template(1, 'Tx', true, 'Tx $transaction.id')], { context: { ...ISSUE, transactions: TXS }, onInsert });
    await settle();
    expect(preview()).toHaveTextContent('Tx [Auswahl beim Einfügen]');
    expect(preview()).toHaveTextContent('beim Einfügen wird ein Auswahl-Dialog geöffnet');
    fireEvent.click(action('Ausfüllen'));
    expect(onInsert).toHaveBeenCalledWith('Tx $transaction.id');
  });

  it('uses a given action label', async () => {
    await open([template(1, 'Plain', true, 'Hallo')], { actionLabel: 'Übernehmen' });
    expect(action('Übernehmen')).toBeEnabled();
  });

  it('copies the text the API filled in copyMode', async () => {
    fakeApi({ mail: 'x@example.com' }, []);
    const onInsert = jest.fn();
    await open([template(1, 'Plain', true, 'Hallo $userData.mail')], {
      copyMode: true,
      context: { target: { userDataId: 7 }, transactions: [] },
      onInsert,
    });
    await settle();
    expect(mockResolveTemplate).toHaveBeenCalledWith('Hallo $userData.mail', { userDataId: 7 }, undefined);
    expect(within(preview()).getByText('Hallo x@example.com')).toBeInTheDocument();
    fireEvent.click(action('Kopieren'));
    expect(onInsert).toHaveBeenCalledWith('Hallo x@example.com');
  });

  it('keeps the copy action disabled until the API has filled the text', async () => {
    mockResolveTemplate = jest.fn(() => new Promise(() => undefined));
    await open([template(1, 'Plain', true, 'Hallo')], { copyMode: true });
    expect(action('Kopieren')).toBeDisabled();
  });

  it('lets the clerk choose the transaction in copyMode, then copies the text the API filled with it', async () => {
    fakeApi({}, TXS);
    const onInsert = jest.fn();
    await open([template(1, 'Tx', true, 'Tx $transaction.id')], {
      copyMode: true,
      context: { ...ISSUE, transactions: TXS },
      onInsert,
    });
    await settle();
    expect(preview()).toHaveTextContent('beim Ausfüllen wird ein Auswahl-Dialog geöffnet');

    fireEvent.click(action('Ausfüllen'));
    const choice = screen.getByRole('dialog', { name: 'Transaktion auswählen' });
    fireEvent.click(within(choice).getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByRole('dialog', { name: 'Transaktion auswählen' })).not.toBeInTheDocument();

    fireEvent.click(action('Ausfüllen'));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Transaktion auswählen' })).getAllByRole('row')[2]);
    await settle();
    expect(mockResolveTemplate).toHaveBeenLastCalledWith('Tx $transaction.id', { issueId: 5 }, 2);
    expect(within(preview()).getByText('Tx 2')).toBeInTheDocument();
    fireEvent.click(action('Kopieren'));
    expect(onInsert).toHaveBeenCalledWith('Tx 2');
  });

  it('closes only the transaction choice with Escape and keeps the picker with its state', async () => {
    fakeApi({}, TXS);
    const onClose = jest.fn();
    await open([template(1, 'Tx', true, 'Tx $transaction.id'), template(2, 'Other', true, 'Other text')], {
      copyMode: true,
      context: { ...ISSUE, transactions: TXS },
      onClose,
    });
    await settle();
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

  it('says which placeholder the chosen transaction cannot fill and checks the edited text with the API', async () => {
    fakeApi({}, TXS);
    const onInsert = jest.fn();
    await open([template(1, 'Uid', true, 'Uid $transaction.uid')], {
      copyMode: true,
      context: { ...ISSUE, transactions: TXS },
      onInsert,
    });
    await settle();
    fireEvent.click(action('Ausfüllen'));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Transaktion auswählen' })).getAllByRole('row')[2]);
    await settle();
    expect(preview()).toHaveTextContent('Die gewählte Transaktion enthält keinen Wert für folgende Platzhalter:');
    expect(action('Kopieren')).toBeDisabled();

    fireEvent.change(within(preview()).getByRole('textbox'), { target: { value: 'Uid $transaction.uid ' } });
    await waitFor(() => expect(preview()).toHaveTextContent('Noch 1 Platzhalter offen:'));
    fireEvent.change(within(preview()).getByRole('textbox'), { target: { value: 'Uid T-2' } });
    await waitFor(() => expect(mockCheckPlaceholders).toHaveBeenLastCalledWith('Uid T-2'));
    await waitFor(() => expect(action('Kopieren')).toBeEnabled());
    expect(preview()).not.toHaveTextContent('Platzhalter');
    fireEvent.click(action('Kopieren'));
    expect(onInsert).toHaveBeenCalledWith('Uid T-2');
  });

  it.each([
    [new Error('down'), 'down'],
    ['nope', 'Placeholder check failed'],
  ])('names a failed check of the edited text (%p), checks again on request and copies after success', async (failure, text) => {
    fakeApi({}, TXS);
    const onInsert = jest.fn();
    mockCheckPlaceholders = jest
      .fn()
      .mockRejectedValueOnce(failure)
      .mockImplementation(async (value: string) => placeholders(value));
    await open([template(1, 'Uid', true, 'Uid $transaction.uid')], {
      copyMode: true,
      context: { ...ISSUE, transactions: TXS },
      onInsert,
    });
    await settle();
    fireEvent.click(action('Ausfüllen'));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Transaktion auswählen' })).getAllByRole('row')[2]);
    await settle();
    fireEvent.change(within(preview()).getByRole('textbox'), { target: { value: 'Uid T-2' } });

    // the failure is shown and the action button offers to check again
    await waitFor(() => expect(screen.getByTestId('error-hint')).toHaveTextContent(text));
    expect(action('Erneut prüfen')).toBeEnabled();
    expect(onInsert).not.toHaveBeenCalled();

    fireEvent.click(action('Erneut prüfen'));
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    await waitFor(() => expect(mockCheckPlaceholders).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(action('Kopieren')).toBeEnabled());
    fireEvent.click(action('Kopieren'));
    expect(onInsert).toHaveBeenCalledWith('Uid T-2');
  });

  it('drops a failed check that arrives after the text changed', async () => {
    fakeApi({}, TXS);
    let fail: (e: unknown) => void = () => undefined;
    mockCheckPlaceholders = jest
      .fn()
      .mockReturnValueOnce(new Promise((_r, reject) => (fail = reject)))
      .mockImplementation(async (value: string) => placeholders(value));
    await open([template(1, 'Uid', true, 'Uid $transaction.uid')], {
      copyMode: true,
      context: { ...ISSUE, transactions: TXS },
    });
    await settle();
    fireEvent.click(action('Ausfüllen'));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Transaktion auswählen' })).getAllByRole('row')[2]);
    await settle();
    fireEvent.change(within(preview()).getByRole('textbox'), { target: { value: 'Uid T' } });
    await waitFor(() => expect(mockCheckPlaceholders).toHaveBeenCalledTimes(1));
    fireEvent.change(within(preview()).getByRole('textbox'), { target: { value: 'Uid T-2' } });
    await act(async () => fail(new Error('late')));

    expect(screen.queryByText('late')).not.toBeInTheDocument();
    await waitFor(() => expect(action('Kopieren')).toBeEnabled());
  });

  it('edits open placeholders in copyMode without transactions', async () => {
    await open([template(1, 'Mail', true, 'Hallo $userData.mail zu $transaction.id')], { copyMode: true });
    await settle();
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
