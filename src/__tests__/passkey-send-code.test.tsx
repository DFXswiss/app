// The code of the glass send pages (passkey-send-views.tsx) when it cannot be loaded. In a file of its own, so no case
// before the first one has loaded the code (it is kept once it is there).
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ locale: 'en-US', translate: (_namespace: string, text: string) => text }),
}));
jest.mock('../components/payment/qr-code', () => ({ QrBasic: () => null }));
jest.mock('../components/home/wallet/passkey-payment-status', () => ({ useSubmittedPayment: () => undefined }));
jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev.app.dfx.swiss', stg: 'stg.app.dfx.swiss', loc: 'localhost' },
  bitcoinOutputScript: jest.requireActual('@dfx.swiss/wallet').bitcoinOutputScript,
}));
jest.mock('../components/home/wallet/passkey-scanned-destination', () => ({
  DESTINATION_NOT_SCANNED: 'The server named another destination.',
  bindScannedDestination: (_input: string, answer: { kind: string; normalized: string; amountSats?: number }) => ({
    paid: { kind: answer.kind, address: answer.normalized },
    uriAmountSats: answer.amountSats,
  }),
}));

import { act, fireEvent, render, screen } from '@testing-library/react';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import {
  PasskeySendForm,
  preloadSendGlass,
  SendDoneScreen,
  sendGlassCode,
} from '../components/home/wallet/passkey-send-views';
import { PasskeySendPanel } from '../components/home/wallet/passkey-transfer';
import { FeatureFlags } from '../config/feature-flags';

const ADDR = 'bcrt1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqdku202';
const btcAmount = FeatureFlags.walletBtcAmount;
const detector = Object.getOwnPropertyDescriptor(globalThis, 'BarcodeDetector');
const devices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
const secure = Object.getOwnPropertyDescriptor(globalThis, 'isSecureContext');
const restore = (target: object, name: string, before?: PropertyDescriptor) =>
  before ? Object.defineProperty(target, name, before) : Reflect.deleteProperty(target, name);

beforeEach(() => {
  FeatureFlags.walletBtcAmount = true;
  // React reports every error a boundary catches.
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.restoreAllMocks();
  FeatureFlags.walletBtcAmount = btcAmount;
  restore(globalThis, 'BarcodeDetector', detector);
  restore(navigator, 'mediaDevices', devices);
  restore(globalThis, 'isSecureContext', secure);
});

it('keeps the scanned recipient and its pending check through a failed load, and Try again shows the form', async () => {
  class Detector {
    static getSupportedFormats = async () => ['qr_code'];
    detect = async () => [{ rawValue: 'any code' }];
  }
  const getUserMedia = async () => ({ getTracks: () => [{ stop: jest.fn() }] });
  Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: Detector });
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  Object.defineProperty(globalThis, 'isSecureContext', { configurable: true, value: true });
  jest.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  const load = jest.spyOn(sendGlassCode, 'load').mockRejectedValue(new Error('offline'));
  // The desk's preload fails without a report; the page asks again when it renders.
  await preloadSendGlass();
  expect(load).toHaveBeenCalledTimes(1);

  let answer: (destination: unknown) => void = () => undefined;
  const checkDestination = jest.fn(() => new Promise((resolve) => (answer = resolve)));
  const send = jest.fn();
  render(
    <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
      <PasskeySendPanel
        loadFees={async () => ({ rates: {} }) as never}
        send={send}
        onDone={jest.fn()}
        network="regtest"
        availableSats="150000"
        checkDestination={checkDestination as never}
      />
    </GlassDesignContext.Provider>,
  );
  expect(await screen.findByTestId('passkey-send-checking')).toBeInTheDocument();
  await act(async () => answer({ kind: 'bitcoinAddress', family: 'bitcoin', normalized: ADDR, amountSats: 10000 }));

  const failed = await screen.findByTestId('passkey-send-code-failed');
  expect(screen.getByRole('alert')).toHaveTextContent('DFX could not be reached');
  expect(screen.getByRole('alert')).toHaveTextContent('Your wallet is fine. Try again in a moment.');
  expect(load).toHaveBeenCalledTimes(2);

  load.mockRestore();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByTestId('passkey-send-form')).toBeInTheDocument();
  expect(failed).not.toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: /^Amount/ })).toHaveValue('0.0001');
  expect(screen.getByRole('button', { name: 'Change' })).toBeInTheDocument();
  expect(checkDestination).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
});

it('shows a page at once when its code was loaded before', async () => {
  await preloadSendGlass();
  render(<SendDoneScreen headingRef={{ current: null }} amount="1 BTC" facts={[]} status={null} onDone={jest.fn()} />);
  expect(screen.getByTestId('passkey-send-done')).toBeInTheDocument();
});

it('lets an error of the form itself go on to the app, not into the notice of a failed load', async () => {
  await preloadSendGlass();
  // A form without its fields.
  expect(() => render(<PasskeySendForm {...({} as never)} />)).toThrow(TypeError);
  expect(screen.queryByTestId('passkey-send-code-failed')).toBeNull();
});
