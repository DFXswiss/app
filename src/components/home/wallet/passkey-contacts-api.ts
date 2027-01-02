import { FeatureFlags } from '../../../config/feature-flags';
import { passkeyErrorCode } from './passkey-error-text';
import { walletAnswerText } from './passkey-submit';
import { isWalletFeatureEnabled } from './passkey-wallet-feature-switch';
import { walletContactRequest } from './wallet-client';

// The contact book of wallet-api (DFXswiss/wallet-api#416), for which the pinned @dfx.swiss/core has no WalletApi method
// yet. Everything the app knows of its routes, answers and codes stands in this file. wallet-api owns the names, the
// addresses, what an address is, whether it can be paid now and every limit; the app sends the text and shows the
// answer. Nothing of it is kept on the device: the lists live in the memory of the page that shows them. The file has no
// UI, so any wallet screen can read the list (loadContacts) and find the contact of an address (contactOf).
//   GET  wallet/contacts             -> ContactBook, ordered by name
//   POST wallet/contacts             -> the contact   400 the codes of MESSAGES, 409 ContactLimit, ContactAddressDuplicate
//   POST wallet/contacts/:id         -> the contact; `addresses` replaces the whole list   the same, 404 ContactNotFound
//        A field that is left out stays as wallet-api has it; at least one has to be there.
//        `version`, always: the version of the contact the change was made from. wallet-api makes the change only while
//        the contact still has it (409 ContactChanged), and answers a repeated request with the contact. An instance
//        of wallet-api that does not know the field refuses it (400) and writes nothing.
//   POST wallet/contacts/:id/delete-unchanged { version } -> nothing   404 ContactNotFound, 409 ContactChanged
//        The version of the contact the user was asked about: wallet-api deletes it only while it still has that
//        version. An instance that does not know the conditional delete has no such route: it answers 404 without the
//        code ContactNotFound and deletes nothing.
// Every route: 429 ContactsRateLimited.
// The version and the conditional delete are DFXswiss/wallet-api#477. The app never sends a change or a delete of a
// contact without its version, and never repeats a refused one without: the unconditional
// `POST wallet/contacts/:id/delete` and a change without `version` are not used (two devices would overwrite each other
// without a word).

// wallet-api's signal in `features` of GET /v1/wallet/config that every change of a contact is pushed as the event
// `contacts` (passkey-live.ts). The wallet-api that names it is the one whose contacts have a `version` and that has
// `delete-unchanged` (DFXswiss/wallet-api#477). The older signal `contacts` names the routes alone; a wallet-api with
// only that one neither pushes nor compares.
export const CONTACTS_FEATURE = 'contactEvents';

// Whether the wallet has a contact book with this config of wallet-api: only where a change of a contact reaches every
// open wallet as an event. That takes wallet-api's signal above, its event stream (`liveUpdates`, which the event
// travels on) and the app's own use of that stream (switch walletLiveUpdates, which is no switch of the contact book).
// Where one of them is missing the wallet works as without a contact book, and asks no contact route.
export function contactBookOffered(config: unknown): boolean {
  return (
    FeatureFlags.walletLiveUpdates &&
    isWalletFeatureEnabled(config, CONTACTS_FEATURE) &&
    isWalletFeatureEnabled(config, 'liveUpdates')
  );
}

export interface ContactAddress {
  id: string;
  // Normalised by wallet-api: what the destination check and the send routes take. A Lightning address is name@host in
  // lower case, which the destination check answers as `address`; its `normalized` is the URL behind it.
  address: string;
  kind: string;
  family: string;
  // A key of `networks` of GET /v1/wallet/config.
  network: string;
  usable: boolean;
  reason?: string;
  // When wallet-api stored this address (ISO 8601); another address of the contact has a time of its own.
  created: string;
}

export interface Contact {
  id: string;
  name: string;
  // Another text whenever the name or the addresses are other ones. Every change and delete names it.
  version: string;
  addresses: ContactAddress[];
}

export interface ContactBook {
  contacts: Contact[];
  limits: { contacts: number; addressesPerContact: number; nameLength: number };
}

// What the user typed; wallet-api checks and normalises it.
export interface ContactEntry {
  name: string;
  addresses: string[];
}

// What an address is, in the words of the wallet; a kind wallet-api adds later shows its address alone.
const KINDS: Record<string, string> = {
  bitcoinAddress: 'Bitcoin address',
  sparkAddress: 'Spark address',
  lightningAddress: 'Lightning address',
};

export function contactKind(kind: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(KINDS, kind) ? KINDS[kind] : undefined;
}

export const CONTACT_OTHER_NETWORK = 'Belongs to a network that is not in use now.';
export const CONTACT_UNSUPPORTED = 'Cannot be paid from this wallet at the moment.';

// Why wallet-api says an address cannot be paid now; a reason it adds later reads like the general one.
export function contactReason(reason: string | undefined): string {
  return reason === 'otherNetwork' ? CONTACT_OTHER_NETWORK : CONTACT_UNSUPPORTED;
}

// Whether an address can be paid now: only wallet-api's `true` says so, any other value does not.
export function contactUsable({ usable }: ContactAddress): boolean {
  return usable === true;
}

export const CONTACT_GONE = 'This contact no longer exists.';
export const CONTACT_ADDRESS_GONE = 'This address is no longer saved in this contact. Choose an address.';
export const CONTACT_CHANGED =
  'This contact was changed on another device. Nothing was saved. Check it and save again.';
// The same refusal for a delete: the question named a contact that is another one by now.
export const CONTACT_DELETE_CHANGED =
  'This contact was changed on another device. It was not deleted. Check it and delete again.';

// An instance of wallet-api that does not know the version of a change or the conditional delete refused the request
// and wrote nothing (a rolling deployment or a rollback). The app does not send the request in another form.
export const CONTACT_UNAVAILABLE = 'Your contacts cannot be changed at the moment. Please try again later.';

// wallet-api's refusals, each with what the user can do. A code that is not here shows wallet-api's own sentence.
const MESSAGES: Record<string, string> = {
  BadRequest: CONTACT_UNAVAILABLE,
  ContactNameInvalid: 'This name is too long or not valid. Enter another name.',
  ContactAddressesInvalid: 'Enter at least one address.',
  ContactAddressLimit: 'This contact has too many addresses.',
  ContactAddressUnrecognized: 'This is not a Bitcoin, Spark or Lightning address.',
  ContactAddressNotReusable: 'This can be paid only once, so it cannot be saved. Enter an address instead.',
  ContactAddressUnsupported: 'This kind of address cannot be saved.',
  ContactAddressDuplicate: 'This address is entered twice or already saved.',
  ContactLimit: 'Your contact book is full. Delete a contact to add another.',
  ContactNotFound: CONTACT_GONE,
  ContactChanged: CONTACT_CHANGED,
  ContactsRateLimited: 'Too many changes in a short time. Please wait a moment and try again.',
  PlaintextSecretRefused: 'This looks like a private key or recovery words. It was not saved.',
};

export interface ContactRefusal {
  // An English source, translated on screen.
  text: string;
  // The position of the address the refusal is about.
  index?: number;
  // The name was refused.
  name?: boolean;
  // The contact that has the address already.
  owner?: { id: string; name: string };
}

const ANOTHER_CONTACT = 'This address is already saved in another contact.';

// Whether the instance that answered has no such route: a 404 that is not wallet-api's own ContactNotFound.
function contactRouteMissing(error: unknown): boolean {
  return (
    (error as { statusCode?: unknown } | null)?.statusCode === 404 && passkeyErrorCode(error) !== 'ContactNotFound'
  );
}

export function contactRefusal(error: unknown): ContactRefusal {
  const code = passkeyErrorCode(error) ?? '';
  const text = contactRouteMissing(error)
    ? CONTACT_UNAVAILABLE
    : Object.prototype.hasOwnProperty.call(MESSAGES, code)
      ? MESSAGES[code]
      : walletAnswerText(error);
  // The two fields wallet-api puts beside the code. The pinned @dfx.swiss/core does not pass them on (its ApiException
  // knows neither); entryRefusal finds the same without them.
  const { index, contact: owner } = (error ?? {}) as { index?: number; contact?: { id: string; name: string } };
  return {
    text: owner ? ANOTHER_CONTACT : text,
    ...(index !== undefined ? { index } : {}),
    ...(code === 'ContactNameInvalid' ? { name: true } : {}),
    ...(owner ? { owner } : {}),
  };
}

// The refusals about one address of an entry.
const ABOUT_AN_ADDRESS = [
  'ContactAddressUnrecognized',
  'ContactAddressNotReusable',
  'ContactAddressUnsupported',
  'ContactAddressDuplicate',
];

// The refusal of an entry, with the address it is about where the answer did not name it: for a duplicate the contact
// of wallet-api's list that has the address, or the address entered twice; else the only address that is new. With
// several new addresses the refusal stands without a field. `saved`: the contact as it was before the change. `load`
// reads the list for it: a place that shows contacts gives its own reading, so the list the refusal stands on is one of
// the readings of that place, in their order (passkey-contacts-reading.ts).
export async function entryRefusal(
  token: string,
  error: unknown,
  entry: ContactEntry,
  saved?: Contact,
  load: (token: string) => Promise<Pick<ContactBook, 'contacts'> | undefined> = loadContacts,
): Promise<ContactRefusal> {
  const refusal = contactRefusal(error);
  const code = passkeyErrorCode(error) ?? '';
  if (refusal.index !== undefined || !ABOUT_AN_ADDRESS.includes(code)) return refusal;
  const typed = entry.addresses.map((address) => address.toLowerCase());
  if (code === 'ContactAddressDuplicate') {
    const twice = typed.findIndex((address, position) => typed.indexOf(address) < position);
    if (twice >= 0) return { ...refusal, index: twice };
    const book = await load(token).catch(() => undefined);
    for (const { id, name, addresses } of book?.contacts ?? []) {
      const index = typed.findIndex((address) => addresses.some((item) => item.address.toLowerCase() === address));
      if (id !== saved?.id && index >= 0) return { text: ANOTHER_CONTACT, index, owner: { id, name } };
    }
  }
  const known = (saved?.addresses ?? []).map((item) => item.address.toLowerCase());
  const [only, ...more] = typed.flatMap((address, position) => (known.includes(address) ? [] : [position]));
  return more.length === 0 ? { ...refusal, index: only } : refusal;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

// Whether an answer is a contact the app can show, change and delete: its id, its name, its version and its addresses.
function isContact(value: unknown): value is Contact {
  return (
    isRecord(value) &&
    isText(value.id) &&
    typeof value.name === 'string' &&
    isText(value.version) &&
    Array.isArray(value.addresses) &&
    value.addresses.every((item) => isRecord(item) && isText(item.id) && isText(item.address))
  );
}

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0;

// The three limits the pages count with: without one of them a form would offer no further address, or any number.
function isLimits(value: unknown): value is ContactBook['limits'] {
  return isRecord(value) && isCount(value.contacts) && isCount(value.addressesPerContact) && isCount(value.nameLength);
}

function isBook(value: unknown): value is ContactBook {
  return isRecord(value) && Array.isArray(value.contacts) && value.contacts.every(isContact) && isLimits(value.limits);
}

// A success whose body is not what the route answers (cut off on the way: the pinned DfxHttpClient then resolves with
// undefined or with a part) is a lost answer: what wallet-api did is not known, and nothing of it is shown or kept.
function read<T>(answer: unknown, isRight: (value: unknown) => value is T): T {
  if (isRight(answer)) return answer;
  throw Object.assign(new Error('Network error: the answer of the contact book cannot be read'), { statusCode: 0 });
}

export async function loadContacts(token: string): Promise<ContactBook> {
  return read(await walletContactRequest<unknown>(token, { url: 'wallet/contacts', method: 'GET' }), isBook);
}

// The contact that has an address, compared letter by letter: `address` is one wallet-api answered (a payment, or
// `address ?? normalized` of the destination check), in the form of the addresses of the contacts. The app normalises
// nothing.
export function contactOf(contacts: Contact[], address: string): Contact | undefined {
  return contacts.find((contact) => contact.addresses.some((item) => item.address === address));
}

// wallet-api's order of the list: by name without regard to case, then by id.
const NAME_ORDER = new Intl.Collator('en', { sensitivity: 'accent' });

// The list with a contact wallet-api just answered in the place of the one it had, or as a new one, until the list is
// read again.
export function withContact(book: ContactBook, contact: Contact): ContactBook {
  const others = book.contacts.filter(({ id }) => id !== contact.id);
  const next = others.findIndex(
    ({ id, name }) => (NAME_ORDER.compare(contact.name, name) || (contact.id < id ? -1 : 1)) < 0,
  );
  const position = next < 0 ? others.length : next;
  return { ...book, contacts: [...others.slice(0, position), contact, ...others.slice(position)] };
}

const body = ({ name, addresses }: Partial<ContactEntry>) => ({
  ...(name !== undefined ? { name } : {}),
  ...(addresses ? { addresses: addresses.map((address) => ({ address })) } : {}),
});

function contactUrl(id: string): `wallet/contacts/${string}` {
  return `wallet/contacts/${encodeURIComponent(id)}`;
}

// Whether a contact of wallet-api's list is exactly the entry: its name and its addresses in their order, letter by
// letter. wallet-api keeps the order it was given, so the same addresses in another order are another contact.
function isEntry({ name, addresses }: Contact, entry: ContactEntry): boolean {
  return (
    name === entry.name.trim() &&
    addresses.length === entry.addresses.length &&
    addresses.every((item, position) => item.address === entry.addresses[position])
  );
}

// A new contact. `retry`: a contact was sent before and its answer was lost. When wallet-api then says that an address
// is saved already, the first request arrived only if the list shows exactly this contact, which is then the answer. An
// older contact of this name with other addresses, an address wallet-api stored in another form and a list that cannot
// be read prove nothing: the refusal stands.
export async function createContact(token: string, entry: ContactEntry, retry: boolean): Promise<Contact> {
  try {
    const request = { url: 'wallet/contacts', method: 'POST', data: body(entry) } as const;
    return read(await walletContactRequest<unknown>(token, request), isContact);
  } catch (caught) {
    if (!retry || passkeyErrorCode(caught) !== 'ContactAddressDuplicate') throw caught;
    const book = await loadContacts(token).catch(() => undefined);
    const created = book?.contacts.find((contact) => isEntry(contact, entry));
    if (created) return created;
    throw caught;
  }
}

// `change` names only what the user changed. `version`: the version of the contact the user made the change from, as
// wallet-api answered it. wallet-api refuses the change when another device saved one meanwhile (ContactChanged,
// contactChanged below). There is no change without it: an instance that does not know the field refuses the request,
// and the refusal stands.
export async function updateContact(
  token: string,
  id: string,
  change: Partial<ContactEntry>,
  version: string,
): Promise<Contact> {
  const data = { ...body(change), version };
  return read(await walletContactRequest<unknown>(token, { url: contactUrl(id), method: 'POST', data }), isContact);
}

// Whether wallet-api refused a change or a delete because the contact is no longer the one it was made from.
export function contactChanged(error: unknown): boolean {
  return passkeyErrorCode(error) === 'ContactChanged';
}

// A contact wallet-api no longer knows (deleted on another device) is gone as well. `version`: the version of the
// contact the user was asked about, as wallet-api answered it: wallet-api deletes nothing when another device changed
// the contact meanwhile (ContactChanged). The request goes to the conditional route alone. An instance without it
// answers 404 without wallet-api's code, which is no deleted contact and is handed on; the unconditional delete is
// never sent instead.
export async function deleteContact(token: string, id: string, version: string): Promise<void> {
  try {
    await walletContactRequest<unknown>(token, {
      url: `${contactUrl(id)}/delete-unchanged`,
      method: 'POST',
      data: { version },
    });
  } catch (caught) {
    if (passkeyErrorCode(caught) !== 'ContactNotFound') throw caught;
  }
}

// Whether a request got no answer, or one of a failing server, so the change may have been made.
export function contactAnswerLost(error: unknown): boolean {
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  return typeof status === 'number' && (status === 0 || status >= 500);
}

// Whether a reading of the list failed in a way that passes: no answer, a failing server, a request that timed out
// (408), too many requests (429), or an instance that has no such route (a 404 that is not wallet-api's own: during a
// rollout the next request may reach an instance that has it, and the wallet shows contacts only while wallet-api
// offers them). Any other refusal says the same the next time.
export function contactReadingPasses(error: unknown): boolean {
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  return contactAnswerLost(error) || status === 408 || status === 429 || contactRouteMissing(error);
}

// The refusals that are about the entry or the number of requests alone.
const LIST_STANDS = [
  'ContactNameInvalid',
  'ContactAddressesInvalid',
  'ContactAddressLimit',
  'ContactAddressUnrecognized',
  'ContactAddressNotReusable',
  'ContactAddressUnsupported',
  'ContactsRateLimited',
  'PlaintextSecretRefused',
];

// Whether wallet-api may have another list than the one read before, after a change that failed: after a lost answer, and
// after a refusal that speaks of the list (a contact that is gone, an address another contact has, a full book). A code
// that is not known counts as one of them.
export function contactListStale(error: unknown): boolean {
  return contactAnswerLost(error) || !LIST_STANDS.includes(passkeyErrorCode(error) ?? '');
}
