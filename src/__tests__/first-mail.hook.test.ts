// The first e-mail address of a DFX account (src/hooks/first-mail.hook.ts), shared by the app's mail step and the
// passkey wallet's support pages. @dfx.swiss/react is mocked: its ESM build does not load under this repo's test
// command.

import { act, renderHook } from '@testing-library/react';
import { firstMailRefusal, useFirstMail } from '../hooks/first-mail.hook';

const mockUpdateMail = jest.fn();
let mockUpdating = false;

jest.mock('@dfx.swiss/react', () => ({
  useUserContext: () => ({ updateMail: mockUpdateMail, isUserUpdating: mockUpdating }),
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function refusal(fields: Record<string, unknown>): any {
  return { message: 'refused', ...fields };
}

// The DFX API's answers of PUT v2 user/mail (user-data.service.ts checkMail: code and message of its UserMailError).
const MERGE = refusal({
  statusCode: 409,
  code: 'ACCOUNT_MERGE_REQUESTED',
  message: 'Account already exists - account merge request sent',
});
const TAKEN = refusal({ statusCode: 409, code: 'ACCOUNT_EXISTS', message: 'Account already exists' });
// The merge message without its code: no merge answer, the screen shows its message.
const MERGE_WITHOUT_CODE = refusal({ statusCode: 409, message: 'Account already exists - account merge request sent' });
const TFA = refusal({ statusCode: 403, code: 'TFA_REQUIRED' });
const MERGED = refusal({ statusCode: 401, switchToCode: 'master-code' });

beforeEach(() => {
  mockUpdateMail.mockReset();
  mockUpdating = false;
});

describe('firstMailRefusal', () => {
  it('reads the refusals the screens show in their own way', () => {
    expect(firstMailRefusal(MERGED)).toBe('merged');
    expect(firstMailRefusal(MERGE)).toBe('merge');
    expect(firstMailRefusal(TAKEN)).toBe('taken');
    expect(firstMailRefusal(TFA)).toBe('exists');
  });

  // The code decides, never the text: a message that reads like the other conflict changes nothing.
  it('reads the conflict of another account by its code first', () => {
    expect(firstMailRefusal(refusal({ statusCode: 409, code: 'ACCOUNT_EXISTS', message: 'exists, merge' }))).toBe(
      'taken',
    );
    expect(firstMailRefusal(refusal({ statusCode: 409, code: 'ACCOUNT_MERGE_REQUESTED', message: 'other' }))).toBe(
      'merge',
    );
  });

  it('never reads the merge mail by its message without the code', () => {
    expect(firstMailRefusal(MERGE_WITHOUT_CODE)).toBeUndefined();
    expect(firstMailRefusal(refusal({ statusCode: 409, code: 'OTHER', message: 'exists, merge' }))).toBeUndefined();
  });

  it('leaves every other refusal to the message', () => {
    expect(firstMailRefusal(refusal({ statusCode: 401 }))).toBeUndefined();
    expect(firstMailRefusal(refusal({ statusCode: 409, message: 'Account already exists' }))).toBeUndefined();
    expect(firstMailRefusal(refusal({ statusCode: 409, message: 'merge pending' }))).toBeUndefined();
    expect(firstMailRefusal(refusal({ statusCode: 409, message: undefined }))).toBeUndefined();
    expect(firstMailRefusal(refusal({ statusCode: 400, message: 'Invalid mail' }))).toBeUndefined();
    expect(firstMailRefusal(refusal({ statusCode: 403, switchToCode: 'x' }))).toBeUndefined();
  });
});

describe('useFirstMail', () => {
  it('saves the address', async () => {
    mockUpdateMail.mockResolvedValue(undefined);
    const { result } = renderHook(() => useFirstMail());
    await act(async () => {
      await expect(result.current.saveFirstMail('name@example.com')).resolves.toEqual({ outcome: 'saved' });
    });
    expect(mockUpdateMail).toHaveBeenCalledWith('name@example.com');
  });

  it.each([
    ['merge', MERGE],
    ['taken', TAKEN],
    ['exists', TFA],
    ['merged', MERGED],
  ])('answers %s with the refusal it came from', async (outcome, error) => {
    mockUpdateMail.mockRejectedValue(error);
    const { result } = renderHook(() => useFirstMail());
    await act(async () => {
      await expect(result.current.saveFirstMail('name@example.com')).resolves.toEqual({ outcome, error });
    });
  });

  it.each([
    ['an invalid address', refusal({ statusCode: 400, message: 'Invalid mail' })],
    ['the merge message without its code', MERGE_WITHOUT_CODE],
  ])('throws every other refusal as it came: %s', async (_label, other) => {
    mockUpdateMail.mockRejectedValue(other);
    const { result } = renderHook(() => useFirstMail());
    await expect(result.current.saveFirstMail('x')).rejects.toBe(other);
  });

  it('says while the SDK saves', () => {
    mockUpdating = true;
    expect(renderHook(() => useFirstMail()).result.current.isSaving).toBe(true);
    mockUpdating = false;
    expect(renderHook(() => useFirstMail()).result.current.isSaving).toBe(false);
  });
});
