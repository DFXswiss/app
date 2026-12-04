import { downloadCsv, escapeCsvCell, escapeSemicolonCsvCell, toCsv, toSemicolonCsv } from 'src/util/semicolon-csv';

describe('semicolon-csv', () => {
  describe('escapeSemicolonCsvCell', () => {
    it('leaves plain values unchanged', () => {
      expect(escapeSemicolonCsvCell('plain')).toBe('plain');
      expect(escapeSemicolonCsvCell('123')).toBe('123');
    });

    // A spreadsheet evaluates a cell that starts with = + - @ (or a tab/CR in front of one).
    it.each([
      ['=1+1', "'=1+1"],
      ['+1+1', "'+1+1"],
      ['-1+cmd', "'-1+cmd"],
      ['@SUM(A1:A2)', "'@SUM(A1:A2)"],
      ['\t=1+1', "'\t=1+1"],
      ['\r=1+1', '"\'\r=1+1"'],
      [' =1+1', "' =1+1"],
      ['=HYPERLINK("http://x","y")', '"\'=HYPERLINK(""http://x"",""y"")"'],
      ['=1;"x', '"\'=1;""x"'],
    ])('keeps %j from being evaluated as a formula', (value, escaped) => {
      expect(escapeSemicolonCsvCell(value)).toBe(escaped);
    });

    it('keeps the lone dash of a missing value as it is', () => {
      expect(escapeSemicolonCsvCell('-')).toBe('-');
      expect(escapeCsvCell('-', { delimiter: ',', alwaysQuote: true })).toBe('"-"');
      expect(escapeSemicolonCsvCell('--1')).toBe("'--1");
    });

    it('keeps plain numbers, also negative ones, numeric', () => {
      expect(escapeSemicolonCsvCell('-12.50')).toBe('-12.50');
      expect(escapeSemicolonCsvCell('+3')).toBe('+3');
      expect(escapeSemicolonCsvCell('-1e-7')).toBe('-1e-7');
    });

    it('neutralizes a formula and still quotes it when it contains a quote', () => {
      expect(escapeSemicolonCsvCell('=HYPERLINK("a")')).toBe('"\'=HYPERLINK(""a"")"');
    });

    it('wraps and doubles quotes when the value contains a semicolon, quote, CR or LF', () => {
      expect(escapeSemicolonCsvCell('a;b')).toBe('"a;b"');
      expect(escapeSemicolonCsvCell('say "hi"')).toBe('"say ""hi"""');
      expect(escapeSemicolonCsvCell('line1\nline2')).toBe('"line1\nline2"');
      expect(escapeSemicolonCsvCell('line1\rline2')).toBe('"line1\rline2"');
    });
  });

  describe('escapeCsvCell', () => {
    it('quotes on the given delimiter', () => {
      expect(escapeCsvCell('a,b', { delimiter: ',' })).toBe('"a,b"');
      expect(escapeCsvCell('a;b', { delimiter: ',' })).toBe('a;b');
    });

    it('quotes every cell when asked and doubles embedded quotes', () => {
      expect(escapeCsvCell('plain', { delimiter: ',', alwaysQuote: true })).toBe('"plain"');
      expect(escapeCsvCell('x", "=1+1', { delimiter: ',', alwaysQuote: true })).toBe('"x"", ""=1+1"');
      expect(escapeCsvCell('=1+1', { delimiter: ',', alwaysQuote: true })).toBe('"\'=1+1"');
    });
  });

  describe('toCsv', () => {
    it('writes a comma CSV with every cell quoted', () => {
      expect(
        toCsv(
          ['A', 'B'],
          [
            ['x"y', 1],
            [null, '@cmd'],
          ],
          { delimiter: ',', alwaysQuote: true },
        ),
      ).toBe('"A","B"\n"x""y","1"\n"","\'@cmd"');
    });

    it('neutralizes formulas in semicolon CSV cells too', () => {
      expect(toSemicolonCsv(['H'], [['=1+1'], [-5]])).toBe("H\n'=1+1\n-5");
    });
  });

  describe('toSemicolonCsv', () => {
    it('joins headers and rows with semicolons and does not add a BOM', () => {
      const csv = toSemicolonCsv(
        ['A', 'B'],
        [
          ['x', 1],
          ['y', 2],
        ],
      );
      expect(csv).toBe('A;B\nx;1\ny;2');
      expect(csv.startsWith('\uFEFF')).toBe(false);
    });

    it('turns undefined and null into empty cells', () => {
      expect(toSemicolonCsv(['A', 'B', 'C'], [[undefined, null, 'z']])).toBe('A;B;C\n;;z');
    });

    it('escapes cells that need quoting', () => {
      expect(toSemicolonCsv(['H'], [['a;b']])).toBe('H\n"a;b"');
    });
  });

  describe('downloadCsv', () => {
    const created: HTMLAnchorElement[] = [];
    let createElementSpy: jest.SpyInstance;
    let createObjectURL: jest.Mock;
    let revokeObjectURL: jest.Mock;

    beforeEach(() => {
      created.length = 0;
      const orig = document.createElement.bind(document);
      createElementSpy = jest.spyOn(document, 'createElement').mockImplementation((tag: string) => {
        const el = orig(tag);
        if (tag === 'a') {
          created.push(el as HTMLAnchorElement);
          jest.spyOn(el, 'click').mockImplementation(() => undefined);
        }
        return el;
      });
      createObjectURL = jest.fn(() => 'blob:csv');
      revokeObjectURL = jest.fn();
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        writable: true,
        value: createObjectURL,
      });
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        writable: true,
        value: revokeObjectURL,
      });
    });

    afterEach(() => {
      createElementSpy.mockRestore();
    });

    it('prepends a BOM, downloads as utf-8 csv, and revokes the object URL', () => {
      const body = toSemicolonCsv(['A'], [['1']]);
      expect(body.startsWith('\uFEFF')).toBe(false);

      const BlobOrig = global.Blob;
      let blobParts: BlobPart[] | undefined;
      let blobOptions: BlobPropertyBag | undefined;
      global.Blob = class extends BlobOrig {
        constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
          blobParts = parts;
          blobOptions = options;
          super(parts, options);
        }
      } as typeof Blob;

      try {
        downloadCsv('out.csv', body);
      } finally {
        global.Blob = BlobOrig;
      }

      expect(blobParts).toEqual([`\uFEFF${body}`]);
      expect(blobOptions?.type).toBe('text/csv;charset=utf-8');
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(created).toHaveLength(1);
      expect(created[0].download).toBe('out.csv');
      expect(created[0].href).toContain('blob:csv');
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:csv');
    });

    it('leaves the BOM out when asked', () => {
      const BlobOrig = global.Blob;
      let blobParts: BlobPart[] | undefined;
      global.Blob = class extends BlobOrig {
        constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
          blobParts = parts;
          super(parts, options);
        }
      } as typeof Blob;

      try {
        downloadCsv('out.csv', 'A', { bom: false });
      } finally {
        global.Blob = BlobOrig;
      }

      expect(blobParts).toEqual(['A']);
    });
  });
});
