// Switch walletPasskeyOnOpen with the kept entry of a password wallet.
import { onOpenCases } from './passkey-reload-cases';

describe('passkey-reload', () => {
  onOpenCases('password');
});
