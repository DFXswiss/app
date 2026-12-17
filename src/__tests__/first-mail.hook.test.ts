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

const MERGE = refusal({ statusCode: 409, message: 'Account already exists, merge request sent' });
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
    expect(firstMailRefusal(TFA)).toBe('exists');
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
    ['exists', TFA],
    ['merged', MERGED],
  ])('answers %s with the refusal it came from', async (outcome, error) => {
    mockUpdateMail.mockRejectedValue(error);
    const { result } = renderHook(() => useFirstMail());
    await act(async () => {
      await expect(result.current.saveFirstMail('name@example.com')).resolves.toEqual({ outcome, error });
    });
  });

  it('throws every other refusal as it came', async () => {
    const other = refusal({ statusCode: 400, message: 'Invalid mail' });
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
