// useTemplates is a thin layer of guarded API calls; each function is checked for the URL, method and body it sends
// and for the shape it hands back. The template placeholders are detected and filled by the API.

const mockCall = jest.fn();

jest.mock('src/hooks/guarded-api.hook', () => ({
  useGuardedApi: () => ({ call: mockCall }),
}));

import { act, renderHook } from '@testing-library/react';
import {
  groupTemplatesByOwnership,
  SupportIssueTemplateInfo,
  useTemplateOnlyOwn,
  useTemplates,
} from 'src/hooks/support-templates.hook';

function hook(): ReturnType<typeof useTemplates> {
  return renderHook(() => useTemplates()).result.current;
}

describe('useTemplates', () => {
  beforeEach(() => {
    mockCall.mockReset().mockResolvedValue(undefined);
  });

  it('lists, creates, updates and deletes templates', async () => {
    await hook().listTemplates();
    await hook().listTemplates('a b');
    await hook().createTemplate('Name', { de: 'Hallo' });
    await hook().updateTemplate(3, { name: 'New' });
    await hook().deleteTemplate(3);

    expect(mockCall.mock.calls).toEqual([
      [{ url: 'support/template', method: 'GET' }],
      [{ url: 'support/template?search=a%20b', method: 'GET' }],
      [{ url: 'support/template', method: 'POST', data: { name: 'Name', contents: { de: 'Hallo' } } }],
      [{ url: 'support/template/3', method: 'PUT', data: { name: 'New' } }],
      [{ url: 'support/template/3', method: 'DELETE' }],
    ]);
  });

  it('reads the token catalogue from the API', async () => {
    mockCall.mockResolvedValue([{ source: 'issue', tokens: [] }]);

    await expect(hook().getTemplateTokens()).resolves.toEqual([{ source: 'issue', tokens: [] }]);
    expect(mockCall).toHaveBeenCalledWith({ url: 'support/template/tokens', method: 'GET' });
  });

  it('lets the API fill a template for an issue or an account, with an optional transaction', async () => {
    const resolved = { content: 'x', placeholders: [], missing: [], requiresTransactionSelection: false };
    mockCall.mockResolvedValue(resolved);

    await expect(hook().resolveTemplate('$issue.uid', { issueId: 5 })).resolves.toBe(resolved);
    await hook().resolveTemplate('$transaction.id', { userDataId: 7 }, 9);

    expect(mockCall.mock.calls).toEqual([
      [
        {
          url: 'support/template/resolve',
          method: 'POST',
          data: { content: '$issue.uid', issueId: 5, transactionId: undefined },
        },
      ],
      [
        {
          url: 'support/template/resolve',
          method: 'POST',
          data: { content: '$transaction.id', userDataId: 7, transactionId: 9 },
        },
      ],
    ]);
  });

  it('lets the API name the placeholders of a text', async () => {
    mockCall.mockResolvedValue({ placeholders: [{ key: 'userData.mail' }] });

    await expect(hook().checkPlaceholders('Hi $userData.mail')).resolves.toEqual([{ key: 'userData.mail' }]);
    expect(mockCall).toHaveBeenCalledWith({
      url: 'support/template/placeholders',
      method: 'POST',
      data: { content: 'Hi $userData.mail' },
    });
  });
});

describe('useTemplateOnlyOwn', () => {
  beforeEach(() => localStorage.clear());

  it('defaults to own templates, stores a change and follows other tabs', () => {
    const { result } = renderHook(() => useTemplateOnlyOwn());
    expect(result.current[0]).toBe(true);

    act(() => result.current[1](false));
    expect(result.current[0]).toBe(false);
    expect(localStorage.getItem('support.template.onlyOwn')).toBe('false');

    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'support.template.onlyOwn', newValue: 'true' }));
      window.dispatchEvent(new StorageEvent('storage', { key: 'other', newValue: 'false' }));
      window.dispatchEvent(new StorageEvent('storage', { key: 'support.template.onlyOwn', newValue: null }));
    });
    expect(result.current[0]).toBe(true);
  });

  it('reads a stored choice and keeps working without storage', () => {
    localStorage.setItem('support.template.onlyOwn', 'false');
    expect(renderHook(() => useTemplateOnlyOwn()).result.current[0]).toBe(false);

    const getItem = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const setItem = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    try {
      const { result } = renderHook(() => useTemplateOnlyOwn());
      expect(result.current[0]).toBe(true);
      act(() => result.current[1](false));
      expect(result.current[0]).toBe(false);
    } finally {
      getItem.mockRestore();
      setItem.mockRestore();
    }
  });
});

describe('groupTemplatesByOwnership', () => {
  it('splits own and foreign templates, each sorted by name', () => {
    const t = (id: number, name: string, isOwn: boolean): SupportIssueTemplateInfo =>
      ({ id, name, isOwn }) as SupportIssueTemplateInfo;

    expect(groupTemplatesByOwnership([t(1, 'B', true), t(2, 'A', false), t(3, 'A', true)])).toEqual({
      own: [t(3, 'A', true), t(1, 'B', true)],
      foreign: [t(2, 'A', false)],
    });
  });
});
