jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
}));

import { cleanup, render, screen } from '@testing-library/react';
import {
  DFX_LINK_ACTIVE,
  DFX_LINK_INFO,
  DFX_LINK_NOTICES,
  dfxLinkState,
  linkDfxAccountAtLogin,
  type BusinessHistoryClient,
  type DfxLink,
} from '../components/home/wallet/passkey-business';
import PasskeyDfxLink from '../components/home/wallet/passkey-dfx-link';

const CREDENTIAL = `dfxh_${'A'.repeat(43)}`;
// Stand-ins for what must never leave the device with the link.
const SEED = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const PRIVATE_KEY = 'xprv-private-key-of-the-ring';
const PASSWORD = 'wallet password 1234';
const WALLET_TOKEN = 'wallet-session-token';

function client(patch: Partial<BusinessHistoryClient> = {}): BusinessHistoryClient {
  return {
    getHistory: jest.fn(),
    getHistoryEntry: jest.fn(),
    getHistoryReceipt: jest.fn(),
    getCoinTrackingExport: jest.fn(),
    getDfxLink: jest.fn().mockResolvedValue({ state: 'none' }),
    saveDfxLink: jest.fn().mockResolvedValue({ state: 'active' }),
    ...patch,
  };
}

describe('PasskeyDfxLink', () => {
  afterEach(cleanup);

  it('shows nothing while the link state is not known', () => {
    const { container } = render(<PasskeyDfxLink />);
    expect(container).toBeEmptyDOMElement();
  });

  it('says that the DFX account is linked', () => {
    render(<PasskeyDfxLink state="active" />);
    expect(screen.getByText(DFX_LINK_ACTIVE)).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('says when and what a wallet that was never linked grants at the DFX login, without a button', () => {
    render(<PasskeyDfxLink state="none" />);
    expect(screen.getByRole('status')).toHaveTextContent(DFX_LINK_NOTICES.none);
    expect(screen.getByText(DFX_LINK_INFO)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it.each(['revoking', 'revoked', 'refused'] as const)('names the state %s and offers nothing', (state) => {
    render(<PasskeyDfxLink state={state} />);
    expect(screen.getByRole('status')).toHaveTextContent(DFX_LINK_NOTICES[state]);
    expect(screen.queryByText(DFX_LINK_INFO)).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('dfxLinkState', () => {
  it.each(['none', 'active', 'revoking', 'refused', 'revoked'])('reads the state %s', (state) => {
    expect(dfxLinkState({ state })).toBe(state);
  });

  it.each([[undefined], [null], ['none'], [[]], [{}], [{ state: 'linked' }]])('knows no state in %p', (answer) => {
    expect(dfxLinkState(answer)).toBeUndefined();
  });
});

describe('linkDfxAccountAtLogin', () => {
  const grant = jest.fn();
  const revoke = jest.fn();

  beforeEach(() => {
    revoke.mockReset();
    revoke.mockResolvedValue(undefined);
    grant.mockReset();
    grant.mockResolvedValue({ credential: CREDENTIAL, revoke });
  });

  it('asks for nothing without the merged history or without its link calls', async () => {
    await expect(linkDfxAccountAtLogin(undefined, grant, WALLET_TOKEN)).resolves.toBeUndefined();
    await expect(
      linkDfxAccountAtLogin(client({ getDfxLink: undefined }), grant, WALLET_TOKEN),
    ).resolves.toBeUndefined();
    const noSave = client({ saveDfxLink: undefined });
    await expect(linkDfxAccountAtLogin(noSave, grant, WALLET_TOKEN)).resolves.toBeUndefined();
    expect(noSave.getDfxLink).not.toHaveBeenCalled();
    expect(grant).not.toHaveBeenCalled();
  });

  it('grants a wallet without a link once and hands only the credential to wallet-api', async () => {
    const api = client();

    await expect(linkDfxAccountAtLogin(api, grant, WALLET_TOKEN)).resolves.toBe('active');

    expect(grant).toHaveBeenCalledTimes(1);
    expect(grant).toHaveBeenCalledWith();
    expect(api.saveDfxLink).toHaveBeenCalledTimes(1);
    expect(api.saveDfxLink).toHaveBeenCalledWith({ credential: CREDENTIAL });
    expect(revoke).not.toHaveBeenCalled();
  });

  it('asks DFX for one grant while a second DFX login comes in during the link', async () => {
    let answerLink: (link: DfxLink) => void = () => undefined;
    const pendingLink = new Promise<DfxLink>((resolve) => {
      answerLink = resolve;
    });
    const api = client({ getDfxLink: jest.fn(() => pendingLink) });

    const first = linkDfxAccountAtLogin(api, grant, WALLET_TOKEN);
    const second = linkDfxAccountAtLogin(api, grant, WALLET_TOKEN);
    answerLink({ state: 'none' });

    await expect(first).resolves.toBe('active');
    await expect(second).resolves.toBe('active');
    expect(api.getDfxLink).toHaveBeenCalledTimes(1);
    expect(grant).toHaveBeenCalledTimes(1);
    expect(api.saveDfxLink).toHaveBeenCalledTimes(1);

    // Once it ended, the next login reads the link again.
    await linkDfxAccountAtLogin(
      client({ getDfxLink: jest.fn().mockResolvedValue({ state: 'active' }) }),
      grant,
      WALLET_TOKEN,
    );
    expect(grant).toHaveBeenCalledTimes(1);
  });

  it('runs the link of another wallet session on its own, with its own client and grant', async () => {
    let answerLink: (link: DfxLink) => void = () => undefined;
    const pendingLink = new Promise<DfxLink>((resolve) => {
      answerLink = resolve;
    });
    const first = client({ getDfxLink: jest.fn(() => pendingLink) });
    const other = client();
    const otherRevoke = jest.fn();
    const otherGrant = jest.fn().mockResolvedValue({ credential: `dfxh_${'B'.repeat(43)}`, revoke: otherRevoke });

    const running = linkDfxAccountAtLogin(first, grant, WALLET_TOKEN);
    // Another wallet session signs in to DFX while the first link still waits for its link read: it neither joins
    // that link nor lends it its grant.
    await expect(linkDfxAccountAtLogin(other, otherGrant, 'other-wallet-session')).resolves.toBe('active');
    expect(otherGrant).toHaveBeenCalledTimes(1);
    expect(other.saveDfxLink).toHaveBeenCalledWith({ credential: `dfxh_${'B'.repeat(43)}` });
    expect(grant).not.toHaveBeenCalled();

    answerLink({ state: 'none' });
    await expect(running).resolves.toBe('active');
    expect(grant).toHaveBeenCalledTimes(1);
    expect(first.saveDfxLink).toHaveBeenCalledWith({ credential: CREDENTIAL });
    expect(otherRevoke).not.toHaveBeenCalled();
  });

  it('sends no seed, key, password or wallet session to wallet-api', async () => {
    const api = client();

    await linkDfxAccountAtLogin(api, grant, WALLET_TOKEN);

    const sent = JSON.stringify((api.saveDfxLink as jest.Mock).mock.calls);
    expect(Object.keys((api.saveDfxLink as jest.Mock).mock.calls[0][0])).toEqual(['credential']);
    for (const secret of [SEED, PRIVATE_KEY, PASSWORD, WALLET_TOKEN, 'mnemonic', 'xprv']) {
      expect(sent).not.toContain(secret);
    }
  });

  it.each(['active', 'revoking', 'revoked', 'refused'] as const)(
    'leaves a link that is %s as it is and asks DFX for nothing',
    async (state) => {
      const api = client({ getDfxLink: jest.fn().mockResolvedValue({ state }) });

      await expect(linkDfxAccountAtLogin(api, grant, WALLET_TOKEN)).resolves.toBe(state);

      expect(grant).not.toHaveBeenCalled();
      expect(api.saveDfxLink).not.toHaveBeenCalled();
    },
  );

  it('asks DFX for nothing when the link state is not known', async () => {
    const api = client({ getDfxLink: jest.fn().mockResolvedValue([]) });

    await expect(linkDfxAccountAtLogin(api, grant, WALLET_TOKEN)).resolves.toBeUndefined();

    expect(grant).not.toHaveBeenCalled();
  });

  it('fails without a credential when the link read fails', async () => {
    const api = client({ getDfxLink: jest.fn().mockRejectedValue(new Error('down')) });

    await expect(linkDfxAccountAtLogin(api, grant, WALLET_TOKEN)).rejects.toThrow('down');

    expect(grant).not.toHaveBeenCalled();
  });

  it('sends nothing to wallet-api when DFX issues no credential', async () => {
    grant.mockRejectedValueOnce(new Error('DFX did not issue the read-only access to your history.'));
    const api = client();

    await expect(linkDfxAccountAtLogin(api, grant, WALLET_TOKEN)).rejects.toThrow('read-only access');

    expect(api.saveDfxLink).not.toHaveBeenCalled();
  });

  it('counts a link that is already active as linked and revokes the grant it did not need', async () => {
    const api = client({ saveDfxLink: jest.fn().mockRejectedValue({ statusCode: 409, code: 'DfxLinkActive' }) });

    await expect(linkDfxAccountAtLogin(api, grant, WALLET_TOKEN)).resolves.toBe('active');

    expect(revoke).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['DfxCredentialInvalid', { statusCode: 400, code: 'DfxCredentialInvalid' }],
    ['DfxLinkNotConfigured', { statusCode: 503, code: 'DfxLinkNotConfigured' }],
  ])('passes a refusal of wallet-api on and revokes the unused grant (%s)', async (_name, error) => {
    const api = client({ saveDfxLink: jest.fn().mockRejectedValue(error) });

    await expect(linkDfxAccountAtLogin(api, grant, WALLET_TOKEN)).rejects.toBe(error);

    expect(revoke).toHaveBeenCalledTimes(1);
    // A refusal of wallet-api is sure: the link is not read again.
    expect(api.getDfxLink).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a network failure', new Error('down')],
    ['an empty failure', null],
    ['a proxy answer without a code', { statusCode: 502, message: 'Bad Gateway' }],
    ['a code without a status', { code: 'DfxCredentialInvalid' }],
  ])('revokes the grant after %s only while the link still reads none', async (_name, error) => {
    const api = client({ saveDfxLink: jest.fn().mockRejectedValue(error) });

    await expect(linkDfxAccountAtLogin(api, grant, WALLET_TOKEN)).rejects.toBe(error);

    expect(api.getDfxLink).toHaveBeenCalledTimes(2);
    expect(revoke).toHaveBeenCalledTimes(1);
  });

  it('keeps a grant wallet-api stored although its answer was lost', async () => {
    const lost = new Error('connection reset');
    const getDfxLink = jest.fn().mockResolvedValueOnce({ state: 'none' }).mockResolvedValueOnce({ state: 'active' });
    const api = client({ getDfxLink, saveDfxLink: jest.fn().mockRejectedValue(lost) });

    await expect(linkDfxAccountAtLogin(api, grant, WALLET_TOKEN)).rejects.toBe(lost);

    expect(revoke).not.toHaveBeenCalled();
  });

  it('keeps the grant when the link cannot be read again after a failure without an answer', async () => {
    const lost = new Error('connection reset');
    const getDfxLink = jest.fn().mockResolvedValueOnce({ state: 'none' }).mockRejectedValueOnce(new Error('down'));
    const api = client({ getDfxLink, saveDfxLink: jest.fn().mockRejectedValue(lost) });

    await expect(linkDfxAccountAtLogin(api, grant, WALLET_TOKEN)).rejects.toBe(lost);

    expect(revoke).not.toHaveBeenCalled();
  });

  it('passes the refusal of wallet-api on when the revocation fails too', async () => {
    const refused = { statusCode: 503, code: 'DfxLinkNotConfigured' };
    revoke.mockRejectedValue(new Error('DFX down'));
    const api = client({ saveDfxLink: jest.fn().mockRejectedValue(refused) });

    await expect(linkDfxAccountAtLogin(api, grant, WALLET_TOKEN)).rejects.toBe(refused);
  });
});
