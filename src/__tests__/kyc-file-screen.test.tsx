// KycFileScreen (/file/:id) opens a KYC file in a new tab or, with ?show, in a full-screen viewer.
// SEC-073: the file is a customer upload, so an SVG with script must never be opened as a blob: URL of
// the app origin, whatever content type the backend reports. It is downloaded instead.

const mockGetFile = jest.fn();
let mockFileId: string | undefined = 'file-1';

jest.mock('@dfx.swiss/react', () => ({
  useKyc: () => ({ getFile: mockGetFile }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  AlignContent: { RIGHT: 'right' },
  SpinnerSize: { LG: 'lg' },
  StyledButtonWidth: { FULL: 'full' },
  StyledButton: ({ label, onClick }: { label: string; onClick: () => void }) => (
    <button type="button" onClick={onClick}>
      {label}
    </button>
  ),
  StyledDataTable: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  StyledDataTableRow: ({ label, children }: { label: string; children: React.ReactNode }) => (
    <div>
      {label}: {children}
    </div>
  ),
  StyledLoadingSpinner: () => <div data-testid="loading-spinner" />,
  StyledVerticalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

jest.mock('react-router-dom', () => ({ useParams: () => ({ id: mockFileId }) }));
jest.mock('src/config/labels', () => ({ FileTypeLabels: { Identification: 'Identification' } }));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, key: string) => key }),
}));
jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: () => undefined }));
jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div data-testid="error-hint">{message}</div>,
}));

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import KycFileScreen from 'src/screens/kyc-file.screen';

const PDF = Array.from(Buffer.from('%PDF-1.7\n'));
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00];
const SVG_WITH_SCRIPT = Array.from(
  Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(document.domain)</script></svg>'),
);

function kycFile(data: unknown, contentType: string) {
  return {
    uid: 'file-1',
    name: 'ausweis.svg',
    type: 'Identification',
    contentType,
    content: data === undefined ? undefined : { type: 'Buffer', data },
  };
}

const blobs = new Map<string, Blob>();
function createObjectURL(blob: Blob): string {
  const url = `blob:${blobs.size + 1}`;
  blobs.set(url, blob);
  return url;
}
const mockOpen = jest.fn();
let anchorClicks: HTMLAnchorElement[] = [];
let anchorClickSpy: jest.SpyInstance;

// Every blob: URL that reached a tab, an element of the page or a download link, with its blob type
function exposedBlobTypes(): string[] {
  const urls = [
    ...mockOpen.mock.calls.map(([url]) => String(url)),
    ...Array.from(document.querySelectorAll('img, embed')).map(
      (element) => element.getAttribute('src')?.split('#')[0] ?? '',
    ),
  ];
  return urls.map((url) => blobs.get(url)?.type ?? `unknown:${url}`);
}

beforeAll(() => {
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: jest.fn() });
  window.open = mockOpen;
});

beforeEach(() => {
  jest.clearAllMocks();
  blobs.clear();
  anchorClicks = [];
  mockFileId = 'file-1';
  window.history.replaceState(null, '', '/file/file-1');
  document.body.innerHTML = '';
  anchorClickSpy = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    anchorClicks.push(this);
  });
});

afterEach(() => {
  anchorClickSpy.mockRestore();
});

async function renderLoaded(file: ReturnType<typeof kycFile>) {
  mockGetFile.mockResolvedValue(file);
  render(<KycFileScreen />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'View file' })).toBeInTheDocument());
}

describe('KycFileScreen', () => {
  it('shows the spinner while loading and the file details afterwards', async () => {
    mockGetFile.mockReturnValue(new Promise(() => undefined));
    const { unmount } = render(<KycFileScreen />);
    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
    unmount();

    await renderLoaded(kycFile(PNG, 'image/png'));
    expect(screen.getByText('ausweis.svg')).toBeInTheDocument();
    expect(screen.getByText('Identification')).toBeInTheDocument();
    expect(mockGetFile).toHaveBeenCalledWith('file-1');
  });

  it('shows an error without an id and when loading fails', async () => {
    mockFileId = undefined;
    const { unmount } = render(<KycFileScreen />);
    expect(screen.getByTestId('error-hint')).toHaveTextContent('No key provided');
    unmount();

    mockFileId = 'file-1';
    mockGetFile.mockRejectedValueOnce({ message: 'not found' });
    const second = render(<KycFileScreen />);
    await waitFor(() => expect(screen.getByTestId('error-hint')).toHaveTextContent('not found'));
    second.unmount();

    mockGetFile.mockRejectedValueOnce({});
    render(<KycFileScreen />);
    await waitFor(() => expect(screen.getByTestId('error-hint')).toHaveTextContent('Unknown error'));
  });

  it('shows an error for a file without buffer content', async () => {
    await renderLoaded(kycFile(undefined, 'image/png'));

    fireEvent.click(screen.getByRole('button', { name: 'View file' }));

    expect(screen.getByTestId('error-hint')).toHaveTextContent('Invalid file type');
    expect(mockOpen).not.toHaveBeenCalled();
  });

  it.each(['image/svg+xml', 'image/png', 'application/pdf', 'text/html'])(
    'downloads an SVG with script declared as "%s" instead of opening it',
    async (contentType) => {
      await renderLoaded(kycFile(SVG_WITH_SCRIPT, contentType));

      fireEvent.click(screen.getByRole('button', { name: 'View file' }));

      expect(mockOpen).not.toHaveBeenCalled();
      expect(exposedBlobTypes()).toEqual([]);
      expect(anchorClicks).toHaveLength(1);
      expect(anchorClicks[0].download).toBe('ausweis.svg');
      expect(blobs.get(anchorClicks[0].href)?.type).toBe('application/octet-stream');
    },
  );

  it('downloads an SVG instead of showing it full-screen with ?show', async () => {
    window.history.replaceState(null, '', '/file/file-1?show');
    await renderLoaded(kycFile(SVG_WITH_SCRIPT, 'image/svg+xml'));

    expect(exposedBlobTypes()).toEqual([]);
    expect(anchorClicks).toHaveLength(1);
    expect(blobs.get(anchorClicks[0].href)?.type).toBe('application/octet-stream');
  });

  it.each([
    ['a PDF', PDF, 'image/svg+xml', 'application/pdf'],
    ['a PNG', PNG, 'image/svg+xml', 'image/png'],
  ])('opens %s in a new tab with its sniffed type', async (_name, data, declared, sniffed) => {
    await renderLoaded(kycFile(data, declared));

    fireEvent.click(screen.getByRole('button', { name: 'View file' }));

    expect(mockOpen).toHaveBeenCalledTimes(1);
    expect(exposedBlobTypes()).toEqual([sniffed]);
    expect(anchorClicks).toHaveLength(0);
  });

  it.each([
    ['a PDF', PDF, 'application/pdf', 'embed'],
    ['a PNG', PNG, 'image/png', 'img'],
  ])('shows %s full-screen with ?show', async (_name, data, sniffed, tag) => {
    window.history.replaceState(null, '', '/file/file-1?show');
    await renderLoaded(kycFile(data, 'image/svg+xml'));

    expect(document.body.querySelector(tag)).toBeInTheDocument();
    expect(exposedBlobTypes()).toEqual([sniffed]);
    expect(mockOpen).not.toHaveBeenCalled();
  });
});
