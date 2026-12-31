// Unit tests for useBankTxAssignment: GET unassigned list, PUT assign payload, and the
// AssignableBankTxTypes allow-list (excludes Pending/GSheet/Unknown on purpose).

import { renderHook } from '@testing-library/react';

const mockCall = jest.fn();

jest.mock('src/hooks/guarded-api.hook', () => ({
  useGuardedApi: () => ({ call: mockCall }),
}));

import { AssignableBankTxTypes, useBankTxAssignment } from 'src/hooks/bank-tx-assignment.hook';

describe('useBankTxAssignment', () => {
  beforeEach(() => {
    // react-scripts sets resetMocks:true, which wipes implementations before each test
    mockCall.mockReset().mockResolvedValue(undefined);
  });

  it('getUnassignedBankTx calls GET bankTx/unassigned and returns the response as-is', async () => {
    const payload = [
      {
        id: 1,
        accountServiceRef: 'ref-1',
        amount: 100,
        currency: 'EUR',
        type: 'Pending',
      },
    ];
    mockCall.mockResolvedValue(payload);

    const { result } = renderHook(() => useBankTxAssignment());
    const entries = await result.current.getUnassignedBankTx();

    expect(mockCall).toHaveBeenCalledTimes(1);
    expect(mockCall).toHaveBeenCalledWith({ url: 'bankTx/unassigned', method: 'GET' });
    expect(entries).toBe(payload);
  });

  it('assignBankTx calls PUT bankTx/:id with the dto body', async () => {
    mockCall.mockResolvedValue(undefined);

    const { result } = renderHook(() => useBankTxAssignment());
    await result.current.assignBankTx(42, { type: 'BuyCrypto', buyId: 7 });

    expect(mockCall).toHaveBeenCalledTimes(1);
    expect(mockCall).toHaveBeenCalledWith({
      url: 'bankTx/42',
      method: 'PUT',
      data: { type: 'BuyCrypto', buyId: 7 },
    });
  });

  it('assignBankTx sends the token of the confirmed preview with the assignment', async () => {
    const { result } = renderHook(() => useBankTxAssignment());
    await result.current.assignBankTx(42, { type: 'BuyCrypto', buyId: 7, previewToken: 'token-1' });

    expect(mockCall).toHaveBeenCalledWith({
      url: 'bankTx/42',
      method: 'PUT',
      data: { type: 'BuyCrypto', buyId: 7, previewToken: 'token-1' },
    });
  });

  it.each([
    ['with the buy ID', 'BuyCrypto', 7, 'bankTx/42/assignmentPreview?type=BuyCrypto&buyId=7'],
    [
      'without a buy ID',
      'BankTxReturn-Chargeback',
      undefined,
      'bankTx/42/assignmentPreview?type=BankTxReturn-Chargeback',
    ],
  ])('getAssignmentPreview reads GET bankTx/:id/assignmentPreview %s', async (_, type, buyId, url) => {
    const preview = { type, effects: [], warnings: [], refusals: [] };
    mockCall.mockResolvedValue(preview);

    const { result } = renderHook(() => useBankTxAssignment());
    await expect(result.current.getAssignmentPreview(42, type, buyId)).resolves.toBe(preview);

    expect(mockCall).toHaveBeenCalledTimes(1);
    expect(mockCall).toHaveBeenCalledWith({ url, method: 'GET' });
  });

  it('resendUnassignedTxMail calls PUT bankTx/:id/unassignedMail without a body', async () => {
    const { result } = renderHook(() => useBankTxAssignment());
    await result.current.resendUnassignedTxMail(227507);

    expect(mockCall).toHaveBeenCalledTimes(1);
    expect(mockCall).toHaveBeenCalledWith({ url: 'bankTx/227507/unassignedMail', method: 'PUT' });
  });

  it('passes a refusal of the resend on unchanged', async () => {
    const refusal = { statusCode: 409, message: 'Conflict' };
    mockCall.mockRejectedValue(refusal);
    const { result } = renderHook(() => useBankTxAssignment());

    await expect(result.current.resendUnassignedTxMail(1)).rejects.toBe(refusal);
  });

  it('offers no staff buy assignment (PUT bankTx/:id/assign)', () => {
    const { result } = renderHook(() => useBankTxAssignment());

    expect(Object.keys(result.current).sort()).toEqual([
      'assignBankTx',
      'createManualBankTx',
      'getAssignmentPreview',
      'getUnassignedBankTx',
      'resendUnassignedTxMail',
    ]);
  });

  it('createManualBankTx calls POST bankTx/manual with the fields as JSON and no statement file', async () => {
    const dto = {
      bookingDate: '2026-12-17',
      valueDate: '2026-12-17',
      amount: '100.50',
      currency: 'EUR',
      direction: 'CRDT' as const,
      accountIban: 'CH9300762011623852957',
      accountOwner: 'DFX AG',
      accountBank: 'Example Bank',
      name: 'Ada Example',
      country: 'CH',
      iban: 'DE89370400440532013000',
      remittanceInfo: 'Invoice 42',
    };

    const { result } = renderHook(() => useBankTxAssignment());
    await result.current.createManualBankTx(dto);

    expect(mockCall).toHaveBeenCalledTimes(1);
    expect(mockCall).toHaveBeenCalledWith({ url: 'bankTx/manual', method: 'POST', data: dto });
  });

  it('createManualBankTx passes the API error on', async () => {
    mockCall.mockRejectedValue({ message: 'Failed to store SEPA file' });

    const { result } = renderHook(() => useBankTxAssignment());

    await expect(
      result.current.createManualBankTx({
        bookingDate: '2026-12-17',
        valueDate: '2026-12-17',
        amount: '1',
        currency: 'CHF',
        direction: 'DBIT',
        accountIban: 'CH9300762011623852957',
        accountOwner: 'DFX AG',
        accountBank: 'Example Bank',
        name: 'Ada Example',
        iban: 'DE89370400440532013000',
        remittanceInfo: 'x',
      }),
    ).rejects.toEqual({ message: 'Failed to store SEPA file' });
  });

  it('AssignableBankTxTypes excludes the three unassigned markers Pending, GSheet, Unknown', () => {
    expect(AssignableBankTxTypes).not.toContain('Pending');
    expect(AssignableBankTxTypes).not.toContain('GSheet');
    expect(AssignableBankTxTypes).not.toContain('Unknown');
  });
});
