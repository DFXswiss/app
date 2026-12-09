import { StyledButton, StyledButtonColor, StyledButtonWidth } from '@dfx.swiss/react-components';
import { ReactNode } from 'react';
import { Modal } from 'src/components/modal';
import { useSettingsContext } from 'src/contexts/settings.context';

interface ConfirmDialogProps {
  isOpen: boolean;
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  isLoading?: boolean;
  destructive?: boolean;
  confirmDisabled?: boolean;
  children?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  isOpen,
  title,
  message,
  confirmLabel,
  cancelLabel,
  isLoading,
  destructive,
  confirmDisabled,
  children,
  onConfirm,
  onCancel,
}: ConfirmDialogProps): JSX.Element {
  const { translate } = useSettingsContext();

  return (
    <Modal isOpen={isOpen} onClose={isLoading ? undefined : onCancel} variant="dialog">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="bg-white rounded-lg shadow-xl p-6 max-w-md mx-auto w-full"
      >
        {title && <h2 className="text-lg font-semibold text-dfxBlue-800 mb-3 text-left">{title}</h2>}
        {/* long unbroken values (key fingerprints, addresses) wrap instead of running out of the dialog */}
        <p className={`text-sm text-dfxBlue-800 text-left [overflow-wrap:anywhere] ${children ? 'mb-3' : 'mb-6'}`}>
          {message}
        </p>
        {children && <div className="mb-6 text-left">{children}</div>}
        <div className="flex gap-2">
          <StyledButton
            label={cancelLabel ?? translate('general/actions', 'Cancel')}
            onClick={onCancel}
            width={StyledButtonWidth.FULL}
            color={StyledButtonColor.STURDY_WHITE}
            disabled={isLoading}
          />
          <StyledButton
            className={destructive ? 'dfx-wallet-danger' : undefined}
            label={confirmLabel ?? translate('general/actions', 'Confirm')}
            onClick={onConfirm}
            width={StyledButtonWidth.FULL}
            color={destructive ? StyledButtonColor.RED : StyledButtonColor.BLUE}
            disabled={confirmDisabled}
            isLoading={isLoading}
          />
        </div>
      </div>
    </Modal>
  );
}
