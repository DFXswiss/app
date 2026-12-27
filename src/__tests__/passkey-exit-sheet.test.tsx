jest.mock('@dfx.swiss/wallet', () => ({}));
// QrBasic is the app's QR component (react-qr-code); the stand-in shows which value it encodes.
jest.mock('../components/payment/qr-code', () => ({
  QrBasic: ({ data }: { data: string }) => <div data-testid="qr-code">{data}</div>,
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string, values?: Record<string, string>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => values?.[key] ?? match),
  }),
}));

import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ExitDetails } from '../components/home/wallet/passkey-exit';
import PasskeyExitSheet from '../components/home/wallet/passkey-exit-sheet';

const details: ExitDetails = {
  path: "m/84'/0'/0'",
  fingerprint: '73c5da0a',
  xpub: 'xpubACCOUNT',
  zpub: 'zpubACCOUNT',
  firstAddress: 'bc1qfirstaddress',
  multipath: 'wpkh([73c5da0a/84h/0h/0h]xpubACCOUNT/<0;1>/*)#qf45pmyh',
  receive: 'wpkh([73c5da0a/84h/0h/0h]xpubACCOUNT/0/*)#afwvtk2s',
  change: 'wpkh([73c5da0a/84h/0h/0h]xpubACCOUNT/1/*)#vatdkr6g',
};

const GUIDE = 'https://docs.dfx.swiss/en/wallet-exit.html';
// As rendered: the sheet passes <0;1> as the value of {{multipath}}.
const WATCH_HINT =
  'If an app does not accept <0;1>, use the two single descriptors. Electrum and BlueWallet need the SegWit account public key; with the plain account public key they show other addresses.';

function renderSheet(patch: Partial<Parameters<typeof PasskeyExitSheet>[0]> = {}) {
  const props = { details, showEvm: false, guideUrl: GUIDE, onCopy: jest.fn(), onClose: jest.fn(), ...patch };
  render(<PasskeyExitSheet {...props} />);
  return props;
}

function qr(): HTMLElement {
  return screen.getByTestId('passkey-exit-qr');
}

describe('PasskeyExitSheet', () => {
  it('names the standard wallets, links the guide and warns about the words', () => {
    renderSheet();
    const dialog = screen.getByRole('dialog', { name: 'Open your wallet outside DFX' });
    expect(dialog).toHaveTextContent('Sparrow, BlueWallet, Electrum or Blockstream App');
    const guide = within(dialog).getByRole('link', { name: 'Read the step-by-step guide' });
    expect(guide).toHaveAttribute('href', GUIDE);
    expect(guide).toHaveAttribute('target', '_blank');
    expect(guide).toHaveAttribute('rel', 'noopener noreferrer');
    expect(within(dialog).getByRole('note')).toHaveTextContent(
      'Never type your 12 words into a website. DFX will never ask for them.',
    );
    // Nothing on this sheet asks for a step: it only informs and offers copy and QR.
    expect(within(dialog).queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('lists type, path, passphrase and the first receive address for the restore', () => {
    renderSheet();
    const restore = screen.getByTestId('passkey-exit-restore');
    expect(
      within(restore)
        .getAllByRole('term')
        .map((term) => term.textContent),
    ).toEqual(['Wallet type', 'Derivation path', 'Passphrase', 'First receive address']);
    expect(restore).toHaveTextContent('Native SegWit (BIP84)');
    expect(restore).toHaveTextContent("m/84'/0'/0'");
    expect(restore).toHaveTextContent('None');
    expect(screen.getByTestId('passkey-exit-address')).toHaveTextContent('bc1qfirstaddress');
    // Other wallets show the next unused address on their receive screen; the check is against their address list.
    expect(restore).toHaveTextContent(
      "The first address in the other wallet's address list must be the same as this one. Its receive screen may show a later address.",
    );
    expect(restore).not.toHaveTextContent('MetaMask');
  });

  it('adds the MetaMask path while the EVM family is enabled', () => {
    renderSheet({ showEvm: true });
    const restore = screen.getByTestId('passkey-exit-restore');
    expect(within(restore).getByText('Ethereum & EVM (MetaMask)')).toBeInTheDocument();
    expect(restore).toHaveTextContent("m/44'/60'/0'/0/i");
  });

  it('shows the watch-only data and copies each value', () => {
    const props = renderSheet();
    const watch = screen.getByTestId('passkey-exit-watch');
    expect(watch).toHaveTextContent('73c5da0a');
    expect(screen.getByTestId('passkey-exit-multipath')).toHaveTextContent(details.multipath);
    expect(screen.getByTestId('passkey-exit-receive')).toHaveTextContent(details.receive);
    expect(screen.getByTestId('passkey-exit-change')).toHaveTextContent(details.change);
    expect(screen.getByTestId('passkey-exit-xpub')).toHaveTextContent(details.xpub);
    expect(screen.getByTestId('passkey-exit-zpub')).toHaveTextContent(details.zpub);
    expect(screen.getByText('With this, another app sees your balance but cannot spend anything.')).toBeInTheDocument();
    // Electrum and BlueWallet read a plain xpub as a legacy account: the hint sends them to the SegWit key.
    expect(screen.getByTestId('passkey-exit-watch-hint')).toHaveTextContent(WATCH_HINT);
    expect(
      within(watch)
        .getAllByRole('term')
        .map((term) => term.textContent),
    ).toEqual([
      'Master fingerprint',
      'Descriptor',
      'Descriptor, receive addresses only',
      'Descriptor, change addresses only',
      'SegWit account public key (Electrum, BlueWallet)',
      'Account public key',
    ]);

    const copies: [string, string][] = [
      ['Copy: First receive address', details.firstAddress],
      ['Copy: Descriptor', details.multipath],
      ['Copy: Descriptor, receive addresses only', details.receive],
      ['Copy: Descriptor, change addresses only', details.change],
      ['Copy: SegWit account public key (Electrum, BlueWallet)', details.zpub],
      ['Copy: Account public key', details.xpub],
    ];
    for (const [name, value] of copies) {
      fireEvent.click(screen.getByRole('button', { name }));
      expect(props.onCopy).toHaveBeenLastCalledWith(value);
    }
    expect(props.onCopy).toHaveBeenCalledTimes(copies.length);
  });

  it('shows the descriptor as QR code and switches the QR to the chosen value', () => {
    renderSheet();
    expect(qr()).toHaveAttribute('data-value', details.multipath);
    expect(within(qr()).getByTestId('qr-code')).toHaveTextContent(details.multipath);
    expect(screen.getByText('QR code: Descriptor')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show QR code: Descriptor' })).toHaveAttribute('aria-pressed', 'true');

    const switches: [string, string][] = [
      ['Descriptor, receive addresses only', details.receive],
      ['Descriptor, change addresses only', details.change],
      ['SegWit account public key (Electrum, BlueWallet)', details.zpub],
      ['Account public key', details.xpub],
      ['Descriptor', details.multipath],
    ];
    for (const [label, value] of switches) {
      fireEvent.click(screen.getByRole('button', { name: `Show QR code: ${label}` }));
      expect(qr()).toHaveAttribute('data-value', value);
      expect(within(qr()).getByTestId('qr-code')).toHaveTextContent(value);
      expect(screen.getByText(`QR code: ${label}`)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: `Show QR code: ${label}` })).toHaveAttribute('aria-pressed', 'true');
    }
    expect(screen.getByRole('button', { name: 'Show QR code: Account public key' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('scrolls the QR code into view after a choice where the browser can scroll', () => {
    const original = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
    const scrollIntoView = jest.fn();
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView });
    try {
      renderSheet();
      fireEvent.click(screen.getByRole('button', { name: 'Show QR code: Account public key' }));
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
      expect(scrollIntoView.mock.instances[0]).toBe(qr().closest('figure'));
    } finally {
      if (original) Object.defineProperty(Element.prototype, 'scrollIntoView', original);
      else Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    }
  });

  // One way back, at the top left, and no Close at the bottom (CONTRIBUTING.md, "Navigation: the way back").
  it('closes from the X at the top left, its only Close', () => {
    const props = renderSheet();
    const close = screen.getByRole('button', { name: 'Close' });
    expect(close.closest('.sticky')).not.toBeNull();
    fireEvent.click(close);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });
});
