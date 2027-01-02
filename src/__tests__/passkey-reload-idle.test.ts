// The idle limit of the kept passkey wallet, with the switch walletPasskeyOnOpen off and on.
import { idleLimitCases } from './passkey-reload-cases';

describe('passkey-reload', () => {
  idleLimitCases();
});
