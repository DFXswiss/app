const mockMutateUserData = jest.fn();

jest.mock('src/hooks/user-data-operator-mutation.hook', () => ({
  useUserDataOperatorMutation: () => ({ mutateUserData: mockMutateUserData }),
}));

import { act, renderHook } from '@testing-library/react';
import { ORGANIZATION_SAVE_RUNNING, useOrganizationEdit } from 'src/hooks/organization-edit.hook';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup(userDataId: number | undefined = 88001, reload: jest.Mock | undefined = jest.fn()) {
  const hook = renderHook(({ id, onReload }) => useOrganizationEdit(id, onReload), {
    initialProps: { id: userDataId, onReload: reload },
  });
  return { ...hook, reload };
}

describe('useOrganizationEdit', () => {
  beforeEach(() => {
    mockMutateUserData.mockReset();
    mockMutateUserData.mockResolvedValue(undefined);
  });

  it('opens and closes the form of an account', () => {
    const { result } = setup();

    expect(result.current.formUserDataId).toBeUndefined();
    act(() => result.current.open(88001));
    expect(result.current.formUserDataId).toBe(88001);
    act(() => result.current.close());
    expect(result.current.formUserDataId).toBeUndefined();
  });

  it('closes the form when the account changes', () => {
    const { result, rerender, reload } = setup();
    act(() => result.current.open(88001));

    rerender({ id: 88002, onReload: reload });

    expect(result.current.formUserDataId).toBeUndefined();
  });

  it('sends one request, then closes the form and reloads the account', async () => {
    const { result, reload } = setup();
    act(() => result.current.open(88001));

    await act(() => result.current.save(88001, { organizationName: 'DFX Swiss AG' }, 'Register extract'));

    expect(mockMutateUserData).toHaveBeenCalledWith(88001, { organizationName: 'DFX Swiss AG' }, 'Register extract');
    expect(result.current.formUserDataId).toBeUndefined();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('refuses a second save while the first runs and accepts one after it', async () => {
    const deferred = createDeferred<void>();
    mockMutateUserData.mockReturnValueOnce(deferred.promise);
    const { result } = setup();

    let first!: Promise<void>;
    act(() => {
      first = result.current.save(88001, { organizationZip: '6301' }, 'first');
    });
    await expect(result.current.save(88001, { organizationZip: '6302' }, 'second')).rejects.toThrow(
      ORGANIZATION_SAVE_RUNNING,
    );

    await act(async () => {
      deferred.resolve();
      await first;
    });
    await act(() => result.current.save(88001, { organizationZip: '6302' }, 'third'));
    expect(mockMutateUserData).toHaveBeenCalledTimes(2);
  });

  it('releases the lock and passes a refusal on without closing or reloading', async () => {
    mockMutateUserData.mockRejectedValueOnce(new Error('refused'));
    const { result, reload } = setup();
    act(() => result.current.open(88001));

    await act(async () => {
      await expect(result.current.save(88001, { organizationZip: '6301' }, 'x')).rejects.toThrow('refused');
    });

    expect(result.current.formUserDataId).toBe(88001);
    expect(reload).not.toHaveBeenCalled();
    await act(() => result.current.save(88001, { organizationZip: '6301' }, 'x'));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('neither closes nor reloads for a save that answers while another account is shown', async () => {
    const deferred = createDeferred<void>();
    mockMutateUserData.mockReturnValueOnce(deferred.promise);
    const { result, rerender, reload } = setup();

    let save!: Promise<void>;
    act(() => {
      save = result.current.save(88001, { organizationZip: '6301' }, 'x');
    });
    rerender({ id: 88002, onReload: reload });
    act(() => result.current.open(88002));

    await act(async () => {
      deferred.resolve();
      await save;
    });

    expect(result.current.formUserDataId).toBe(88002);
    expect(reload).not.toHaveBeenCalled();
  });

  it('reloads an account shown again for its late save but keeps the reopened form (A -> B -> A)', async () => {
    const deferred = createDeferred<void>();
    mockMutateUserData.mockReturnValueOnce(deferred.promise);
    const { result, rerender, reload } = setup();

    let save!: Promise<void>;
    act(() => {
      save = result.current.save(88001, { organizationZip: '6301' }, 'x');
    });
    rerender({ id: 88002, onReload: reload });
    rerender({ id: 88001, onReload: reload });
    act(() => result.current.open(88001));

    await act(async () => {
      deferred.resolve();
      await save;
    });

    expect(reload).toHaveBeenCalledTimes(1);
    expect(result.current.formUserDataId).toBe(88001);
  });

  it('saves without a reload handler', async () => {
    const { result } = setup(88001, undefined);

    await act(() => result.current.save(88001, { organizationZip: '6301' }, 'x'));

    expect(mockMutateUserData).toHaveBeenCalledTimes(1);
  });
});
