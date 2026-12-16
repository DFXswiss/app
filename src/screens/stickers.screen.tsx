import { ApiError, Language, usePaymentRoutes, Utils, Validations } from '@dfx.swiss/react';
import {
  DfxIcon,
  Form,
  IconColor,
  IconSize,
  IconVariant,
  StyledButton,
  StyledButtonWidth,
  StyledDropdown,
  StyledInput,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useSearchParams } from 'react-router-dom';
import { ErrorHint } from 'src/components/error-hint';
import { UnknownRecipientHint } from 'src/components/payment/unknown-recipient-hint';
import { useLayoutContext } from 'src/contexts/layout.context';
import { useSettingsContext } from 'src/contexts/settings.context';
import useDebounce from 'src/hooks/debounce.hook';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { downloadFile, filenameDateFormat } from 'src/util/utils';

interface StickerConfig {
  id: string;
  name: string;
  description: string;
}

interface FormData {
  route: string;
  externalIds: string;
  type: StickerConfig;
  mode: StickerConfig;
  language: Language;
}

enum StickerType {
  CLASSIC = 'Classic',
  BITCOIN_FOCUS = 'BitcoinFocus',
}

enum StickerMode {
  POS = 'Pos',
  CUSTOMER = 'Customer',
}

const stickerTypes: StickerConfig[] = [
  { id: StickerType.BITCOIN_FOCUS, name: 'Bitcoin Focus', description: 'Bitcoin Focus stickers' },
  { id: StickerType.CLASSIC, name: 'Classic', description: 'Classic stickers' },
];

const stickerModes: StickerConfig[] = [
  { id: StickerMode.CUSTOMER, name: 'Customer', description: 'Customer stickers' },
  { id: StickerMode.POS, name: 'POS', description: 'Point of Sale stickers' },
];

export default function StickersScreen(): JSX.Element {
  const { translate, translateError, language: appLanguage, availableStickerLanguages } = useSettingsContext();
  const { getPaymentRecipient, getPaymentStickers } = usePaymentRoutes();
  const { rootRef } = useLayoutContext();

  const [urlParams, setUrlParams] = useSearchParams();
  const [languageParam, setLanguageParam] = useState<string | null>(null);
  const [errorRecipient, setErrorRecipient] = useState<string>();
  const [isLoadingRecipient, setIsLoadingRecipient] = useState(false);
  const [validatedRecipient, setValidatedRecipient] = useState<string>();
  const [errorGeneratingPdf, setErrorGeneratingPdf] = useState<string>();
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);

  const {
    watch,
    control,
    setValue,
    trigger,
    formState: { errors, isValid },
  } = useForm<FormData>({
    mode: 'all',
    defaultValues: {
      type: stickerTypes[0],
      mode: stickerModes[0],
    },
  });

  const selectedLanguage = watch('language');
  const selectedType = watch('type');
  const debouncedData = useDebounce(watch(), 500);

  useEffect(() => {
    const stickerLanguage = availableStickerLanguages?.find((l) => l.symbol === languageParam) || appLanguage;
    if (stickerLanguage && !selectedLanguage) setValue('language', stickerLanguage);
  }, [availableStickerLanguages, languageParam, appLanguage, selectedLanguage]);

  useEffect(() => {
    const route = urlParams.get('route');
    const externalIds = urlParams.get('externalIds');
    const stickerType = urlParams.get('sticker');
    const stickerMode = urlParams.get('mode');
    const language = urlParams.get('language');
    if (!route && !externalIds && !stickerType && !stickerMode && !language) return;

    if (route) setValue('route', route);
    if (externalIds) setValue('externalIds', externalIds);
    if (stickerType) setValue('type', stickerTypes.find((t) => t.id === stickerType) || stickerTypes[0]);
    if (stickerMode) setValue('mode', stickerModes.find((m) => m.id === stickerMode) || stickerModes[0]);
    if (language && validateConfig(stickerType, language.toUpperCase())) setLanguageParam(language.toUpperCase());

    trigger();
    // replaces the entry: a second history entry of this page would make its way back lead to the page itself
    setUrlParams(new URLSearchParams(), { replace: true });
  }, []);

  useEffect(() => {
    setValidatedRecipient(undefined);
    setErrorRecipient(undefined);

    if (debouncedData?.route) validateRecipient(debouncedData.route);
  }, [debouncedData?.route]);

  useEffect(() => {
    setErrorGeneratingPdf(undefined);
  }, [debouncedData?.route, debouncedData?.externalIds]);

  async function validateRecipient(route: string) {
    getPaymentRecipient(route)
      .then((_) => {
        setErrorRecipient(undefined);
        setValidatedRecipient(route);
      })
      .catch((_) => setErrorRecipient(route))
      .finally(() => setIsLoadingRecipient(false));
  }

  function onSubmit(data?: FormData) {
    if (!data) return;

    setIsGeneratingPdf(true);
    setErrorGeneratingPdf(undefined);
    getPaymentStickers(data.route, data.externalIds, undefined, data.type.id, data.mode.id, data.language.symbol)
      .then(({ data, headers }) => {
        downloadFile(data, headers, `DFX_OCP_stickers_${filenameDateFormat()}.pdf`);
      })
      .catch((error: ApiError) => setErrorGeneratingPdf(error.message ?? 'Unknown Error'))
      .finally(() => setIsGeneratingPdf(false));
  }

  // Albanian (SQ) is not supported for Bitcoin Focus type
  function validateConfig(type: string | null, language?: string): boolean {
    if (type === StickerType.BITCOIN_FOCUS && language?.toUpperCase() === 'SQ') return false;
    return true;
  }

  const rules = Utils.createRules({
    route: Validations.Required,
    externalIds: Validations.Required,
  });

  useLayoutOptions({ title: translate('screens/stickers', 'Open CryptoPay Stickers') });

  return (
    <StyledVerticalStack gap={6} full center>
      <Form control={control} rules={rules} errors={errors} translate={translateError}>
        <StyledVerticalStack gap={6} full center>
          <div className="relative w-full">
            <StyledInput
              name="route"
              autocomplete="route"
              label={translate('screens/payment', 'Route')}
              placeholder={translate('screens/payment', 'Route')}
              full
              smallLabel
              forceError={!!errorRecipient}
              loading={isLoadingRecipient}
            />
            {validatedRecipient && (
              <div className="absolute top-[44px] right-5">
                <DfxIcon icon={IconVariant.CHECK} size={IconSize.MD} color={IconColor.BLUE} />
              </div>
            )}
          </div>
          <StyledInput
            name="externalIds"
            autocomplete="externalIds"
            label={translate('screens/payment', 'External IDs (comma separated)')}
            placeholder={'123, 456, 789'}
            full
            smallLabel
          />
          <StyledDropdown<StickerConfig>
            full
            rootRef={rootRef}
            name="type"
            label={translate('screens/payment', 'Type')}
            smallLabel={true}
            placeholder={translate('general/actions', 'Select') + '...'}
            items={stickerTypes.filter((t) => validateConfig(t.id, selectedLanguage?.symbol))}
            labelFunc={(item) => translate(`screens/stickers`, item.name)}
            descriptionFunc={(item) => translate(`screens/stickers`, item.description)}
          />
          <StyledDropdown<StickerConfig>
            full
            rootRef={rootRef}
            name="mode"
            label={translate('screens/payment', 'Mode')}
            smallLabel={true}
            placeholder={translate('general/actions', 'Select') + '...'}
            items={stickerModes}
            labelFunc={(item) => translate(`screens/stickers`, item.name)}
            descriptionFunc={(item) => translate(`screens/stickers`, item.description)}
          />
          <StyledDropdown<Language>
            full
            rootRef={rootRef}
            name="language"
            label={translate('screens/settings', 'Language')}
            smallLabel={true}
            placeholder={translate('general/actions', 'Select') + '...'}
            items={availableStickerLanguages.filter((l) => validateConfig(selectedType.id, l.symbol))}
            labelFunc={(item) => item.name}
            descriptionFunc={(item) => item.foreignName}
          />
          <StyledButton
            type="submit"
            label={translate('general/actions', 'Download')}
            onClick={() => onSubmit(debouncedData)}
            width={StyledButtonWidth.FULL}
            disabled={!isValid || !validatedRecipient || isGeneratingPdf}
            isLoading={isGeneratingPdf}
          />
          {errorRecipient && <UnknownRecipientHint recipient={errorRecipient} />}
          {errorGeneratingPdf && <ErrorHint message={errorGeneratingPdf} />}
        </StyledVerticalStack>
      </Form>
    </StyledVerticalStack>
  );
}
