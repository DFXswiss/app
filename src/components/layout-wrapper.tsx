import { PropsWithChildren, useRef, type JSX } from 'react';
import { LayoutConfigProvider } from '../contexts/layout-config.context';
import { LayoutContextProvider } from '../contexts/layout.context';
import { usePendingHardwareKeyRedirect } from '../hooks/pending-hardware-key-redirect.hook';
import { Layout } from './layout';

export function LayoutWrapper({ children }: PropsWithChildren): JSX.Element {
  const modalRootRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  // every page of the app: a pending staff session goes to the staff sign-in
  usePendingHardwareKeyRedirect();

  return (
    <LayoutContextProvider modalRootRef={modalRootRef} scrollRef={scrollRef} rootRef={rootRef}>
      <LayoutConfigProvider>
        <Layout>{children}</Layout>
      </LayoutConfigProvider>
    </LayoutContextProvider>
  );
}
