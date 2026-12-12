import { renderHook } from '@testing-library/react';

// capture the api call args; call() resolves to the value we set per test
const mockCall = jest.fn();

// The hooks source `call` from useGuardedApi (→ useApi). support-dashboard.hook additionally reads Department at
// module scope (ASSIGNABLE_DEPARTMENTS), so the mock must expose it.
jest.mock('@dfx.swiss/react', () => ({
  useApi: () => ({ call: mockCall }),
  Department: { SUPPORT: 'Support', COMPLIANCE: 'Compliance', MARKETING: 'Marketing' },
  TfaLevel: { STRICT: 'Strict' },
  ResponseType: { BLOB: 'blob' },
}));

// useGuardedApi calls useNavigation (react-router hooks); stub it so renderHook works without a <Router> wrapper.
jest.mock('../hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: jest.fn() }),
}));

// downloadDossier hands the blob to the shared saveFile util (utils.downloadFile), which touches the DOM; stub it
// so the hook test can assert the api call without a real browser download.
jest.mock('src/util/utils', () => ({
  ...jest.requireActual('src/util/utils'),
  downloadFile: jest.fn(),
}));

import { ResponseType } from '@dfx.swiss/react';
import { downloadFile } from 'src/util/utils';
import { useRealunitCompliance } from '../hooks/realunit-compliance.hook';
import { useRealunitSupport } from '../hooks/realunit-support.hook';

describe('useRealunitSupport', () => {
  beforeEach(() => {
    mockCall.mockReset().mockResolvedValue(undefined);
  });

  it('builds the scoped issue-list URL, filtering out empty params', async () => {
    mockCall.mockResolvedValue({ data: [], total: 0 });
    const { result } = renderHook(() => useRealunitSupport());

    await result.current.getIssueList({ states: 'Created,Pending', type: '', query: 'abc' });

    expect(mockCall).toHaveBeenCalledWith({
      url: 'realunit/support/list?states=Created%2CPending&query=abc',
      method: 'GET',
    });
  });

  it('omits the query string when no list params are given', async () => {
    mockCall.mockResolvedValue({ data: [], total: 0 });
    const { result } = renderHook(() => useRealunitSupport());

    await result.current.getIssueList();

    expect(mockCall).toHaveBeenCalledWith({ url: 'realunit/support/list', method: 'GET' });
  });

  it('hits the scoped data/update/message/file endpoints', async () => {
    const { result } = renderHook(() => useRealunitSupport());

    await result.current.getIssueData(42);
    expect(mockCall).toHaveBeenCalledWith({ url: 'realunit/support/42/data', method: 'GET' });

    await result.current.updateIssue(42, { state: 'Completed', clerk: 'Alice' });
    expect(mockCall).toHaveBeenCalledWith({
      url: 'realunit/support/42',
      method: 'PUT',
      data: { state: 'Completed', clerk: 'Alice' },
    });

    await result.current.createMessage(42, { author: 'Alice', message: 'hi' });
    expect(mockCall).toHaveBeenCalledWith({
      url: 'realunit/support/42/message',
      method: 'POST',
      data: { author: 'Alice', message: 'hi' },
    });

    await result.current.getFile(42, 7);
    expect(mockCall).toHaveBeenCalledWith({
      url: 'realunit/support/42/message/7/file?access=View',
      method: 'GET',
    });

    await result.current.getFile(42, 7, 'Download');
    expect(mockCall).toHaveBeenCalledWith({
      url: 'realunit/support/42/message/7/file?access=Download',
      method: 'GET',
    });
  });

  it('reads the message thread from the scoped, membership-enforced endpoint by numeric issue id', async () => {
    mockCall.mockResolvedValue([{ id: 1, author: 'Alice', created: 'now' }]);
    const { result } = renderHook(() => useRealunitSupport());

    const messages = await result.current.getIssueMessages(7001);

    expect(mockCall).toHaveBeenCalledWith({ url: 'realunit/support/7001/messages', method: 'GET' });
    expect(messages).toEqual([{ id: 1, author: 'Alice', created: 'now' }]);
  });

  it('getMyClerk GETs realunit/support/clerk and trims the clerk name', async () => {
    mockCall.mockResolvedValue({ clerk: '  Ada  ' });
    const { result } = renderHook(() => useRealunitSupport());

    const clerk = await result.current.getMyClerk();

    expect(mockCall).toHaveBeenCalledWith({ url: 'realunit/support/clerk', method: 'GET' });
    expect(clerk).toBe('Ada');
  });

  it('getMyClerk returns undefined when clerk is null or blank', async () => {
    mockCall.mockResolvedValue({ clerk: null });
    const { result } = renderHook(() => useRealunitSupport());

    await expect(result.current.getMyClerk()).resolves.toBeUndefined();

    mockCall.mockResolvedValue({ clerk: '   ' });
    await expect(result.current.getMyClerk()).resolves.toBeUndefined();
  });
});

describe('useRealunitCompliance', () => {
  beforeEach(() => {
    mockCall.mockReset().mockResolvedValue(undefined);
  });

  it('encodes the customer search key', async () => {
    mockCall.mockResolvedValue([]);
    const { result } = renderHook(() => useRealunitCompliance());

    await result.current.searchCustomers('a b@c');

    expect(mockCall).toHaveBeenCalledWith({ url: 'realunit/compliance/customers?key=a%20b%40c', method: 'GET' });
  });

  it('omits the query string for the keyless full-list request', async () => {
    mockCall.mockResolvedValue([]);
    const { result } = renderHook(() => useRealunitCompliance());

    await result.current.searchCustomers();

    expect(mockCall).toHaveBeenCalledWith({ url: 'realunit/compliance/customers', method: 'GET' });
  });

  it('sets insider on the customer dossier', async () => {
    mockCall.mockResolvedValue({ id: 9, realUnitInsider: true });
    const { result } = renderHook(() => useRealunitCompliance());

    await result.current.setInsider(9, true);

    expect(mockCall).toHaveBeenCalledWith({
      url: 'realunit/compliance/customers/9/insider',
      method: 'PUT',
      data: { realUnitInsider: true },
    });
  });

  it('hits the reduced dossier and download endpoints', async () => {
    const { result } = renderHook(() => useRealunitCompliance());

    await result.current.getCustomer(9);
    expect(mockCall).toHaveBeenCalledWith({ url: 'realunit/compliance/customers/9', method: 'GET' });

    await result.current.downloadFile(9, 'file-uid');
    expect(mockCall).toHaveBeenCalledWith({ url: 'realunit/compliance/customers/9/files/file-uid', method: 'GET' });
  });

  it('requests the dossier as a blob from the dossier endpoint', async () => {
    mockCall.mockResolvedValue({ data: new Blob(['zip']), headers: {} });
    const { result } = renderHook(() => useRealunitCompliance());

    await result.current.downloadDossier(9);

    expect(mockCall).toHaveBeenCalledWith({
      url: 'realunit/compliance/customers/9/dossier',
      method: 'GET',
      responseType: ResponseType.BLOB,
    });
  });

  it('requests the customer export of a period as a blob', async () => {
    const data = new Blob(['csv']);
    const headers = { 'content-type': 'text/csv; charset=utf-8' };
    mockCall.mockResolvedValue({ data, headers });
    const { result } = renderHook(() => useRealunitCompliance());

    await result.current.exportCustomers('2026-12-01', '2026-12-31');

    expect(mockCall).toHaveBeenCalledWith({
      url: 'realunit/compliance/customers/export?from=2026-12-01&to=2026-12-31',
      method: 'GET',
      responseType: ResponseType.BLOB,
    });
    // the file goes to the download with the API's headers, and the period as the name when they carry none
    expect(downloadFile).toHaveBeenCalledWith(data, headers, 'RealUnit_customers_2026-12-01_2026-12-31.csv');
  });

  it('posts a per-customer Dilisense name-check', async () => {
    const { result } = renderHook(() => useRealunitCompliance());

    await result.current.screenCustomer(9);

    expect(mockCall).toHaveBeenCalledWith({
      url: 'realunit/compliance/customers/9/name-check',
      method: 'POST',
    });
  });

  it('posts the name-check batch', async () => {
    const { result } = renderHook(() => useRealunitCompliance());

    await result.current.startNameCheckBatch();

    expect(mockCall).toHaveBeenCalledWith({ url: 'realunit/compliance/name-check', method: 'POST' });
  });

  it('gets the name-check batch status', async () => {
    const { result } = renderHook(() => useRealunitCompliance());

    await result.current.getNameCheckBatch();

    expect(mockCall).toHaveBeenCalledWith({ url: 'realunit/compliance/name-check', method: 'GET' });
  });
});
