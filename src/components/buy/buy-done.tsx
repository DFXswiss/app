import type { Buy, User } from '@dfx.swiss/react';
import type { JSX, ReactNode } from 'react';
import { useSettingsContext } from '../../contexts/settings.context';
import { useBuyCompletion } from '../../hooks/buy-completion.hook';
import { useSimulatedPayment, useSimulation } from '../../hooks/simulate-payment.hook';
import { Button, Card, Icon, ICONS, Notice, Page, PageLoading, Rows, ValueRow } from '../design';
import { MailForm } from './mail-form';

interface BuyDoneProps {
  title: string;
  user?: User;
  paymentInfo: Buy;
}

/** The page once the customer has said that the transfer is issued. */
export function BuyDone({ title, user, paymentInfo }: BuyDoneProps): JSX.Element {
  const { translate } = useSettingsContext();
  const { isClosed, isLoading, hasMail, header, close } = useBuyCompletion(user, paymentInfo, true);

  if (isClosed) return <></>;
  if (isLoading) {
    return (
      <Page title={title}>
        <PageLoading />
      </Page>
    );
  }

  const summary = (
    <>
      <Success title={header} amount={`${paymentInfo.amount} ${paymentInfo.currency.name}`} />
      <Rows label={title}>
        <ValueRow
          name={translate('screens/buy', paymentInfo.rate === 1 ? 'You get' : 'You get about')}
          value={`${paymentInfo.estimatedAmount} ${paymentInfo.asset.name}`}
        />
        {paymentInfo.remittanceInfo && (
          <ValueRow code name={translate('screens/payment', 'Remittance info')} value={paymentInfo.remittanceInfo} />
        )}
      </Rows>
      <SimulatedPayment buy={paymentInfo} />
    </>
  );

  // Without an address the last step is to give one, which brings its own buttons.
  if (!hasMail) {
    return (
      <MailForm title={title} onDone={close}>
        {summary}
      </MailForm>
    );
  }

  return (
    <Page title={title} action={<Button onClick={close}>{translate('general/actions', 'Close')}</Button>}>
      {summary}
      <p>
        {translate(
          'screens/buy',
          'As soon as the transfer arrives in our bank account, we will transfer your asset to your wallet.',
        )}{' '}
        {translate('screens/payment', 'We will inform you by email about the progress of your transactions.')}
      </p>
    </Page>
  );
}

function Success({ title, amount }: { title: ReactNode; amount: string }): JSX.Element {
  return (
    <div className="flex flex-col items-center gap-ds-group py-ds-gutter text-center">
      <span className="grid h-ds-size-circle w-ds-size-circle place-items-center rounded-ds-pill bg-ds-success-tint text-ds-success-ink">
        <Icon path={ICONS.check} className="h-ds-size-spinner w-ds-size-spinner" />
      </span>
      <p className="text-ds-body-strong">{title}</p>
      <p className="text-ds-title tabular-nums">{amount}</p>
    </div>
  );
}

// DEV and STG only: books a payment as if the transfer had arrived.
function SimulatedPayment({ buy }: { buy: Buy }): JSX.Element | null {
  const simulate = useSimulatedPayment(buy);
  return simulate ? <Simulation run={simulate} /> : null;
}

function Simulation({ run }: { run: () => Promise<unknown> }): JSX.Element {
  const { translate } = useSettingsContext();
  const { state, error, start } = useSimulation(run);

  return (
    <div data-testid="test-simulation">
      <Card>
        <div className="flex flex-col items-start gap-ds-close">
          <p className="text-ds-label text-ds-secondary">{translate('screens/payment', 'Test environment only')}</p>
          {state === 'failed' && (
            <Notice
              kind="error"
              title={error ?? translate('screens/payment', 'The simulation failed. Please try again.')}
            />
          )}
          {state === 'done' ? (
            <Notice
              kind="success"
              title={translate(
                'screens/payment',
                'Payment simulated. The purchase is now processed like a real bank transfer.',
              )}
            />
          ) : (
            <Button small kind="secondary" loading={state === 'busy'} onClick={() => void start()}>
              {translate('screens/payment', 'Simulate payment')}
            </Button>
          )}
        </div>
      </Card>
    </div>
  );
}
