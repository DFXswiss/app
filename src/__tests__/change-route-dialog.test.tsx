const mockRootRef: { current: HTMLElement | null } = { current: null };

jest.mock('@dfx.swiss/react-components', () => ({
  StyledButton: ({ label, onClick, disabled, isLoading }: any) => (
    <button type="button" onClick={onClick} disabled={disabled || isLoading}>
      {label}
    </button>
  ),
  StyledButtonWidth: { FULL: 'full' },
  StyledButtonColor: { STURDY_WHITE: 'white', BLUE: 'blue', RED: 'red' },
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_key: string, value: string) => value,
  }),
}));

jest.mock('src/contexts/layout.context', () => ({
  useLayoutContext: () => ({
    rootRef: mockRootRef,
    modalRootRef: { current: null },
  }),
}));

import { fireEvent, render, screen } from '@testing-library/react';
import { ChangeRouteDialog } from 'src/components/compliance/change-route-dialog';
import type { BuyRouteInfo } from 'src/hooks/compliance.hook';

const currentRoute: BuyRouteInfo = {
  id: 20,
  bankUsage: 'ZZZZ-YYYY-XXXX',
  assetName: 'ETH',
  blockchain: 'Ethereum',
  volume: 0,
  active: true,
  created: '2025-12-31T00:00:00.000Z',
};

const routes: BuyRouteInfo[] = [
  {
    id: 21,
    bankUsage: 'AAAA-BBBB-CCCC',
    assetName: 'BTC',
    blockchain: 'Lightning',
    volume: 0,
    active: true,
    created: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 22,
    bankUsage: 'DDDD-EEEE-FFFF',
    assetName: 'BTC',
    blockchain: 'Bitcoin',
    volume: 0,
    active: true,
    created: '2026-01-02T00:00:00.000Z',
  },
];

const onConfirm = jest.fn();
const onCancel = jest.fn();

type Props = Parameters<typeof ChangeRouteDialog>[0];

function dialog(props: Partial<Props> = {}): JSX.Element {
  return (
    <ChangeRouteDialog
      buyCryptoId={11}
      currentRoute={currentRoute}
      routes={routes}
      resetsMail={false}
      isLoading={false}
      isOffered
      onConfirm={onConfirm}
      onCancel={onCancel}
      {...props}
    />
  );
}

function renderDialog(props: Partial<Props> = {}) {
  return render(dialog(props));
}

beforeEach(() => {
  mockRootRef.current = document.body;
  jest.clearAllMocks();
});

describe('ChangeRouteDialog', () => {
  it('shows the current route and lists exactly the given targets', () => {
    renderDialog();

    expect(screen.getByText('Route ändern')).toBeInTheDocument();
    expect(screen.getByText(/Neue Kaufroute für BuyCrypto 11 wählen/)).toBeInTheDocument();
    expect(screen.getByText('Aktuelle Route: #20 · ZZZZ-YYYY-XXXX · ETH (Ethereum)')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '#21 · AAAA-BBBB-CCCC · BTC (Lightning)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '#22 · DDDD-EEEE-FFFF · BTC (Bitcoin)' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /#20/ })).not.toBeInTheDocument();
  });

  it('shows no current route line when the dossier does not list it', () => {
    renderDialog({ currentRoute: undefined });

    expect(screen.queryByText(/Aktuelle Route/)).not.toBeInTheDocument();
  });

  it('says that the change resets fees, referral data and status, and nothing about the mail by default', () => {
    renderDialog();

    expect(
      screen.getByText(
        /Die Änderung setzt die Gebühren und die Referral-Daten zurück und den Status auf Created: die Transaktion geht zurück in die automatische Verarbeitung/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Kunden-Mail/)).not.toBeInTheDocument();
  });

  it('says that the mail send date is reset and the customer mail may go out again when the API says so', () => {
    renderDialog({ resetsMail: true });

    expect(
      screen.getByText(
        'Die Änderung setzt das Mail-Versanddatum zurück; je nach AML-Status und -Grund wird die Kunden-Mail zu dieser Transaktion erneut versendet.',
      ),
    ).toBeInTheDocument();
  });

  it('keeps Change route disabled until a route is chosen, then confirms the chosen route id', () => {
    renderDialog();

    const confirm = screen.getByRole('button', { name: 'Change route' });
    expect(confirm).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '22' } });
    expect(confirm).toBeEnabled();

    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledWith(22);
  });

  it('cancels', () => {
    renderDialog();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('says so when the API offers no other route and offers nothing to confirm', () => {
    renderDialog({ routes: [] });

    expect(screen.getByText('Keine andere wählbare Kaufroute vorhanden.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Neue Kaufroute')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change route' })).toBeDisabled();
  });

  it('locks the selection and both buttons while the change runs', () => {
    renderDialog({ isLoading: true });

    expect(screen.getByLabelText('Neue Kaufroute')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Change route' })).toBeDisabled();
  });

  it('shows the error of a failed change', () => {
    renderDialog({ error: 'Cannot update route: route is not active' });

    expect(screen.getByText('Cannot update route: route is not active')).toBeInTheDocument();
  });

  it('names the API reason and offers nothing to confirm, but Cancel, once the change is no longer offered', () => {
    renderDialog({
      isOffered: false,
      refusal: 'PayoutStarted',
      resetsMail: true,
      error: 'Cannot update route: payout already in progress or completed',
    });

    expect(
      screen.getByText('Die Route kann nicht mehr geändert werden: die Auszahlung läuft oder ist abgeschlossen.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Cannot update route: payout already in progress or completed')).toBeInTheDocument();
    expect(screen.queryByLabelText('Neue Kaufroute')).not.toBeInTheDocument();
    expect(screen.queryByText(/Kunden-Mail/)).not.toBeInTheDocument();
    expect(screen.queryByText('Keine andere wählbare Kaufroute vorhanden.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change route' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
  });

  it('says that the data must reload first, instead of the reason, once the reload failed', () => {
    renderDialog({ isOffered: false, refusal: 'PayoutStarted', reloadFailed: true });

    expect(
      screen.getByText(
        'Die Kundendaten konnten nicht neu geladen werden. Die Route kann erst nach einem erfolgreichen Neuladen wieder geändert werden.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Die Route kann nicht mehr geändert werden/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change route' })).toBeDisabled();
  });

  it('says that the change is no longer offered without a reason while the API names none', () => {
    renderDialog({ isOffered: false });

    expect(screen.getByText('Die Route kann nicht mehr geändert werden.')).toBeInTheDocument();
  });

  it('drops a chosen route that the reloaded routes no longer list', () => {
    const { rerender } = renderDialog();
    fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '22' } });
    expect(screen.getByRole('button', { name: 'Change route' })).toBeEnabled();

    rerender(dialog({ routes: routes.filter((route) => route.id !== 22) }));

    expect(screen.getByLabelText('Neue Kaufroute')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Change route' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Change route' }));
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('offers nothing to confirm when no route is left after a reload', () => {
    const { rerender } = renderDialog();
    fireEvent.change(screen.getByLabelText('Neue Kaufroute'), { target: { value: '22' } });

    rerender(dialog({ routes: [] }));

    expect(screen.getByText('Keine andere wählbare Kaufroute vorhanden.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change route' })).toBeDisabled();
  });

  it('says nothing about a change that is no longer offered while it is offered', () => {
    renderDialog();

    expect(screen.queryByText(/Die Route kann nicht mehr geändert werden/)).not.toBeInTheDocument();
  });
});
