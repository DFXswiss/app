import { useSessionContext } from '@dfx.swiss/react';
import { SpinnerSize, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import { PropsWithChildren, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { ErrorHint } from 'src/components/error-hint';
import { useSettingsContext } from 'src/contexts/settings.context';
import { NewsletterAnalytics, NewsletterInfo, NewsletterPreflight } from 'src/dto/newsletter.dto';
import { useAdminGuard } from 'src/hooks/guard.hook';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { useNewsletter } from 'src/hooks/newsletter.hook';
import { bucketOpensOverTime, formatRate, NEWSLETTER_STATUS_LABELS, NO_VALUE } from 'src/util/newsletter.util';
import { formatSwissDateTime } from 'src/util/utils';

const T = 'screens/newsletter';

function Section({ title, children }: PropsWithChildren<{ title: string }>): JSX.Element {
  return (
    <section className="bg-white rounded-lg shadow p-4 space-y-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Stats({ children }: PropsWithChildren): JSX.Element {
  return <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3">{children}</dl>;
}

function Stat({ label, value }: { label: string; value: string | number }): JSX.Element {
  return (
    <div className="rounded-md bg-dfxGray-300 px-3 py-2">
      <dt className="text-xs" style={{ color: '#6b7280' }}>
        {label}
      </dt>
      <dd className="text-lg font-semibold">{value}</dd>
    </div>
  );
}

function Note({ children }: PropsWithChildren): JSX.Element {
  return (
    <p className="text-sm" style={{ color: '#6b7280' }}>
      {children}
    </p>
  );
}

function OpensOverTime({ analytics }: { analytics: NewsletterAnalytics }): JSX.Element {
  const { translate } = useSettingsContext();
  const { hours, later } = bucketOpensOverTime(analytics.opens.overTime);
  const rows = hours.map(({ hour, uniqueOpens }) => ({ label: `${hour}–${hour + 1} h`, value: uniqueOpens }));
  if (later !== undefined) rows.push({ label: translate(T, 'Later'), value: later });
  const max = Math.max(1, ...rows.map((row) => row.value));

  if (!rows.length) return <Note>{translate(T, 'No opens yet')}</Note>;

  return (
    <ul className="space-y-1" aria-label={translate(T, 'Unique opens over time')}>
      {rows.map((row) => (
        <li key={row.label} className="flex items-center gap-2 text-sm">
          <span className="w-20 shrink-0">{row.label}</span>
          <span className="flex-1 h-3 rounded bg-dfxGray-300">
            <span
              className="block h-3 rounded bg-dfxBlue-300"
              data-testid="opens-bar"
              style={{ width: `${(row.value / max) * 100}%` }}
            />
          </span>
          <span className="w-12 shrink-0 text-right font-semibold">{row.value}</span>
        </li>
      ))}
    </ul>
  );
}

function AnalyticsSections({ analytics }: { analytics: NewsletterAnalytics }): JSX.Element {
  const { translate } = useSettingsContext();
  const { delivery, opens, clicks, unsubscribes, optionalMailOptOuts, spamReports } = analytics;
  const notMeasured = translate(T, 'Not measured');
  const measured = (value: string | number) => (delivery.measured ? value : notMeasured);

  return (
    <>
      <Section title={translate(T, 'Delivery')}>
        <Stats>
          <Stat label={translate(T, 'Sent')} value={delivery.sent} />
          <Stat label={translate(T, 'Delivered')} value={measured(delivery.delivered)} />
          <Stat label={translate(T, 'Delivery rate')} value={measured(formatRate(delivery.deliveryRate))} />
          <Stat label={translate(T, 'Still pending')} value={measured(delivery.pending)} />
          <Stat label={translate(T, 'Soft bounces')} value={measured(delivery.softBounces)} />
          <Stat label={translate(T, 'Hard bounces')} value={measured(delivery.hardBounces)} />
          <Stat label={translate(T, 'Bounce rate')} value={measured(formatRate(delivery.bounceRate))} />
        </Stats>
      </Section>

      <Section title={translate(T, 'Opens')}>
        <Stats>
          <Stat label={translate(T, 'Open rate')} value={formatRate(opens.openRate)} />
          <Stat label={translate(T, 'Unique opens')} value={opens.unique} />
          <Stat label={translate(T, 'Total opens')} value={opens.total} />
        </Stats>
        <h3 className="font-semibold">{translate(T, 'Unique opens by client')}</h3>
        <Stats>
          <Stat label={translate(T, 'Human')} value={opens.uniqueByClient.human} />
          <Stat label={translate(T, 'Apple proxy')} value={opens.uniqueByClient.appleProxy} />
          <Stat label={translate(T, 'Google proxy')} value={opens.uniqueByClient.googleProxy} />
          <Stat label={translate(T, 'Other proxy')} value={opens.uniqueByClient.otherProxy} />
        </Stats>
        <h3 className="font-semibold">{translate(T, 'Unique opens over time')}</h3>
        <OpensOverTime analytics={analytics} />
        <Note>
          {translate(
            T,
            'Opens are distorted: mail programs that block images count no open, and automatic prefetching (Apple Mail Privacy Protection, Gmail image proxy) counts opens nobody made.',
          )}
        </Note>
      </Section>

      <Section title={translate(T, 'Clicks')}>
        <Stats>
          <Stat label={translate(T, 'Click-to-open rate')} value={formatRate(clicks.clickToOpenRate)} />
          <Stat label={translate(T, 'Unique clicks')} value={clicks.unique} />
          <Stat label={translate(T, 'Total clicks')} value={clicks.total} />
        </Stats>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="bg-dfxGray-300">
                <th className="px-3 py-2 text-left">{translate(T, 'Link')}</th>
                <th className="px-3 py-2 text-left">{translate(T, 'Label')}</th>
                <th className="px-3 py-2 text-right">{translate(T, 'Total clicks')}</th>
                <th className="px-3 py-2 text-right">{translate(T, 'Unique clicks')}</th>
                <th className="px-3 py-2 text-right">{translate(T, 'CTOR')}</th>
              </tr>
            </thead>
            <tbody>
              {clicks.links.length ? (
                clicks.links.map((link) => (
                  <tr key={link.url} className="border-b border-dfxGray-300">
                    <td className="px-3 py-2 text-left break-all">{link.url}</td>
                    <td className="px-3 py-2 text-left">{link.label}</td>
                    <td className="px-3 py-2 text-right">{link.total}</td>
                    <td className="px-3 py-2 text-right">{link.unique}</td>
                    <td className="px-3 py-2 text-right">{formatRate(link.clickToOpenRate)}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={5} className="px-3 py-2 text-center text-dfxGray-700">
                    {translate(T, 'No links')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title={translate(T, 'Unsubscribes and spam reports')}>
        <Stats>
          <Stat label={translate(T, 'Unsubscribes')} value={unsubscribes.count} />
          <Stat label={translate(T, 'Unsubscribe rate')} value={formatRate(unsubscribes.rate)} />
          <Stat label={translate(T, 'Unsubscribed from all e-mails')} value={optionalMailOptOuts.count} />
          <Stat
            label={translate(T, 'Rate unsubscribed from all e-mails')}
            value={formatRate(optionalMailOptOuts.rate)}
          />
          <Stat
            label={translate(T, 'Spam reports')}
            value={spamReports.measured && spamReports.count !== null ? spamReports.count : notMeasured}
          />
        </Stats>
      </Section>
    </>
  );
}

function PreflightSection({ preflight, error }: { preflight?: NewsletterPreflight; error?: string }): JSX.Element {
  const { translate } = useSettingsContext();

  function withoutConsent({ consentStored, withoutConsent }: NewsletterPreflight): string | number {
    if (withoutConsent !== null) return withoutConsent;
    return consentStored ? NO_VALUE : translate(T, 'Not stored');
  }

  return (
    <Section title={translate(T, 'Preflight (dry run)')}>
      {error ? (
        <ErrorHint message={error} />
      ) : preflight ? (
        <>
          <Stats>
            <Stat label={translate(T, 'Addresses')} value={preflight.addresses} />
            <Stat label={translate(T, 'Hard bounced')} value={preflight.hardBounced} />
            <Stat label={translate(T, 'Unsubscribed')} value={preflight.unsubscribed} />
            <Stat label={translate(T, 'Unsubscribed from all e-mails')} value={preflight.optedOut} />
            <Stat label={translate(T, 'Invalid address')} value={preflight.invalidAddress} />
            <Stat label={translate(T, 'Recipients')} value={preflight.recipients} />
            <Stat label={translate(T, 'Without consent')} value={withoutConsent(preflight)} />
          </Stats>
          {preflight.requiredNotice && (
            <Note>
              {translate(
                T,
                'This newsletter is a legally required notice: it is sent regardless of unsubscribes and opt-outs.',
              )}
            </Note>
          )}
        </>
      ) : (
        <StyledLoadingSpinner size={SpinnerSize.MD} />
      )}
    </Section>
  );
}

export default function DashboardNewsletterDetailScreen(): JSX.Element {
  useAdminGuard();

  const key = useParams<{ key: string }>().key as string;
  const { translate } = useSettingsContext();
  const { isLoggedIn } = useSessionContext();
  const { getNewsletter, getAnalytics, getPreflight } = useNewsletter();

  const [info, setInfo] = useState<NewsletterInfo>();
  const [analytics, setAnalytics] = useState<NewsletterAnalytics>();
  const [error, setError] = useState<string>();
  const [preflight, setPreflight] = useState<NewsletterPreflight>();
  const [preflightError, setPreflightError] = useState<string>();

  useLayoutOptions({ title: translate(T, 'Newsletter analytics'), noMaxWidth: true });

  useEffect(() => {
    if (!isLoggedIn) return;

    Promise.all([getNewsletter(key), getAnalytics(key)])
      .then(([newInfo, newAnalytics]) => {
        setInfo(newInfo);
        setAnalytics(newAnalytics);
      })
      .catch((e: Error) => setError(e.message));

    getPreflight(key)
      .then(setPreflight)
      .catch((e: Error) => setPreflightError(e.message));
  }, [isLoggedIn, key]);

  if (error) return <ErrorHint message={error} />;

  if (!info || !analytics) {
    return (
      <div className="flex justify-center items-center w-full h-96">
        <StyledLoadingSpinner size={SpinnerSize.LG} />
      </div>
    );
  }

  const { recipients } = info;

  return (
    <div className="space-y-4 p-4 w-full self-stretch" style={{ color: '#111827' }}>
      <Section title={info.key}>
        <Stats>
          <Stat label={translate(T, 'Status')} value={translate(T, NEWSLETTER_STATUS_LABELS[info.status])} />
          <Stat label={translate(T, 'Mails per minute')} value={info.mailsPerMinute ?? NO_VALUE} />
          <Stat label={translate(T, 'Remaining limit')} value={info.remainingLimit ?? NO_VALUE} />
        </Stats>
        <h3 className="font-semibold">{translate(T, 'Recipients')}</h3>
        <Stats>
          <Stat label={translate(T, 'Total')} value={recipients.total} />
          <Stat label={translate(T, 'Not yet sent')} value={recipients.pending} />
          <Stat label={translate(T, 'Sending')} value={recipients.sending} />
          <Stat label={translate(T, 'Sent')} value={recipients.sent} />
          <Stat label={translate(T, 'Failed')} value={recipients.failed} />
          <Stat label={translate(T, 'Skipped')} value={recipients.skipped} />
        </Stats>
        <Note>
          {analytics.firstSentAt && analytics.lastSentAt
            ? translate(T, 'Sent from {{from}} to {{to}}', {
                from: formatSwissDateTime(analytics.firstSentAt),
                to: formatSwissDateTime(analytics.lastSentAt),
              })
            : translate(T, 'Not sent yet')}
        </Note>
        {analytics.aggregatedAt && (
          <Note>
            {translate(T, 'Per-recipient data was aggregated on {{date}}; only the totals remain.', {
              date: formatSwissDateTime(analytics.aggregatedAt),
            })}
          </Note>
        )}
      </Section>

      <AnalyticsSections analytics={analytics} />

      <PreflightSection preflight={preflight} error={preflightError} />
    </div>
  );
}
