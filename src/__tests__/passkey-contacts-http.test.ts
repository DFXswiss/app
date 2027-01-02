// The contact routes through the real DfxHttpClient of the pinned @dfx.swiss/core, over a fetch this file answers: what
// the client hands on for a body that cannot be read, and what the contact book makes of it. The client resolves a
// success whose JSON cannot be parsed with `undefined` (DfxHttpClient.rawRequest), so passkey-contacts-api.ts checks the
// shape of every answer itself.

const mockFetch = jest.fn();

jest.mock('../components/home/wallet/wallet-client', () => {
  const { DfxHttpClient } = jest.requireActual('@dfx.swiss/core');
  return {
    // As walletContactRequest of wallet-client.ts: the wallet's DfxHttpClient on the versioned URL, with the token.
    walletContactRequest: (token: string, request: object) =>
      new DfxHttpClient({
        apiUrl: 'https://api.test/v1',
        fetchFn: (...args: unknown[]) => mockFetch(...args),
      }).request({ ...request, token }),
  };
});

import {
  CONTACT_UNAVAILABLE,
  contactAnswerLost,
  contactListStale,
  contactReadingPasses,
  contactRefusal,
  createContact,
  deleteContact,
  loadContacts,
  updateContact,
} from '../components/home/wallet/passkey-contacts-api';

const TOKEN = 'session-token';
const LIMITS = { contacts: 200, addressesPerContact: 10, nameLength: 64 };
const ANNA = {
  id: 'c1',
  name: 'Anna',
  version: 'v1',
  addresses: [
    { id: 'a1', address: 'bc1qanna', kind: 'bitcoinAddress', family: 'bitcoin', network: 'Bitcoin', usable: true },
  ],
};

// An answer as fetch gives it: `json()` fails for a body that is no JSON, as it does for one cut off on the way.
function answers(status: number, body: string): void {
  mockFetch.mockImplementation(async () => ({
    ok: status >= 200 && status < 300,
    status,
    statusText: '',
    json: async () => JSON.parse(body) as unknown,
  }));
}

const sent = () =>
  mockFetch.mock.calls.map(([url, init]) => {
    const { method, body } = init as { method: string; body?: string };
    return [method, url, body];
  });

describe('the contact routes through DfxHttpClient', () => {
  it('reads the list and a contact as wallet-api answers them', async () => {
    answers(200, JSON.stringify({ contacts: [ANNA], limits: LIMITS }));
    await expect(loadContacts(TOKEN)).resolves.toEqual({ contacts: [ANNA], limits: LIMITS });
    answers(200, JSON.stringify(ANNA));
    await expect(updateContact(TOKEN, 'c1', { name: 'Anna' }, 'v0')).resolves.toEqual(ANNA);
    expect(sent()).toEqual([
      ['GET', 'https://api.test/v1/wallet/contacts', undefined],
      ['POST', 'https://api.test/v1/wallet/contacts/c1', JSON.stringify({ name: 'Anna', version: 'v0' })],
    ]);
    const [, init] = mockFetch.mock.calls[0] as [string, { headers: Record<string, string> }];
    expect(init.headers.Authorization).toBe(`Bearer ${TOKEN}`);
  });

  // The client resolves each of these with a value that is no answer of the route.
  it.each([
    ['a body cut off on the way', JSON.stringify({ contacts: [ANNA], limits: LIMITS }).slice(0, 40)],
    ['no body', ''],
    ['null', 'null'],
    ['another object', '{}'],
    ['a contact without a version', JSON.stringify({ contacts: [{ ...ANNA, version: undefined }], limits: LIMITS })],
    ['limits without their numbers', JSON.stringify({ contacts: [ANNA], limits: {} })],
  ])('takes a success with %s for a lost answer of the list, which is read again', async (_name, body) => {
    answers(200, body);
    const error = await loadContacts(TOKEN).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect(contactAnswerLost(error)).toBe(true);
    expect(contactReadingPasses(error)).toBe(true);
    // Nothing of the body is in the message.
    expect((error as Error).message).not.toContain('Anna');
    expect((error as Error).message).not.toContain('bc1qanna');
  });

  it.each([
    ['a body cut off on the way', JSON.stringify(ANNA).slice(0, 30)],
    ['no body', ''],
    ['a list instead of the contact', JSON.stringify({ contacts: [ANNA], limits: LIMITS })],
  ])('takes a saved contact answered with %s for a lost answer: the list counts no longer', async (_name, body) => {
    answers(201, body);
    const created = await createContact(TOKEN, { name: 'Anna', addresses: ['bc1qanna'] }, false).catch(
      (caught: unknown) => caught,
    );
    expect(contactAnswerLost(created)).toBe(true);
    expect(contactListStale(created)).toBe(true);
    answers(200, body);
    const changed = await updateContact(TOKEN, 'c1', { name: 'Anna' }, 'v1').catch((caught: unknown) => caught);
    expect(contactAnswerLost(changed)).toBe(true);
    expect(contactListStale(changed)).toBe(true);
  });

  it('deletes with the version on the conditional route alone, whose answer has no body', async () => {
    answers(204, '');
    await expect(deleteContact(TOKEN, 'c1', 'v1')).resolves.toBeUndefined();
    expect(sent()).toEqual([
      ['POST', 'https://api.test/v1/wallet/contacts/c1/delete-unchanged', JSON.stringify({ version: 'v1' })],
    ]);
  });

  // An instance of wallet-api without the conditional delete has no such route (Nest answers 404 without a code).
  it('deletes nothing at an instance without the conditional route and asks for no other', async () => {
    answers(
      404,
      JSON.stringify({
        statusCode: 404,
        message: 'Cannot POST /v1/wallet/contacts/c1/delete-unchanged',
        error: 'Not Found',
      }),
    );
    const error = await deleteContact(TOKEN, 'c1', 'v1').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect(contactRefusal(error).text).toBe(CONTACT_UNAVAILABLE);
    expect(sent()).toHaveLength(1);
    expect(sent()[0][1]).toBe('https://api.test/v1/wallet/contacts/c1/delete-unchanged');
  });

  it('takes the contact for deleted only when wallet-api says that it is gone', async () => {
    answers(404, JSON.stringify({ statusCode: 404, code: 'ContactNotFound', message: 'ContactNotFound' }));
    await expect(deleteContact(TOKEN, 'c1', 'v1')).resolves.toBeUndefined();
    answers(409, JSON.stringify({ statusCode: 409, code: 'ContactChanged', message: 'ContactChanged' }));
    await expect(deleteContact(TOKEN, 'c1', 'v1')).rejects.toMatchObject({ statusCode: 409, code: 'ContactChanged' });
    expect(sent().every(([, url]) => String(url).endsWith('/delete-unchanged'))).toBe(true);
  });
});
