import { Buy, Sell, useSell } from '@dfx.swiss/react';
import { StyledButton, StyledButtonColor, StyledButtonWidth } from '@dfx.swiss/react-components';
import { useSettingsContext } from '../../contexts/settings.context';
import { useSimulatedPayment, useSimulation } from '../../hooks/simulate-payment.hook';
import { isTestNetwork } from '../../util/test-network';

export { simulationKey, simulationNonce } from '../../hooks/simulate-payment.hook';

function SimulationButton({
  label,
  doneText,
  run,
}: {
  label: string;
  doneText: string;
  run: () => Promise<unknown>;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const { state, error, start } = useSimulation(run);

  return (
    <div className="flex w-full flex-col gap-2" data-testid="test-simulation">
      <p className="text-center text-xs text-dfxGray-700">{translate('screens/payment', 'Test environment only')}</p>
      {state === 'done' ? (
        <p role="status" className="text-center text-dfxBlue-800">
          {translate('screens/payment', doneText)}
        </p>
      ) : (
        <StyledButton
          label={translate('screens/payment', label)}
          onClick={() => void start()}
          isLoading={state === 'busy'}
          disabled={state === 'busy'}
          color={StyledButtonColor.STURDY_WHITE}
          width={StyledButtonWidth.FULL}
        />
      )}
      {state === 'failed' && (
        <p role="alert" className="text-center text-dfxRed-150">
          {error ?? translate('screens/payment', 'The simulation failed. Please try again.')}
        </p>
      )}
    </div>
  );
}

// DEV/STG only: books a simulated bank payment for the pending buy, as if the transfer had arrived.
export function SimulatePayment({ buy }: { buy: Buy }): JSX.Element | null {
  const simulate = useSimulatedPayment(buy);
  if (!simulate) return null;

  return (
    <SimulationButton
      label="Simulate payment"
      doneText="Payment simulated. The purchase is now processed like a real bank transfer."
      run={simulate}
    />
  );
}

// DEV/STG only: marks the payout of the sell route as sent to the bank account.
export function SimulatePayout({ sell }: { sell: Sell }): JSX.Element | null {
  const { simulatePayoutFor } = useSell();
  if (!isTestNetwork()) return null;
  return (
    <SimulationButton
      label="Simulate payout"
      doneText="Payout simulated."
      run={() => simulatePayoutFor(sell.routeId)}
    />
  );
}
