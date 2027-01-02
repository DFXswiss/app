// The Receive view of a hardware wallet account with the deposit card of the wallet replaced by the address it shows.
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
}));
jest.mock('../components/home/wallet/passkey-transfer', () => ({
  ReceiveDeposit: ({ shown, notice, locked }: { shown: string; notice: JSX.Element; locked: boolean }) => (
    <div>
      <p data-testid="address">{shown}</p>
      <p data-testid="locked">{String(locked)}</p>
      {notice}
    </div>
  ),
}));

import { act, fireEvent, render, screen } from '@testing-library/react';
import type { JSX } from 'react';
import type { HardwareReceive } from '../components/home/wallet/passkey-hardware-api';
import PasskeyHardwareReceive, {
  CHECK_ON_BITBOX,
  COMPARE_ON_DEVICE,
  CONNECT_TO_CHECK,
  DEVICE_SHOWS_OTHER,
  DEVICE_SHOWS_SAME,
  NOT_CHECKABLE,
  ONLY_DEVICE_PROVES,
  type AddressCheck,
} from '../components/home/wallet/passkey-hardware-receive';

const at = (index: number): HardwareReceive => ({ address: `bc1q${index}`, index, checkable: true });
const onCheck = jest.fn<Promise<AddressCheck>, [string, number]>();

function view(receive: HardwareReceive, action: { label: string } | { line: string } = { label: CHECK_ON_BITBOX }) {
  return <PasskeyHardwareReceive receive={receive} action={action} busy={false} onCheck={onCheck} />;
}

beforeEach(() => onCheck.mockReset());

describe('the Receive view of a hardware wallet account', () => {
  it('says why there is no address, and offers nothing', () => {
    render(view({ line: 'none yet' }));
    expect(screen.getByRole('status')).toHaveTextContent('none yet');
    expect(screen.queryByTestId('address')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('says that only the device proves the address, until it showed the same one', async () => {
    let answer!: (check: AddressCheck) => void;
    onCheck.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    render(view(at(3)));
    expect(screen.getByTestId('address')).toHaveTextContent('bc1q3');
    expect(screen.getByText(ONLY_DEVICE_PROVES)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: CHECK_ON_BITBOX }));
    expect(onCheck).toHaveBeenCalledWith('bc1q3', 3);
    expect(screen.getByRole('status')).toHaveTextContent(COMPARE_ON_DEVICE);
    await act(async () => answer({ matched: true }));
    expect(screen.getByRole('status')).toHaveTextContent(DEVICE_SHOWS_SAME);
    expect(screen.queryByText(ONLY_DEVICE_PROVES)).not.toBeInTheDocument();
  });

  it.each([
    ['another address', { matched: false }, DEVICE_SHOWS_OTHER],
    ['why the check failed', { error: 'unplugged' }, 'unplugged'],
  ])('warns with %s', async (_name, check, text) => {
    onCheck.mockResolvedValueOnce(check);
    render(view(at(0)));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: CHECK_ON_BITBOX })));
    expect(screen.getByRole('alert')).toHaveTextContent(text);
    expect(screen.getByText(ONLY_DEVICE_PROVES)).toBeInTheDocument();
  });

  it('locks the address while the device checks it and after it showed another one', async () => {
    const locked = () => screen.getByTestId('locked').textContent;
    let answer!: (check: AddressCheck) => void;
    onCheck.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const { rerender } = render(view(at(0)));
    expect(locked()).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: CHECK_ON_BITBOX }));
    expect(locked()).toBe('true');
    await act(async () => answer({ matched: false }));
    expect(locked()).toBe('true');

    // What the page keeps of that answer holds over a check that failed; only a match ends it.
    const refused = (
      <PasskeyHardwareReceive
        receive={at(0)}
        action={{ label: CHECK_ON_BITBOX }}
        busy={false}
        refused
        onCheck={onCheck}
      />
    );
    rerender(refused);
    onCheck.mockResolvedValueOnce({ error: 'unplugged' });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: CHECK_ON_BITBOX })));
    expect(screen.getAllByRole('alert').map((note) => note.textContent)).toEqual([DEVICE_SHOWS_OTHER, 'unplugged']);
    expect(locked()).toBe('true');
    onCheck.mockResolvedValueOnce({ matched: true });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: CHECK_ON_BITBOX })));
    rerender(view(at(0)));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(locked()).toBe('false');
  });

  it('shows nothing of a check the page gave up', async () => {
    onCheck.mockResolvedValueOnce(undefined);
    render(view(at(0)));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: CHECK_ON_BITBOX })));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('says when a new address came, and counts no check of the address before', async () => {
    let answer!: (check: AddressCheck) => void;
    onCheck.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const { rerender } = render(view(at(1)));
    expect(screen.queryByTestId('hardware-receive-moved')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: CHECK_ON_BITBOX }));
    rerender(view(at(2)));
    expect(screen.getByTestId('hardware-receive-moved')).toBeInTheDocument();
    expect(screen.queryByText(COMPARE_ON_DEVICE)).not.toBeInTheDocument();
    await act(async () => answer({ matched: true }));
    expect(screen.queryByText(DEVICE_SHOWS_SAME)).not.toBeInTheDocument();
    expect(screen.getByText(ONLY_DEVICE_PROVES)).toBeInTheDocument();
  });

  it('shows only the newest check of an address', async () => {
    let first!: (check: AddressCheck) => void;
    onCheck.mockReturnValueOnce(new Promise((resolve) => (first = resolve))).mockResolvedValueOnce({ error: 'second' });
    const { rerender } = render(view(at(1)));
    fireEvent.click(screen.getByRole('button', { name: CHECK_ON_BITBOX }));
    rerender(view(at(2)));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: CHECK_ON_BITBOX })));
    await act(async () => first({ matched: true }));
    expect(screen.getByRole('alert')).toHaveTextContent('second');
  });

  // The payment on the higher address was replaced or dropped: wallet-api names the earlier one again.
  it('says nothing of a used address when the index goes down', () => {
    const { rerender } = render(view(at(2)));
    rerender(view(at(1)));
    expect(screen.getByTestId('address')).toHaveTextContent('bc1q1');
    expect(screen.queryByTestId('hardware-receive-moved')).not.toBeInTheDocument();
  });

  it('says why an account has no check now, or none at all', () => {
    const { rerender } = render(view(at(0), { line: CONNECT_TO_CHECK }));
    expect(screen.getByText(CONNECT_TO_CHECK)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    rerender(view({ address: 'bc1q0', index: 0, checkable: false }));
    expect(screen.getByText(NOT_CHECKABLE)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
