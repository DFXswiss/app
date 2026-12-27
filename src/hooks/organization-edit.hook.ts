import { useEffect, useRef, useState } from 'react';
import { useUserDataOperatorMutation } from './user-data-operator-mutation.hook';

export const ORGANIZATION_SAVE_RUNNING = 'A save of the organization data is still running.';

export interface OrganizationEdit {
  /** The account whose organization form is open, if any. */
  formUserDataId?: number;
  open: (userDataId: number) => void;
  close: () => void;
  /** One audited operatorMutation request; rejects while another save of this panel still runs. */
  save: (userDataId: number, payload: Record<string, string | number>, comment: string) => Promise<void>;
}

// Kept by the panel, which stays mounted while the screen switches accounts and while the section is
// collapsed: the form inside unmounts in both cases, so its own state cannot follow a save to its end.
// Every account switch starts a new attempt. A save that answers within its attempt closes the form and
// reloads the account; a save that answers after a switch closes nothing, and still reloads its account
// when that account is shown again (A -> B -> A). The lock keeps a second save from overlapping the first.
export function useOrganizationEdit(
  userDataId: number | undefined,
  reload: (() => void) | undefined,
): OrganizationEdit {
  const { mutateUserData } = useUserDataOperatorMutation();
  const [formUserDataId, setFormUserDataId] = useState<number>();
  const attemptRef = useRef(0);
  const savingRef = useRef(false);
  const currentUserDataIdRef = useRef(userDataId);
  currentUserDataIdRef.current = userDataId;
  const reloadRef = useRef(reload);
  reloadRef.current = reload;

  useEffect(() => {
    attemptRef.current += 1;
    setFormUserDataId(undefined);
  }, [userDataId]);

  async function save(id: number, payload: Record<string, string | number>, comment: string): Promise<void> {
    if (savingRef.current) throw new Error(ORGANIZATION_SAVE_RUNNING);

    savingRef.current = true;
    const attempt = attemptRef.current;
    try {
      await mutateUserData(id, payload, comment);
    } finally {
      savingRef.current = false;
    }

    if (currentUserDataIdRef.current !== id) return;
    if (attemptRef.current === attempt) setFormUserDataId(undefined);
    reloadRef.current?.();
  }

  return {
    formUserDataId,
    open: setFormUserDataId,
    close: () => setFormUserDataId(undefined),
    save,
  };
}
