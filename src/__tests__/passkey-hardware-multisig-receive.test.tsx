// The Receive view of a 2-of-3 wallet of own keys with the deposit card of the wallet replaced by the address it shows.
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
}));
jest.mock('../components/home/wallet/passkey-transfer', () => ({
  ReceiveDeposit: ({ shown, notice }: { shown: string; notice: JSX.Element }) => (
    <div>
      <p data-testid="address">{shown}</p>
      {notice}
    </div>
  ),
}));

import { act, fireEvent, render, screen } from '@testing-library/react';
import type { JSX } from 'react';
import type { NamedReceive } from '../components/home/wallet/passkey-hardware-multisig-api';
import { COMPARE_BEFORE_ADDING } from '../components/home/wallet/passkey-hardware-multisig-parts';
import KeySetReceive, {
  CHECK_ON_BITBOX,
  COMPARE_ON_DEVICE,
  DEVICE_SHOWS_OTHER,
  DEVICE_SHOWS_SAME,
  ONLY_DEVICE_PROVES,
  type AddressCheck,
} from '../components/home/wallet/passkey-hardware-multisig-receive';

const at = (index: number): NamedReceive => ({ address: `bc1q${index}`, index });
const onCheck = jest.fn<Promise<AddressCheck>, [string, number]>();

function view(receive: NamedReceive, action: { label: string } | { line: string } = { label: CHECK_ON_BITBOX }) {
  return <KeySetReceive receive={receive} action={action} busy={false} onCheck={onCheck} />;
}

beforeEach(() => onCheck.mockReset());

describe('the Receive view of a 2-of-3 wallet', () => {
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

  // MS-3: the address of a substituted set of keys fits that set, so it proves nothing where a device takes the wallet.
  it('says how to compare the keys before every check a BitBox02 may take the wallet for', async () => {
    onCheck.mockResolvedValueOnce({ matched: true });
    render(view(at(0)));
    expect(screen.getByTestId('multisig-compare-keys')).toHaveTextContent(COMPARE_BEFORE_ADDING);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: CHECK_ON_BITBOX })));
    expect(screen.getByText(DEVICE_SHOWS_SAME)).toBeInTheDocument();
    // Another BitBox02 can come next.
    expect(screen.getByTestId('multisig-compare-keys')).toBeInTheDocument();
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

  // RCV-5: the address left and came back (its payment was replaced). What a device said or says of it from before counts
  // no longer: the address has the notice again until it is checked anew.
  it('drops a running check of an address that left and came back', async () => {
    let answer!: (check: AddressCheck) => void;
    onCheck.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const { rerender } = render(view(at(1)));
    fireEvent.click(screen.getByRole('button', { name: CHECK_ON_BITBOX }));
    rerender(view(at(2)));
    rerender(view(at(1)));
    expect(screen.getByTestId('address')).toHaveTextContent('bc1q1');
    expect(screen.queryByText(COMPARE_ON_DEVICE)).not.toBeInTheDocument();
    await act(async () => answer({ matched: true }));
    expect(screen.queryByText(DEVICE_SHOWS_SAME)).not.toBeInTheDocument();
    expect(screen.getByText(ONLY_DEVICE_PROVES)).toBeInTheDocument();
  });

  it.each([
    ['the same address', { matched: true }],
    ['another address', { matched: false }],
    ['why the check failed', { error: 'unplugged' }],
  ])('drops a finished check (%s) of an address that left and came back', async (_name, check) => {
    onCheck.mockResolvedValueOnce(check);
    const { rerender } = render(view(at(1)));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: CHECK_ON_BITBOX })));
    rerender(view(at(2)));
    rerender(view(at(1)));
    expect(screen.queryByText(DEVICE_SHOWS_SAME)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText(ONLY_DEVICE_PROVES)).toBeInTheDocument();
  });

  // The payment on the higher address was replaced or dropped: wallet-api names the earlier one again.
  it('says nothing of a used address when the index goes down', () => {
    const { rerender } = render(view(at(2)));
    rerender(view(at(1)));
    expect(screen.getByTestId('address')).toHaveTextContent('bc1q1');
    expect(screen.queryByTestId('hardware-receive-moved')).not.toBeInTheDocument();
  });

  it('says why there is no check now', () => {
    render(view(at(0), { line: 'connect it' }));
    expect(screen.getByText('connect it')).toBeInTheDocument();
    expect(screen.queryByTestId('multisig-compare-keys')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
