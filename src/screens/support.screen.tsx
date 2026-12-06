import { DfxIcon, IconColor, IconVariant, StyledInfoText, StyledVerticalStack } from '@dfx.swiss/react-components';
import { IoMdHelpCircle } from 'react-icons/io';
import { MdEditSquare } from 'react-icons/md';
import { useSettingsContext } from 'src/contexts/settings.context';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { useNavigation } from '../hooks/navigation.hook';
import type { JSX } from 'react';

const EUR_IBAN_NOTICE_EXPIRES = new Date('2026-02-03');

export default function SupportScreen(): JSX.Element {
  const { navigate } = useNavigation();
  const { translate, language } = useSettingsContext();

  const showEurIbanNotice = new Date() < EUR_IBAN_NOTICE_EXPIRES;

  useLayoutOptions({ title: translate('navigation/links', 'Support'), onBack: undefined });

  return (
    <StyledVerticalStack gap={3} full className="text-left">
      {showEurIbanNotice && (
        <div className="p-4 border border-dfxGray-400 bg-dfxGray-400/10 rounded-md">
          <StyledInfoText iconColor={IconColor.BLUE}>
            {translate(
              'screens/support',
              'The existing EUR IBAN (CH8583019DFXSWISSEURX) is currently experiencing technical issues. Please use your personal IBAN for EUR transactions instead. You can find your personal IBAN on the Buy page.',
            )}
          </StyledInfoText>
        </div>
      )}
      <StyledButtonTile
        title={translate('screens/support', 'FAQ')}
        description={translate('screens/support', 'We have summarized the most common questions for you in our FAQ.')}
        onClick={() =>
          window.open(`https://docs.dfx.swiss/${language?.symbol.toLowerCase() ?? 'en'}/faq.html`, '_blank')
        }
        buttonLabel={translate('screens/support', 'Search now')}
        icon={<IoMdHelpCircle className="h-auto w-7" />}
      />
      <StyledButtonTile
        title={translate('screens/support', 'Support tickets')}
        description={translate(
          'screens/support',
          'If you have a specific question or problem, you can submit a ticket here.',
        )}
        onClick={() => navigate('/support/tickets')}
        buttonLabel={translate('screens/support', 'View tickets')}
        icon={<MdEditSquare className="h-auto w-6" />}
      />
    </StyledVerticalStack>
  );
}

function StyledButtonTile({
  title,
  description,
  onClick,
  buttonLabel,
  icon,
}: {
  title: string;
  description: string;
  onClick?: () => void;
  buttonLabel: string;
  icon: JSX.Element;
}) {
  return (
    <div
      onClick={onClick}
      className="dfx-wallet-support-tile flex flex-1 flex-col gap-2 w-full p-4 border rounded-md text-dfxBlue-800 border-dfxGray-400 cursor-pointer hover:bg-link"
    >
      <div className="flex flex-row items-center gap-2 text-dfxBlue-800">
        {icon}
        <div className="text-base font-bold">{title}</div>
      </div>
      <p>{description}</p>
      <button className="flex h-full items-center flex-row gap-2 mt-1 text-dfxGray-800">
        <p>{buttonLabel}</p>
        <DfxIcon icon={IconVariant.ARROW_RIGHT} color={IconColor.RED} />
      </button>
    </div>
  );
}
