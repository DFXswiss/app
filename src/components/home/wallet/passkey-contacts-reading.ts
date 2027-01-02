import { useEffect, useRef, useState } from 'react';
import { chooseContact, chosenContact, forgetChosenContact, type ChosenContact } from './passkey-contact-choice';
import { contactOf, contactReadingPasses, loadContacts, type ContactBook } from './passkey-contacts-api';
import { useContactsVersion } from './passkey-live';

// How every place of the wallet that shows contacts reads them: the contact book (passkey-contacts.tsx), "Save as
// contact" with its sheet (passkey-contact-save.tsx) and the name beside the address of a payment (useShownContact).
// wallet-api pushes the event `contacts` on the wallet's stream when a contact of the account changes, on this device
// or another one (DFXswiss/wallet-api#474; docs/passkey-wallet.md, "Kontakte"), and each place reads the list again on
// it. It reads again too whenever events may have been missed: a new start of the stream, the page shown or focused
// again, the browser online again (passkey-live.ts). Never on a timer.
//
// A reading that such an occasion announced is owed until a reading answers: the event is not repeated, so a reading
// that fails must not be the end of it. A failure that passes (no answer, a timeout, a failing server, too many
// requests) is read again after the delays of CONTACT_RETRY_MS and from then on after the last of them, for as long as
// the place shows contacts of that session: these are repetitions of the one owed reading, they end with its answer,
// and nothing is read while none is owed, so this is no polling. A refusal that says the same the next time ends them;
// the reading stays owed and the next occasion or the next reading of the place makes it up. While the browser is
// offline nothing is repeated (the wallet sends nothing then); the `online` event is an occasion of its own.

// The delays before the repetitions of an owed reading that failed in a passing way; the last one holds from then on.
export const CONTACT_RETRY_MS = [2_000, 4_000, 8_000, 16_000, 32_000];

interface ContactReading {
  // Reads the list; only the newest reading answers, and none after the place was left or the session changed.
  // `owed`: something the place shows stands on this reading (a step of its form), so it is owed like one an occasion
  // announced: a failure that passes is repeated until a reading answers. The place reads for the session it shows: a
  // step that began in another one must not read (readForForm of the places).
  read: (token: string, owed?: boolean) => Promise<void>;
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
  // An occasion announced a reading, and none that began after it has answered yet.
  const owed = useRef(false);
  // The newest reading runs, and the session it reads for.
  const flying = useRef(false);
  const flyingFor = useRef<string>();
  // The repetitions of the owed reading made so far, and the one that waits.
  const tries = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  // The place was left: nothing is read for it any more.
  const left = useRef(false);
  const session = useRef(live);
  session.current = live;
  // The session the place last read for: a pause (undefined) is none, another session is.
  const last = useRef(live);

  function start(): () => boolean {
    const mine = ++turn.current;
    flying.current = false;
    clearTimeout(timer.current);
    timer.current = undefined;
    return () => mine === turn.current;
  }

  // Reads the owed list once more after the next delay; after the last delay of the list, after that one each time.
  // Never for a place that was left: a part of it may end its reading while it leaves (the offer of "Save as contact"
  // does, after this place's own end), and nothing would end that wait.
  function repeat(): void {
    if (left.current || navigator.onLine === false) return;
    const delay = CONTACT_RETRY_MS[Math.min(tries.current, CONTACT_RETRY_MS.length - 1)];
    timer.current = setTimeout(() => {
      timer.current = undefined;
      tries.current += 1;
      // Every reading that begins ends this wait, so none runs now and the reading is still owed. With the reading of
      // the place as it is then: what it takes belongs to what the place shows at that time. During a pause nothing is
      // read; the return from it makes the reading up.
      if (session.current !== undefined) void reader.current(session.current);
    }, delay);
  }

  // A reading the place drops is still owed when an occasion announced it.
  function begin(): () => boolean {
    const isNewest = start();
    if (owed.current) repeat();
    return isNewest;
  }

  async function read(token: string, due = false): Promise<void> {
    const isNewest = start();
    if (due) {
      owed.current = true;
      tries.current = 0;
    }
    flying.current = true;
    flyingFor.current = token;
    try {
      const book = await loadContacts(token);
      if (!isNewest()) return;
      flying.current = false;
      owed.current = false;
      tries.current = 0;
      take(book);
    } catch (caught) {
      if (!isNewest()) return;
      flying.current = false;
      fail(caught);
      if (owed.current && contactReadingPasses(caught)) repeat();
    }
  }

  const reader = useRef(read);
  reader.current = read;

  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      start();
    };
  }, []);

  // Another session: what is being read or was announced for the one before counts no longer; a reading the place has
  // begun for the new one goes on. Back from a pause: the reading an occasion announced meanwhile is made up, unless
  // the place has begun one itself.
  useEffect(() => {
    if (live === undefined) return;
    if (last.current !== undefined && last.current !== live) {
      if (!flying.current || flyingFor.current !== live) start();
      owed.current = false;
      tries.current = 0;
    }
    last.current = live;
    if (owed.current && !flying.current && timer.current === undefined) void read(live);
  }, [live]);

  const version = useContactsVersion();
  const seen = useRef(version);
  useEffect(() => {
    if (seen.current === version) return;
    seen.current = version;
    // A place that has shown nothing yet owes nothing: it reads when it starts to show.
    if (live === undefined && last.current === undefined) return;
    owed.current = true;
    tries.current = 0;
    if (live !== undefined) void read(live);
  }, [version]);

  return { read, begin };
}

// The contact chosen for the payment of this page, as the list has it now: another device may have renamed it or taken
// the address out of it. The address of the payment stays; without a contact that has it, it stands alone, as one that
// was pasted. A reading that fails leaves the name as it is and stays owed (above), so the name does not stay an old
// one for good.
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
