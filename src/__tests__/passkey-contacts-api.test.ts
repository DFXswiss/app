const mockRequest = jest.fn();
jest.mock('../components/home/wallet/wallet-client', () => ({
  walletContactRequest: (...args: unknown[]) => mockRequest(...args),
}));

import { ApiException } from '@dfx.swiss/core';
import { chooseContact, chosenContact, forgetChosenContact } from '../components/home/wallet/passkey-contact-choice';
import {
  CONTACT_GONE,
  CONTACT_OTHER_NETWORK,
  CONTACT_UNSUPPORTED,
  contactAnswerLost,
  contactKind,
  contactOf,
  contactReason,
  contactRefusal,
  createContact,
  deleteContact,
  entryRefusal,
  loadContacts,
  updateContact,
  type Contact,
} from '../components/home/wallet/passkey-contacts-api';
import de from '../translations/languages/de.json';

const TOKEN = 'wallet-token';
const refusal = (code: string, more: object = {}, statusCode = 400) =>
  Object.assign(new Error(code), { statusCode, code, userMessage: `wallet-api: ${code}`, retryable: false, ...more });
const contact = (id: string, name: string, ...addresses: string[]): Contact => ({
  id,
  name,
  addresses: addresses.map((address) => ({
    id: `${id}-${address}`,
    address,
    kind: 'bitcoinAddress',
    family: 'bitcoin',
    network: 'Bitcoin',
    usable: true,
    created: '2026-12-30T10:00:00.000Z',
  })),
});
const book = (...contacts: Contact[]) => ({
  contacts,
  limits: { contacts: 200, addressesPerContact: 10, nameLength: 64 },
});

beforeEach(() => {
  mockRequest.mockReset();
  forgetChosenContact();
});

describe('the routes', () => {
  it('reads, creates, changes and deletes with the session token; the text goes as typed', async () => {
    mockRequest.mockResolvedValue({ id: 'c1' });
    await loadContacts(TOKEN);
    expect(mockRequest).toHaveBeenLastCalledWith(TOKEN, { url: 'wallet/contacts', method: 'GET' });
    await createContact(TOKEN, { name: 'Anna', addresses: ['bc1q', 'a@b.ch'] }, false);
    const data = { name: 'Anna', addresses: [{ address: 'bc1q' }, { address: 'a@b.ch' }] };
    expect(mockRequest).toHaveBeenLastCalledWith(TOKEN, { url: 'wallet/contacts', method: 'POST', data });
    await updateContact(TOKEN, 'c/1', { name: 'Anna', addresses: ['bc1q', 'a@b.ch'] });
    expect(mockRequest).toHaveBeenLastCalledWith(TOKEN, { url: 'wallet/contacts/c%2F1', method: 'POST', data });
    await deleteContact(TOKEN, 'c1');
    expect(mockRequest).toHaveBeenLastCalledWith(TOKEN, { url: 'wallet/contacts/c1/delete', method: 'POST' });
  });

  it('takes a contact that is gone already as deleted, and hands every other refusal on', async () => {
    mockRequest.mockRejectedValueOnce(refusal('ContactNotFound', {}, 404));
    await expect(deleteContact(TOKEN, 'c1')).resolves.toBeUndefined();
    const limited = refusal('ContactsRateLimited', {}, 429);
    mockRequest.mockRejectedValueOnce(limited);
    await expect(deleteContact(TOKEN, 'c1')).rejects.toBe(limited);
  });

  it('takes a duplicate of the same contact as created only after an answer was lost', async () => {
    const duplicate = refusal('ContactAddressDuplicate', {}, 409);
    const entry = { name: ' Anna ', addresses: ['BC1Q'] };
    mockRequest.mockRejectedValueOnce(duplicate);
    await expect(createContact(TOKEN, entry, false)).rejects.toBe(duplicate);
    expect(mockRequest).toHaveBeenCalledTimes(1);

    mockRequest.mockRejectedValueOnce(duplicate).mockResolvedValueOnce(book(contact('c1', 'Anna', 'bc1q')));
    await expect(createContact(TOKEN, entry, true)).resolves.toEqual({ id: 'c1', name: 'Anna' });
    // Another contact has the address: the duplicate stands.
    mockRequest.mockRejectedValueOnce(duplicate).mockResolvedValueOnce(book(contact('c2', 'Ben', 'bc1q')));
    await expect(createContact(TOKEN, entry, true)).rejects.toBe(duplicate);
  });

  it('knows an answer that was lost from a refusal', () => {
    expect(contactAnswerLost(new ApiException(0, 'Network error: x'))).toBe(true);
    expect(contactAnswerLost(refusal('BadRequest'))).toBe(false);
    expect(contactAnswerLost(null)).toBe(false);
  });
});

describe('the texts', () => {
  it('names the kinds and the reasons it knows', () => {
    expect(['bitcoinAddress', 'sparkAddress', 'lightningAddress', 'bolt11', 'constructor'].map(contactKind)).toEqual([
      'Bitcoin address',
      'Spark address',
      'Lightning address',
      undefined,
      undefined,
    ]);
    expect(contactReason('otherNetwork')).toBe(CONTACT_OTHER_NETWORK);
    expect(contactReason('unsupported')).toBe(CONTACT_UNSUPPORTED);
    expect(contactReason(undefined)).toBe(CONTACT_UNSUPPORTED);
  });

  it.each([
    'ContactNameInvalid',
    'ContactAddressesInvalid',
    'ContactAddressLimit',
    'ContactAddressUnrecognized',
    'ContactAddressNotReusable',
    'ContactAddressUnsupported',
    'ContactAddressDuplicate',
    'ContactLimit',
    'ContactNotFound',
    'ContactsRateLimited',
    'PlaintextSecretRefused',
  ])('has a translated sentence of its own for %s', (code) => {
    const { text, name } = contactRefusal(refusal(code));
    expect(text).not.toContain('wallet-api');
    // The caps are wallet-api's: no sentence names one.
    expect(text).not.toMatch(/\d/);
    expect((de['screens/home'] as Record<string, string>)[text]).toBeTruthy();
    expect(name).toBe(code === 'ContactNameInvalid' ? true : undefined);
  });

  it("shows wallet-api's own sentence for a code it does not know", () => {
    expect(contactRefusal(refusal('ContactNew')).text).toBe('wallet-api: ContactNew');
    expect(contactRefusal(undefined).text).toBeTruthy();
  });

  it('reads the position and the other contact where the client passes them on', () => {
    const owner = { id: 'c2', name: 'Ben' };
    expect(contactRefusal(refusal('ContactAddressDuplicate', { index: 1, contact: owner }))).toEqual({
      text: 'This address is already saved in another contact.',
      index: 1,
      owner,
    });
  });
});

describe('the address a refusal is about', () => {
  const entry = (...addresses: string[]) => ({ name: 'Anna', addresses });

  it('keeps the position wallet-api named, and a refusal that is about no address', async () => {
    await expect(
      entryRefusal(TOKEN, refusal('ContactAddressUnrecognized', { index: 1 }), entry('a', 'b')),
    ).resolves.toMatchObject({ index: 1 });
    const limit = await entryRefusal(TOKEN, refusal('ContactLimit'), entry('a'));
    expect(limit.index).toBeUndefined();
    await expect(entryRefusal(TOKEN, undefined, entry('a'))).resolves.not.toHaveProperty('index');
    expect(mockRequest).not.toHaveBeenCalled();
  });

  it('is the only new address, and unknown with several new ones', async () => {
    const wrong = refusal('ContactAddressUnrecognized');
    expect((await entryRefusal(TOKEN, wrong, entry('a'))).index).toBe(0);
    expect((await entryRefusal(TOKEN, wrong, entry('A', 'b'), contact('c1', 'Anna', 'a'))).index).toBe(1);
    expect((await entryRefusal(TOKEN, wrong, entry('a', 'b'))).index).toBeUndefined();
  });

  it('is the address entered twice', async () => {
    const twice = await entryRefusal(TOKEN, refusal('ContactAddressDuplicate'), entry('a', 'b', 'A'));
    expect(twice).toMatchObject({ index: 2 });
    expect(twice.owner).toBeUndefined();
    expect(mockRequest).not.toHaveBeenCalled();
  });

  it('is the address of another contact in the list, never of the contact itself', async () => {
    const own = contact('c1', 'Anna', 'a');
    mockRequest.mockResolvedValueOnce(book(own, contact('c2', 'Ben', 'x', 'b')));
    await expect(entryRefusal(TOKEN, refusal('ContactAddressDuplicate'), entry('a', 'c', 'B'), own)).resolves.toEqual({
      text: 'This address is already saved in another contact.',
      index: 2,
      owner: { id: 'c2', name: 'Ben' },
    });
    // The list does not show it, or cannot be read: the only new address stays marked, without a contact.
    mockRequest.mockResolvedValueOnce(book(own)).mockRejectedValueOnce(new Error('offline'));
    for (let turn = 0; turn < 2; turn += 1) {
      const answer = await entryRefusal(TOKEN, refusal('ContactAddressDuplicate'), entry('a', 'b'), own);
      expect(answer).toEqual({ text: 'This address is entered twice or already saved.', index: 1 });
    }
  });
});

it('finds the contact of an address letter by letter and normalises nothing', () => {
  const ben = contact('c2', 'Ben', 'x', 'bc1q');
  const contacts = [contact('c1', 'Anna', 'a'), ben];
  expect(contactOf(contacts, 'bc1q')).toBe(ben);
  for (const other of ['BC1Q', ' bc1q', 'bitcoin:bc1q', 'bc1', '']) expect(contactOf(contacts, other)).toBeUndefined();
  expect(contactOf([], 'bc1q')).toBeUndefined();
});

it('keeps the chosen contact in memory for its own session only, until it is forgotten', () => {
  const anna = { name: 'Anna', address: 'bc1q' };
  expect(chosenContact(TOKEN)).toBeUndefined();
  chooseContact(TOKEN, anna);
  expect(chosenContact(TOKEN)).toBe(anna);
  expect(chosenContact('other')).toBeUndefined();
  expect(chosenContact(undefined)).toBeUndefined();
  forgetChosenContact();
  expect(chosenContact(TOKEN)).toBeUndefined();
  expect(CONTACT_GONE).toBe('This contact no longer exists.');
});
