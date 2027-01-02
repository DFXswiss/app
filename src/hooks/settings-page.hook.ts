import {
  Fiat,
  Language,
  PhoneCallStatus,
  PhoneCallTime,
  useBankAccountContext,
  UserAddress,
  useUserContext,
} from '@dfx.swiss/react';
import { useEffect, useRef } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useSettingsContext } from 'src/contexts/settings.context';
import { useWalletContext } from 'src/contexts/wallet.context';
import { sortAddressesByBlockchain } from 'src/util/utils';
import { useSavedFlash } from './saved-flash.hook';

// What /settings does, without what it looks like: both looks of the page (src/screens/settings-page.screen.tsx and
// src/screens/settings.screen.tsx) take it from here.

interface FormData {
  language: Language;
  currency: Fiat;
  preferredPhoneTimes: PhoneCallTime[];
  acceptCall: boolean;
}

/** The settings that save themselves: each change of a field goes to the account at once. */
export function useSettingsForm() {
  const { language, currency, changeLanguage, changeCurrency } = useSettingsContext();
  const { user, updateCallSettings } = useUserContext();

  const {
    control,
    setValue,
    formState: { errors },
  } = useForm<FormData>();
  const selectedLanguage = useWatch({ control, name: 'language' });
  const selectedCurrency = useWatch({ control, name: 'currency' });
  const [languageSaved, flashLanguage] = useSavedFlash();
  const [currencySaved, flashCurrency] = useSavedFlash();
  const selectedPreferredPhoneTimes = useWatch({ control, name: 'preferredPhoneTimes' });
  const acceptCall = useWatch({ control, name: 'acceptCall' });
  const [phoneTimesSaved, flashPhoneTimes] = useSavedFlash();
  const [acceptCallSaved, flashAcceptCall] = useSavedFlash();

  // The language the screen itself shows: the context's, which can change after the first render (the account's
  // language arrives after the browser's, languageFromAccount). Only a selection other than it is the customer's
  // choice; the screen's own copy of the context language is never sent to the account.
  const shownLanguage = useRef<Language>();

  // Declared before the field follows the context below: in a render where both changed, the field still holds the
  // language shown before, which is no choice.
  useEffect(() => {
    if (selectedLanguage && selectedLanguage.id !== shownLanguage.current?.id) {
      changeLanguage(selectedLanguage);
      flashLanguage();
    }
  }, [selectedLanguage]);

  useEffect(() => {
    shownLanguage.current = language;
    if (language && selectedLanguage?.id !== language.id) setValue('language', language);
  }, [language]);

  useEffect(() => {
    if (currency && !selectedCurrency) setValue('currency', currency);
  }, [currency]);

  useEffect(() => {
    if (user?.kyc.preferredPhoneTimes && !selectedPreferredPhoneTimes) {
      setValue('preferredPhoneTimes', user.kyc.preferredPhoneTimes);
    }
  }, [user?.kyc.preferredPhoneTimes]);

  useEffect(() => {
    const value = user?.kyc.phoneCallAccepted;
    if (value != null && acceptCall == null) {
      setValue('acceptCall', value);
    }
  }, [user?.kyc.phoneCallAccepted]);

  useEffect(() => {
    if (selectedCurrency && selectedCurrency?.id !== currency?.id) {
      changeCurrency(selectedCurrency);
      flashCurrency();
    }
  }, [selectedCurrency]);

  useEffect(() => {
    if (
      selectedPreferredPhoneTimes &&
      JSON.stringify(selectedPreferredPhoneTimes) !== JSON.stringify(user?.kyc.preferredPhoneTimes)
    ) {
      updateCallSettings(selectedPreferredPhoneTimes).then(flashPhoneTimes);
    }
  }, [selectedPreferredPhoneTimes]);

  useEffect(() => {
    if (acceptCall !== undefined && acceptCall !== user?.kyc.phoneCallAccepted) {
      updateCallSettings(undefined, acceptCall).then(flashAcceptCall);
    }
  }, [acceptCall]);

  return {
    control,
    errors,
    setValue,
    selectedLanguage,
    selectedCurrency,
    selectedPreferredPhoneTimes,
    acceptCall,
    languageSaved,
    currencySaved,
    phoneTimesSaved,
    acceptCallSaved,
  };
}

/** The addresses of the account: those in use, then the deleted ones. */
export function useSettingsAddresses(): UserAddress[] {
  const { user, userAddresses } = useUserContext();
  const disabledAddresses = user?.disabledAddresses.filter((a) => !a.isCustody).sort(sortAddressesByBlockchain);
  return userAddresses.sort(sortAddressesByBlockchain).concat(disabledAddresses ?? []);
}

/** Whether the page asks about the verification call: not once the call was made or has failed. */
export function useAsksForCall(): boolean {
  const { user, isUserLoading } = useUserContext();
  const status = user?.kyc.phoneCallStatus;
  return !isUserLoading && (!status || ![PhoneCallStatus.COMPLETED, PhoneCallStatus.FAILED].includes(status));
}

/** What the confirmations of the page do once the customer has confirmed. */
export function useSettingsDeletions() {
  const { user, deleteAddress, deleteAccount } = useUserContext();
  const { updateAccount } = useBankAccountContext();
  const { setWallet } = useWalletContext();

  return {
    deleteAddress: async ({ address }: UserAddress): Promise<void> => {
      await deleteAddress(address);
      if (address === user?.activeAddress?.address) setWallet();
    },
    deleteAccount: async (): Promise<void> => {
      await deleteAccount();
      setWallet();
    },
    deleteBankAccount: async (id: number): Promise<void> => {
      await updateAccount(id, { active: false });
    },
  };
}
