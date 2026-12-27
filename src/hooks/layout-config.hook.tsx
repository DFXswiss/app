// The single function, not the package: lodash is CommonJS, so `from 'lodash'` puts all of it in the entry chunk.
import isEqual from 'lodash/isEqual';
import { useLayoutEffect, useRef } from 'react';
import { LayoutConfig, useLayoutConfigContext } from '../contexts/layout-config.context';

// `enabled` false leaves the layout to the screen around this one: a form shown inside another page (the buy and sell
// forms on the passkey wallet's own pages) neither sets nor clears the options of the page that frames it.
export function useLayoutOptions(
  {
    title,
    hasPageHeading,
    backButton,
    textStart,
    noPadding,
    noHeader,
    noMaxWidth,
    smallMenu,
    noWalletDesign,
    onBack,
  }: LayoutConfig,
  enabled = true,
): void {
  const { setConfig } = useLayoutConfigContext();
  const prevConfig = useRef<LayoutConfig | undefined>(undefined);
  const onBackRef = useRef(onBack);
  const stableOnBack = useRef(() => onBackRef.current?.());
  onBackRef.current = onBack;

  useLayoutEffect(() => {
    if (!enabled) {
      // The cleanup below has cleared what this screen set; switched on again, it sets its options anew.
      prevConfig.current = undefined;
      return;
    }
    const newConfig: LayoutConfig = {
      title,
      hasPageHeading,
      backButton,
      textStart,
      noPadding,
      noHeader,
      noMaxWidth,
      smallMenu,
      noWalletDesign,
      onBack: onBack === undefined ? undefined : stableOnBack.current,
    };

    const changed = !isEqual(
      { ...prevConfig.current, onBack: Boolean(prevConfig.current?.onBack) },
      { ...newConfig, onBack: Boolean(newConfig.onBack) },
    );

    if (changed) {
      prevConfig.current = newConfig;
      setConfig(newConfig);
    }
  }, [
    enabled,
    title,
    hasPageHeading,
    backButton,
    textStart,
    noPadding,
    noHeader,
    noMaxWidth,
    smallMenu,
    noWalletDesign,
    onBack,
    setConfig,
  ]);

  useLayoutEffect(() => {
    if (!enabled) return undefined;
    return () => setConfig({});
  }, [enabled, setConfig]);
}
