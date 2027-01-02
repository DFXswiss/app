import { useContext, useEffect, useId, useRef, useState, type JSX, type ReactNode } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import type { ChosenContact } from './passkey-contact-choice';
import {
  CONTACT_ADDRESS_GONE,
  CONTACT_DELETE_CHANGED,
  CONTACT_GONE,
  contactAnswerLost,
  contactChanged,
  contactKind,
  contactListStale,
  contactReason,
  contactRefusal,
  contactUsable,
  createContact,
  deleteContact,
  entryRefusal,
  updateContact,
  withContact,
  type Contact,
  type ContactAddress,
  type ContactBook,
  type ContactRefusal,
} from './passkey-contacts-api';
import { useContactReading } from './passkey-contacts-reading';
import { GlassDesignContext } from './passkey-glass/context';
import { GlassIcon } from './passkey-glass/page-parts';
import PasskeySheet from './passkey-sheet';
import { GLASS_CONTACT_ICON, GLASS_EDIT_ICON } from './passkey-wallet-icons';

// The contact book of the wallet (/wallet/contacts, both designs): the list with its search, a contact's addresses to
// choose from, adding, editing and deleting. wallet-api stores and checks everything (passkey-contacts-api.ts); this
// page keeps the list only while it is shown. It needs no key of the wallet, so every kind of account has it alike.
// A change of another device is read at the occasions of passkey-contacts-reading.ts, and before an address goes to the
// send page.

const PRIMARY =
  'min-h-[52px] w-full rounded-[12px] border-0 bg-dfxBlue-800 px-4 text-base font-semibold text-white disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dfxBlue-800';
const DANGER =
  'min-h-[52px] w-full rounded-[12px] border-0 bg-dfxRedBlue-400 px-4 text-base font-semibold text-white disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dfxBlue-800';
const SECONDARY =
  'min-h-[52px] w-full rounded-[12px] border border-dfxGray-500 bg-white px-4 text-base disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800';
const FIELD =
  'mt-1 w-full rounded-[12px] border border-dfxGray-500 bg-white px-4 py-3 text-base text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800';
const ROW =
  'flex min-h-[60px] min-w-0 flex-1 items-center gap-3 border-0 px-4 py-3 text-left disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2';
const SUB = 'block text-sm font-normal leading-[1.43] text-dfxGray-800';
const ALERT = 'my-3 break-words text-dfxRedBlue-400';

// The name and the addresses are no login: no password manager offers to fill or to keep them.
const PLAIN_FIELD = {
  autoComplete: 'off',
  'data-1p-ignore': 'true',
  'data-lpignore': 'true',
  'data-form-type': 'other',
} as const;

function useText(): (key: string, values?: Record<string, string>) => string {
  const { translate } = useSettingsContext();
  return (key, values) => translate('screens/home', key, values);
}

// White rows in the glass design, gray ones without it.
function Rows({ label, children }: { label: string; children: ReactNode }): JSX.Element {
  const glass = useContext(GlassDesignContext) !== null;
  return (
    <ul aria-label={label} className={glass ? 'passkey-row-card' : 'overflow-hidden rounded-[16px] bg-dfxGray-300'}>
      {children}
    </ul>
  );
}

const ITEM = 'flex items-center border-dfxGray-400 [&+li]:border-t';

// The main button of a step: at the lower edge of a page of the glass design.
function Foot({ children }: { children: ReactNode }): JSX.Element {
  const glass = useContext(GlassDesignContext) !== null;
  return <div className={`${glass ? 'passkey-step-actions' : 'mt-5'} grid gap-3`}>{children}</div>;
}

const addressesOf = (contact: Contact) => contact.addresses.map(({ address }) => address);
const sameTexts = (one: string[], other: string[]) =>
  one.length === other.length && one.every((text, position) => text === other[position]);

interface ContactFormProps {
  token: string;
  // The contact to change, in the newest state the page knows; none adds one.
  contact?: Contact;
  // The address of a new contact.
  address?: string;
  limits?: ContactBook['limits'];
  // The newest list the place of the form knows: the contact a refusal names is always one of it.
  contacts?: Contact[];
  // A reading of the place, as one of its own (passkey-contacts-reading.ts): the list it or a reading begun after it
  // answered meanwhile, nothing when none has answered yet, and the failure of the reading that failed. The form reads
  // no list of its own for what it shows, so the order of the place's readings holds for it too (createContact alone
  // reads one, to tell whether a repeated save arrived, and answers it like the save itself).
  // `token`: the session of the step that asks; a place in another session by then reads nothing and answers nothing.
  onRead: (token: string) => Promise<Contact[] | undefined>;
  returnFocus?: HTMLElement | null;
  // The contact as wallet-api stored it; `sent` is false when nothing was changed, so it is only what the page knew.
  onSaved: (contact: Contact, sent: boolean) => void;
  // A save failed in a way that leaves the list known before in doubt (contactListStale).
  onStale: () => void;
  // wallet-api saved nothing because another device changed the contact first: the list is to be read now.
  onConflict: () => void;
  // The contact that has an address already, loaded to be changed.
  onOpen: (contact: Contact) => void;
  onDelete?: () => void;
  // The way back of a step of the page; a sheet has its X.
  onBack?: () => void;
  onClose: () => void;
}

// The name and the addresses of a contact, as the user types them. wallet-api says what is wrong and which address it is
// about: that field is marked and takes the focus.
// A save sends only what the user changed, so nothing else of the contact is written over. When the contact turns out to
// be another one meanwhile (changed on another device), the fields without a change of the user show its new state, and
// the ones with a change stay and say what is saved now.
export function PasskeyContactForm({
  token,
  contact,
  address,
  limits,
  contacts,
  onRead,
  returnFocus,
  onSaved,
  onStale,
  onConflict,
  onOpen,
  onDelete,
  onBack,
  onClose,
}: ContactFormProps): JSX.Element {
  const t = useText();
  const id = useId();
  const nextKey = useRef(1);
  const [name, setName] = useState(contact?.name ?? '');
  const [fields, setFields] = useState(() =>
    (contact ? addressesOf(contact) : [address ?? '']).map((text) => ({
      key: nextKey.current++,
      text,
    })),
  );
  // The state of the contact the fields were last compared with.
  const [known, setKnown] = useState(contact);
  // The fields the user had changed when a newer state of the contact had another value for them.
  const [overtaken, setOvertaken] = useState({ name: false, addresses: false });
  // The fields that were sent without an answer: what wallet-api has of them is not known, so they are sent again.
  const [unsure, setUnsure] = useState({ name: false, addresses: false });
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<ContactRefusal>();
  // The key of the address field the refusal is about.
  const [wrong, setWrong] = useState<number>();
  const retry = useRef(false);
  // The list of now, and the lists the refusal met: the one that stood when it was answered and the one the attempt read
  // for it. Only a newer one says that no other contact has the address.
  const list = useRef(contacts);
  list.current = contacts;
  const listAt = useRef<(Contact[] | undefined)[]>([contacts]);
  // The list a reading of the place answered to the attempt that runs.
  const answered = useRef<Contact[]>();
  // The session of now: a step that began in another one ends without a trace, so nothing of one account is read,
  // shown or saved into the place of another.
  const session = useRef(token);
  session.current = token;
  // The address the refusal is about, as it was sent.
  const refused = useRef<string>();
  const mounted = useRef(true);
  const form = useRef<HTMLDivElement>(null);
  const added = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // The field that was refused takes the focus, and so does a new address field.
  useEffect(() => {
    if (refusal) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [refusal]);
  useEffect(() => {
    if (added.current) form.current?.querySelector<HTMLElement>('li:last-of-type input')?.focus();
    added.current = false;
  }, [fields.length]);

  const typed = fields.filter((field) => field.text.trim() !== '');
  const entry = { name, addresses: typed.map((field) => field.text.trim()) };
  const differs = {
    name: name !== known?.name,
    addresses: known === undefined || !sameTexts(entry.addresses, addressesOf(known)),
  };
  const changed = { name: differs.name || unsure.name, addresses: differs.addresses || unsure.addresses };

  // The list was read again under the open form (set while rendering, so no older state is ever shown or sent).
  if (contact && known && contact !== known) {
    const now = addressesOf(contact);
    const renamed = contact.name !== known.name;
    const moved = !sameTexts(now, addressesOf(known));
    setKnown(contact);
    if (!changed.name) setName(contact.name);
    if (moved && !changed.addresses) {
      setFields((all) => now.map((text, position) => ({ key: all[position]?.key ?? nextKey.current++, text })));
    }
    setOvertaken((before) => ({
      name: before.name || (renamed && changed.name),
      addresses: before.addresses || (moved && changed.addresses),
    }));
  }
  // What a save would replace although the user has not seen it in the field.
  const savedName = overtaken.name && differs.name ? known?.name : undefined;
  const savedAddresses = overtaken.addresses && differs.addresses && known ? addressesOf(known) : undefined;

  // `action` answers what stands in the way, or nothing.
  async function attempt(action: () => Promise<ContactRefusal | undefined>): Promise<void> {
    setBusy(true);
    setRefusal(undefined);
    setWrong(undefined);
    answered.current = undefined;
    const next = await action();
    if (!mounted.current) return;
    if (session.current !== token) {
      setBusy(false);
      return;
    }
    listAt.current = [list.current, answered.current];
    refused.current = next?.index === undefined ? undefined : typed[next.index]?.text.trim();
    setRefusal(next);
    setWrong(next?.index === undefined ? undefined : typed[next.index]?.key);
    setBusy(false);
  }

  // The list of the place, read now as one of its readings. Without an answer the list the place knows stands in, and
  // the reading stays owed there, so the list that follows says the rest.
  async function readList(): Promise<Contact[]> {
    const now = await onRead(token);
    if (now) answered.current = now;
    return now ?? list.current ?? [];
  }

  const save = () =>
    attempt(async () => {
      // Nothing was changed, so nothing is sent: wallet-api refuses a change without a field.
      if (contact && !changed.name && !changed.addresses) {
        onSaved(contact, false);
        return undefined;
      }
      let saved: Contact;
      try {
        // With the version of the state the fields were made from: the one the form shows and warns about. wallet-api
        // then saves nothing when another device saved a change that has not arrived here yet.
        saved = contact
          ? await updateContact(
              token,
              contact.id,
              {
                ...(changed.name ? { name } : {}),
                ...(changed.addresses ? { addresses: entry.addresses } : {}),
              },
              contact.version,
            )
          : await createContact(token, entry, retry.current);
      } catch (caught) {
        // A form that was left knows the session of now no longer: it asks its place for nothing.
        if (!mounted.current || session.current !== token) return undefined;
        if (contactAnswerLost(caught)) {
          retry.current = true;
          setUnsure(changed);
        }
        if (contactListStale(caught)) onStale();
        // The entry stays as the user typed it, and the list is read now: the form then shows the contact as it is
        // saved and names what a save would replace, and the user decides.
        if (contactChanged(caught)) onConflict();
        return entryRefusal(token, caught, entry, contact, async () => ({
          contacts: await readList().catch(() => list.current ?? []),
        }));
      }
      if (mounted.current && session.current === token) onSaved(saved, true);
      return undefined;
    });

  const openOwner = (ownerId: string) =>
    attempt(async () => {
      try {
        const owner = (await readList()).find((item) => item.id === ownerId);
        if (!mounted.current || session.current !== token) return undefined;
        if (!owner) return { text: CONTACT_GONE };
        if (mounted.current) onOpen(owner);
        return undefined;
      } catch (caught) {
        return contactRefusal(caught);
      }
    });

  const alertId = `${id}-alert`;
  // The contact a refusal names is always one of the list the place knows now, never one a request of the form answered:
  // another device may rename or delete it under the open form, or take the address out of it, and the list follows
  // that in the order of the place's readings. It is the other contact that has the refused address in that list,
  // compared as entryRefusal compares it (a refusal without its address keeps the contact it names while that exists).
  // When none has it in a list newer than the refusal, the refusal holds no longer (set while rendering, so a contact
  // that is gone or has the address no more is never named); in the list the refusal met, it stands without a contact
  // until the reading owed for it answers.
  const named = refusal?.owner;
  const newer = contacts !== undefined && !listAt.current.includes(contacts);
  const held = refused.current?.toLowerCase();
  const current =
    named && contacts
      ? held === undefined
        ? contacts.find((item) => item.id === named.id)
        : contacts.find(
            (item) => item.id !== contact?.id && item.addresses.some(({ address }) => address.toLowerCase() === held),
          )
      : undefined;
  if (named && newer && !current) {
    setRefusal(undefined);
    setWrong(undefined);
  }
  const owner = named && contacts ? current && { id: current.id, name: current.name } : named;
  return (
    <PasskeySheet
      title={t(contact ? 'Edit contact' : 'Add contact')}
      busy={busy}
      returnFocus={returnFocus}
      onBack={onBack}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div ref={form}>
        <label className="block text-sm font-semibold">
          {t('Name')}
          <input
            className={FIELD}
            value={name}
            {...PLAIN_FIELD}
            required
            aria-required
            aria-invalid={refusal?.name}
            aria-describedby={refusal?.name ? alertId : undefined}
            disabled={busy}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <ul className="mt-4 grid gap-4" aria-label={t('Addresses')}>
          {fields.map(({ key, text }, position) => (
            <li key={key}>
              <label className="block text-sm font-semibold">
                {fields.length === 1 ? t('Address') : t('Address {{number}}', { number: String(position + 1) })}
                <input
                  className={`${FIELD} font-mono text-sm`}
                  value={text}
                  {...PLAIN_FIELD}
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder={t('Bitcoin, Spark or Lightning address')}
                  aria-invalid={wrong === key || undefined}
                  aria-describedby={wrong === key ? alertId : undefined}
                  disabled={busy}
                  onChange={(event) => {
                    const next = event.target.value;
                    setFields((all) => all.map((field) => (field.key === key ? { key, text: next } : field)));
                  }}
                />
              </label>
              {fields.length > 1 ? (
                <button
                  type="button"
                  className="min-h-[44px] text-sm font-semibold underline focus-visible:outline focus-visible:outline-2"
                  aria-label={t('Remove address {{number}}', { number: String(position + 1) })}
                  disabled={busy}
                  onClick={() => setFields((all) => all.filter((field) => field.key !== key))}
                >
                  {t('Remove')}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
        {limits === undefined || fields.length < limits.addressesPerContact ? (
          <button
            type="button"
            className="mt-2 min-h-[44px] text-sm font-semibold underline focus-visible:outline focus-visible:outline-2"
            disabled={busy}
            onClick={() => {
              added.current = true;
              setFields((all) => [...all, { key: nextKey.current++, text: '' }]);
            }}
          >
            {t('Add another address')}
          </button>
        ) : null}
        {savedName !== undefined || savedAddresses ? (
          <div
            role="alert"
            className="my-3 rounded-[16px] border border-dfxGray-500 px-4 py-3 text-sm leading-[1.43]"
            data-testid="passkey-contact-overtaken"
          >
            <p className="font-semibold">
              {t('This contact was changed in the meantime. If you save, your entry replaces what is saved now:')}
            </p>
            {savedName !== undefined ? <p className="mt-1 [overflow-wrap:anywhere]">{savedName}</p> : null}
            {savedAddresses?.map((text) => (
              <p key={text} className="mt-1 break-all font-mono">
                {text}
              </p>
            ))}
          </div>
        ) : null}
        {refusal ? (
          <div role="alert" id={alertId} className={ALERT} data-testid="passkey-contact-error">
            <p>{t(refusal.text)}</p>
            {owner ? (
              <button
                type="button"
                className="min-h-[44px] text-left font-semibold underline [overflow-wrap:anywhere]"
                disabled={busy}
                onClick={() => void openOwner(owner.id)}
              >
                {t('Open {{name}}', { name: owner.name })}
              </button>
            ) : null}
          </div>
        ) : null}
        <Foot>
          <button
            type="button"
            className={PRIMARY}
            disabled={busy || name.trim() === '' || typed.length === 0}
            onClick={() => void save()}
          >
            {t(busy ? 'Saving…' : 'Save')}
          </button>
          {onDelete ? (
            <button type="button" className={`${SECONDARY} text-dfxRedBlue-400`} disabled={busy} onClick={onDelete}>
              {t('Delete contact')}
            </button>
          ) : null}
        </Foot>
      </div>
    </PasskeySheet>
  );
}

// `contact` is the newest state the page knows. `gone`: the step before ended because its contact no longer exists.
// `changed`: the address the user chose is no longer one of the contact.
type View =
  | { name: 'list'; gone?: boolean }
  | { name: 'choose'; contact: Contact; changed?: boolean }
  | { name: 'form'; contact?: Contact }
  | { name: 'delete'; contact: Contact };

interface PasskeyContactsProps {
  token: string;
  // Starts a payment to an address; undefined while the wallet cannot send now.
  onChoose?: (contact: ChosenContact) => void;
}

// It always stands on a page of the wallet, whose Back leaves it from the list; the steps inside lead back themselves.
export default function PasskeyContacts({ token, onChoose }: PasskeyContactsProps): JSX.Element {
  const t = useText();
  const [view, setView] = useState<View>({ name: 'list' });
  const [book, setBook] = useState<ContactBook>();
  // Why the last reading of the list failed, and why wallet-api refused to delete.
  const [error, setError] = useState<string>();
  const [refused, setRefused] = useState<string>();
  const [search, setSearch] = useState('');
  // What just happened, for the live region of the list.
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);
  // A change failed in a way that leaves the list known here in doubt (contactListStale).
  const stale = useRef(false);
  // The last reading failed or counts no longer, so the list may miss a change: the way back to it reads again.
  const behind = useRef(false);
  // What waits for the newest reading: the result of a change, and the address the user chose to pay.
  const result = useRef<string | undefined>(undefined);
  const wanted = useRef<{ id: string; address: string } | undefined>(undefined);
  // The readings that answered so far with the list of the last one, and the failure of the last reading that failed.
  const answers = useRef<{ count: number; contacts?: Contact[] }>({ count: 0 });
  const failure = useRef<{ error: unknown }>();
  // The session of now, for a step that ends after it changed.
  const session = useRef(token);
  session.current = token;
  // The address whose reading runs, and whether the user asked for the list again.
  const [waiting, setWaiting] = useState<string>();
  const [again, setAgain] = useState(false);
  // Whether the wallet can send is asked when the answer is there, not when the user chose.
  const choose = useRef(onChoose);
  choose.current = onChoose;

  // The newest reading ended: what waited for it is due.
  function settle(): typeof wanted.current {
    const asked = wanted.current;
    wanted.current = undefined;
    setWaiting(undefined);
    setAgain(false);
    if (result.current) setMessage(result.current);
    result.current = undefined;
    return asked;
  }

  function take(answer: ContactBook): void {
    behind.current = false;
    answers.current = { count: answers.current.count + 1, contacts: answer.contacts };
    setError(undefined);
    setBook(answer);
    const asked = settle();
    const find = (id: string) => answer.contacts.find((contact) => contact.id === id);
    const holder = asked && find(asked.id);
    const item = holder?.addresses.find(({ address }) => address === asked?.address);
    // Only an address that wallet-api just answered as payable goes on to the send page.
    if (holder && item && contactUsable(item) && choose.current) {
      choose.current({ name: holder.name, address: item.address });
      return;
    }
    // An open step goes on with the contact as it is now, and ends when the contact is gone.
    setView((step) => {
      const id = asked?.id ?? ('contact' in step ? step.contact?.id : undefined);
      if (id === undefined) return step;
      const contact = find(id);
      if (!contact) return { name: 'list', gone: true };
      return asked ? { name: 'choose', contact, changed: !item } : ({ ...step, contact } as View);
    });
  }

  // A reading nobody asked for leaves what the page says until its answer. While a contact is being deleted nothing is
  // read: the list is read after it anyway.
  const { read, begin } = useContactReading(busy ? undefined : token, take, (caught) => {
    behind.current = true;
    failure.current = { error: caught };
    settle();
    setError(contactRefusal(caught).text);
  });

  // A reading for the form (onRead): the list this reading or one begun after it answered meanwhile. A reading that
  // begins ends every older one, so a list that arrives while this one runs is never an older one.
  // `asked`: the session the form asks for. A step of the form that began in another session than the one of now reads
  // nothing and gets no list: the list of one account never reaches the page or the form of another.
  async function readForForm(asked: string): Promise<Contact[] | undefined> {
    if (asked !== session.current) return undefined;
    const { count } = answers.current;
    failure.current = undefined;
    await read(asked, true);
    if (asked !== session.current) return undefined;
    if (answers.current.count !== count) return answers.current.contacts;
    const failed = failure.current as { error: unknown } | undefined;
    if (failed) throw failed.error;
    return undefined;
  }

  // `due`: what the page shows stands on this reading, so it is owed until one answers (read of useContactReading).
  function load(due = false): void {
    setError(undefined);
    void read(token, due);
  }

  useEffect(() => load(), []);

  function show(next: View): void {
    setError(undefined);
    setRefused(undefined);
    setMessage(undefined);
    result.current = undefined;
    wanted.current = undefined;
    setWaiting(undefined);
    setAgain(false);
    setView(next);
  }

  const contacts = book?.contacts ?? [];

  // A contact wallet-api just answered takes its place in the list at once.
  function put(contact: Contact): void {
    setBook((shown) => shown && withContact(shown, contact));
  }

  // Reads the list again. While the known one is in doubt it is not shown meanwhile, nor when the reading fails: the page
  // says that it loads, or why it could not, as when it opens.
  function reread(due = false): void {
    if (stale.current) setBook(undefined);
    stale.current = false;
    load(due);
  }

  // Back to the list without a change.
  function list(): void {
    show({ name: 'list' });
    if (stale.current || behind.current) reread();
  }

  // Back to the list after a change, which the list shows already: it is read again, as wallet-api answers it now, and
  // stays as it is when that fails. The result comes after the list, so the live region is there before its text, and not
  // at all once a newer change has begun, whose own result counts. The answer of the change may be older than a list
  // that was shown already (another device deleted the contact meanwhile), so this reading is owed: a failure that
  // passes is repeated until a list answers.
  function changed(text: string): void {
    show({ name: 'list' });
    result.current = text;
    reread(true);
  }

  async function remove(contact: Contact): Promise<void> {
    const isNewest = begin();
    behind.current = true;
    setBusy(true);
    setRefused(undefined);
    let conflict = false;
    try {
      // With the version of the contact the question showed: wallet-api then deletes nothing when another device
      // saved a change that has not arrived here yet.
      await deleteContact(token, contact.id, contact.version);
      if (!isNewest()) return;
      setBook((shown) => shown && { ...shown, contacts: shown.contacts.filter((item) => item.id !== contact.id) });
      changed('Contact deleted.');
    } catch (caught) {
      stale.current = stale.current || contactListStale(caught);
      conflict = isNewest() && contactChanged(caught);
      if (isNewest()) setRefused(conflict ? CONTACT_DELETE_CHANGED : contactRefusal(caught).text);
    }
    setBusy(false);
    // The question stays and the list is read now: it then shows the contact as it is saved, and the user decides
    // again (take); when the contact is gone, the page says so.
    if (conflict) load();
  }

  // The list is read right before an address goes to the send page: one that another device changed or deleted meanwhile
  // is never paid (take), and without an answer nothing goes on.
  function pay({ id }: Contact, address: string): void {
    wanted.current = { id, address };
    setWaiting(address);
    load();
  }

  // One address that can be paid goes on at once; several, or one that cannot, are shown to choose from.
  function pick(contact: Contact): void {
    const [only, ...more] = contact.addresses;
    if (onChoose && more.length === 0 && only && contactUsable(only)) pay(contact, only.address);
    else show({ name: 'choose', contact });
  }

  const alertOf = (text?: string) =>
    text ? (
      <p role="alert" className={ALERT}>
        {t(text)}
      </p>
    ) : null;

  if (view.name === 'form') {
    const { contact } = view;
    return (
      <PasskeyContactForm
        key={contact?.id ?? 'new'}
        token={token}
        contact={contact}
        limits={book?.limits}
        contacts={book?.contacts}
        // Each only for the session the page shows: a step of the form may end after the session changed, also one of
        // a form that was left, and nothing of one account is read, shown or kept for another.
        onSaved={(saved, sent) => {
          if (token !== session.current) return;
          // What wallet-api did not answer never goes into the list: the contact may be gone by now.
          if (sent) put(saved);
          changed('Contact saved.');
        }}
        onStale={() => {
          if (token === session.current) stale.current = true;
        }}
        onConflict={() => {
          if (token === session.current) load();
        }}
        onRead={readForForm}
        // The contact is one of a reading of this page, so the readings that follow go on as they are.
        onOpen={(owner) => {
          if (token === session.current) show({ name: 'form', contact: owner });
        }}
        onDelete={contact ? () => show({ name: 'delete', contact }) : undefined}
        onBack={list}
        onClose={list}
      />
    );
  }

  if (view.name === 'delete') {
    const { contact } = view;
    // While the known list is in doubt the form would start from a contact that may be old.
    const back = () => (stale.current ? list() : show({ name: 'form', contact }));
    return (
      <PasskeySheet title={t('Delete contact')} busy={busy} onBack={back} onClose={back}>
        <div>
          <p className="text-base [overflow-wrap:anywhere]">{t('Delete {{name}}?', { name: contact.name })}</p>
          {/* The whole addresses: a name alone does not say which contact goes. */}
          <ul aria-label={t('Addresses')} className="mt-2 grid gap-1">
            {contact.addresses.map((item) => (
              <li key={item.id} className="break-all font-mono text-sm leading-[1.43]">
                {item.address}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm leading-[1.43] text-dfxGray-800">
            {t('Only the contact is deleted. Your payments stay as they are.')}
          </p>
          {alertOf(refused)}
          <Foot>
            <button type="button" className={DANGER} disabled={busy} onClick={() => void remove(contact)}>
              {t(busy ? 'Deleting…' : 'Delete')}
            </button>
            <button type="button" className={SECONDARY} disabled={busy} onClick={back}>
              {t('Cancel')}
            </button>
          </Foot>
        </div>
      </PasskeySheet>
    );
  }

  if (view.name === 'choose') {
    const { contact } = view;
    return (
      <PasskeySheet title={t('Choose an address')} onBack={list} onClose={list}>
        <div>
          <p className="mb-3 text-base font-semibold [overflow-wrap:anywhere]">{contact.name}</p>
          <p role="status" className="sr-only">
            {waiting === undefined ? '' : t('Loading…')}
          </p>
          {alertOf(error ?? (view.changed ? CONTACT_ADDRESS_GONE : undefined))}
          <Rows label={t('Addresses')}>
            {contact.addresses.map((item) => (
              <li key={item.id} className={ITEM}>
                <button
                  type="button"
                  className={ROW}
                  disabled={!onChoose || !contactUsable(item)}
                  aria-busy={waiting === item.address || undefined}
                  onClick={() => pay(contact, item.address)}
                >
                  <AddressText item={item} waiting={waiting === item.address} />
                </button>
              </li>
            ))}
          </Rows>
          <Foot>
            <button type="button" className={SECONDARY} onClick={() => show({ name: 'form', contact })}>
              {t('Edit contact')}
            </button>
          </Foot>
        </div>
      </PasskeySheet>
    );
  }

  const typed = search.trim().toLowerCase();
  const found = contacts.filter(
    (contact) =>
      contact.name.toLowerCase().includes(typed) ||
      contact.addresses.some((item) => item.address.toLowerCase().includes(typed)),
  );
  const empty = book?.contacts.length === 0;
  // The result of an earlier change says nothing about the contact that is gone.
  const done = view.gone ? undefined : message;
  return (
    <PasskeySheet title={t('Contacts')} onClose={list}>
      <div data-testid="passkey-contacts">
        <p role="status" className={done ? 'mb-3 text-sm font-semibold text-dfxGreen-300' : 'sr-only'}>
          {done
            ? t(done)
            : waiting !== undefined
              ? t('Loading…')
              : typed !== '' && found.length > 0
                ? t('Contacts found: {{count}}', { count: String(found.length) })
                : ''}
        </p>
        {view.gone ? alertOf(CONTACT_GONE) : null}
        {alertOf(error)}
        {error ? (
          <button
            type="button"
            className={SECONDARY}
            onClick={() => {
              setAgain(true);
              load();
            }}
          >
            {t('Try again')}
          </button>
        ) : book === undefined || again ? (
          <p role="status" className="my-3 text-dfxGray-800">
            {t('Loading…')}
          </p>
        ) : null}
        {empty ? (
          <div className="py-6 text-center" data-testid="passkey-contacts-empty">
            <GlassIcon path={GLASS_CONTACT_ICON} className="mx-auto h-8 w-8" />
            <p className="mt-3 text-base font-semibold">{t('No contacts yet')}</p>
            <p className="mt-1 text-sm leading-[1.43] text-dfxGray-800">
              {t('Save the addresses you pay often and choose them when you send.')}
            </p>
          </div>
        ) : book ? (
          <>
            <input
              type="search"
              className={`${FIELD} mb-3`}
              aria-label={t('Search contacts')}
              placeholder={t('Search contacts')}
              value={search}
              {...PLAIN_FIELD}
              onChange={(event) => {
                setMessage(undefined);
                setSearch(event.target.value);
              }}
            />
            {found.length === 0 ? (
              <p role="status" className="my-3 text-dfxGray-800">
                {t('No contact found')}
              </p>
            ) : (
              <Rows label={t('Contacts')}>
                {found.map((contact) => (
                  <li key={contact.id} className={ITEM}>
                    <button type="button" className={ROW} onClick={() => pick(contact)}>
                      <ContactText contact={contact} waiting={waiting} />
                    </button>
                    <button
                      type="button"
                      className="mr-2 grid h-11 w-11 shrink-0 place-items-center rounded-[12px] border-0 focus-visible:outline focus-visible:outline-2"
                      aria-label={t('Edit {{name}}', { name: contact.name })}
                      onClick={() => show({ name: 'form', contact })}
                    >
                      <GlassIcon path={GLASS_EDIT_ICON} className="h-5 w-5" />
                    </button>
                  </li>
                ))}
              </Rows>
            )}
          </>
        ) : null}
        {book ? (
          <Foot>
            <button type="button" className={PRIMARY} onClick={() => show({ name: 'form' })}>
              {t('Add contact')}
            </button>
          </Foot>
        ) : null}
      </div>
    </PasskeySheet>
  );
}

// An address in full, what it is and, when it cannot be paid now, why. `waiting`: the list is read before it is paid.
function AddressText({ item, waiting }: { item: ContactAddress; waiting: boolean }): JSX.Element {
  const t = useText();
  const kind = contactKind(item.kind);
  return (
    <span className="min-w-0 flex-1">
      {kind ? <span className="block text-base font-medium">{t(kind)}</span> : null}
      <span className="block break-all font-mono text-sm leading-[1.43]">{item.address}</span>
      {waiting ? <span className={SUB}>{t('Loading…')}</span> : null}
      {contactUsable(item) ? null : <span className={SUB}>{t(contactReason(item.reason))}</span>}
    </span>
  );
}

// A contact in the list: its name and its one address in full, or how many it has. While the list is read before
// `waiting` is paid, the line of that address says so in its place.
function ContactText({ contact, waiting }: { contact: Contact; waiting?: string }): JSX.Element {
  const t = useText();
  const [only, ...more] = contact.addresses;
  return (
    <span className="min-w-0 flex-1">
      <span className="block text-base font-medium [overflow-wrap:anywhere]">{contact.name}</span>
      {more.length > 0 ? (
        <span className={SUB}>{t('{{count}} addresses', { count: String(contact.addresses.length) })}</span>
      ) : only ? (
        <>
          <span className={`${SUB} break-all font-mono`}>
            {waiting === only.address ? t('Loading…') : only.address}
          </span>
          {contactUsable(only) ? null : <span className={SUB}>{t(contactReason(only.reason))}</span>}
        </>
      ) : null}
    </span>
  );
}
