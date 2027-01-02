import type { HardwareKeySelfApproval } from 'src/hooks/hardware-key.hook';

function isSelfApproval(entry: unknown): entry is HardwareKeySelfApproval {
  const { id, comparisonCode, created } = (entry ?? {}) as Partial<Record<keyof HardwareKeySelfApproval, unknown>>;
  return Number.isInteger(id) && typeof comparisonCode === 'string' && typeof created === 'string';
}

/**
 * The list of the keys that wait for the self-approval, as the API answers it (the first read) and sends it (the open
 * connection). Undefined when it is no list or any entry lacks what the page needs: the id it approves, the code the
 * person compares and the time of the registration. No entry is left out, so a malformed list never looks like a shorter
 * or an empty one.
 */
export function readSelfApprovals(list: unknown): HardwareKeySelfApproval[] | undefined {
  return Array.isArray(list) && list.every(isSelfApproval) ? list : undefined;
}
