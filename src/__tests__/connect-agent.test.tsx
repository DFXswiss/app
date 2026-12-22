import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import ConnectAgent from '../components/home/connect-agent';
import { WalletType } from '../contexts/wallet.context';

const mockAuth = jest.fn();
const mockCreate = jest.fn();
const mockRead = jest.fn();
const mockDownload = jest.fn();
const mockChallenge = jest.fn();
const mockLogin = jest.fn();
const mockBack = jest.fn();
const mockSwitch = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { ETHEREUM: 'Ethereum' },
  useAuthContext: () => ({}),
  useSessionContext: () => ({ isLoggedIn: false, logout: async () => undefined }),
}));
jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { LG: 'lg' },
  StyledButtonColor: { GRAY_OUTLINE: 'gray' },
  StyledButtonWidth: { MIN: 'min' },
  StyledButton: ({ label, onClick }: { label: string; onClick: () => void }) => (
    <button type="button" onClick={onClick}>
      {label}
    </button>
  ),
  StyledLoadingSpinner: () => <div>loading</div>,
}));
jest.mock('../components/home/install-hint', () => ({ InstallHint: () => null }));
jest.mock('../components/home/sign-hint', () => ({ SignHint: () => null }));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_key: string, text: string) => text }),
}));
jest.mock('../contexts/wallet.context', () => ({
  WalletType: { CLI_ETH: 'CliEth' },
  supportsBlockchain: () => true,
  useWalletContext: () => ({ login: mockAuth }),
}));
jest.mock('../hooks/sign-in-challenge.hook', () => ({
  useSignInChallenge: () => ({ getSignInfo: mockChallenge }),
}));
jest.mock('../util/utils', () => ({ downloadFile: (...args: unknown[]) => mockDownload(...args) }));
jest.mock('../components/home/agent-wallet', () => ({
  createAgentFile: (...args: unknown[]) => mockCreate(...args),
  agentAccount: (...args: unknown[]) => mockRead(...args),
}));

async function open() {
  const view = render(
    <ConnectAgent
      rootRef={createRef()}
      wallet={WalletType.CLI_ETH}
      isConnect={false}
      onLogin={mockLogin}
      onCancel={mockBack}
      onSwitch={mockSwitch}
    />,
  );
  await screen.findByRole('button', { name: 'Create an agent wallet' });
  return view;
}

function fill(label: string, value: string) {
  const field = screen.getByLabelText(label);
  expect(field).toHaveAttribute('type', 'password');
  fireEvent.change(field, { target: { value } });
  return field;
}

const sample = 'fixture for form testing';
function enterPassword(second = sample) {
  fill('New password (at least 16 characters)', sample);
  fill('Repeat the key file password', second);
  fireEvent.click(screen.getByRole('button', { name: 'Create wallet and save file' }));
}

function submitFile() {
  const file = new File(['{}'], 'key.json', { type: 'application/json' });
  const field = screen.getByLabelText('Encrypted key file');
  fireEvent.change(field, { target: { files: [file] } });
  fill('Key file password', sample);
  const form = field.closest('form');
  if (!form) throw new Error('Missing agent form');
  fireEvent.submit(form);
  return file;
}

describe('agent sign-in form', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCreate.mockResolvedValue({ json: '{}', address: 'fixture' });
    mockAuth.mockResolvedValue(undefined);
    mockRead.mockResolvedValue({ address: 'fixture', signature: 'proof', signInfo: { message: 'text' } });
  });

  it('requires the saved file and hands just the proof to the normal login', async () => {
    await open();
    fireEvent.click(screen.getByText('Create an agent wallet'));
    enterPassword('mismatch');
    expect(screen.getByRole('alert')).toHaveTextContent('16 characters');
    expect(mockCreate).not.toHaveBeenCalled();
    enterPassword();
    await screen.findByText('fixture');
    expect(mockDownload).toHaveBeenCalledWith(expect.any(Blob), {}, 'dfx-agent-fixture.json');
    expect(mockAuth).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Key file password')).toHaveValue('');
    const file = submitFile();
    await waitFor(() => expect(mockLogin).toHaveBeenCalledTimes(1));
    expect(mockRead).toHaveBeenCalledWith(file, sample, mockChallenge, expect.any(Function), 'fixture');
    const [type, address, chain, sign, key, info] = mockAuth.mock.calls[0];
    expect([type, address, chain, key, info]).toEqual([
      'CliEth',
      'fixture',
      'Ethereum',
      undefined,
      { message: 'text' },
    ]);
    await expect(sign('fixture', 'text')).resolves.toBe('proof');
    expect(screen.getByLabelText('Key file password')).toHaveValue('');
  });

  it('opens an existing file without creating a wallet and allows retry after a bad password', async () => {
    await open();
    mockRead.mockRejectedValueOnce(new Error('Check the key file and its password.'));
    submitFile();
    expect(await screen.findByRole('alert')).toHaveTextContent('Check the key file');
    expect(mockLogin).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Key file password')).toHaveValue('');
    submitFile();
    await waitFor(() => expect(mockLogin).toHaveBeenCalledTimes(1));
    expect(mockCreate).not.toHaveBeenCalled();
    expect(mockDownload).not.toHaveBeenCalled();
  });

  it('offers signing on the agent host and cancels a pending download on exit', async () => {
    const { unmount } = await open();
    fireEvent.click(screen.getByText('Sign with an external key'));
    expect(mockSwitch).toHaveBeenCalledWith('CliEth');
    fireEvent.click(screen.getByText('Create an agent wallet'));
    let finish!: (result: object) => void;
    mockCreate.mockReturnValueOnce(
      new Promise((done) => {
        finish = done;
      }),
    );
    enterPassword();
    fireEvent.click(screen.getByText('Cancel'));
    expect(mockBack).toHaveBeenCalledTimes(1);
    unmount();
    await act(async () => finish({ json: '{}', address: 'fixture' }));
    expect(mockDownload).not.toHaveBeenCalled();
  });

  it('never reports an underlying key-generation error and can return to sign-in', async () => {
    await open();
    mockCreate.mockRejectedValueOnce(new Error('internal detail'));
    fireEvent.click(screen.getByText('Create an agent wallet'));
    enterPassword();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save the key file');
    expect(screen.queryByText(/internal detail/)).toBeNull();
    fireEvent.click(screen.getByText('Open an existing wallet'));
    expect(screen.getByLabelText('Key file password')).toHaveValue('');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('creates one wallet only while a creation is still running', async () => {
    await open();
    let finish!: (result: object) => void;
    mockCreate.mockReturnValueOnce(
      new Promise((done) => {
        finish = done;
      }),
    );
    fireEvent.click(screen.getByText('Create an agent wallet'));
    enterPassword();
    const form = screen.getByLabelText('Repeat the key file password').closest('form');
    if (!form) throw new Error('Missing agent form');
    fireEvent.submit(form);
    expect(mockCreate).toHaveBeenCalledTimes(1);
    await act(async () => finish({ json: '{}', address: 'fixture' }));
    expect(mockDownload).toHaveBeenCalledTimes(1);
  });

  it('asks for the key file without reading or sending anything when none is chosen', async () => {
    await open();
    fill('Key file password', sample);
    const form = screen.getByLabelText('Encrypted key file').closest('form');
    if (!form) throw new Error('Missing agent form');
    fireEvent.submit(form);
    expect(await screen.findByRole('alert')).toHaveTextContent('Check the key file and its password.');
    expect(screen.getByLabelText('Key file password')).toHaveValue('');
    expect(mockRead).not.toHaveBeenCalled();
    expect(mockAuth).not.toHaveBeenCalled();
  });

  it('shows the refused sign-in request as it is and hides every other login error', async () => {
    await open();
    mockRead.mockRejectedValueOnce(new Error('Could not verify the DFX sign-in request. Try again.'));
    submitFile();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not verify the DFX sign-in request. Try again.');
    mockAuth.mockRejectedValueOnce(new Error('server detail 0xabc'));
    submitFile();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Connection failed!'));
    expect(screen.queryByText(/server detail/)).toBeNull();
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('hides the error of an earlier sign-in after a form switch or a new wallet until the next sign-in', async () => {
    await open();
    mockRead.mockRejectedValueOnce(new Error('Check the key file and its password.'));
    submitFile();
    expect(await screen.findByRole('alert')).toHaveTextContent('Check the key file and its password.');
    // to the creation and back: the earlier error stays hidden
    fireEvent.click(screen.getByText('Create an agent wallet'));
    fireEvent.click(screen.getByText('Open an existing wallet'));
    expect(screen.queryByRole('alert')).toBeNull();
    // a new wallet: its first-login view shows no earlier error
    fireEvent.click(screen.getByText('Create an agent wallet'));
    enterPassword();
    await screen.findByText('Open the file you just saved to complete your first login.');
    expect(screen.queryByRole('alert')).toBeNull();
    // the next sign-in shows its own error again
    mockRead.mockRejectedValueOnce(new Error('Could not verify the DFX sign-in request. Try again.'));
    submitFile();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not verify the DFX sign-in request. Try again.');
  });

  it('keeps only the newest sign-in attempt current and ends it on Cancel', async () => {
    await open();
    mockRead.mockRejectedValueOnce(new Error('Check the key file and its password.'));
    submitFile();
    await screen.findByRole('alert');
    const first = mockRead.mock.calls[0][3] as () => boolean;
    expect(first()).toBe(true);
    submitFile();
    await waitFor(() => expect(mockLogin).toHaveBeenCalledTimes(1));
    const second = mockRead.mock.calls[1][3] as () => boolean;
    expect(first()).toBe(false);
    expect(second()).toBe(true);
    fireEvent.click(screen.getByText('Cancel'));
    expect(second()).toBe(false);
  });

  it('never signs anything itself when the key file gave no signature', async () => {
    await open();
    mockRead.mockResolvedValueOnce({ address: 'fixture', signInfo: { message: 'text' } });
    mockAuth.mockImplementationOnce(
      (_type: string, address: string, _chain: string, sign: (a: string, m: string) => Promise<string>) =>
        sign(address, 'text'),
    );
    submitFile();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Connection failed!'));
    expect(screen.queryByText(/Missing agent signature/)).toBeNull();
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('shows no error of a creation that ended after Cancel', async () => {
    await open();
    let fail!: (error: Error) => void;
    mockCreate.mockReturnValueOnce(
      new Promise((_done, reject) => {
        fail = reject;
      }),
    );
    fireEvent.click(screen.getByText('Create an agent wallet'));
    enterPassword();
    fireEvent.click(screen.getByText('Cancel'));
    await act(async () => fail(new Error('late')));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(mockDownload).not.toHaveBeenCalled();
  });

  it('starts one sign-in only while a sign-in is running', async () => {
    await open();
    let finish!: (account: object) => void;
    mockRead.mockReturnValueOnce(
      new Promise((done) => {
        finish = done;
      }),
    );
    submitFile();
    await waitFor(() => expect(mockRead).toHaveBeenCalledTimes(1));
    const form = screen.getByLabelText('Encrypted key file').closest('form');
    if (!form) throw new Error('Missing agent form');
    fireEvent.submit(form);
    expect(mockRead).toHaveBeenCalledTimes(1);
    await act(async () => finish({ address: 'fixture', signature: 'proof', signInfo: { message: 'text' } }));
    await waitFor(() => expect(mockLogin).toHaveBeenCalledTimes(1));
  });
});
