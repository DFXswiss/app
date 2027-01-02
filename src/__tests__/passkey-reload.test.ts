// The open passkey wallet across a page reload, without the switch walletPasskeyOnOpen, and its display copy.
import { displayCopyCases, openPasskeyCases } from './passkey-reload-cases';

describe('passkey-reload', () => {
  describe('open wallet', openPasskeyCases);
  describe('copy for the offline view', displayCopyCases);
});
