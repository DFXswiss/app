import { PhoneCallTime, useBankAccountContext, useFiatContext, useUserContext } from '@dfx.swiss/react';
import { lazy, useRef, useState, type JSX } from 'react';
import { ListRow, Page, Rows, Section, SegmentedChoice, Select, Setting, UnfoldingRow } from 'src/components/design';
import { OptionalMailsSection } from 'src/components/settings/optional-mails-section';
import { SettingChoice } from 'src/components/settings/setting-choice';
import { AddressList, BankAccountList } from 'src/components/settings/settings-lists';
import { DELETE_ACCOUNT_NOTE, SettingsDialog, SettingsSheet } from 'src/components/settings/settings-sheets';
import { FeatureFlags } from 'src/config/feature-flags';
import { PhoneCallTimeLabels } from 'src/config/labels';
import { useAppHandlingContext } from 'src/contexts/app-handling.context';
import { useSettingsContext } from 'src/contexts/settings.context';
import { useWalletDesign } from 'src/contexts/wallet-design.context';
import { useAnchor } from 'src/hooks/anchor.hook';
import { useUserGuard } from 'src/hooks/guard.hook';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { useAsksForCall, useSettingsForm } from 'src/hooks/settings-page.hook';

const EmbeddedSettings = lazy(() => import('./settings.screen'));

const YES_NO: Record<string, boolean> = { yes: true, no: false };

// The chosen entry of the list its options were made of.
const byId = <T extends { id: number }>(list: T[], id: string): T => list.find((entry) => `${entry.id}` === id) as T;

/**
 * /settings. The standalone app shows the page of DESIGN.md. The widget, an iframe, a borderless or headless page and a
 * brand of its own keep the look they have (settings.screen.tsx). That screen also refuses to delete anything while a
 * page of somebody else frames it, so a framed page never gets this one, which offers it.
 */
export default function SettingsPageScreen(): JSX.Element {
  const isStandalone = useWalletDesign();
  const { isEmbedded } = useAppHandlingContext();
  return isStandalone && !isEmbedded ? <SettingsPage /> : <EmbeddedSettings />;
}

function SettingsPage(): JSX.Element {
  const { translate, availableLanguages } = useSettingsContext();
  const { currencies = [] } = useFiatContext();
  const { isUserLoading } = useUserContext();
  const { isLoading: isLoadingBankAccounts } = useBankAccountContext();
  const form = useSettingsForm();
  const asksForCall = useAsksForCall();
  const [dialog, setDialog] = useState<SettingsDialog>();

  // The anchor scroll waits until every section that loads on its own has its final height (settings.screen.tsx).
  const [isMailsLoaded, setIsMailsLoaded] = useState(!FeatureFlags.optionalMails);
  const verificationCallRef = useRef<HTMLSpanElement>(null);
  useAnchor('call', verificationCallRef, !isUserLoading && !isLoadingBankAccounts && isMailsLoaded);

  useUserGuard('/login');

  const title = translate('screens/settings', 'Settings');
  // The page brings its own heading and its own distances; the way back is the one of the app bar.
  useLayoutOptions({ title, hasPageHeading: true, noPadding: true });

  return (
    <Page title={title}>
      <Setting saved={form.languageSaved} data-testid="settings-saved-language">
        <Select
          label={translate('screens/settings', 'Language')}
          placeholder={`${translate('general/actions', 'Select')}...`}
          options={availableLanguages.map(({ id, name, foreignName }) => ({
            value: `${id}`,
            label: name,
            detail: foreignName,
          }))}
          value={form.selectedLanguage && `${form.selectedLanguage.id}`}
          onChange={(id) => form.setValue('language', byId(availableLanguages, id))}
        />
      </Setting>

      <Setting saved={form.currencySaved} data-testid="settings-saved-currency">
        <SettingChoice
          label={translate('screens/settings', 'Currency')}
          options={currencies.map(({ id, name }) => ({ value: `${id}`, label: name }))}
          value={form.selectedCurrency && `${form.selectedCurrency.id}`}
          onChange={(id) => form.setValue('currency', byId(currencies, id))}
        />
      </Setting>

      <BankAccountList
        onAdd={() => setDialog({ kind: 'add-bank-account' })}
        onEdit={(account) => setDialog({ kind: 'edit-bank-account', account })}
        onDelete={(account) => setDialog({ kind: 'delete-bank-account', account })}
      />

      <AddressList
        onRename={(address) => setDialog({ kind: 'rename-address', address })}
        onDelete={(address) => setDialog({ kind: 'delete-address', address })}
      />

      {asksForCall && (
        <Section title={<span ref={verificationCallRef}>{translate('screens/settings', 'Verification Call')}</span>}>
          <p>{translate('screens/settings', 'Verification may require a phone call. Should we call you?')}</p>
          <Setting saved={form.acceptCallSaved}>
            <SegmentedChoice
              labelled
              label={translate('screens/settings', 'Phone verification')}
              options={[
                { value: 'yes', label: translate('screens/settings', 'Yes, call me') },
                { value: 'no', label: translate('screens/settings', "No, don't call me") },
              ]}
              value={Object.keys(YES_NO).find((answer) => YES_NO[answer] === form.acceptCall)}
              onChange={(answer) => form.setValue('acceptCall', YES_NO[answer])}
            />
          </Setting>
          {form.acceptCall && (
            <Setting saved={form.phoneTimesSaved}>
              <Select
                multiple
                label={translate('screens/settings', 'Preferred call time')}
                placeholder={`${translate('general/actions', 'Select')}...`}
                options={Object.values(PhoneCallTime).map((time) => ({
                  value: time,
                  label: translate('screens/settings', PhoneCallTimeLabels[time]),
                }))}
                value={form.selectedPreferredPhoneTimes ?? []}
                onChange={(times) => form.setValue('preferredPhoneTimes', times as PhoneCallTime[])}
              />
            </Setting>
          )}
        </Section>
      )}

      {/* off: no section and no request to /v1/mailPreference */}
      {FeatureFlags.optionalMails && <OptionalMailsSection onLoaded={() => setIsMailsLoaded(true)} />}

      <div className="mt-ds-gutter">
        <Rows>
          <UnfoldingRow title={translate('screens/settings', 'Danger Zone')}>
            <ListRow
              title={translate('general/actions', 'Delete account')}
              detail={translate('screens/settings', DELETE_ACCOUNT_NOTE)}
              onPress={() => setDialog({ kind: 'delete-account' })}
            />
          </UnfoldingRow>
        </Rows>
      </div>

      {dialog && <SettingsSheet dialog={dialog} onClose={() => setDialog(undefined)} />}
    </Page>
  );
}
