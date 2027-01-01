import { useEffect, useRef, useState } from 'react';
import { chooseContact, chosenContact, forgetChosenContact, type ChosenContact } from './passkey-contact-choice';
import { contactOf, loadContacts, type ContactBook } from './passkey-contacts-api';
import { useContactsVersion } from './passkey-live';

// How every place of the wallet that shows contacts reads them: the contact book (passkey-contacts.tsx), "Save as
// contact" with its sheet (passkey-contact-save.tsx) and the name beside the address of a payment (useShownContact).
// wallet-api pushes the event `contacts` on the wallet's stream when a contact of the account changes, on this device
// or another one (DFXswiss/wallet-api#474; docs/passkey-wallet.md, "Kontakte"), and each place reads the list again on
// it. It reads again too whenever events may have been missed: a new start of the stream, the page shown or focused
// again, the browser online again (passkey-live.ts). Never on a timer.

interface ContactReading {
  // Reads the list; only the newest reading answers, and none after the place was left.
  read: (token: string) => Promise<void>;
  // Every reading requested before counts no longer. Answers whether nothing newer has begun since.
  begin: () => () => boolean;
}

// `live`: the session whose list is read at those occasions; undefined while none is shown or none may be read.
export function useContactReading(
  live: string | undefined,
  take: (book: ContactBook) => void,
  fail: (error: unknown) => void,
): ContactReading {
  const turn = useRef(0);

  function begin(): () => boolean {
    const mine = ++turn.current;
    return () => mine === turn.current;
  }

  async function read(token: string): Promise<void> {
    const isNewest = begin();
    try {
      const book = await loadContacts(token);
      if (isNewest()) take(book);
    } catch (caught) {
      if (isNewest()) fail(caught);
    }
  }

  useEffect(
    () => () => {
      turn.current += 1;
    },
    [],
  );

  const version = useContactsVersion();
  const seen = useRef(version);
  useEffect(() => {
    if (seen.current === version) return;
    seen.current = version;
    if (live !== undefined) void read(live);
  }, [version]);

  return { read, begin };
}

// The contact chosen for the payment of this page, as the list has it now: another device may have renamed it or taken
// the address out of it. The address of the payment stays; without a contact that has it, it stands alone, as one that
// was pasted. A reading that fails leaves the name as it is.
export function useShownContact(token: string | undefined): ChosenContact | undefined {
  const contact = chosenContact(token);
  const [, setReadings] = useState(0);
  useContactReading(
    contact && token,
    (book) => {
      const shown = chosenContact(token);
      // The send page was left meanwhile, or another contact was chosen.
      if (shown === undefined || shown !== contact) return;
      const holder = contactOf(book.contacts, shown.address);
      if (holder) chooseContact(token as string, { name: holder.name, address: shown.address });
      else forgetChosenContact();
      setReadings((count) => count + 1);
    },
    () => undefined,
  );
  return contact;
}
