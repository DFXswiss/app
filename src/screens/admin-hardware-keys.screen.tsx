import { ApiError, useAuthContext, useSessionContext } from '@dfx.swiss/react';
import {
  SpinnerSize,
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledLoadingSpinner,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ConfirmDialog } from 'src/components/confirm-dialog';
import { useSettingsContext } from 'src/contexts/settings.context';
import { useAdminGuard } from 'src/hooks/guard.hook';
import {
  HardwareKeyErrorCode,
  HardwareKeyState,
  StaffHardwareKey,
  StaffHardwareKeyApproval,
  useHardwareKeyAdmin,
} from 'src/hooks/hardware-key.hook';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { readHardwareKeySession } from 'src/util/hardware-key-session';
import { formatSwissDateTime } from 'src/util/utils';

const NS = 'screens/hardware-key';

type KeyAction = 'approve' | 'reject' | 'revoke';

interface PendingAction {
  action: KeyAction;
  key: StaffHardwareKey;
}

function personOf(key: Pick<StaffHardwareKey, 'name' | 'mail' | 'userDataId'>): string {
  return key.name ?? key.mail ?? `#${key.userDataId}`;
}

// Why a change was refused, for the message above the lists: the API's code, or any other failure.
type ActionFailure = 'self-approval' | 'proof' | 'other';

function failureOf(error: unknown): ActionFailure {
  switch ((error as Partial<ApiError> | undefined)?.code) {
    case HardwareKeyErrorCode.SELF_APPROVAL:
      return 'self-approval';
    case HardwareKeyErrorCode.PROOF_REQUIRED:
      return 'proof';
    default:
      return 'other';
  }
}

// Administration of the staff YubiKeys: approve or reject the keys staff registered themselves, and revoke
// active keys. The session itself carries a hardware-key proof (the route is behind the gate). A key of the own
// account is never approved here: another administrator approves it. For every approved key the list names who
// approved it and when.
export default function AdminHardwareKeysScreen(): JSX.Element {
  useAdminGuard();
  const { translate } = useSettingsContext();
  const t = (key: string, params?: Record<string, string>) => translate(NS, key, params);
  useLayoutOptions({ title: t('Hardware keys'), backButton: true, noMaxWidth: true });

  const { isLoggedIn } = useSessionContext();
  const { getAuthToken } = useAuthContext();
  const ownAccount = readHardwareKeySession(getAuthToken())?.account;
  const { getKeys, approveKey, rejectKey, revokeKey } = useHardwareKeyAdmin();

  const [pendingKeys, setPendingKeys] = useState<StaffHardwareKey[]>();
  const [activeKeys, setActiveKeys] = useState<StaffHardwareKey[]>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [actionFailed, setActionFailed] = useState<ActionFailure>();
  const [dialog, setDialog] = useState<PendingAction>();
  const [isSaving, setIsSaving] = useState(false);
  // only the answer of the newest load may fill the lists
  const loadAttempt = useRef(0);

  const load = useCallback(() => {
    const id = ++loadAttempt.current;
    setLoadFailed(false);
    Promise.all([getKeys(HardwareKeyState.PENDING), getKeys(HardwareKeyState.ACTIVE)])
      .then(([pending, active]) => {
        if (id !== loadAttempt.current) return;
        setPendingKeys(pending);
        setActiveKeys(active);
      })
      .catch(() => id === loadAttempt.current && setLoadFailed(true));
  }, [getKeys]);

  useEffect(() => {
    if (isLoggedIn) load();
  }, [isLoggedIn, load]);

  // the confirm button exists only while the dialog is open, and shows a spinner (no second click) while saving
  async function runAction(): Promise<void> {
    const { action, key } = dialog as PendingAction;
    const call = { approve: approveKey, reject: rejectKey, revoke: revokeKey }[action];

    setIsSaving(true);
    setActionFailed(undefined);
    try {
      await call(key.id);
      setDialog(undefined);
    } catch (e) {
      setActionFailed(failureOf(e));
      setDialog(undefined);
    } finally {
      setIsSaving(false);
      load();
    }
  }

  function dialogContent({ action, key }: PendingAction): { title: string; message: string; label: string } {
    const params = { person: personOf(key), fingerprint: key.fingerprint };
    switch (action) {
      case 'approve':
        return {
          title: t('Approve this YubiKey?'),
          message: t(
            'Only approve when {{person}} has read you this code from their own screen: {{fingerprint}}. From then on, this YubiKey opens the staff area for {{person}}.',
            params,
          ),
          label: t('Approve'),
        };
      case 'reject':
        return {
          title: t('Reject this YubiKey?'),
          message: t('The YubiKey {{fingerprint}} of {{person}} will not open the staff area.', params),
          label: t('Reject'),
        };
      case 'revoke':
        return {
          title: t('Revoke this YubiKey?'),
          message: t(
            'The YubiKey {{fingerprint}} of {{person}} stops working at once. {{person}} has to register a new YubiKey.',
            params,
          ),
          label: t('Revoke'),
        };
    }
  }
  const content = dialog && dialogContent(dialog);

  if (loadFailed) {
    return (
      <StyledVerticalStack gap={4} full center>
        <p className="text-dfxRed-100">{t('The hardware keys could not be loaded.')}</p>
        <StyledButton label={translate('general/actions', 'Retry')} onClick={load} width={StyledButtonWidth.MIN} />
      </StyledVerticalStack>
    );
  }

  if (!pendingKeys || !activeKeys) return <StyledLoadingSpinner size={SpinnerSize.LG} />;

  return (
    <StyledVerticalStack gap={6} full>
      {actionFailed && (
        <p role="alert" className="text-dfxRed-100 text-left">
          {
            {
              'self-approval': t('You cannot approve your own YubiKey. Another administrator has to approve it.'),
              proof: t(
                'Your own YubiKey is not approved yet. Only an administrator with an approved YubiKey can decide now.',
              ),
              other: t('The change could not be saved. The lists show the current state; please try again.'),
            }[actionFailed]
          }
        </p>
      )}

      <KeyTable
        title={t('Waiting for approval')}
        empty={t('No YubiKey is waiting for approval.')}
        keys={pendingKeys}
        showLastUse
        actions={(key) => (
          <>
            {key.userDataId === ownAccount ? (
              <span className="text-sm text-dfxGray-800">
                {t('Your own YubiKey: another administrator approves it.')}
              </span>
            ) : (
              <StyledButton
                label={t('Approve')}
                onClick={() => setDialog({ action: 'approve', key })}
                width={StyledButtonWidth.MIN}
                color={StyledButtonColor.BLUE}
              />
            )}
            <StyledButton
              label={t('Reject')}
              onClick={() => setDialog({ action: 'reject', key })}
              width={StyledButtonWidth.MIN}
              color={StyledButtonColor.STURDY_WHITE}
            />
          </>
        )}
      />

      <KeyTable
        title={t('Active keys')}
        empty={t('No YubiKey is active.')}
        keys={activeKeys}
        showLastUse
        showApproval
        actions={(key) => (
          <StyledButton
            className="dfx-wallet-danger"
            label={t('Revoke')}
            onClick={() => setDialog({ action: 'revoke', key })}
            width={StyledButtonWidth.MIN}
            color={StyledButtonColor.RED}
          />
        )}
      />

      <ConfirmDialog
        isOpen={content != null}
        title={content?.title}
        message={content?.message ?? ''}
        confirmLabel={content?.label}
        destructive={dialog?.action !== 'approve'}
        isLoading={isSaving}
        onConfirm={runAction}
        onCancel={() => setDialog(undefined)}
      />
    </StyledVerticalStack>
  );
}

interface KeyTableProps {
  title: string;
  empty: string;
  keys: StaffHardwareKey[];
  showLastUse?: boolean;
  showApproval?: boolean;
  actions: (key: StaffHardwareKey) => JSX.Element;
}

// who approved a key and when; a key without its approval row shows a dash
function ApprovalCell({ approval }: { approval?: StaffHardwareKeyApproval }): JSX.Element {
  if (!approval) return <>-</>;
  return (
    <>
      <div>{personOf(approval)}</div>
      <div className="text-dfxGray-800">{formatSwissDateTime(approval.date)}</div>
    </>
  );
}

function KeyTable({ title, empty, keys, showLastUse, showApproval, actions }: KeyTableProps): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate(NS, key);
  const th = 'px-4 py-3 text-left text-sm font-semibold text-dfxBlue-800';
  const td = 'px-4 py-3 text-left text-sm text-dfxBlue-800 align-top';

  return (
    <section className="w-full text-left" aria-label={title}>
      <h2 className="text-lg font-semibold text-dfxBlue-800 mb-3">{title}</h2>
      <div className="w-full overflow-x-auto">
        <table className="w-full border-collapse bg-white rounded-lg shadow-sm">
          <thead>
            <tr className="bg-dfxGray-300">
              <th className={th}>{t('Person')}</th>
              <th className={th}>{t('Account')}</th>
              <th className={th}>{t('Code of the YubiKey')}</th>
              <th className={th}>{t('YubiKey')}</th>
              <th className={th}>{t('Registered')}</th>
              {showLastUse && <th className={th}>{t('Last used')}</th>}
              {showApproval && <th className={th}>{t('Approved by')}</th>}
              <th className={th}>
                <span className="sr-only">{t('Actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {keys.length > 0 ? (
              keys.map((key) => (
                <tr key={key.id} className="border-b border-dfxGray-300">
                  <td className={td}>
                    <div>{key.name ?? '-'}</div>
                    {key.mail && <div className="text-dfxGray-800">{key.mail}</div>}
                  </td>
                  <td className={td}>#{key.userDataId}</td>
                  <td className={`${td} font-mono break-all`}>{key.fingerprint}</td>
                  <td className={td}>
                    <div>
                      {t('Serial')}: {key.serial ?? '-'}
                    </div>
                    <div>
                      {t('Firmware')}: {key.firmware ?? '-'}
                    </div>
                  </td>
                  <td className={td}>{formatSwissDateTime(key.created)}</td>
                  {showLastUse && <td className={td}>{key.lastUsed ? formatSwissDateTime(key.lastUsed) : '-'}</td>}
                  {showApproval && (
                    <td className={td}>
                      <ApprovalCell approval={key.approval} />
                    </td>
                  )}
                  <td className={td}>
                    <div className="flex gap-2 justify-end">{actions(key)}</div>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td
                  colSpan={6 + Number(!!showLastUse) + Number(!!showApproval)}
                  className="px-4 py-3 text-center text-dfxGray-700"
                >
                  {empty}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
