const mockExportRecovery = jest.fn();

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
}));

jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev-app.dfx.swiss', stg: 'stg-app.dfx.swiss', loc: 'localhost' },
}));

jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({ exportRecovery: () => mockExportRecovery() }),
}));

import { act, fireEvent, render, screen } from '@testing-library/react';
import PasskeyEmergencyWords, {
  EMERGENCY_ADDRESS_CHECKED,
  EMERGENCY_ADDRESS_COMPARE,
  EMERGENCY_ADDRESS_HEADING,
  EMERGENCY_DISMISSED,
  EMERGENCY_FAILED,
  EMERGENCY_SEED_MISMATCH,
  EMERGENCY_SERVICE_DOWN,
  EMERGENCY_TEXTS,
  EMERGENCY_WORDS_LINK,
  passkeyServiceUnreachable,
} from '../components/home/wallet/passkey-emergency-words';
import de from '../translations/languages/de.json';
import fr from '../translations/languages/fr.json';
import italian from '../translations/languages/it.json';

const WORDS = 'abandon ability able about above absent absorb abstract absurd abuse access accident'.split(' ');
const ADDRESS = 'bc1qexampleaddress0000000000000000000000';
const PRF_UNSUPPORTED = 'This passkey cannot hold a wallet on this device.';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function openAndConfirm(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: EMERGENCY_WORDS_LINK }));
  for (const box of screen.getAllByRole('checkbox')) fireEvent.click(box);
}

async function reveal(): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Show recovery phrase' }));
  });
}

describe('PasskeyEmergencyWords', () => {
  beforeEach(() => jest.clearAllMocks());

  it('offers a calm link without a status when the service answered', () => {
    render(<PasskeyEmergencyWords highlighted={false} />);

    const link = screen.getByRole('button', { name: EMERGENCY_WORDS_LINK });
    expect(link).toHaveClass('underline');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockExportRecovery).not.toHaveBeenCalled();
  });

  it('highlights the link and says the Bitcoin is safe when wallet-api is unreachable', () => {
    render(<PasskeyEmergencyWords highlighted />);

    expect(screen.getByRole('status')).toHaveTextContent(EMERGENCY_SERVICE_DOWN);
    expect(screen.getByRole('button', { name: EMERGENCY_WORDS_LINK })).not.toHaveClass('underline');
  });

  it('asks for the passkey only after all six confirmations and shows the words with the address to compare', async () => {
    mockExportRecovery.mockResolvedValue({ words: WORDS, firstAddress: ADDRESS, seedChecked: false });
    render(<PasskeyEmergencyWords highlighted={false} />);

    fireEvent.click(screen.getByRole('button', { name: EMERGENCY_WORDS_LINK }));
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(6);
    const show = screen.getByRole('button', { name: 'Show recovery phrase' });
    for (const box of boxes.slice(0, 5)) fireEvent.click(box);
    expect(show).toBeDisabled();
    fireEvent.click(boxes[5]);
    expect(show).toBeEnabled();
    expect(mockExportRecovery).not.toHaveBeenCalled();

    await reveal();

    expect(mockExportRecovery).toHaveBeenCalledTimes(1);
    const list = screen.getByTestId('passkey-recovery-words');
    expect(list.querySelectorAll('li')).toHaveLength(12);
    expect(list).toHaveTextContent('abandon');
    const address = screen.getByTestId('passkey-emergency-address');
    expect(address).toHaveTextContent(EMERGENCY_ADDRESS_HEADING);
    expect(address).toHaveTextContent(ADDRESS);
    expect(address).toHaveTextContent(EMERGENCY_ADDRESS_COMPARE);

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByTestId('passkey-recovery-words')).not.toBeInTheDocument();

    // Opened again, the sheet starts from the confirmations; the words of the last export are gone.
    fireEvent.click(screen.getByRole('button', { name: EMERGENCY_WORDS_LINK }));
    expect(screen.queryByTestId('passkey-recovery-words')).not.toBeInTheDocument();
    expect(screen.getAllByRole('checkbox').every((box) => !(box as HTMLInputElement).checked)).toBe(true);
  });

  it('says that the address belongs to the wallet last opened when the SDK confirmed the seed', async () => {
    mockExportRecovery.mockResolvedValue({ words: WORDS, firstAddress: ADDRESS, seedChecked: true });
    render(<PasskeyEmergencyWords highlighted />);
    await openAndConfirm();
    await reveal();

    const address = screen.getByTestId('passkey-emergency-address');
    expect(address).toHaveTextContent(EMERGENCY_ADDRESS_CHECKED);
    expect(address).not.toHaveTextContent(EMERGENCY_ADDRESS_COMPARE);
  });

  it.each([
    ['a closed passkey prompt', Object.assign(new Error('closed'), { name: 'NotAllowedError' }), EMERGENCY_DISMISSED],
    ['a passkey without PRF', Object.assign(new Error('no prf'), { code: 'prf-unavailable' }), PRF_UNSUPPORTED],
    ['another seed', Object.assign(new Error('mismatch'), { code: 'seed-mismatch' }), EMERGENCY_SEED_MISMATCH],
    ['any other failure', new Error('boom'), EMERGENCY_FAILED],
    ['a failure without an object', 'boom', EMERGENCY_FAILED],
  ])('shows no words after %s and lets the user try again', async (_case, error, message) => {
    mockExportRecovery.mockRejectedValueOnce(error);
    render(<PasskeyEmergencyWords highlighted={false} />);
    await openAndConfirm();
    await reveal();

    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(screen.getByRole('alert')).toHaveClass('scroll-mt-[68px]');
    expect(screen.queryByTestId('passkey-recovery-words')).not.toBeInTheDocument();
    expect(screen.queryByText('boom')).not.toBeInTheDocument();

    mockExportRecovery.mockResolvedValueOnce({ words: WORDS, firstAddress: ADDRESS, seedChecked: false });
    await reveal();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-recovery-words')).toBeInTheDocument();
  });

  it('scrolls a message that arrives after the reveal into view', async () => {
    const scrollIntoView = jest.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      mockExportRecovery.mockRejectedValueOnce(new Error('boom'));
      render(<PasskeyEmergencyWords highlighted={false} />);
      await openAndConfirm();
      await reveal();

      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
      expect(scrollIntoView.mock.instances[0]).toBe(screen.getByRole('alert'));
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it('keeps the sheet busy while the passkey prompt is open', async () => {
    const pending = deferred<unknown>();
    mockExportRecovery.mockReturnValueOnce(pending.promise);
    render(<PasskeyEmergencyWords highlighted={false} />);
    await openAndConfirm();
    await reveal();

    expect(screen.getByRole('button', { name: 'Show recovery phrase' })).toBeDisabled();
    await act(async () => pending.resolve({ words: WORDS, firstAddress: ADDRESS, seedChecked: false }));
    expect(screen.getByRole('button', { name: 'Done' })).toBeEnabled();
  });

  it('drops an answer that arrives after the sheet was closed', async () => {
    const late = deferred<unknown>();
    mockExportRecovery.mockReturnValueOnce(late.promise);
    render(<PasskeyEmergencyWords highlighted={false} />);
    await openAndConfirm();
    await reveal();

    fireEvent.keyDown(document, { key: 'Escape' });
    await act(async () => late.resolve({ words: WORDS, firstAddress: ADDRESS, seedChecked: false }));

    fireEvent.click(screen.getByRole('button', { name: EMERGENCY_WORDS_LINK }));
    expect(screen.queryByTestId('passkey-recovery-words')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show recovery phrase' })).toBeDisabled();
  });

  it('drops a failure that arrives after the sheet was closed', async () => {
    const late = deferred<unknown>();
    mockExportRecovery.mockReturnValueOnce(late.promise);
    render(<PasskeyEmergencyWords highlighted={false} />);
    await openAndConfirm();
    await reveal();

    // Cancel is disabled while the passkey prompt runs; Escape still closes the sheet.
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    fireEvent.keyDown(document, { key: 'Escape' });
    await act(async () => late.reject(new Error('boom')));

    fireEvent.click(screen.getByRole('button', { name: EMERGENCY_WORDS_LINK }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('ignores an answer that arrives after the screen is gone', async () => {
    const late = deferred<unknown>();
    mockExportRecovery.mockReturnValueOnce(late.promise);
    const view = render(<PasskeyEmergencyWords highlighted={false} />);
    await openAndConfirm();
    await reveal();

    view.unmount();
    await act(async () => late.resolve({ words: WORDS, firstAddress: ADDRESS, seedChecked: false }));
    expect(screen.queryByTestId('passkey-recovery-words')).not.toBeInTheDocument();
  });
});

describe('passkeyServiceUnreachable', () => {
  it.each([0, 408, 502, 503, 504])('treats status %i as no answer from wallet-api', (statusCode) => {
    expect(passkeyServiceUnreachable({ statusCode, message: 'Network error: Failed to fetch' })).toBe(true);
  });

  it.each([400, 401, 404, 409, 500])('treats status %i as an answer', (statusCode) => {
    expect(passkeyServiceUnreachable({ statusCode })).toBe(false);
  });

  it('finds the status in a wrapped error, up to three levels deep', () => {
    expect(passkeyServiceUnreachable({ cause: { statusCode: 0 } })).toBe(true);
    expect(passkeyServiceUnreachable({ error: { cause: { error: { statusCode: 503 } } } })).toBe(true);
    expect(passkeyServiceUnreachable({ cause: { cause: { cause: { cause: { statusCode: 0 } } } } })).toBe(false);
  });

  it('stops at a self-referencing error', () => {
    const loop: Record<string, unknown> = { statusCode: 401 };
    loop.cause = loop;
    expect(passkeyServiceUnreachable(loop)).toBe(false);
  });

  it.each([undefined, null, 'Network error', 0, new Error('Failed to fetch'), { statusCode: '0' }])(
    'does not guess from %p',
    (value) => {
      expect(passkeyServiceUnreachable(value)).toBe(false);
    },
  );
});

describe('emergency words translations', () => {
  it.each([
    ['de', de],
    ['fr', fr],
    ['it', italian],
  ] as const)('translates every emergency text in %s', (_language, catalog) => {
    const home = catalog['screens/home'] as Record<string, string>;
    for (const key of EMERGENCY_TEXTS) {
      expect(typeof home[key]).toBe('string');
      expect(home[key].trim()).not.toBe('');
      expect(home[key]).not.toBe(key);
    }
  });
});
