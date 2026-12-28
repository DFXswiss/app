import { useApi, useAuth } from '@dfx.swiss/react';
import { useCallback, useMemo } from 'react';
import { InviteSwitches, isInviteSwitches } from '../util/invite-switches';
import { PendingInvite, PendingInviteStatus } from '../util/pending-invite';

export interface PendingInviteApi {
  /** POST auth/invite: the DFX API keeps the invite until the first sign-in and returns its key. */
  createPendingInvite: (invite: string) => Promise<PendingInvite>;
  /** GET auth/invite: whether the invite of the key is still to be redeemed (404 for an unknown key). */
  getPendingInviteStatus: (key: string) => Promise<PendingInviteStatus>;
  /** GET auth/invite/config: the switches of the invitation flow, which the app follows (invite-switches.ts). */
  getInviteSwitches: () => Promise<InviteSwitches>;
}

// The routes are public (an invitation link is opened before any sign-in), so none sends the session.
export function usePendingInviteApi(): PendingInviteApi {
  const { call } = useApi();
  const { getInviteConfig } = useAuth();

  const createPendingInvite = useCallback(
    (invite: string): Promise<PendingInvite> =>
      call<PendingInvite>({ url: 'auth/invite', method: 'POST', data: { invite }, token: false }),
    [call],
  );

  const getPendingInviteStatus = useCallback(
    (key: string): Promise<PendingInviteStatus> =>
      call<{ status: PendingInviteStatus }>({
        url: `auth/invite?key=${encodeURIComponent(key)}`,
        method: 'GET',
        token: false,
      }).then(({ status }) => status),
    [call],
  );

  // an answer that does not hold both switches counts as a failed request
  const getInviteSwitches = useCallback(
    (): Promise<InviteSwitches> =>
      getInviteConfig().then((answer: unknown) => {
        if (!isInviteSwitches(answer)) throw new Error('Invalid invite configuration');
        return answer;
      }),
    [getInviteConfig],
  );

  return useMemo(
    () => ({ createPendingInvite, getPendingInviteStatus, getInviteSwitches }),
    [createPendingInvite, getPendingInviteStatus, getInviteSwitches],
  );
}
