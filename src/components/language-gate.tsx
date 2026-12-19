import { PropsWithChildren, ReactNode, useState, useSyncExternalStore, type JSX } from 'react';
import { isLanguageReady, onLanguageReady } from '../translations';

interface LanguageGateProps extends PropsWithChildren {
  fallback: ReactNode;
}

// Shows fallback until the catalog of the visitor's language is loaded (translations/index.ts loads each catalog on
// demand), so no screen first renders in English and then switches, and no useTranslation suspends without a
// boundary. A visitor in English, or in a language without a catalog, never sees the fallback. Once open, the gate
// stays open: a later language change keeps the current texts until the new catalog is there, and nothing below is
// ever unmounted for it.
export function LanguageGate({ fallback, children }: LanguageGateProps): JSX.Element {
  const ready = useSyncExternalStore(onLanguageReady, isLanguageReady, isLanguageReady);
  const [opened, setOpened] = useState(ready);
  if (ready && !opened) setOpened(true);

  return <>{opened || ready ? children : fallback}</>;
}
