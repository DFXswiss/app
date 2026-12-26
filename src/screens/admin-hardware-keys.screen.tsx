import { useSessionContext } from '@dfx.swiss/react';
import {
  SpinnerSize,
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledLoadingSpinner,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import { useCallback, useEffect, useRef, useState, type JSX } from 'react';
import { ConfirmDialog } from 'src/components/confirm-dialog';
import { useSettingsContext } from 'src/contexts/settings.context';
import { useAdminGuard } from 'src/hooks/guard.hook';
import {
  HardwareKeyErrorCode,
  HardwareKeyPath,
  HardwareKeyState,
  StaffHardwareKey,
  useHardwareKeyAdmin,
} from 'src/hooks/hardware-key.hook';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { formatSwissDateTime } from 'src/util/utils';

const NS = 'screens/hardware-key';

type KeyAction = 'approve' | 'reject' | 'revoke';

interface PendingAction {
  action: KeyAction;
  key: StaffHardwareKey;
}

function personOf(key: StaffHardwareKey): string {
  return key.name ?? key.mail ?? `#${key.userDataId}`;
}

// The path of a key: the PIV key of the local helper (or the CLI), or the WebAuthn credential of the browser. One
// YubiKey may be registered on both paths, as two keys.
function pathOf(key: StaffHardwareKey, t: (key: string) => string): string {
  switch (key.path) {
    case HardwareKeyPath.PIV:
      return t('Helper (PIV)');
    case HardwareKeyPath.WEBAUTHN:
      return t('Browser (WebAuthn)');
  }
}

// The refusal of a change in words: an admin cannot approve a key of their own account, the key that proved the session
// no longer counts (a reload keeps the proven token and confirms nothing again, so only a new sign-in with a key that
// counts helps), or the key changed meanwhile; every other refusal gets the general text.
function actionErrorText(error: unknown, t: (key: string) => string): string {
  switch ((error as { code?: string } | undefined)?.code) {
    case HardwareKeyErrorCode.SELF_APPROVAL:
      return t('You cannot approve a YubiKey of your own account. Another administrator has to approve it.');
    case HardwareKeyErrorCode.PROOF_REQUIRED:
      return t(
        'Your sign-in no longer counts for this change: your YubiKey no longer opens the staff area. Sign out, sign in again with a YubiKey that counts and try again.',
      );
    case HardwareKeyErrorCode.STATUS_CONFLICT:
      return t(
        'The YubiKey is no longer in a state for this change, for example another administrator approved or revoked it meanwhile. The lists show the current state.',
      );
    default:
      return t('The change could not be saved. The lists show the current state; please try again.');
  }
}

// The approval of a key as the active list shows it: approved (by which account, when), waiting for it, or nothing when
// the API sends no approval.
function ApprovalCell({ staffKey }: { staffKey: StaffHardwareKey }): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string, params?: Record<string, string>) => translate(NS, key, params);

  if (staffKey.approved === true) {
    return (
      <>
        <div>{t('Approved')}</div>
        <div className="text-dfxGray-800">
          {staffKey.approvedBy != null ? t('by #{{account}}', { account: String(staffKey.approvedBy) }) : '-'}
        </div>
        <div className="text-dfxGray-800">{staffKey.approvedAt ? formatSwissDateTime(staffKey.approvedAt) : '-'}</div>
      </>
    );
  }
  // not the words of the list of Pending keys ("Waiting for approval"): an active key without approval is another state
  if (staffKey.approved === false) return <div className="text-dfxRed-100">{t('Not approved yet')}</div>;
  return <>-</>;
}

// Administration of the staff YubiKeys: revoke active keys (staff add their keys themselves), approve the active keys
// that no admin approved yet (they sign in only after the approval while the API's approval switch
// (hardwareKeyAdminApproval) is on; an approval before the switch is on is kept), and approve or reject the keys in
// status Pending (no registration writes that status; such a key waits for an admin decision). The API refuses the
// approval of a key of the admin's own account. The session itself carries a hardware-key proof (the route is behind
// the gate).
export default function AdminHardwareKeysScreen(): JSX.Element {
  useAdminGuard();
  const { translate } = useSettingsContext();
  const t = (key: string, params?: Record<string, string>) => translate(NS, key, params);
  useLayoutOptions({ title: t('Hardware keys'), backButton: true, noMaxWidth: true });

  const { isLoggedIn } = useSessionContext();
  const { getKeys, approveKey, rejectKey, revokeKey } = useHardwareKeyAdmin();

  const [pendingKeys, setPendingKeys] = useState<StaffHardwareKey[]>();
  const [activeKeys, setActiveKeys] = useState<StaffHardwareKey[]>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [actionError, setActionError] = useState<string>();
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
    setActionError(undefined);
    try {
      await call(key.id);
      setDialog(undefined);
    } catch (e) {
      setActionError(actionErrorText(e, t));
      setDialog(undefined);
    } finally {
      setIsSaving(false);
      load();
    }
  }

  function dialogContent({ action, key }: PendingAction): { title: string; message: string; label: string } {
    const params = { person: personOf(key), fingerprint: key.fingerprint, path: pathOf(key, t) };
    switch (action) {
      case 'approve':
        // an active key in the browser (WebAuthn) has no code that ssh-keygen shows: the person confirms the
        // registration itself
        if (key.status === HardwareKeyState.ACTIVE && key.path === HardwareKeyPath.WEBAUTHN) {
          return {
            title: t('Approve this YubiKey?'),
            message: t(
              'Only approve when {{person}} has confirmed to you in person or by phone that they registered this YubiKey in their browser on {{created}}. From then on, this YubiKey opens the staff area for {{person}}.',
              { ...params, created: formatSwissDateTime(key.created) },
            ),
            label: t('Approve'),
          };
        }
        return {
          title: t('Approve this YubiKey?'),
          // a Pending key is always a PIV key (a WebAuthn key is stored Active), like the active PIV key here:
          // ssh-keygen -lf shows its code
          message: t(
            'Only approve when {{person}} has read you this code from their own computer, where ssh-keygen -lf shows it for the public key of their YubiKey: {{fingerprint}}. From then on, this YubiKey opens the staff area for {{person}}.',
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
          title: t('Revoke this key?'),
          // per key: the same YubiKey on the other path is another key and stays active. Every API process refreshes
          // its list of active keys; the API refuses a revoked key within 45 seconds in every process, so the dialog
          // says "within a minute"
          message: t(
            'The key {{fingerprint}} of {{person}} ({{path}}) stops working within a minute. The other keys of {{person}} stay active, also the same YubiKey on the other path, and must be revoked separately.',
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
      {actionError && (
        <p role="alert" className="text-dfxRed-100 text-left">
          {actionError}
        </p>
      )}

      <KeyTable
        title={t('Waiting for approval')}
        empty={t('No YubiKey is waiting for approval.')}
        keys={pendingKeys}
        actions={(key) => (
          <>
            <StyledButton
              label={t('Approve')}
              onClick={() => setDialog({ action: 'approve', key })}
              width={StyledButtonWidth.MIN}
              color={StyledButtonColor.BLUE}
            />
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
          <>
            {key.approved === false && (
              <StyledButton
                label={t('Approve')}
                onClick={() => setDialog({ action: 'approve', key })}
                width={StyledButtonWidth.MIN}
                color={StyledButtonColor.BLUE}
              />
            )}
            <StyledButton
              className="dfx-wallet-danger"
              label={t('Revoke')}
              onClick={() => setDialog({ action: 'revoke', key })}
              width={StyledButtonWidth.MIN}
              color={StyledButtonColor.RED}
            />
          </>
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
              <th className={th}>{t('Path')}</th>
              <th className={th}>{t('YubiKey')}</th>
              <th className={th}>{t('Registered')}</th>
              {showLastUse && <th className={th}>{t('Last used')}</th>}
              {showApproval && <th className={th}>{t('Approval')}</th>}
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
                  <td className={td}>{pathOf(key, t)}</td>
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
                      <ApprovalCell staffKey={key} />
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
                  colSpan={7 + Number(Boolean(showLastUse)) + Number(Boolean(showApproval))}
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
