import { createContext, useContext, useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { PasskeyContactForm } from './passkey-contacts';
import { CONTACT_GONE, contactOf, type Contact, type ContactBook } from './passkey-contacts-api';
import { useContactReading } from './passkey-contacts-reading';

// The contact book on the send page: the name beside the address of a chosen contact, and "Save as contact" after a
// payment to an address that is in no contact yet.

// The name of the chosen contact, always shown together with the address it stands for.
export function PasskeyContactName({ name }: { name: string }): JSX.Element {
  return (
    <span
      data-testid="passkey-send-contact"
      className="block whitespace-normal text-base font-semibold leading-[1.5] text-dfxBlue-800 [font-family:var(--passkey-font)] [overflow-wrap:anywhere]"
    >
      {name}
    </span>
  );
}

interface ContactSaving {
  token: string;
  // The address that was saved from this page.
  saved?: string;
  // The offer the list is read for, and the list.
  watched?: string;
  book?: ContactBook;
  // The sheet is open, or it ended because its contact no longer exists.
  sheet?: 'open' | 'gone';
  // Reads the list for an offer, now and whenever it may have changed, until the returned function ends it.
  watch: (offer: string) => () => void;
  open: (address: string, limits: ContactBook['limits']) => void;
}

// Absent while wallet-api offers no contact book: nothing is offered and no route is asked.
const ContactSavingContext = createContext<ContactSaving | undefined>(undefined);

// `contact`: the contact opened from the notice of a duplicate, in the newest state of the list; none adds one.
interface Sheet {
  address: string;
  limits: ContactBook['limits'];
  contact?: Contact;
}

// Around the send page: it holds the sheet with the name of the new contact, outside the frames of the send steps, and
// the list the offer and the sheet stand on. `token` is undefined while wallet-api offers no contact book. That can
// change under an open payment, so the children stand at the same place with and without it: the send page keeps its
// recipient, its amount and its open review.
export function PasskeyContactSaving({ token, children }: { token?: string; children: ReactNode }): JSX.Element {
  const [watched, setWatched] = useState<string>();
  const [book, setBook] = useState<ContactBook>();
  const [asked, setAsked] = useState<Sheet | 'gone'>();
  const [saved, setSaved] = useState<string>();
  // The same for a reading that began before the page showed it, and the session of now for one that ends after it.
  const kept = useRef<string>();
  const session = useRef(token);
  session.current = token;
  function keep(address: string | undefined): void {
    kept.current = address;
    setSaved(address);
  }
  // A save of the open sheet failed in a way that leaves the list in doubt: it is read again when the sheet closes.
  const stale = useRef(false);
  // The list is in doubt until it is read: a reading that fails takes it away, as nothing is offered without it.
  const doubt = useRef(false);

  // The readings that answered so far with the list of the last one, and the failure of the last reading that failed.
  const answers = useRef<{ count: number; contacts?: Contact[] }>({ count: 0 });
  const failure = useRef<{ error: unknown }>();

  const { read, begin } = useContactReading(
    watched === undefined ? undefined : token,
    (answer) => {
      doubt.current = false;
      answers.current = { count: answers.current.count + 1, contacts: answer.contacts };
      setBook(answer);
      // Only a list requested after the save says that the address is saved no more.
      if (kept.current !== undefined && !contactOf(answer.contacts, kept.current)) keep(undefined);
      // The open contact goes on as it is now, and its sheet ends when it is gone, as on the page of the contacts.
      setAsked((sheet) => {
        if (typeof sheet !== 'object' || !sheet.contact) return sheet;
        const { id } = sheet.contact;
        const contact = answer.contacts.find((item) => item.id === id);
        return contact ? { ...sheet, contact } : 'gone';
      });
    },
    (caught) => {
      failure.current = { error: caught };
      if (doubt.current) setBook(undefined);
    },
  );

  // A reading for the sheet (onRead of the form): the list this reading or one begun after it answered meanwhile. A
  // reading that begins ends every older one, so a list that arrives while this one runs is never an older one.
  // `asked`: the session the form asks for. A step of the form that began in another session than the one of now reads
  // nothing and gets no list: the list of one account never reaches the place or the form of another.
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

  // The result ends with the contact book and the session, and does not come back with them.
  useEffect(() => () => keep(undefined), [token]);

  // The sheet belongs to the offer and ends with it.
  function watch(offer: string): () => void {
    setWatched(offer);
    void read(token as string);
    return () => {
      begin();
      setWatched(undefined);
      setBook(undefined);
      setAsked(undefined);
      stale.current = false;
      doubt.current = false;
    };
  }

  function end(): void {
    setAsked(undefined);
    if (!stale.current) return;
    stale.current = false;
    doubt.current = true;
    // The offer stays until the answer, so the button keeps the focus the sheet gave back.
    void read(token as string);
  }

  const sheet = typeof asked === 'object' ? asked : undefined;
  return (
    <ContactSavingContext.Provider
      value={
        token === undefined
          ? undefined
          : {
              token,
              saved,
              watched,
              book,
              sheet: sheet ? 'open' : (asked as 'gone' | undefined),
              watch,
              open: (address, limits) => setAsked({ address, limits }),
            }
      }
    >
      {children}
      {sheet && token !== undefined ? (
        <PasskeyContactForm
          key={sheet.contact?.id ?? 'new'}
          token={token}
          contact={sheet.contact}
          address={sheet.address}
          limits={sheet.limits}
          contacts={book?.contacts}
          // Each only for the session this place shows: a step of the form may end after the session changed, also one
          // of a form that was left, and nothing of one account is read, shown or kept for another.
          onSaved={(contact) => {
            if (token !== session.current) return;
            // The user may have saved another address than the paid one, which stays offered then.
            if (contactOf([contact], sheet.address)) keep(sheet.address);
            setAsked(undefined);
            // The answer of the save may be older than a list that is shown already (another device deleted the
            // contact meanwhile): the list is read now, owed until it answers, and says whether the address is saved.
            // It is also the reading a save that left the list in doubt asks for (end).
            doubt.current = stale.current;
            stale.current = false;
            void read(token, true);
          }}
          onStale={() => {
            if (token === session.current) stale.current = true;
          }}
          onConflict={() => {
            if (token === session.current) void read(token);
          }}
          onRead={readForForm}
          // The contact is one of a reading of this place, so the readings that follow go on as they are.
          onOpen={(contact) => {
            if (token === session.current) setAsked({ ...sheet, contact });
          }}
          onClose={end}
        />
      ) : null}
    </ContactSavingContext.Provider>
  );
}

// "Save as contact" for an address that was just paid. Whether it is saved already is read from the list wallet-api
// answers; without that answer nothing is offered.
export function PasskeySaveContact({ address }: { address: string }): JSX.Element | null {
  const saving = useContext(ContactSavingContext);
  if (!saving) return null;
  // Another address or session starts without a list.
  const offer = `${saving.token} ${address}`;
  return <SaveOffer key={offer} {...saving} offer={offer} address={address} />;
}

function SaveOffer({
  saved,
  watched,
  book,
  sheet,
  watch,
  open,
  offer,
  address,
}: ContactSaving & { offer: string; address: string }): JSX.Element {
  const { translate } = useSettingsContext();
  const status = useRef<HTMLParagraphElement>(null);
  const done = saved === address;

  useEffect(() => watch(offer), []);
  // The button that opened the sheet is gone: the result takes the focus.
  useEffect(() => {
    if (done) status.current?.focus();
  }, [done]);

  if (done) {
    return (
      <p
        ref={status}
        tabIndex={-1}
        role="status"
        className="py-2 text-center text-sm font-semibold text-dfxGreen-300 focus:outline-none"
      >
        {translate('screens/home', 'Contact saved.')}
      </p>
    );
  }
  // Under the open sheet the button stays, so the focus comes back to it.
  const limits =
    watched === offer && book && (sheet === 'open' || !contactOf(book.contacts, address)) ? book.limits : undefined;
  return (
    <>
      {sheet === 'gone' ? (
        <p role="alert" className="my-3 break-words text-center text-dfxRedBlue-400">
          {translate('screens/home', CONTACT_GONE)}
        </p>
      ) : null}
      {limits ? (
        <button
          type="button"
          data-testid="passkey-save-contact"
          className="min-h-[44px] w-full rounded-[12px] border-0 bg-[transparent] px-4 text-sm font-semibold text-dfxBlue-800 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800"
          onClick={() => open(address, limits)}
        >
          {translate('screens/home', 'Save as contact')}
        </button>
      ) : null}
    </>
  );
}
