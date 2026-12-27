import { StyledVerticalStack } from '@dfx.swiss/react-components';
import { Modal } from 'src/components/modal';
import { useSettingsContext } from 'src/contexts/settings.context';
import { RecallInfo } from 'src/hooks/compliance.hook';
import { RecallDetails } from './recall-details';

interface RecallDetailsModalProps {
  readonly isOpen: boolean;
  readonly recall: RecallInfo | undefined;
  readonly onClose: () => void;
}

// Read only: its way back is the close control of Modal at the top left, Escape and the backdrop (CONTRIBUTING.md,
// "Navigation: the way back").
export function RecallDetailsModal({ isOpen, recall, onClose }: RecallDetailsModalProps): JSX.Element {
  const { translate } = useSettingsContext();

  if (!isOpen || !recall) return <></>;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      variant="dialog"
      maxWidthClass="max-w-lg"
      label={translate('screens/compliance', 'Recall')}
    >
      <div className="px-6 pb-6">
        <h2 className="text-lg font-semibold text-dfxBlue-800 mb-4 text-left">
          {translate('screens/compliance', 'Recall')}
        </h2>

        <StyledVerticalStack gap={4} full>
          <RecallDetails recall={recall} />
        </StyledVerticalStack>
      </div>
    </Modal>
  );
}
