// The pages of the glass design that have a layout of their own: the recovery words, opening the wallet in another app,
// blocking the passkey, and the parts they are made of.
jest.mock('@dfx.swiss/wallet', () => ({
  RECOVERY_CHALLENGE_SIZE: 3,
  pickRecoveryChallenge: () => [1, 2, 3],
  recoveryWordOptions: (words: string[]) => words,
  checkRecoveryWord: (words: string[], position: number, answer: string) => words[position - 1] === answer,
}));
jest.mock('../components/payment/qr-code', () => ({
  QrBasic: ({ data }: { data: string }) => <div data-testid="qr-code">{data}</div>,
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string, values?: Record<string, string>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => values?.[key] ?? match),
  }),
}));

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { createRef, type JSX } from 'react';
import type { ExitDetails } from '../components/home/wallet/passkey-exit';
import PasskeyExitSheet, { WATCH_ITEMS, WATCH_LABELS } from '../components/home/wallet/passkey-exit-sheet';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import { CopyIconButton, GlassDisclosure, GlassRow } from '../components/home/wallet/passkey-glass/page-parts';
import PasskeyRevokeSheet from '../components/home/wallet/passkey-revoke-sheet';
import { SheetPageContext } from '../components/home/wallet/passkey-sheet';
import PasskeyWalletPage from '../components/home/wallet/passkey-wallet-page';
import TxReviewPage from '../components/home/wallet/passkey-tx-review';
import { WORDS_POINTS } from '../components/home/wallet/passkey-words-page';
import PasskeyWordsSheet from '../components/home/wallet/passkey-words-sheet';

const leave = jest.fn();
const onPage = (content: JSX.Element) => (
  <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
    <PasskeyWalletPage title="Page" onBack={leave}>
      <SheetPageContext.Provider value>{content}</SheetPageContext.Provider>
    </PasskeyWalletPage>
  </GlassDesignContext.Provider>
);
beforeEach(() => leave.mockReset());
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const follows = (first: HTMLElement, second: HTMLElement) =>
  expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

describe('the recovery words on their page', () => {
  const WORDS = ['alpha', 'bravo', 'charlie'];
  function renderWords(patch: Partial<Parameters<typeof PasskeyWordsSheet>[0]> = {}) {
    const props = {
      busy: false,
      revealed: false,
      askPassword: false,
      onReveal: jest.fn(),
      onDone: jest.fn(),
      onClose: jest.fn(),
      ...patch,
    } as Parameters<typeof PasskeyWordsSheet>[0];
    const view = render(onPage(<PasskeyWordsSheet {...props} />));
    const again = (more: object) => view.rerender(onPage(<PasskeyWordsSheet {...props} {...more} />));
    return { props, again };
  }

  it('unfolds the explanation of a point without ticking it, and asks for all five', () => {
    const { props } = renderWords();
    const points = within(screen.getByTestId('passkey-recovery-warnings')).getAllByRole('listitem');
    expect(points).toHaveLength(5);
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    points.forEach((point, index) => {
      const arrow = within(point).getByRole('button', { name: 'More about this' });
      const detail = within(point).getByText(WORDS_POINTS[index].detail);
      expect(arrow).toHaveAccessibleDescription(WORDS_POINTS[index].label);
      expect(detail).not.toBeVisible();
      fireEvent.click(arrow);
      expect(arrow).toHaveAttribute('aria-expanded', 'true');
      expect(detail).toBeVisible();
      expect(within(point).getByRole('checkbox')).not.toBeChecked();
      fireEvent.click(arrow);
      expect(detail).not.toBeVisible();
    });
    for (const label of WORDS_POINTS.map((point) => point.label)) {
      expect(screen.getByRole('button', { name: 'Show words' })).toBeDisabled();
      fireEvent.click(screen.getByRole('checkbox', { name: label }));
    }
    press('Show words');
    expect(props.onReveal).toHaveBeenCalledTimes(1);
  });

  it('asks for the font of the words when it opens, not when they appear, and goes on without it', async () => {
    const load = jest.fn().mockRejectedValue(new Error('offline'));
    Object.defineProperty(document, 'fonts', { configurable: true, value: { load } });
    try {
      const { again } = renderWords();
      expect(load.mock.calls).toEqual([["16px 'Source Code Pro'"]]);
      expect(screen.getByRole('button', { name: 'Show words' })).toBeDisabled();
      screen.getAllByRole('checkbox').forEach((box) => fireEvent.click(box));
      press('Show words');
      again({ words: WORDS });
      await act(async () => undefined);
      press('Tap to show');
      expect(screen.getByTestId('passkey-recovery-words')).toBeVisible();
      expect(load).toHaveBeenCalledTimes(1);
      load.mockClear();
      // The sheet of the old design is not on a page and asks for nothing.
      render(<PasskeyWordsSheet busy={false} onReveal={jest.fn()} onDone={jest.fn()} onClose={jest.fn()} />);
      expect(load).not.toHaveBeenCalled();
    } finally {
      delete (document as { fonts?: unknown }).fonts;
    }
  });

  const confirmAll = () => screen.getAllByRole('checkbox').forEach((box) => fireEvent.click(box));

  it('keeps the words out of the page until they are uncovered', () => {
    const { props, again } = renderWords();
    confirmAll();
    press('Show words');
    again({ words: WORDS });
    // The word check names words too: it opens only once they are uncovered.
    expect(screen.getByRole('button', { name: 'Check my words' })).toBeDisabled();
    press('Check my words');
    for (const word of WORDS) expect(document.body).not.toHaveTextContent(word);
    press('Tap to show');
    expect(screen.getByRole('button', { name: 'Check my words' })).toBeEnabled();
    const list = screen.getByTestId('passkey-recovery-words');
    expect(list).toHaveFocus();
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['1 alpha', '2 bravo', '3 charlie']);
    follows(screen.getByRole('button', { name: 'Check my words' }), screen.getByRole('button', { name: 'Done' }));

    press('Check my words');
    expect(screen.queryByTestId('passkey-recovery-words')).not.toBeInTheDocument();
    follows(screen.getByRole('button', { name: 'Done' }), screen.getByRole('button', { name: 'Show the words again' }));
    press('Show the words again');
    expect(screen.getByTestId('passkey-recovery-words')).toBeInTheDocument();
    press('Check my words');
    press('Back');
    expect(screen.getByTestId('passkey-recovery-words')).toBeInTheDocument();
    expect(leave).not.toHaveBeenCalled();
    press('Done');
    expect(props.onDone).toHaveBeenCalledTimes(1);
  });

  it('names the password that comes first', () => {
    renderWords({ askPassword: true });
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show words' })).toHaveAccessibleDescription(/password/i);
    // The explanations name what opens this wallet.
    const points = screen.getByTestId('passkey-recovery-warnings');
    expect(points).toHaveTextContent('take everything in this wallet, even without your password.');
    expect(points).toHaveTextContent('The password and the 12 words are the only two ways into this wallet.');
    expect(points).not.toHaveTextContent(/passkey/i);
  });
});

describe('opening the wallet in another app on its page', () => {
  const details: ExitDetails = {
    path: "m/84'/0'/0'",
    fingerprint: '73c5da0a',
    xpub: 'xpubACCOUNT',
    zpub: 'zpubACCOUNT',
    firstAddress: 'bc1qfirstaddress',
    multipath: 'multipath-descriptor',
    receive: 'receive-descriptor',
    change: 'change-descriptor',
  };
  function renderExit(patch: Partial<Parameters<typeof PasskeyExitSheet>[0]> = {}) {
    const props = {
      details,
      showEvm: true,
      guideUrl: 'https://docs.dfx.swiss/en/wallet-exit.html',
      onCopy: jest.fn(),
      onWords: jest.fn(),
      onClose: jest.fn(),
      ...patch,
    };
    render(onPage(<PasskeyExitSheet {...props} />));
    return props;
  }

  it('says in three rows what to do and leads to the words and the guide', () => {
    const props = renderExit();
    expect(screen.getByTestId('passkey-exit-steps').children).toHaveLength(3);
    press(/^Have your words ready/);
    expect(props.onWords).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('passkey-exit-address')).toHaveTextContent('bc1q firs tadd ress');
    press('Copy: First receive address');
    expect(props.onCopy).toHaveBeenLastCalledWith(details.firstAddress);
    const guide = screen.getByRole('link', { name: 'Open the guide' });
    expect(guide).toHaveAttribute('href', props.guideUrl);
    expect(guide).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('keeps every value of the sheet in two closed folds', () => {
    const props = renderExit();
    expect(screen.queryByTestId('passkey-exit-restore')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-exit-watch')).not.toBeInTheDocument();
    press(/^Technical details/);
    const technical = screen.getByTestId('passkey-exit-restore');
    for (const text of ['Native SegWit (BIP84)', details.path, 'None', 'Ethereum & EVM (MetaMask)']) {
      expect(technical).toHaveTextContent(text);
    }
    press(/^Only view the balance/);
    expect(screen.getByTestId('passkey-exit-watch-hint')).toHaveTextContent('If an app does not accept <0;1>');
    press('Copy: Master fingerprint');
    expect(props.onCopy).toHaveBeenLastCalledWith(details.fingerprint);
    for (const item of WATCH_ITEMS) {
      expect(screen.getByTestId(`passkey-exit-${item}`)).toHaveTextContent(details[item]);
      press(`Copy: ${WATCH_LABELS[item]}`);
      expect(props.onCopy).toHaveBeenLastCalledWith(details[item]);
      const code = screen.getByRole('button', { name: `Show QR code: ${WATCH_LABELS[item]}` });
      fireEvent.click(code);
      expect(screen.getAllByTestId('qr-code')).toHaveLength(1);
      expect(screen.getByTestId('qr-code')).toHaveTextContent(details[item]);
      fireEvent.click(code);
      expect(screen.queryByTestId('qr-code')).not.toBeInTheDocument();
    }
  });

  it('names no EVM path for a wallet without one', () => {
    renderExit({ showEvm: false });
    press(/^Technical details/);
    expect(screen.getByTestId('passkey-exit-restore')).not.toHaveTextContent('MetaMask');
  });
});

it('blocks the passkey with two buttons below each other, the block first', () => {
  const props = {
    busy: false,
    acknowledged: true,
    onAcknowledged: jest.fn(),
    onRevoke: jest.fn(),
    onClose: jest.fn(),
  } as unknown as Parameters<typeof PasskeyRevokeSheet>[0];
  render(onPage(<PasskeyRevokeSheet {...props} />));
  const block = screen.getByRole('button', { name: 'Block passkey' });
  const cancel = screen.getByRole('button', { name: 'Cancel' });
  expect(block.parentElement).toBe(cancel.parentElement);
  expect(block.parentElement?.className).not.toMatch(/grid-cols/);
  follows(block, cancel);
});

describe('the parts of a page', () => {
  it('makes a row a button only when it opens something', () => {
    const open = jest.fn();
    const { rerender } = render(<GlassRow icon="M0 0" title="Row" sub="Line" onOpen={open} />);
    press(/Row/);
    expect(open).toHaveBeenCalledTimes(1);
    const copy = jest.fn();
    rerender(<GlassRow icon="M0 0" title="Row" end={<CopyIconButton name="Copy row" onCopy={copy} />} />);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    press('Copy row');
    expect(copy).toHaveBeenCalledTimes(1);
  });

  it('holds a fold open while something inside waits, and keeps its content out while it is closed', () => {
    const { rerender } = render(
      <GlassDisclosure title="Fold" sub="Line">
        content
      </GlassDisclosure>,
    );
    expect(screen.queryByText('content')).not.toBeInTheDocument();
    press('Fold Line');
    expect(screen.getByText('content')).toBeVisible();
    press('Fold Line');
    expect(screen.queryByText('content')).not.toBeInTheDocument();
    rerender(
      <GlassDisclosure title="Fold" open>
        content
      </GlassDisclosure>,
    );
    expect(screen.getByRole('button', { name: 'Fold' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('content')).toBeVisible();
  });

  it('shows on a review only what is known of the transaction', () => {
    const back = jest.fn();
    const page = (tx: object) => (
      <TxReviewPage id="t" testId="review" title="Title" heading={createRef()} tx={tx} onBack={back}>
        body
      </TxReviewPage>
    );
    const { rerender } = render(page({}));
    expect(screen.queryByTestId('passkey-review-sum')).not.toBeInTheDocument();
    rerender(page({ amount: '1 BTC' }));
    expect(screen.getByTestId('passkey-review-sum')).toHaveTextContent(/^1 BTC$/);
    rerender(page({ amount: '1 BTC', value: '≈ CHF 1', recipient: 'bc1qabcdef' }));
    expect(screen.getByTestId('passkey-review-sum')).toHaveTextContent('1 BTC≈ CHF 1Recipient bc1q abcd ef');
    press('Back');
    expect(back).toHaveBeenCalledTimes(1);
  });
});
