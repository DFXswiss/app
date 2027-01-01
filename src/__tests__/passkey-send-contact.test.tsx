// The send page opened for a contact (passkey-transfer.tsx), in both designs: the address goes through the same check as
// a pasted one, the name stands beside the address up to the result, and "Save as contact" follows a payment to an
// address of no contact.
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => (values?.[key] === undefined ? match : String(values[key]))),
  }),
}));
jest.mock('../components/payment/qr-code', () => ({ QrBasic: () => null }));
jest.mock('../components/home/wallet/passkey-payment-status', () => ({ useSubmittedPayment: () => undefined }));
jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev.app.dfx.swiss', stg: 'stg.app.dfx.swiss', loc: 'localhost' },
  bitcoinOutputScript: jest.requireActual('@dfx.swiss/wallet').bitcoinOutputScript,
}));
jest.mock('../components/home/wallet/passkey-scanned-destination', () => ({
  DESTINATION_NOT_SCANNED: 'The server named another destination.',
  bindScannedDestination: (input: string, answer: { kind: string; normalized: string; address?: string }) => {
    const address = answer.address ?? answer.normalized;
    if (input !== address) throw new Error('mismatch');
    return { paid: { kind: answer.kind, address } };
  },
}));
const mockRequest = jest.fn();
jest.mock('../components/home/wallet/wallet-client', () => ({
  walletContactRequest: (...args: unknown[]) => mockRequest(...args),
}));

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { shortMiddle } from '../components/home/wallet/passkey-bitcoin';
import { PasskeyContactSaving } from '../components/home/wallet/passkey-contact-save';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import { preloadSendGlass } from '../components/home/wallet/passkey-send-views';
import { SendPageStepContext } from '../components/home/wallet/passkey-wallet-page';
import {
  DESTINATION_REFUSED,
  DESTINATION_UNSUPPORTED,
  PasskeySendPanel,
  type SendReview,
} from '../components/home/wallet/passkey-transfer';
import { FeatureFlags } from '../config/feature-flags';

type Panel = Parameters<typeof PasskeySendPanel>[0];
const ADDR = 'bcrt1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqdku202';
const OTHER = 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080';
const LNADDR = 'anna@dfx.swiss';
const SPARK = 'sparkrt1pgssanna';
const ANNA = { name: 'Anna', address: ADDR };
const review = (destination: string): SendReview => ({ destination, amount: 15000, fee: 282, feeRate: 2, change: 1 });
const bitcoin = async (normalized: string) => ({ kind: 'bitcoinAddress', family: 'bitcoin', normalized });

const flag = FeatureFlags.walletBtcAmount;
beforeAll(preloadSendGlass);
beforeEach(() => {
  FeatureFlags.walletBtcAmount = false;
  mockRequest.mockReset().mockResolvedValue({
    contacts: [],
    limits: { contacts: 200, addressesPerContact: 10, nameLength: 64 },
  });
});
afterAll(() => {
  FeatureFlags.walletBtcAmount = flag;
});

describe.each([
  ['the glass design', true],
  ['the design without glass', false],
])('the send page for a contact in %s', (_design, glass) => {
  const send = jest.fn();
  beforeEach(() =>
    send
      .mockReset()
      .mockImplementation(async (input: { destination: string }, confirm: (r: SendReview) => Promise<boolean>) => {
        if (!(await confirm(review(input.destination)))) return new Promise<never>(() => undefined);
        return { txid: 'ab'.repeat(32) };
      }),
  );

  // The way back the panel names to the Back of its page (SendPageStep.setBack).
  const setBack = jest.fn();
  // The send page as the desk shows it; `token` is undefined while wallet-api names no contact book.
  const sendPage = (extra: Partial<Panel>, token?: string) => (
    <GlassDesignContext.Provider value={glass ? { current: new Set<string>() } : null}>
      <SendPageStepContext.Provider value={{ report: jest.fn(), setBack, setBusy: jest.fn() } as never}>
        <PasskeyContactSaving token={token}>
          <PasskeySendPanel
            form
            loadFees={async () => ({ rates: { fast: 3, normal: 2, slow: 1 } })}
            send={send}
            onDone={jest.fn()}
            network="regtest"
            availableSats="150000"
            contact={ANNA}
            {...extra}
          />
        </PasskeyContactSaving>
      </SendPageStepContext.Provider>
    </GlassDesignContext.Provider>
  );
  async function open(extra: Partial<Panel> = {}) {
    setBack.mockReset();
    const view = render(sendPage(extra, 'wallet-token'));
    await act(async () => undefined);
    return view;
  }
  const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole('button', { name })));
  const amount = (value: string) =>
    act(async () => void fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value } }));
  const toReview = async () => {
    await amount('15000');
    await press(glass ? 'Continue to review' : 'Continue');
  };
  const name = () => screen.queryByTestId('passkey-send-contact');

  it('checks the address like a pasted one and shows the name with the address in form, review and result', async () => {
    const checkDestination = jest.fn(bitcoin);
    await open({ checkDestination });
    expect(checkDestination).toHaveBeenCalledTimes(1);
    expect(checkDestination).toHaveBeenCalledWith(ADDR);
    expect(screen.queryByTestId('passkey-send-camera')).toBeNull();
    expect(name()).toHaveTextContent('Anna');
    // The form shows the whole address beside the name.
    const recipient = screen.getByTestId('passkey-send-recipient');
    expect(recipient).toBeVisible();
    expect(recipient.textContent?.replace(/\s/g, '')).toBe(ADDR);

    await toReview();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ destination: ADDR }), expect.any(Function));
    expect(name()).toHaveTextContent('Anna');
    // The whole address stands beside the name, readable and not only as the label: nothing of it is shortened.
    const whole = document.querySelector(`[aria-label="${ADDR}"]`);
    expect(whole).toBeVisible();
    expect(whole?.textContent?.replace(/\s/g, '')).toBe(ADDR);

    await press('Confirm and send');
    expect(name()).toHaveTextContent('Anna');
    expect(document.querySelector(`[aria-label="${ADDR}"]`)).toBeInTheDocument();
    // The address is a contact's: nothing is offered and no list is read.
    expect(screen.queryByTestId('passkey-save-contact')).toBeNull();
    expect(mockRequest).not.toHaveBeenCalled();
  });

  it('checks the address on the device where wallet-api has no destination check', async () => {
    const { unmount } = await open();
    expect(name()).toHaveTextContent('Anna');
    unmount();
    // An address of another network is refused with the reason, and nothing can be sent to it.
    await open({ contact: { name: 'Ben', address: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4' } });
    expect(screen.getByText(/belongs to another Bitcoin network/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Confirm and send' })).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it('shows that the address is being checked, and nothing leads on before the answer', async () => {
    let answer: (value: unknown) => void = () => undefined;
    await open({ checkDestination: () => new Promise((resolve) => (answer = resolve as typeof answer)) });
    expect(screen.getByTestId('passkey-send-checking')).toHaveAttribute('role', 'status');
    await amount('15000');
    expect(screen.getByRole('button', { name: glass ? 'Continue to review' : 'Continue' })).toBeDisabled();
    await act(async () => answer(await bitcoin(ADDR)));
    expect(screen.queryByTestId('passkey-send-checking')).toBeNull();
    expect(screen.getByRole('button', { name: glass ? 'Continue to review' : 'Continue' })).toBeEnabled();
  });

  if (glass) {
    it('offers no other recipient before the answer, so none can be overtaken by it', async () => {
      await open({ checkDestination: () => new Promise(() => undefined) });
      expect(screen.queryByRole('button', { name: 'Change' })).toBeNull();
      expect(screen.getByLabelText('Bitcoin address')).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Paste' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Scan' })).toBeDisabled();
      // Back leaves the page, and with it the check.
      expect(setBack.mock.calls.at(-1)?.[0]).toBeUndefined();
    });
  } else {
    describe.each(['Change', 'Back'])('%s before the answer', (way) => {
      it.each<[string, (value: unknown) => Promise<unknown>]>([
        ['success', (value) => Promise.resolve(value)],
        ['refusal', () => Promise.reject(new Error('late'))],
      ])('stays at the camera when a %s arrives late, and takes another recipient', async (_answer, late) => {
        let settle: (value: unknown) => void = () => undefined;
        const checkDestination = jest
          .fn(bitcoin)
          .mockImplementationOnce(() => new Promise((resolve) => (settle = resolve as typeof settle)));
        await open({ checkDestination });
        expect(screen.getByTestId('passkey-send-checking')).toBeVisible();
        if (way === 'Change') await press('Change');
        else await act(async () => setBack.mock.calls.at(-1)?.[0]());
        expect(screen.getByTestId('passkey-send-camera')).toBeInTheDocument();
        expect(screen.queryByTestId('passkey-send-checking')).toBeNull();

        await act(async () => settle(late(await bitcoin(ADDR))));
        expect(screen.getByTestId('passkey-send-camera')).toBeInTheDocument();
        expect(screen.queryByTestId('passkey-send-recipient')).toBeNull();
        expect(screen.queryByTestId('passkey-send-destination-error')).toBeNull();
        expect(name()).toBeNull();

        await press('Enter');
        const dialog = screen.getByRole('dialog', { name: 'Enter address' });
        fireEvent.change(within(dialog).getByLabelText('Bitcoin address'), { target: { value: OTHER } });
        await act(async () => void fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' })));
        expect(screen.getByTestId('passkey-send-recipient')).toHaveTextContent(shortMiddle(OTHER));
        expect(name()).toBeNull();
      });
    });
  }

  it.each([
    [
      'a refusal of wallet-api',
      () =>
        Promise.reject(
          Object.assign(new Error('x'), { statusCode: 400, userMessage: 'Not payable now.', retryable: false }),
        ),
      'Not payable now.',
    ],
    ['an answer that names another address', () => bitcoin(OTHER), 'The server named another destination.'],
    [
      'a destination this wallet cannot pay',
      async () => ({ kind: 'sparkAddress', family: 'spark', normalized: ADDR }),
      DESTINATION_UNSUPPORTED,
    ],
  ])('shows %s and pays nothing', async (_case, checkDestination, reason) => {
    await open({ checkDestination: checkDestination as Panel['checkDestination'] });
    const notice = screen.getByTestId('passkey-send-destination-error');
    // The alert says the refusal and its reason alone; the contact stands beside it, its name with the whole address.
    expect(notice).toHaveAttribute('role', 'alert');
    expect(notice.textContent).toBe(`${DESTINATION_REFUSED}${reason}`);
    const contact = screen.getByTestId('passkey-send-refused-contact');
    expect(contact).toHaveAttribute('role', 'note');
    expect(notice).not.toContainElement(contact);
    expect(within(contact).getByTestId('passkey-send-contact')).toHaveTextContent('Anna');
    expect(within(contact).getByText(ADDR)).toBeVisible();
    expect(contact.textContent).toBe(`Anna${ADDR}`);
    expect(screen.queryByRole('button', { name: 'Confirm and send' })).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it('takes the refused contact away with the next recipient', async () => {
    await open({ checkDestination: jest.fn(bitcoin).mockRejectedValueOnce(new Error('refused')) });
    expect(screen.getByTestId('passkey-send-refused-contact')).toBeVisible();
    if (glass) {
      await act(
        async () => void fireEvent.change(screen.getByLabelText('Bitcoin address'), { target: { value: OTHER } }),
      );
    } else {
      await press('Enter');
      const dialog = screen.getByRole('dialog', { name: 'Enter address' });
      fireEvent.change(within(dialog).getByLabelText('Bitcoin address'), { target: { value: OTHER } });
      await act(async () => void fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' })));
    }
    expect(screen.queryByTestId('passkey-send-refused-contact')).toBeNull();
    expect(name()).toBeNull();
    expect(screen.getByTestId('passkey-send-recipient')).toBeVisible();
  });

  // wallet-api answers a Lightning address with the URL behind it as `normalized`: the user sees the address, not the URL.
  it.each([
    [
      'Lightning',
      LNADDR,
      {
        kind: 'lightningAddress',
        normalized: 'https://dfx.swiss/.well-known/lnurlp/anna',
        resolver: 'device' as const,
        address: LNADDR,
      },
    ],
    ['Spark', SPARK, { kind: 'sparkAddress', normalized: SPARK }],
  ])('hands a %s address to the Lightning view, name and address above it', async (_kind, address, answer) => {
    await open({
      contact: { name: 'Anna', address },
      checkDestination: async () => ({ family: 'spark', ...answer }),
      lightning: (destination, back) => (
        <button type="button" onClick={back}>
          {`Lightning view of ${destination?.kind}`}
        </button>
      ),
    });
    expect(screen.getByRole('button', { name: `Lightning view of ${answer.kind}` })).toBeVisible();
    expect(name()).toHaveTextContent('Anna');
    expect(screen.getByText(address)).toBeVisible();
    expect(document.body).not.toHaveTextContent('https://');
  });

  it('offers to save an address that is in no contact, after the payment only', async () => {
    await open({ contact: undefined, form: true, checkDestination: bitcoin });
    if (glass) {
      await act(
        async () => void fireEvent.change(screen.getByLabelText('Bitcoin address'), { target: { value: OTHER } }),
      );
    } else {
      await press('Enter');
      const dialog = screen.getByRole('dialog', { name: 'Enter address' });
      fireEvent.change(within(dialog).getByLabelText('Bitcoin address'), { target: { value: OTHER } });
      await act(async () => void fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' })));
    }
    expect(name()).toBeNull();
    await toReview();
    expect(name()).toBeNull();
    expect(mockRequest).not.toHaveBeenCalled();
    await press('Confirm and send');
    await press('Save as contact');
    expect(within(screen.getByRole('dialog', { name: 'Add contact' })).getByLabelText('Address')).toHaveValue(OTHER);
  });

  // A live refresh of wallet-api's config names the contact book, or no longer names it, during an ordinary payment.
  it.each([
    ['comes', undefined, 'wallet-token'],
    ['goes', 'wallet-token', undefined],
  ])(
    'keeps recipient, amount and open review of an ordinary payment when the contact book %s',
    async (_way, from, to) => {
      const decided = jest.fn();
      send.mockImplementation(async (input: { destination: string }, confirm: (r: SendReview) => Promise<boolean>) => {
        const accepted = await confirm(review(input.destination));
        decided(accepted);
        return accepted ? { txid: 'ab'.repeat(32) } : new Promise<never>(() => undefined);
      });
      const page = (token?: string) =>
        sendPage({ contact: undefined, onContacts: token ? jest.fn() : undefined, checkDestination: bitcoin }, token);
      const view = render(page(from));
      await act(async () => undefined);
      const change = async (token?: string) => {
        view.rerender(page(token));
        await act(async () => undefined);
      };
      if (glass) {
        await act(
          async () => void fireEvent.change(screen.getByLabelText('Bitcoin address'), { target: { value: OTHER } }),
        );
      } else {
        await press('Enter');
        const dialog = screen.getByRole('dialog', { name: 'Enter address' });
        fireEvent.change(within(dialog).getByLabelText('Bitcoin address'), { target: { value: OTHER } });
        await act(async () => void fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' })));
      }
      await amount('15000');
      const field = screen.getByLabelText('Amount (sats)');
      const recipient = screen.getByTestId('passkey-send-recipient');
      const shown = recipient.textContent;

      await change(to);
      expect(screen.getByLabelText('Amount (sats)')).toBe(field);
      expect(field).toHaveValue('15000');
      expect(screen.getByTestId('passkey-send-recipient')).toBe(recipient);
      expect(recipient).toHaveTextContent(shown as string);

      await press(glass ? 'Continue to review' : 'Continue');
      const confirm = screen.getByRole('button', { name: 'Confirm and send' });
      // Back and forth: each of them would decline the review of a panel that is mounted anew.
      for (const token of [from, to]) {
        await change(token);
        expect(screen.getByRole('button', { name: 'Confirm and send' })).toBe(confirm);
        expect(document.querySelector(`[aria-label="${OTHER}"]`)).toBeInTheDocument();
        expect(decided).not.toHaveBeenCalled();
      }
      await press('Confirm and send');
      expect(send).toHaveBeenCalledTimes(1);
      expect(decided.mock.calls).toEqual([[true]]);
      expect(screen.queryByTestId('passkey-save-contact') !== null).toBe(to !== undefined);
    },
  );

  it('keeps the name with a refused prepare', async () => {
    send.mockRejectedValueOnce(
      Object.assign(new Error('InsufficientFunds'), { statusCode: 422, code: 'InsufficientFunds' }),
    );
    await open({ checkDestination: bitcoin });
    await toReview();
    expect(name()).toHaveTextContent('Anna');
    expect(document.querySelector(`[aria-label="${ADDR}"]`)).toBeInTheDocument();
  });

  it('keeps the name of a payment that is shown again, without a second check', async () => {
    const checkDestination = jest.fn(bitcoin);
    const input = { destination: ADDR, amount: '15000', feeRate: 'fast' as const };
    await open({
      checkDestination,
      progress: { status: 'done', input, review: review(ADDR), result: { txid: 'ab'.repeat(32) } },
    });
    expect(checkDestination).not.toHaveBeenCalled();
    expect(name()).toHaveTextContent('Anna');
  });

  // Another device renamed the contact, or took the address out of it (useShownContact): the payment stays as it is.
  it('follows a new name in form, review and result, and pays the same address', async () => {
    const checkDestination = jest.fn(bitcoin);
    const { rerender } = await open({ checkDestination });
    const rename = async (to: string) => {
      rerender(sendPage({ checkDestination, contact: { name: to, address: ADDR } }, 'wallet-token'));
      await act(async () => undefined);
      expect(name()).toHaveTextContent(to);
    };
    await rename('Anne');
    await toReview();
    await rename('Annette');
    await press('Confirm and send');
    await rename('Annabel');
    expect(checkDestination).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ destination: ADDR }), expect.any(Function));
  });

  it('keeps the payment without a name when no contact has the address any more, and offers to save it after', async () => {
    const { rerender } = await open({ checkDestination: bitcoin });
    await amount('15000');
    rerender(sendPage({ checkDestination: bitcoin, contact: undefined }, 'wallet-token'));
    expect(name()).toBeNull();
    expect(screen.getByTestId('passkey-send-recipient')).toHaveTextContent(
      glass ? shortMiddle(ADDR, 8, 8) : shortMiddle(ADDR),
    );
    expect(screen.getByLabelText('Amount (sats)')).toHaveValue('15000');
    await press(glass ? 'Continue to review' : 'Continue');
    expect(name()).toBeNull();
    expect(document.querySelector(`[aria-label="${ADDR}"]`)?.textContent?.replace(/\s/g, '')).toBe(ADDR);
    await press('Confirm and send');
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ destination: ADDR }), expect.any(Function));
    expect(screen.getByTestId('passkey-save-contact')).toBeVisible();
  });

  it('goes on with the check of the address when its name goes meanwhile', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const checkDestination = () => new Promise((resolve) => (answer = resolve as typeof answer));
    const extra = { checkDestination: checkDestination as Panel['checkDestination'] };
    const { rerender } = await open(extra);
    rerender(sendPage({ ...extra, contact: undefined }, 'wallet-token'));
    expect(name()).toBeNull();
    expect(screen.getByTestId('passkey-send-checking')).toBeVisible();
    // The design without glass names the address while it is checked: in full, also without the name.
    if (!glass) expect(screen.getByTestId('passkey-send-recipient').textContent).toBe(ADDR);
    await act(async () => answer(await bitcoin(ADDR)));
    expect(screen.getByTestId('passkey-send-recipient')).toHaveTextContent(
      glass ? shortMiddle(ADDR, 8, 8) : shortMiddle(ADDR),
    );
  });

  it('drops the name with the address it stood for', async () => {
    await open({ checkDestination: bitcoin });
    await press('Change');
    if (glass) {
      expect(name()).toBeNull();
      await act(
        async () => void fireEvent.change(screen.getByLabelText('Bitcoin address'), { target: { value: OTHER } }),
      );
    } else {
      await press('Enter');
      const dialog = screen.getByRole('dialog', { name: 'Enter address' });
      fireEvent.change(within(dialog).getByLabelText('Bitcoin address'), { target: { value: OTHER } });
      await act(async () => void fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' })));
    }
    expect(screen.getByText(glass ? shortMiddle(OTHER, 8, 8) : shortMiddle(OTHER))).toBeVisible();
    expect(name()).toBeNull();
  });
});

it('opens the contacts from the tile only where wallet-api offers them', async () => {
  const panel = (onContacts?: () => void) => (
    <PasskeySendPanel
      loadFees={async () => ({ rates: { fast: 3, normal: 2, slow: 1 } })}
      send={jest.fn()}
      onDone={jest.fn()}
      network="regtest"
      onContacts={onContacts}
    />
  );
  const view = render(panel());
  await act(async () => undefined);
  expect(screen.getByRole('button', { name: 'Contacts' })).toBeDisabled();
  const onContacts = jest.fn();
  view.rerender(panel(onContacts));
  fireEvent.click(screen.getByRole('button', { name: 'Contacts' }));
  expect(onContacts).toHaveBeenCalledTimes(1);
});
