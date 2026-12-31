import { createContext, useContext, useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { PasskeyContactForm } from './passkey-contacts';
import { contactOf, loadContacts, type Contact, type ContactBook } from './passkey-contacts-api';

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
  // Counts the sheets that left the list in doubt: with each the offer reads it again.
  round: number;
  open: (address: string, limits: ContactBook['limits']) => void;
}

// Absent while wallet-api offers no contact book: nothing is offered and no route is asked.
const ContactSavingContext = createContext<ContactSaving | undefined>(undefined);

// Around the send page: it holds the sheet with the name of the new contact, outside the frames of the send steps.
// `token` is undefined while wallet-api offers no contact book. That can change under an open payment, so the children
// stand at the same place with and without it: the send page keeps its recipient, its amount and its open review.
export function PasskeyContactSaving({ token, children }: { token?: string; children: ReactNode }): JSX.Element {
  const [asked, setAsked] = useState<{ address: string; limits: ContactBook['limits']; contact?: Contact }>();
  const [saved, setSaved] = useState<string>();
  const [round, setRound] = useState(0);
  const stale = useRef(false);
  // The sheet and the result end with the contact book and do not come back with it.
  useEffect(() => {
    if (token !== undefined) return;
    setAsked(undefined);
    setSaved(undefined);
    stale.current = false;
  }, [token]);

  function end(): void {
    setAsked(undefined);
    if (stale.current) setRound((count) => count + 1);
    stale.current = false;
  }

  return (
    <ContactSavingContext.Provider
      value={
        token === undefined
          ? undefined
          : { token, saved, round, open: (address, limits) => setAsked({ address, limits }) }
      }
    >
      {children}
      {asked && token !== undefined ? (
        <PasskeyContactForm
          key={asked.contact?.id ?? 'new'}
          token={token}
          contact={asked.contact}
          address={asked.address}
          limits={asked.limits}
          onSaved={(contact) => {
            // The user may have saved another address than the paid one, which stays offered then.
            if (contactOf([contact], asked.address)) setSaved(asked.address);
            end();
          }}
          onStale={() => {
            stale.current = true;
          }}
          onOpen={(contact) => setAsked({ ...asked, contact })}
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
  // Another address or session starts without a list.
  return saving ? <SaveOffer key={`${saving.token} ${address}`} {...saving} address={address} /> : null;
}

function SaveOffer({ token, saved, round, open, address }: ContactSaving & { address: string }): JSX.Element | null {
  const { translate } = useSettingsContext();
  const [book, setBook] = useState<ContactBook>();
  const status = useRef<HTMLParagraphElement>(null);
  const done = saved === address;

  useEffect(() => {
    let current = true;
    const show = (answer?: ContactBook) => {
      if (current) setBook(answer);
    };
    // Read again, the offer stays until the answer, so the button keeps the focus the sheet gave back.
    loadContacts(token).then(show, () => show());
    return () => {
      current = false;
    };
  }, [token, address, round]);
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
  if (!book || contactOf(book.contacts, address)) return null;
  return (
    <button
      type="button"
      data-testid="passkey-save-contact"
      className="min-h-[44px] w-full rounded-[12px] border-0 bg-[transparent] px-4 text-sm font-semibold text-dfxBlue-800 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800"
      onClick={() => open(address, book.limits)}
    >
      {translate('screens/home', 'Save as contact')}
    </button>
  );
}
