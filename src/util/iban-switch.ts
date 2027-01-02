import { PersonalIbanProvider } from '@dfx.swiss/react';
import { OfferedCollectionAccount } from './personal-iban';

/** Requests a fresh quote pinned to the other provider of a personal IBAN. */
export interface PersonalIbanProviderSwitch {
  target: PersonalIbanProvider;
  onSwitch: (provider: PersonalIbanProvider) => void;
}

export type IbanSwitchTarget =
  | { kind: 'personal' }
  | { kind: 'collection' }
  | {
      kind: 'provider';
      provider: PersonalIbanProvider;
      onSwitch: (provider: PersonalIbanProvider) => void;
    };

/**
 * The next target of the IBAN switch, or undefined when there is nothing to switch to. Cycle: personal →
 * collection (if offered) → provider (if offered) → wrap to personal.
 */
export function nextIbanSwitchTarget(
  collectionAccount: OfferedCollectionAccount | undefined,
  showCollectionIban: boolean,
  personalIbanProviderSwitch: PersonalIbanProviderSwitch | undefined,
): IbanSwitchTarget | undefined {
  const switchTargets: IbanSwitchTarget[] = [{ kind: 'personal' }];
  if (collectionAccount !== undefined) {
    switchTargets.push({ kind: 'collection' });
  }
  if (personalIbanProviderSwitch !== undefined) {
    switchTargets.push({
      kind: 'provider',
      provider: personalIbanProviderSwitch.target,
      onSwitch: personalIbanProviderSwitch.onSwitch,
    });
  }
  if (switchTargets.length < 2) return undefined;
  // Collection is always at index 1 when offered; provider is never the "current" local state.
  const currentIndex = showCollectionIban && collectionAccount !== undefined ? 1 : 0;
  return switchTargets[(currentIndex + 1) % switchTargets.length];
}

/** Applies the next IBAN-switch target; provider targets carry their own callback. */
export function applyIbanSwitchTarget(next: IbanSwitchTarget, setShowCollectionIban: (value: boolean) => void): void {
  if (next.kind === 'personal') {
    setShowCollectionIban(false);
    return;
  }
  if (next.kind === 'collection') {
    setShowCollectionIban(true);
    return;
  }

  next.onSwitch(next.provider);
}

export function ibanSwitchLabelKey(target: IbanSwitchTarget): string {
  if (target.kind === 'personal') {
    return 'Show personal IBAN';
  }
  if (target.kind === 'collection') {
    return 'Show collection IBAN';
  }
  return target.provider === PersonalIbanProvider.YAPEAL ? 'Show legacy Yapeal IBAN' : 'Show Bank Frick IBAN';
}
