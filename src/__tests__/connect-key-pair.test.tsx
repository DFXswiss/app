import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { agentLoginAllowed } from '../components/home/agent-environment';
import ConnectKeyPair from '../components/home/connect-key-pair';

const mockCall = jest.fn();
const mockLogout = jest.fn();
const mockSetSession = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  useApi: () => ({ call: mockCall }),
  useSessionContext: () => ({ logout: mockLogout }),
}));
jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { LG: 'lg' },
  StyledLoadingSpinner: () => <div>loading</div>,
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_key: string, value: string) => value }),
}));
jest.mock('../contexts/wallet.context', () => ({ useWalletContext: () => ({ setSession: mockSetSession }) }));

// Test texts, no key of anyone: only their format matters here, the DFX API checks the signature.
const KEY = 'A'.repeat(43);
const OTHER_KEY = `B${'A'.repeat(42)}`;
const SIGNATURE = 'A'.repeat(86);

type Request = { url: string; method: string; data?: Record<string, string>; token?: boolean };
type Answer = (request: Request) => Promise<unknown>;

let config: Answer;
let challenge: Answer;
let signIn: Answer;
let issued: number;

function requests(url: string): Request[] {
  return mockCall.mock.calls.map(([request]) => request as Request).filter((request) => request.url === url);
}

function message(): string {
  return screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Challenge' }).value;
}

function fill(name: string, value: string): void {
  fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } });
}

function clickLogin(): void {
  fireEvent.click(screen.getByRole('button', { name: 'Login' }));
}

async function open() {
  const onLogin = jest.fn();
  const view = render(<ConnectKeyPair onLogin={onLogin} />);
  await screen.findByRole('form', { name: 'Key pair (suitable for AI agents)' });
  return { ...view, onLogin };
}

async function openWithChallenge() {
  const view = await open();
  fill('Public key (Ed25519, base64url)', ` ${KEY}\n`);
  await waitFor(() => expect(message()).toBe('line one\nchallenge: 1'));
  return view;
}

beforeEach(() => {
  jest.clearAllMocks();
  issued = 0;
  config = async () => ({ invitation: true, pendingInvite: true, keyPairLogin: true });
  challenge = async () => {
    issued += 1;
    return { challenge: `c${issued}`, message: `line one\nchallenge: ${issued}`, expiry: '2027-01-01T00:05:00.000Z' };
  };
  signIn = async () => ({ accessToken: 'test-token' });
  mockCall.mockImplementation((request: Request) => {
    switch (request.url) {
      case 'auth/invite/config':
        return config(request);
      case 'auth/keyPair/challenge':
        return challenge(request);
      default:
        return signIn(request);
    }
  });
  mockLogout.mockResolvedValue(undefined);
  mockSetSession.mockResolvedValue(undefined);
});

describe('agentLoginAllowed', () => {
  it('allows the key pair login only in DEV and local builds', () => {
    expect(
      (['dev', 'loc', 'test', 'stg', 'prd'] as const).map((environment) => agentLoginAllowed(environment)),
    ).toEqual([true, true, true, false, false]);
    // Jest builds with the local switch set
    expect(agentLoginAllowed()).toBe(true);
  });
});

describe('ConnectKeyPair', () => {
  it('holds only the public key, the challenge, the signature and the login button', async () => {
    const { container } = await open();
    const fields = Array.from(container.querySelectorAll('input, textarea, button, select, a'));
    expect(fields.map((field) => field.getAttribute('name') ?? field.textContent)).toEqual([
      'publicKey',
      'challenge',
      'signature',
      'Login',
    ]);
    expect(container.querySelector('[type="password"], [type="file"]')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Challenge' })).toHaveAttribute('readonly');
    expect(container.textContent).not.toMatch(/ethereum|wallet|private/i);
  });

  it.each([
    ['answers without the field', async () => ({ invitation: true, pendingInvite: true })],
    ['answers false', async () => ({ keyPairLogin: false })],
    ['answers nothing', async () => undefined],
    ['fails', () => Promise.reject(new Error('offline'))],
  ])('says only that the method is not available when the API %s', async (_label, answer: Answer) => {
    config = answer;
    const { container } = render(<ConnectKeyPair onLogin={jest.fn()} />);
    expect(screen.getByText('loading')).toBeInTheDocument();
    expect(await screen.findByRole('status')).toHaveTextContent('This login method is not available.');
    expect(container.textContent).toBe('This login method is not available.');
    expect(mockCall).toHaveBeenCalledTimes(1);
  });

  it('asks for a challenge once the public key is complete, without the session', async () => {
    await open();
    fill('Public key (Ed25519, base64url)', KEY.slice(1));
    fill('Public key (Ed25519, base64url)', `${KEY.slice(1)}B`);
    expect(requests('auth/keyPair/challenge')).toEqual([]);
    fill('Public key (Ed25519, base64url)', KEY);
    await waitFor(() => expect(message()).toBe('line one\nchallenge: 1'));
    expect(requests('auth/keyPair/challenge')).toEqual([
      { url: 'auth/keyPair/challenge', method: 'POST', data: { publicKey: KEY }, token: false },
    ]);
    expect(mockCall.mock.calls.every(([request]) => (request as Request).token === false)).toBe(true);
  });

  it('shows only the challenge of the key in the field', async () => {
    const answers: ((value: unknown) => void)[] = [];
    const failures: ((error: unknown) => void)[] = [];
    challenge = () =>
      new Promise((resolve, reject) => {
        answers.push(resolve);
        failures.push(reject);
      });
    await open();
    fill('Public key (Ed25519, base64url)', KEY);
    fill('Public key (Ed25519, base64url)', OTHER_KEY);
    fill('Public key (Ed25519, base64url)', KEY);
    await act(async () => answers[0]({ challenge: 'old', message: 'old' }));
    await act(async () => failures[1]({ statusCode: 500 }));
    expect(message()).toBe('');
    expect(screen.queryByRole('alert')).toBeNull();
    await act(async () => answers[2]({ challenge: 'new', message: 'new' }));
    expect(message()).toBe('new');
  });

  it('signs in with the signed challenge and replaces the session', async () => {
    const { onLogin } = await openWithChallenge();
    fill('Signature (base64url)', `${SIGNATURE}\n`);
    clickLogin();
    // a second click while the first one runs sends nothing
    fireEvent.submit(screen.getByRole('form'));
    expect(screen.getByRole('button', { name: 'Login' })).toBeDisabled();
    await waitFor(() => expect(onLogin).toHaveBeenCalledTimes(1));
    expect(requests('auth/keyPair')).toEqual([
      {
        url: 'auth/keyPair',
        method: 'POST',
        data: { publicKey: KEY, challenge: 'c1', signature: SIGNATURE },
        token: false,
      },
    ]);
    expect(mockSetSession.mock.calls).toEqual([['test-token']]);
    expect(mockLogout.mock.invocationCallOrder[0]).toBeLessThan(mockSetSession.mock.invocationCallOrder[0]);
  });

  it.each([
    [400, 'The public key or the signature is not valid.'],
    [401, 'Login failed. Sign the new challenge and try again.'],
    [429, 'Too many attempts. Please wait a moment and try again.'],
    [403, 'This login is not allowed. Please contact our support.'],
    [500, 'Something went wrong. Please try again.'],
  ])('shows a refusal with %s and brings a new challenge', async (statusCode, text) => {
    signIn = () => Promise.reject({ statusCode });
    const { onLogin } = await openWithChallenge();
    fill('Signature (base64url)', SIGNATURE);
    clickLogin();
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    await waitFor(() => expect(message()).toBe('line one\nchallenge: 2'));
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Signature (base64url)' })).toHaveValue('');
    expect(screen.getByRole('textbox', { name: 'Public key (Ed25519, base64url)' })).toHaveValue(KEY);
    expect(mockLogout).not.toHaveBeenCalled();
    expect(onLogin).not.toHaveBeenCalled();
  });

  it('asks again for a challenge whose request failed', async () => {
    const answer = challenge;
    challenge = () => Promise.reject({ statusCode: 429 });
    await open();
    fill('Public key (Ed25519, base64url)', KEY);
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many attempts.');
    challenge = answer;
    clickLogin();
    await waitFor(() => expect(message()).toBe('line one\nchallenge: 1'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(requests('auth/keyPair')).toEqual([]);
  });

  it('changes nothing after the page was left', async () => {
    let answer: (value: unknown) => void = () => undefined;
    signIn = () => new Promise((resolve) => (answer = resolve));
    const first = await openWithChallenge();
    fill('Signature (base64url)', SIGNATURE);
    clickLogin();
    first.unmount();
    await act(async () => answer({ accessToken: 'late' }));
    expect(mockLogout).not.toHaveBeenCalled();
    expect(first.onLogin).not.toHaveBeenCalled();

    let fail: (error: unknown) => void = () => undefined;
    signIn = () => new Promise((_resolve, reject) => (fail = reject));
    issued = 0;
    const second = await openWithChallenge();
    fill('Signature (base64url)', SIGNATURE);
    clickLogin();
    second.unmount();
    const before = mockCall.mock.calls.length;
    await act(async () => fail({ statusCode: 401 }));
    expect(mockCall).toHaveBeenCalledTimes(before);

    config = () => new Promise((resolve) => (answer = resolve));
    const third = render(<ConnectKeyPair onLogin={jest.fn()} />);
    third.unmount();
    await act(async () => answer({ keyPairLogin: true }));
    expect(third.container).toBeEmptyDOMElement();
  });
});
