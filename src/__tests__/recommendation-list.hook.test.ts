// The list logic and the links of the passkey wallet's referral page (/wallet/referral). The account page (/account)
// keeps its own code; the links here are pinned to fixed URLs.
// Invented people, e-mail addresses under example.com and the default code 000-000 only.
process.env.REACT_APP_PUBLIC_URL = 'https://app.example';

const mockGetRecommendations = jest.fn();
const mockCreateRecommendation = jest.fn();
const mockConfirmRecommendation = jest.fn();
const mockRejectRecommendation = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  ...jest.requireActual('@dfx.swiss/react'),
  useRecommendation: () => ({
    getRecommendations: mockGetRecommendations,
    createRecommendation: mockCreateRecommendation,
    confirmRecommendation: mockConfirmRecommendation,
    rejectRecommendation: mockRejectRecommendation,
  }),
}));

import { act, renderHook } from '@testing-library/react';
import { RecommendationMethod, RecommendationStatus, RecommendationType } from '@dfx.swiss/react';
import { useRecommendationList } from '../hooks/recommendation-list.hook';
import { invitationLink, referralLink } from '../util/referral-link';

const REQUEST = {
  id: 9,
  type: RecommendationType.REQUEST,
  status: RecommendationStatus.PENDING,
  method: RecommendationMethod.MAIL,
  name: 'Mira Beispiel',
  mail: 'mira@example.com',
  expirationDate: new Date('2027-01-31T00:00:00Z'),
};

beforeEach(() => {
  jest.resetAllMocks();
  mockGetRecommendations.mockResolvedValue([REQUEST]);
  mockConfirmRecommendation.mockResolvedValue(undefined);
  mockRejectRecommendation.mockResolvedValue(undefined);
});

describe('referral-link', () => {
  // Fixed URLs, not the expressions again: a change of either link turns this red. The account page builds the same
  // links with its own code (see the comment of referral-link.ts); this test does not read that code.
  it('builds the referral link and the invitation link of the code 000-000', () => {
    expect(referralLink('000-000')).toBe('https://dfx.swiss/app/services/?code=000-000');
    expect(invitationLink('000-000')).toBe('https://app.example/login?recommendation-code=000-000');
  });
});

describe('useRecommendationList', () => {
  it('takes no second confirm or reject while one runs', async () => {
    const { result } = renderHook(() => useRecommendationList());
    let finish: () => void = () => undefined;
    mockConfirmRecommendation.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));
    let first: Promise<void> = Promise.resolve();
    await act(async () => {
      first = result.current.act(REQUEST, true);
      await result.current.act(REQUEST, false);
    });
    expect(mockRejectRecommendation).not.toHaveBeenCalled();
    expect(result.current.processingId).toBe(REQUEST.id);
    await act(async () => {
      finish();
      await first;
    });
    expect(result.current.processingId).toBeUndefined();
    await act(async () => result.current.act(REQUEST, false));
    expect(mockRejectRecommendation).toHaveBeenCalledWith(REQUEST.id);
  });

  it('keeps a refusal without message as Unknown error, at its request and apart from a create', async () => {
    const { result } = renderHook(() => useRecommendationList());
    mockConfirmRecommendation.mockRejectedValueOnce({});
    await act(async () => result.current.act(REQUEST, true));
    expect(result.current.error).toBe('Unknown error');
    expect(result.current.errorId).toBe(REQUEST.id);
    expect(result.current.createError).toBeUndefined();

    mockCreateRecommendation.mockRejectedValueOnce({});
    await act(async () => result.current.create({ recommendedAlias: 'Erika Example' }, () => undefined));
    expect(result.current.createError).toBe('Unknown error');
    expect(result.current.error).toBeUndefined();
  });

  it('creates one invitation for a second create within the same render', async () => {
    const { result } = renderHook(() => useRecommendationList());
    let finish: () => void = () => undefined;
    mockCreateRecommendation.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));
    const onCreated = jest.fn();
    let first: Promise<void> = Promise.resolve();
    await act(async () => {
      // Both calls see the same render, as a double Enter does before the button is disabled.
      const { create } = result.current;
      first = create({ recommendedAlias: 'Erika Example' }, onCreated);
      await create({ recommendedAlias: 'Erika Example' }, onCreated);
    });
    expect(mockCreateRecommendation).toHaveBeenCalledTimes(1);
    await act(async () => {
      finish();
      await first;
    });
    expect(onCreated).toHaveBeenCalledTimes(1);
    expect(result.current.creating).toBe(false);

    // Once the first answered, a new create goes out again.
    mockCreateRecommendation.mockResolvedValueOnce(undefined);
    await act(async () => result.current.create({ recommendedAlias: 'Lea Example' }, onCreated));
    expect(mockCreateRecommendation).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['a list', true],
    ['a failure', false],
  ])('ignores %s of an older load that comes after a newer one', async (_kind, succeeds) => {
    const { result } = renderHook(() => useRecommendationList());
    const NEWER = { ...REQUEST, id: 10, name: 'Lea Example' };
    let answerOlder: () => void = () => undefined;
    mockGetRecommendations
      .mockReturnValueOnce(
        new Promise((resolve, reject) => {
          answerOlder = () => (succeeds ? resolve([REQUEST]) : reject(new Error('late')));
        }),
      )
      .mockResolvedValueOnce([NEWER]);
    let older: Promise<boolean> = Promise.resolve(true);
    await act(async () => {
      older = result.current.load();
      await result.current.load();
    });
    expect(result.current.recommendations).toEqual([NEWER]);

    await act(async () => {
      answerOlder();
      await older;
    });
    expect(result.current.recommendations).toEqual([NEWER]);
    expect(result.current.loadFailed).toBe(false);
  });
});

describe('useRecommendationList after a failed answer that can pass', () => {
  it('asks for the list again and shows it', async () => {
    const { result } = renderHook(() => useRecommendationList());
    mockGetRecommendations.mockReset();
    mockGetRecommendations.mockRejectedValueOnce({ statusCode: 503 }).mockResolvedValue([REQUEST]);

    let loaded = false;
    await act(async () => {
      loaded = await result.current.load();
    });

    expect(loaded).toBe(true);
    expect(mockGetRecommendations).toHaveBeenCalledTimes(2);
    expect(result.current.loadFailed).toBe(false);
    expect(result.current.recommendations).toEqual([REQUEST]);
  });

  // While the list is asked again after a confirm, its request stays in work: the state it had before never shows as
  // the current one.
  it('keeps a confirmed request in work until the list that is asked again has answered', async () => {
    const { result } = renderHook(() => useRecommendationList());
    mockGetRecommendations.mockReset();
    let answer: (list: unknown[]) => void = () => undefined;
    mockGetRecommendations
      .mockRejectedValueOnce({ statusCode: 503 })
      .mockReturnValue(new Promise((resolve) => (answer = resolve)));

    let confirmed: Promise<void> = Promise.resolve();
    await act(async () => {
      confirmed = result.current.act(REQUEST, true);
      await new Promise((resolve) => setTimeout(resolve, 1500));
    });
    expect(mockGetRecommendations).toHaveBeenCalledTimes(2);
    expect(result.current.processingId).toBe(REQUEST.id);

    await act(async () => {
      answer([]);
      await confirmed;
    });
    expect(result.current.processingId).toBeUndefined();
    expect(result.current.recommendations).toEqual([]);
  });

  it('asks once after a refusal', async () => {
    const { result } = renderHook(() => useRecommendationList());
    mockGetRecommendations.mockReset();
    mockGetRecommendations.mockRejectedValue({ statusCode: 403 });

    let loaded = true;
    await act(async () => {
      loaded = await result.current.load();
    });

    expect(loaded).toBe(false);
    expect(mockGetRecommendations).toHaveBeenCalledTimes(1);
    expect(result.current.loadFailed).toBe(true);
  });
});
