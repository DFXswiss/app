import { act, fireEvent, render, screen } from '@testing-library/react';
import { TokenPickerPanel } from '../components/support-templates/token-picker-panel';
import { groupLabel, tokenLabel } from '../components/support-templates/template-token-labels';
import { TemplateCatalogueGroup } from '../hooks/support-templates.hook';

let mockGetTemplateTokens: jest.Mock;

jest.mock('../hooks/support-templates.hook', () => ({
  useTemplates: () => ({ getTemplateTokens: mockGetTemplateTokens }),
}));

// The catalogue as the API answers it (GET support/template/tokens), shortened.
const CATALOGUE: TemplateCatalogueGroup[] = [
  { source: 'userData', tokens: [{ key: 'userData.mail', baseKey: 'userData.mail', needsSelection: false }] },
  { source: 'transaction', tokens: [{ key: 'transaction.id', baseKey: 'transaction.id', needsSelection: true }] },
  {
    source: 'transaction',
    selector: 'last',
    tokens: [{ key: 'transaction:last.id', baseKey: 'transaction.id', selector: 'last', needsSelection: false }],
  },
  { source: 'issue', tokens: [{ key: 'issue.newField', baseKey: 'issue.newField', needsSelection: false }] },
];

describe('TokenPickerPanel', () => {
  it('shows the tokens the API offers, grouped and labelled, and inserts the chosen key', async () => {
    mockGetTemplateTokens = jest.fn().mockResolvedValue(CATALOGUE);
    const onInsert = jest.fn();
    await act(async () => {
      render(<TokenPickerPanel onInsert={onInsert} />);
    });

    expect(screen.getByText('User Data')).toBeInTheDocument();
    expect(screen.getByText('Transaction')).toBeInTheDocument();
    expect(screen.getByText('Issue')).toBeInTheDocument();
    expect(screen.getByText('Auswahl beim Einfügen')).toBeInTheDocument();
    expect(screen.getByText('Letzte Transaktion (:last)')).toBeInTheDocument();

    expect(screen.getByTitle('Email')).toHaveTextContent('$userData.mail');
    expect(screen.getByTitle('Transaction ID (Liste – Auswahl beim Einfügen)')).toHaveTextContent('[ ]');
    expect(screen.getByTitle('Transaction ID (letzte)')).toHaveTextContent('$transaction:last.id');
    // a token the app has no label for shows its key
    expect(screen.getByTitle('issue.newField')).toBeInTheDocument();

    fireEvent.click(screen.getByTitle('Transaction ID (letzte)'));
    expect(onInsert).toHaveBeenCalledWith('transaction:last.id');
  });

  it('shows the loading state until the API answers', () => {
    mockGetTemplateTokens = jest.fn(() => new Promise(() => undefined));
    render(<TokenPickerPanel onInsert={jest.fn()} />);
    expect(screen.getByText('Lade...')).toBeInTheDocument();
  });

  it.each([
    [new Error('down'), 'down'],
    ['nope', 'Failed to load placeholders'],
  ])('names a failed load (%p)', async (failure, text) => {
    mockGetTemplateTokens = jest.fn().mockRejectedValue(failure);
    await act(async () => {
      render(<TokenPickerPanel onInsert={jest.fn()} />);
    });
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByText('Lade...')).not.toBeInTheDocument();
  });

  it('drops an answer that arrives after the panel closed', async () => {
    let finish: (groups: TemplateCatalogueGroup[]) => void = () => undefined;
    let fail: (e: unknown) => void = () => undefined;
    mockGetTemplateTokens = jest
      .fn()
      .mockReturnValueOnce(new Promise((r) => (finish = r)))
      .mockReturnValueOnce(new Promise((_r, reject) => (fail = reject)));

    const first = render(<TokenPickerPanel onInsert={jest.fn()} />);
    first.unmount();
    const second = render(<TokenPickerPanel onInsert={jest.fn()} />);
    second.unmount();
    await act(async () => {
      finish(CATALOGUE);
      fail(new Error('late'));
    });
    expect(screen.queryByText('User Data')).not.toBeInTheDocument();
    expect(screen.queryByText('late')).not.toBeInTheDocument();
  });
});

describe('template token labels', () => {
  it('labels a token with its selector and a group by how the transaction is chosen', () => {
    expect(tokenLabel({ baseKey: 'transaction.uid', selector: 'first' })).toBe('Transaction UID (erste)');
    expect(tokenLabel({ baseKey: 'transaction.uid', selector: 'issue' })).toBe('Transaction UID (aus Issue)');
    expect(groupLabel({ source: 'transaction', selector: 'first', tokens: [] })).toBe('Erste Transaktion (:first)');
    expect(groupLabel({ source: 'transaction', selector: 'issue', tokens: [] })).toBe('Aus diesem Issue (:issue)');
    expect(groupLabel({ source: 'userData', tokens: [] })).toBeUndefined();
  });
});
