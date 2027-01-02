// Mock @dfx.swiss/react to avoid ES module issues
jest.mock('@dfx.swiss/react', () => ({
  Asset: {},
  Fiat: {},
  KycFile: {},
  UserAddress: {},
  Utils: {
    formatAmount: jest.fn((amount: number) => amount.toFixed(2)),
    formatAmountCrypto: jest.fn((amount: number) => amount.toString()),
  },
}));

import {
  isDefined,
  partition,
  isEmpty,
  removeNullFields,
  delay,
  isAbsoluteUrl,
  isSafeRedirectUri,
  blankedAddress,
  formatBytes,
  formatUnits,
  filenameDateFormat,
  extractFilename,
  formatChf,
  formatChfOrDash,
  formatCurrency,
  formatSwissDate,
  formatSwissDateTime,
  formatSwissDateTimeWithSeconds,
  formatSwissTime,
  FormatType,
  deepEqual,
  equalsIgnoreCase,
  formatLocationAddress,
  apiUrl,
  relativeUrl,
  saveBufferedFile,
  isNode,
  readFileAsText,
  openPdfFromString,
  downloadPdfFromString,
  handleOpenFile,
  sortAddressesByBlockchain,
  fetchJson,
  findCustodyBalanceString,
  url,
  formatAmountForDisplay,
  toBase64,
  isAsset,
  timeout,
} from '../util/utils';
import { Asset, CustodyAsset, CustodyAssetBalance, Fiat, KycFile, UserAddress, Utils } from '@dfx.swiss/react';

describe('utils', () => {
  describe('isDefined', () => {
    it('should return true for defined values', () => {
      expect(isDefined(0)).toBe(true);
      expect(isDefined('')).toBe(true);
      expect(isDefined(false)).toBe(true);
      expect(isDefined([])).toBe(true);
      expect(isDefined({})).toBe(true);
    });

    it('should return false for undefined and null', () => {
      expect(isDefined(undefined)).toBe(false);
      expect(isDefined(null)).toBe(false);
    });
  });

  describe('partition', () => {
    it('should partition array based on predicate', () => {
      const [even, odd] = partition([1, 2, 3, 4, 5], (n) => n % 2 === 0);
      expect(even).toEqual([2, 4]);
      expect(odd).toEqual([1, 3, 5]);
    });

    it('should handle empty array', () => {
      const [truthy, falsy] = partition([], () => true);
      expect(truthy).toEqual([]);
      expect(falsy).toEqual([]);
    });

    it('should handle undefined array', () => {
      const [truthy, falsy] = partition(undefined, () => true);
      expect(truthy).toEqual([]);
      expect(falsy).toEqual([]);
    });
  });

  describe('isEmpty', () => {
    it('should return true for empty values', () => {
      expect(isEmpty(undefined)).toBe(true);
      expect(isEmpty(null)).toBe(true);
      expect(isEmpty('')).toBe(true);
      expect(isEmpty([])).toBe(true);
    });

    it('should return false for non-empty values', () => {
      expect(isEmpty(0)).toBe(false);
      expect(isEmpty('text')).toBe(false);
      expect(isEmpty([1])).toBe(false);
      expect(isEmpty(false)).toBe(false);
    });
  });

  describe('removeNullFields', () => {
    it('should remove null and undefined fields', () => {
      const obj = { a: 1, b: null, c: undefined, d: 'test' };
      const result = removeNullFields(obj);
      expect(result).toEqual({ a: 1, d: 'test' });
    });

    it('should return undefined for undefined input', () => {
      expect(removeNullFields(undefined)).toBeUndefined();
    });

    it('should keep falsy but defined values', () => {
      const obj = { a: 0, b: '', c: false, d: null };
      const result = removeNullFields(obj);
      expect(result).toEqual({ a: 0, b: '', c: false });
    });
  });

  describe('delay', () => {
    it('should delay execution', async () => {
      const start = Date.now();
      await delay(0.1);
      const elapsed = Date.now() - start;
      expect(elapsed).toBeGreaterThanOrEqual(90);
    });
  });

  describe('isAbsoluteUrl', () => {
    it('should return true for absolute URLs', () => {
      expect(isAbsoluteUrl('http://example.com')).toBe(true);
      expect(isAbsoluteUrl('https://example.com')).toBe(true);
      expect(isAbsoluteUrl('//example.com')).toBe(true);
    });

    it('should return false for relative URLs', () => {
      expect(isAbsoluteUrl('/path/to/page')).toBe(false);
      expect(isAbsoluteUrl('path/to/page')).toBe(false);
    });
  });

  describe('isSafeRedirectUri', () => {
    it('should allow HTTPS URIs', () => {
      expect(isSafeRedirectUri('https://example.com')).toBe(true);
      expect(isSafeRedirectUri('https://example.com/path?param=value')).toBe(true);
    });

    it('should allow custom deep link schemes', () => {
      expect(isSafeRedirectUri('myapp://x')).toBe(true);
      expect(isSafeRedirectUri('mywallet://callback?status=done')).toBe(true);
      expect(isSafeRedirectUri('bitcoin:bc1q0000000000000000000000000000000000000000')).toBe(true);
    });

    it('should allow HTTP only for localhost', () => {
      expect(isSafeRedirectUri('http://localhost:3001/x')).toBe(true);
      expect(isSafeRedirectUri('http://127.0.0.1:3001/x')).toBe(true);
      expect(isSafeRedirectUri('http://evil.com')).toBe(false);
    });

    it('should block browser-executable schemes', () => {
      expect(isSafeRedirectUri('javascript:alert(1)')).toBe(false);
      expect(isSafeRedirectUri('JaVaScRiPt:alert(1)')).toBe(false);
      expect(isSafeRedirectUri('data:text/html,<script>alert(1)</script>')).toBe(false);
      expect(isSafeRedirectUri('blob:https://example.com/uuid')).toBe(false);
      expect(isSafeRedirectUri('file:///etc/passwd')).toBe(false);
      expect(isSafeRedirectUri('vbscript:msgbox(1)')).toBe(false);
      expect(isSafeRedirectUri('about:blank')).toBe(false);
    });

    it('should block resource-exposing and external-handler schemes', () => {
      expect(isSafeRedirectUri('view-source:https://evil.com')).toBe(false);
      expect(isSafeRedirectUri('intent://x#Intent;scheme=javascript;end')).toBe(false);
      expect(isSafeRedirectUri('ws://evil.com')).toBe(false);
      expect(isSafeRedirectUri('wss://evil.com')).toBe(false);
      expect(isSafeRedirectUri('ftp://evil.com')).toBe(false);
      expect(isSafeRedirectUri('tel:+1234')).toBe(false);
      expect(isSafeRedirectUri('sms:+1234')).toBe(false);
      expect(isSafeRedirectUri('mailto:a@evil.com?body=phish')).toBe(false);
      expect(isSafeRedirectUri('filesystem:https://evil.com/x')).toBe(false);
      expect(isSafeRedirectUri('chrome://settings')).toBe(false);
    });

    it('should block userinfo and subdomain localhost bypasses', () => {
      expect(isSafeRedirectUri('http://localhost@evil.com')).toBe(false);
      expect(isSafeRedirectUri('http://127.0.0.1.evil.com')).toBe(false);
      expect(isSafeRedirectUri('http://localhost.evil.com')).toBe(false);
    });

    it('should block control-character and whitespace scheme tricks', () => {
      expect(isSafeRedirectUri('java\tscript:alert(1)')).toBe(false);
      expect(isSafeRedirectUri('java\nscript:alert(1)')).toBe(false);
      expect(isSafeRedirectUri('  javascript:alert(1)')).toBe(false);
    });

    it('should block non-parsable URIs', () => {
      expect(isSafeRedirectUri('')).toBe(false);
      expect(isSafeRedirectUri('not a uri')).toBe(false);
      expect(isSafeRedirectUri('example.com/path')).toBe(false);
    });
  });

  describe('blankedAddress', () => {
    it('should truncate long addresses', () => {
      const address = '0x1234567890abcdef1234567890abcdef12345678';
      const result = blankedAddress(address, { displayLength: 16 });
      expect(result).toContain('...');
      expect(result.length).toBeLessThan(address.length);
    });

    it('should not truncate short addresses', () => {
      const address = '0x1234';
      const result = blankedAddress(address, { displayLength: 20 });
      expect(result).toBe(address);
    });
  });

  describe('formatBytes', () => {
    it('should format bytes correctly', () => {
      expect(formatBytes(0)).toBe('0 Bytes');
      expect(formatBytes(1024)).toBe('1 KB');
      expect(formatBytes(1024 * 1024)).toBe('1 MB');
    });
  });

  describe('formatUnits', () => {
    it('should format units with decimals', () => {
      expect(formatUnits('1000000000000000000', 18)).toBe('1');
      expect(formatUnits('1000000000000000000')).toBe('1');
      expect(formatUnits('1500000000000000000', 18)).toBe('1.5');
    });

    it('should handle zero', () => {
      expect(formatUnits('0', 18)).toBe('0');
    });
  });

  describe('filenameDateFormat', () => {
    it('should return formatted date string', () => {
      const result = filenameDateFormat();
      expect(result).toMatch(/^\d{8}_\d{6}$/);
    });
  });

  describe('extractFilename', () => {
    it('should extract filename from content-disposition', () => {
      expect(extractFilename('attachment; filename="test.pdf"')).toBe('test.pdf');
    });

    it('should return undefined for missing header', () => {
      expect(extractFilename(undefined)).toBeUndefined();
    });
  });

  describe('formatCurrency', () => {
    it('should format currency in Swiss format', () => {
      const result = formatCurrency(1234.56, 2, 2, FormatType.SWISS);
      expect(result).toContain('1');
      expect(result).toContain('234');
      expect(result).toContain('56');
    });

    it('should format currency in US format', () => {
      expect(formatCurrency(1234.56, 2, 2, FormatType.US)).toBe('1,234.56');
    });

    it('should return null for invalid values', () => {
      expect(formatCurrency(NaN)).toBeNull();
    });
  });

  describe('formatChf', () => {
    it('should format integer values with Swiss thousands separator', () => {
      const result = formatChf(48515);
      expect(result).toContain('48');
      expect(result).toContain('515');
    });

    it('should round to zero decimals', () => {
      const result = formatChf(1234.78);
      expect(result).not.toContain(',');
      expect(result).not.toContain('.');
    });
  });

  describe('formatChfOrDash', () => {
    it('should return dash for undefined', () => {
      expect(formatChfOrDash(undefined)).toBe('-');
    });

    it('should format zero as "0 CHF"', () => {
      expect(formatChfOrDash(0)).toBe('0 CHF');
    });

    it('should append CHF suffix to formatted value', () => {
      const result = formatChfOrDash(48515);
      expect(result.endsWith(' CHF')).toBe(true);
      expect(result).toContain('48');
    });
  });

  // Built from local components so the expectations hold in any timezone the suite runs in.
  const swissSample = new Date(2026, 5, 12, 14, 30, 45);

  describe('formatSwissDate', () => {
    it('should render Swiss notation with a four-digit year', () => {
      expect(formatSwissDate(swissSample)).toBe('12.06.2026');
    });

    it('should zero-pad day and month', () => {
      expect(formatSwissDate(new Date(2026, 0, 5))).toBe('05.01.2026');
    });
  });

  describe('formatSwissTime', () => {
    it('should render 24-hour time', () => {
      expect(formatSwissTime(swissSample)).toBe('14:30');
    });

    // hour12: false selects h24 on some locales and renders midnight as 24:xx
    it('should render midnight as 00:xx', () => {
      expect(formatSwissTime(new Date(2026, 5, 12, 0, 30))).toBe('00:30');
    });

    // The assertions above only diverge from the browser default on some locales, so pin the
    // locale itself: that is the property this helper exists to guarantee.
    it('should pin the locale instead of following the browser', () => {
      const spy = jest.spyOn(Date.prototype, 'toLocaleTimeString');
      try {
        formatSwissTime(swissSample);
        expect(spy).toHaveBeenCalledWith('de-CH', expect.anything());
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('formatSwissDateTime', () => {
    it('should append 24-hour time without seconds', () => {
      expect(formatSwissDateTime(swissSample)).toBe('12.06.2026, 14:30');
    });
  });

  describe('formatSwissDateTimeWithSeconds', () => {
    it('should keep the seconds a bare toLocaleString() used to emit', () => {
      expect(formatSwissDateTimeWithSeconds(swissSample)).toBe('12.06.2026, 14:30:45');
    });
  });

  describe('deepEqual', () => {
    it('should return true for identical primitives', () => {
      expect(deepEqual(1, 1)).toBe(true);
      expect(deepEqual('a', 'a')).toBe(true);
    });

    it('should compare objects deeply', () => {
      expect(deepEqual({ a: 1 }, { a: 1 })).toBe(true);
      expect(deepEqual({ a: 1 }, { a: 2 })).toBe(false);
    });

    it('should handle null and undefined', () => {
      expect(deepEqual(null, null)).toBe(true);
      expect(deepEqual(null, undefined)).toBe(false);
    });
  });

  describe('equalsIgnoreCase', () => {
    it('should compare strings case-insensitively', () => {
      expect(equalsIgnoreCase('ABC', 'abc')).toBe(true);
      expect(equalsIgnoreCase('test', 'TEST')).toBe(true);
    });

    it('should return false for different strings', () => {
      expect(equalsIgnoreCase('abc', 'def')).toBe(false);
    });
  });

  describe('formatLocationAddress', () => {
    it('should format full address', () => {
      const result = formatLocationAddress({
        street: 'Main St',
        houseNumber: '123',
        zip: '12345',
        city: 'City',
        country: 'Country',
      });
      expect(result).toBe('Main St 123, 12345 City, Country');
    });

    it('should return undefined for empty address', () => {
      expect(formatLocationAddress({})).toBeUndefined();
    });
  });

  describe('apiUrl', () => {
    it('should never produce a leading slash (SDK joins baseUrl + "/" + url)', () => {
      expect(apiUrl({ path: 'realunit/holders' })).toBe('realunit/holders');
      expect(apiUrl({ path: '/realunit/holders' })).toBe('realunit/holders');
      expect(apiUrl({ path: '///realunit/holders' })).toBe('realunit/holders');
    });

    it('should append params only when they have entries', () => {
      expect(apiUrl({ path: 'realunit/holders', params: new URLSearchParams() })).toBe('realunit/holders');
      expect(apiUrl({ path: 'realunit/holders', params: new URLSearchParams({ after: 'x' }) })).toBe(
        'realunit/holders?after=x',
      );
    });
  });

  describe('relativeUrl', () => {
    it('should keep a single leading slash for router navigation', () => {
      expect(relativeUrl({ path: 'settings' })).toBe('/settings');
      expect(relativeUrl({ path: '/settings' })).toBe('/settings');
    });

    it('should differ from apiUrl only by the leading slash', () => {
      const path = 'realunit/admin/quotes';
      const params = new URLSearchParams({ limit: '50' });
      expect(relativeUrl({ path, params })).toBe('/realunit/admin/quotes?limit=50');
      expect(apiUrl({ path, params })).toBe('realunit/admin/quotes?limit=50');
    });

    it('merges an existing query on path with incoming params into a single ?', () => {
      const result = relativeUrl({
        path: '/support/issue?issue-type=TransactionIssue',
        params: new URLSearchParams({ foo: 'bar' }),
      });
      expect(result.startsWith('/support/issue?')).toBe(true);
      expect(result.indexOf('?')).toBe(result.lastIndexOf('?'));
      const query = new URLSearchParams(result.slice(result.indexOf('?') + 1));
      expect(query.get('issue-type')).toBe('TransactionIssue');
      expect(query.get('foo')).toBe('bar');
    });

    it('lets incoming params override keys that already exist on path', () => {
      const result = relativeUrl({
        path: '/support/issue?issue-type=TransactionIssue',
        params: new URLSearchParams({ 'issue-type': 'LimitRequest' }),
      });
      const query = new URLSearchParams(result.slice(result.indexOf('?') + 1));
      expect(query.get('issue-type')).toBe('LimitRequest');
    });
  });

  describe('saveBufferedFile', () => {
    const created: HTMLAnchorElement[] = [];
    let createElementSpy: jest.SpyInstance;

    beforeEach(() => {
      created.length = 0;
      const orig = document.createElement.bind(document);
      createElementSpy = jest.spyOn(document, 'createElement').mockImplementation((tag: string) => {
        const el = orig(tag);
        if (tag === 'a') created.push(el as HTMLAnchorElement);
        return el;
      });
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        writable: true,
        value: jest.fn(() => 'blob:saved'),
      });
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        writable: true,
        value: jest.fn(),
      });
    });

    afterEach(() => {
      createElementSpy.mockRestore();
    });

    it('creates an anchor with the original filename and does not throw', () => {
      expect(() => saveBufferedFile({ type: 'Buffer', data: [1, 2, 3] }, 'image/jpeg', 'selfie.jpg')).not.toThrow();
      expect(created[0].download).toBe('selfie.jpg');
    });
  });

  describe('isNode', () => {
    it('accepts DOM nodes only', () => {
      expect(isNode(document.body)).toBe(true);
      expect(isNode(null)).toBe(false);
      expect(isNode(new EventTarget())).toBe(false);
    });
  });

  describe('readFileAsText', () => {
    it('reads the text of a file', async () => {
      await expect(readFileAsText(new File(['hello'], 'a.txt'))).resolves.toBe('hello');
    });
  });

  describe('opening files', () => {
    const PDF = Array.from(Buffer.from('%PDF-1.7\n'));
    const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00];
    const SVG_WITH_SCRIPT = Array.from(
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
    );
    const blobs = new Map<string, Blob>();
    const originalOpen = window.open;
    let open: jest.Mock;
    let anchorClicks: HTMLAnchorElement[];
    let clickSpy: jest.SpyInstance;

    function kycFile(data: unknown, contentType = 'image/svg+xml'): KycFile {
      return {
        uid: 'file-1',
        name: 'ausweis.svg',
        contentType,
        content: data === undefined ? undefined : { type: 'Buffer', data },
      } as unknown as KycFile;
    }

    beforeEach(() => {
      blobs.clear();
      anchorClicks = [];
      document.body.innerHTML = '';
      open = jest.fn();
      window.open = open;
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        writable: true,
        value: (blob: Blob) => {
          const blobUrl = `blob:${blobs.size + 1}`;
          blobs.set(blobUrl, blob);
          return blobUrl;
        },
      });
      Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: () => undefined });
      clickSpy = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
        this: HTMLAnchorElement,
      ) {
        anchorClicks.push(this);
      });
    });

    afterEach(() => {
      clickSpy.mockRestore();
      window.open = originalOpen;
    });

    it('opens a PDF string in a new tab or full-screen', () => {
      openPdfFromString(btoa('%PDF-1.7'));
      expect(open).toHaveBeenCalledWith('blob:1');
      expect(blobs.get('blob:1')?.type).toBe('application/pdf');

      openPdfFromString(btoa('%PDF-1.7'), false);
      expect(document.body.querySelector('embed')?.getAttribute('src')).toBe('blob:2#toolbar=1&navpanes=1&scrollbar=1');
    });

    it('downloads a PDF string', () => {
      downloadPdfFromString(btoa('%PDF-1.7'), 'invoice.pdf');
      expect(anchorClicks[0].download).toBe('invoice.pdf');
      expect(blobs.get(anchorClicks[0].href)?.type).toBe('application/pdf');
    });

    it('reports a file without buffer content', () => {
      const setError = jest.fn();
      handleOpenFile(kycFile(undefined), setError);
      handleOpenFile(kycFile('not-an-array'), setError);
      expect(setError).toHaveBeenCalledTimes(2);
      expect(setError).toHaveBeenCalledWith('Invalid file type');
      expect(blobs.size).toBe(0);
    });

    // SEC-073: an SVG blob of the app origin opened in a tab runs its script as the app
    it.each(['image/svg+xml', 'image/png', 'application/pdf'])(
      'downloads an SVG declared as %s with an inert type instead of opening it',
      (contentType) => {
        handleOpenFile(kycFile(SVG_WITH_SCRIPT, contentType), jest.fn());
        handleOpenFile(kycFile(SVG_WITH_SCRIPT, contentType), jest.fn(), false);

        expect(open).not.toHaveBeenCalled();
        expect(document.body.querySelector('img, embed')).toBeNull();
        expect(anchorClicks.map((anchor) => anchor.download)).toEqual(['ausweis.svg', 'ausweis.svg']);
        expect(anchorClicks.map((anchor) => blobs.get(anchor.href)?.type)).toEqual([
          'application/octet-stream',
          'application/octet-stream',
        ]);
      },
    );

    it.each([
      ['a PDF', PDF, 'application/pdf', 'embed'],
      ['a PNG', PNG, 'image/png', 'img'],
    ])('opens %s with its sniffed type in a new tab or full-screen', (_name, data, type, tag) => {
      handleOpenFile(kycFile(data), jest.fn());
      expect(open).toHaveBeenCalledWith('blob:1');
      expect(blobs.get('blob:1')?.type).toBe(type);

      handleOpenFile(kycFile(data), jest.fn(), false);
      expect(document.body.querySelector(tag)?.getAttribute('src')).toMatch(/^blob:2/);
      expect(blobs.get('blob:2')?.type).toBe(type);
      expect(anchorClicks).toHaveLength(0);
    });
  });

  describe('sortAddressesByBlockchain', () => {
    it('sorts by the first blockchain', () => {
      const a = { blockchains: ['Bitcoin'] } as unknown as UserAddress;
      const b = { blockchains: ['Ethereum'] } as unknown as UserAddress;
      expect([b, a].sort(sortAddressesByBlockchain)).toEqual([a, b]);
    });
  });

  describe('fetchJson', () => {
    const originalFetch = global.fetch;

    afterEach(() => {
      global.fetch = originalFetch;
    });

    it('returns the parsed JSON body', async () => {
      global.fetch = jest.fn().mockResolvedValue({ json: () => Promise.resolve({ ok: 1 }) });
      await expect(fetchJson('https://example.com/data.json')).resolves.toEqual({ ok: 1 });
      expect(global.fetch).toHaveBeenCalledWith('https://example.com/data.json');
    });

    it('keeps the status of an answer without a JSON body, on the failure of its reading', async () => {
      const failure = new SyntaxError('Unexpected token <');
      global.fetch = jest.fn().mockResolvedValue({ status: 502, json: () => Promise.reject(failure) });
      await expect(fetchJson('https://example.com/data.json')).rejects.toBe(failure);
      expect(failure).toMatchObject({ statusCode: 502 });
    });
  });

  describe('more formatting branches', () => {
    it('returns undefined for a content-disposition without filename', () => {
      expect(extractFilename('attachment')).toBeUndefined();
    });

    it('shows tiny amounts as < 0.01 and formats the TINY style', () => {
      expect(formatCurrency(0.004)).toBe('< 0.01');
      expect(formatCurrency(12.345, 0, 2, FormatType.TINY)).toBe('12.35');
      expect(formatCurrency(-12.3, 0, 2, FormatType.TINY)).toBe('-12.30');
      expect(formatCurrency(12345.6, 0, 2, FormatType.TINY)).toMatch(/^12\s346$/);
      expect(formatCurrency('12.5', 0, 2, FormatType.US)).toBe('12.5');
      expect(formatCurrency(5, 0, 2, 99 as FormatType)).toBeUndefined();
    });

    it('covers the remaining default and edge branches', () => {
      expect(url({ path: 'https://example.com/a', params: new URLSearchParams({ p: '1' }) })).toBe(
        'https://example.com/a/?p=1',
      );
      expect(relativeUrl({ path: 'https://example.com/a' })).toBe('https://example.com/a/');
      expect(blankedAddress('short')).toBe('short');
      expect(formatBytes(2048, -1)).toBe('2 KB');
      expect(formatAmountForDisplay(undefined)).toBe('');
      (Utils.formatAmount as jest.Mock).mockReturnValue('5.00');
      expect(formatAmountForDisplay(5)).toBe('5.-');
      expect(deepEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false);
      expect(deepEqual({ a: 1 }, { b: 1 })).toBe(false);
      expect(isAsset({ chainId: '1' } as unknown as Asset)).toBe(true);
      expect(isAsset({ name: 'CHF' } as unknown as Fiat)).toBe(false);
    });

    it('rejects a promise that outlasts its timeout', async () => {
      await expect(timeout(new Promise(() => undefined), 1)).rejects.toThrow('Timeout');
      await expect(timeout(Promise.resolve('done'), 1000)).resolves.toBe('done');
    });
  });

  describe('toBase64', () => {
    const OriginalFileReader = global.FileReader;

    function fakeReader(result: string | null, fail = false) {
      return class {
        result = result;
        onload?: () => void;
        onerror?: (e: unknown) => void;
        readAsDataURL() {
          setTimeout(() => (fail ? this.onerror?.('read failed') : this.onload?.()));
        }
      } as unknown as typeof FileReader;
    }

    afterEach(() => {
      global.FileReader = OriginalFileReader;
    });

    it('resolves the data URL, undefined for an empty result, and rejects a read error', async () => {
      global.FileReader = fakeReader('data:text/plain;base64,aGk=');
      await expect(toBase64(new File(['hi'], 'a.txt'))).resolves.toBe('data:text/plain;base64,aGk=');

      global.FileReader = fakeReader(null);
      await expect(toBase64(new File([], 'a.txt'))).resolves.toBeUndefined();

      global.FileReader = fakeReader(null, true);
      await expect(toBase64(new File([], 'a.txt'))).rejects.toBe('read failed');
    });

    it('finds the custody balance of an asset', () => {
      (Utils.formatAmountCrypto as jest.Mock).mockReturnValue('1.5');
      const asset = { name: 'BTC' } as CustodyAsset;
      const balances = [{ asset: { name: 'BTC' }, balance: 1.5 }] as unknown as CustodyAssetBalance[];

      expect(findCustodyBalanceString(asset, balances)).toBe('1.5');
      expect(Utils.formatAmountCrypto).toHaveBeenCalledWith(1.5);
      expect(findCustodyBalanceString({ name: 'ETH' } as CustodyAsset, balances)).toBe('');
    });
  });
});
