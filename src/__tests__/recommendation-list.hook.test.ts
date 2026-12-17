// The list logic and the links of the passkey wallet's referral page (/wallet/referral). The account page (/account)
// keeps its own code, untouched; the links here must stay the ones it builds.
// Invented people, e-mail addresses under example.com and the default code 000-000 only.
process.env.REACT_APP_PUBLIC_URL = 'https://app.example';

const mockGetRecommendations = jest.fn();
const mockCreateRecommendation = jest.fn();
const mockConfirmRecommendation = jest.fn();
const mockRejectRecommendation = jest.fn();

jest.mock('../hooks/recommendation.hook', () => ({
  __esModule: true,
  default: () => ({
    getRecommendations: mockGetRecommendations,
    createRecommendation: mockCreateRecommendation,
    confirmRecommendation: mockConfirmRecommendation,
    rejectRecommendation: mockRejectRecommendation,
  }),
}));

import { act, renderHook } from '@testing-library/react';
import { Urls } from '../config/urls';
import { RecommendationMethod, RecommendationStatus, RecommendationType } from '../dto/recommendation.dto';
import { useRecommendationList } from '../hooks/recommendation-list.hook';
import { invitationLink, referralLink } from '../util/referral-link';
import { url } from '../util/utils';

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
  // The expressions are those of the account page on develop (account.screen.tsx, the copy of "Referral link";
  // recommendations-section.tsx, the "Link" of an invitation).
  it('builds the same referral and invitation links as the account page', () => {
    expect(referralLink('000-000')).toBe(
      url({ base: Urls.referral, params: new URLSearchParams({ code: '000-000' }) }),
    );
    expect(invitationLink('000-000')).toBe(
      url({ path: 'login', params: new URLSearchParams({ 'recommendation-code': '000-000' }) }),
    );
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
    expect(mockRejectRecommendation).toHaveBeenCalledWith(REQUEST);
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
});
