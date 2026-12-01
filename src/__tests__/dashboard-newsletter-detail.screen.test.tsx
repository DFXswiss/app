// Component test of the admin newsletter analytics screen. The newsletter hook is replaced, so this checks how the
// screen shows the API's answers (rates, null values, "not measured", the opens-over-time rows). It is not the real
// test of the screen; that one runs in the full-stack harness (e2e-stack/specs/dashboard-newsletter.spec.ts).

const mockUseAdminGuard = jest.fn();
const mockUseLayoutOptions = jest.fn();
const mockGetNewsletter = jest.fn();
const mockGetAnalytics = jest.fn();
const mockGetPreflight = jest.fn();
let mockIsLoggedIn = true;

jest.mock('@dfx.swiss/react', () => ({
  useSessionContext: () => ({ isLoggedIn: mockIsLoggedIn }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { MD: 'MEDIUM', LG: 'LARGE' },
  StyledLoadingSpinner: ({ size }: { size: string }) => <div>loading {size}</div>,
}));

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div role="alert">{message}</div>,
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_section: string, text: string, values?: Record<string, string | number>) =>
      `T:${text.replace(/{{(\w+)}}/g, (_match, name: string) => String(values?.[name]))}`,
  }),
}));

jest.mock('src/hooks/guard.hook', () => ({ useAdminGuard: () => mockUseAdminGuard() }));
jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: unknown) => mockUseLayoutOptions(options),
}));
jest.mock('src/hooks/newsletter.hook', () => ({
  useNewsletter: () => ({
    getNewsletter: mockGetNewsletter,
    getAnalytics: mockGetAnalytics,
    getPreflight: mockGetPreflight,
  }),
}));

import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { NewsletterAnalytics, NewsletterInfo, NewsletterPreflight } from 'src/dto/newsletter.dto';
import DashboardNewsletterDetailScreen from 'src/screens/dashboard-newsletter-detail.screen';
import { formatSwissDateTime } from 'src/util/utils';

const KEY = 'security-incident';

function info(overrides: Partial<NewsletterInfo> = {}): NewsletterInfo {
  return {
    key: KEY,
    status: 'Completed',
    mailsPerMinute: 60,
    remainingLimit: 250,
    recipients: { total: 1000, pending: 11, sending: 2, sent: 950, failed: 7, skipped: 30 },
    ...overrides,
  };
}

function analytics(overrides: Partial<NewsletterAnalytics> = {}): NewsletterAnalytics {
  return {
    key: KEY,
    firstSentAt: '2026-11-20T08:00:00.000Z',
    lastSentAt: '2026-11-20T10:30:00.000Z',
    aggregatedAt: null,
    delivery: {
      measured: true,
      sent: 950,
      delivered: 931,
      deliveryRate: 0.98,
      softBounces: 4,
      hardBounces: 15,
      bounceRate: 0.02,
      pending: 3,
    },
    opens: {
      unique: 410,
      total: 655,
      openRate: 0.44037,
      uniqueByClient: { human: 201, appleProxy: 150, googleProxy: 52, otherProxy: 7 },
      overTime: [
        ...Array.from({ length: 12 }, (_, hour) => ({ hour, uniqueOpens: 12 - hour })),
        { hour: 12, uniqueOpens: 5 },
        { hour: 30, uniqueOpens: 6 },
      ],
    },
    clicks: {
      unique: 88,
      total: 120,
      clickToOpenRate: 0.21463,
      links: [
        {
          url: 'https://example.com/report',
          label: 'Read the report',
          total: 100,
          unique: 80,
          clickToOpenRate: 0.1951,
        },
        { url: 'https://example.com/faq', label: 'FAQ', total: 20, unique: 8, clickToOpenRate: null },
      ],
    },
    unsubscribes: { count: 9, rate: 0.0096 },
    optionalMailOptOuts: { count: 3, rate: 0.0032 },
    spamReports: { measured: true, count: 2 },
    ...overrides,
  };
}

function preflight(overrides: Partial<NewsletterPreflight> = {}): NewsletterPreflight {
  return {
    addresses: 1200,
    hardBounced: 40,
    unsubscribed: 25,
    invalidAddress: 5,
    optedOut: 12,
    recipients: 1118,
    requiredNotice: false,
    consentStored: true,
    withoutConsent: 17,
    ...overrides,
  };
}

function renderScreen(path = `/dashboard/newsletter/${KEY}`): void {
  render(
    <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/dashboard/newsletter/:key" element={<DashboardNewsletterDetailScreen />} />
      </Routes>
    </MemoryRouter>,
  );
}

function section(title: string): HTMLElement {
  const heading = screen.getByRole('heading', { level: 2, name: title });
  return heading.parentElement as HTMLElement;
}

// the value shown next to a label inside one section
function value(sectionTitle: string, label: string): string | null {
  const labels = within(section(sectionTitle)).getAllByText(`T:${label}`, { selector: 'dt' });
  expect(labels).toHaveLength(1);
  return (labels[0].nextElementSibling as HTMLElement).textContent;
}

async function renderLoaded(
  values: { info?: NewsletterInfo; analytics?: NewsletterAnalytics; preflight?: NewsletterPreflight } = {},
): Promise<void> {
  mockGetNewsletter.mockResolvedValue(values.info ?? info());
  mockGetAnalytics.mockResolvedValue(values.analytics ?? analytics());
  mockGetPreflight.mockResolvedValue(values.preflight ?? preflight());
  renderScreen();
  await screen.findByRole('heading', { level: 2, name: 'T:Delivery' });
  await screen.findByText('T:Addresses');
}

describe('DashboardNewsletterDetailScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsLoggedIn = true;
  });

  it('guards the screen, sets the translated title and waits for the session', () => {
    mockIsLoggedIn = false;

    renderScreen();

    expect(mockUseAdminGuard).toHaveBeenCalled();
    expect(mockUseLayoutOptions).toHaveBeenCalledWith({ title: 'T:Newsletter analytics', noMaxWidth: true });
    expect(mockGetNewsletter).not.toHaveBeenCalled();
    expect(mockGetAnalytics).not.toHaveBeenCalled();
    expect(mockGetPreflight).not.toHaveBeenCalled();
    expect(screen.getByText('loading LARGE')).toBeInTheDocument();
  });

  it('loads the newsletter of the decoded key from the URL', async () => {
    mockGetNewsletter.mockResolvedValue(info({ key: 'a/b' }));
    mockGetAnalytics.mockResolvedValue(analytics());
    mockGetPreflight.mockResolvedValue(preflight());

    renderScreen('/dashboard/newsletter/a%2Fb');

    expect(await screen.findByRole('heading', { level: 2, name: 'a/b' })).toBeInTheDocument();
    await screen.findByText('T:Addresses');
    expect(mockGetNewsletter).toHaveBeenCalledWith('a/b');
    expect(mockGetAnalytics).toHaveBeenCalledWith('a/b');
    expect(mockGetPreflight).toHaveBeenCalledWith('a/b');
  });

  it('shows the status, the sending settings and the recipient counts', async () => {
    await renderLoaded();

    expect(mockGetNewsletter).toHaveBeenCalledWith(KEY);
    expect(value(`${KEY}`, 'Status')).toBe('T:Completed');
    expect(value(KEY, 'Mails per minute')).toBe('60');
    expect(value(KEY, 'Remaining limit')).toBe('250');
    expect(value(KEY, 'Total')).toBe('1000');
    expect(value(KEY, 'Not yet sent')).toBe('11');
    expect(value(KEY, 'Sending')).toBe('2');
    expect(value(KEY, 'Sent')).toBe('950');
    expect(value(KEY, 'Failed')).toBe('7');
    expect(value(KEY, 'Skipped')).toBe('30');
    expect(
      within(section(KEY)).getByText(
        `T:Sent from ${formatSwissDateTime('2026-11-20T08:00:00.000Z')} to ${formatSwissDateTime(
          '2026-11-20T10:30:00.000Z',
        )}`,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/aggregated/)).not.toBeInTheDocument();
  });

  it('shows the delivery numbers with rates as percent', async () => {
    await renderLoaded();

    expect(value('T:Delivery', 'Sent')).toBe('950');
    expect(value('T:Delivery', 'Delivered')).toBe('931');
    expect(value('T:Delivery', 'Delivery rate')).toBe('98.0%');
    expect(value('T:Delivery', 'Still pending')).toBe('3');
    expect(value('T:Delivery', 'Soft bounces')).toBe('4');
    expect(value('T:Delivery', 'Hard bounces')).toBe('15');
    expect(value('T:Delivery', 'Bounce rate')).toBe('2.0%');
  });

  it('shows the opens, the opens by client and the distortion note', async () => {
    await renderLoaded();

    expect(value('T:Opens', 'Open rate')).toBe('44.0%');
    expect(value('T:Opens', 'Unique opens')).toBe('410');
    expect(value('T:Opens', 'Total opens')).toBe('655');
    expect(value('T:Opens', 'Human')).toBe('201');
    expect(value('T:Opens', 'Apple proxy')).toBe('150');
    expect(value('T:Opens', 'Google proxy')).toBe('52');
    expect(value('T:Opens', 'Other proxy')).toBe('7');
    expect(within(section('T:Opens')).getByText('T:Unique opens by client')).toBeInTheDocument();
    expect(
      within(section('T:Opens')).getByText(
        'T:Opens are distorted: mail programs that block images count no open, and automatic prefetching (Apple Mail Privacy Protection, Gmail image proxy) counts opens nobody made.',
      ),
    ).toBeInTheDocument();
  });

  it('lists the first twelve hours one by one, then the rest as later, as bars of the largest value', async () => {
    await renderLoaded();

    const list = screen.getByRole('list', { name: 'T:Unique opens over time' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      ...Array.from({ length: 12 }, (_, hour) => `${hour}–${hour + 1} h${12 - hour}`),
      'T:Later11',
    ]);
    const widths = within(list)
      .getAllByTestId('opens-bar')
      .map((bar) => bar.style.width);
    expect(widths[0]).toBe('100%');
    expect(widths[6]).toBe('50%');
    expect(widths[12]).toBe(`${(11 / 12) * 100}%`);
  });

  it('shows no later row and empty bars when the opens stop early and are all zero', async () => {
    await renderLoaded({
      analytics: analytics({
        opens: {
          ...analytics().opens,
          overTime: [
            { hour: 0, uniqueOpens: 0 },
            { hour: 1, uniqueOpens: 0 },
          ],
        },
      }),
    });

    const list = screen.getByRole('list', { name: 'T:Unique opens over time' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((row) => row.textContent),
    ).toEqual(['0–1 h0', '1–2 h0']);
    expect(
      within(list)
        .getAllByTestId('opens-bar')
        .map((bar) => bar.style.width),
    ).toEqual(['0%', '0%']);
    expect(screen.queryByText(/T:Later/)).not.toBeInTheDocument();
  });

  it('shows the clicks and one row per link', async () => {
    await renderLoaded();

    expect(value('T:Clicks', 'Click-to-open rate')).toBe('21.5%');
    expect(value('T:Clicks', 'Unique clicks')).toBe('88');
    expect(value('T:Clicks', 'Total clicks')).toBe('120');

    const table = within(section('T:Clicks')).getByRole('table');
    const rows = within(table).getAllByRole('row');
    expect(rows.map((row) => Array.from(row.children).map((cell) => cell.textContent))).toEqual([
      ['T:Link', 'T:Label', 'T:Total clicks', 'T:Unique clicks', 'T:CTOR'],
      ['https://example.com/report', 'Read the report', '100', '80', '19.5%'],
      ['https://example.com/faq', 'FAQ', '20', '8', '–'],
    ]);
  });

  it('shows the unsubscribes and the measured spam reports', async () => {
    await renderLoaded();

    const title = 'T:Unsubscribes and spam reports';
    expect(value(title, 'Unsubscribes')).toBe('9');
    expect(value(title, 'Unsubscribe rate')).toBe('1.0%');
    expect(value(title, 'Spam reports')).toBe('2');
  });

  it('shows the opt-outs from all e-mails apart from the unsubscribes', async () => {
    await renderLoaded();

    const title = 'T:Unsubscribes and spam reports';
    expect(value(title, 'Unsubscribed from all e-mails')).toBe('3');
    expect(value(title, 'Rate unsubscribed from all e-mails')).toBe('0.3%');
    expect(value(title, 'Unsubscribes')).toBe('9');
  });

  it('shows a dash for an opt-out rate the API could not compute', async () => {
    await renderLoaded({ analytics: analytics({ optionalMailOptOuts: { count: 0, rate: null } }) });

    const title = 'T:Unsubscribes and spam reports';
    expect(value(title, 'Unsubscribed from all e-mails')).toBe('0');
    expect(value(title, 'Rate unsubscribed from all e-mails')).toBe('–');
  });

  it('shows the preflight with the opted-out addresses and the number of recipients without consent', async () => {
    await renderLoaded();

    const title = 'T:Preflight (dry run)';
    expect(value(title, 'Addresses')).toBe('1200');
    expect(value(title, 'Hard bounced')).toBe('40');
    expect(value(title, 'Unsubscribed')).toBe('25');
    expect(value(title, 'Unsubscribed from all e-mails')).toBe('12');
    expect(value(title, 'Invalid address')).toBe('5');
    expect(value(title, 'Recipients')).toBe('1118');
    expect(value(title, 'Without consent')).toBe('17');
    expect(screen.queryByText(/legally required notice/)).not.toBeInTheDocument();
  });

  it('says that a legally required notice is sent regardless of unsubscribes and opt-outs', async () => {
    await renderLoaded({ preflight: preflight({ requiredNotice: true }) });

    expect(
      within(section('T:Preflight (dry run)')).getByText(
        'T:This newsletter is a legally required notice: it is sent regardless of unsubscribes and opt-outs.',
      ),
    ).toBeInTheDocument();
  });

  it('shows a stored count of 0 without consent as 0', async () => {
    await renderLoaded({ preflight: preflight({ consentStored: false, withoutConsent: 0 }) });

    expect(value('T:Preflight (dry run)', 'Without consent')).toBe('0');
  });

  it('shows "not stored" when the consent is not stored', async () => {
    await renderLoaded({ preflight: preflight({ consentStored: false, withoutConsent: null }) });

    expect(value('T:Preflight (dry run)', 'Without consent')).toBe('T:Not stored');
  });

  it('shows a dash when the consent is stored but the API has no count', async () => {
    await renderLoaded({ preflight: preflight({ consentStored: true, withoutConsent: null }) });

    expect(value('T:Preflight (dry run)', 'Without consent')).toBe('–');
  });

  it('shows "not measured" for the delivery numbers and the spam reports instead of 0', async () => {
    await renderLoaded({
      analytics: analytics({
        delivery: {
          measured: false,
          sent: 950,
          delivered: 0,
          deliveryRate: null,
          softBounces: 0,
          hardBounces: 0,
          bounceRate: null,
          pending: 0,
        },
        spamReports: { measured: false, count: null },
      }),
    });

    expect(value('T:Delivery', 'Sent')).toBe('950');
    for (const label of ['Delivered', 'Delivery rate', 'Still pending', 'Soft bounces', 'Hard bounces', 'Bounce rate'])
      expect(value('T:Delivery', label)).toBe('T:Not measured');
    expect(value('T:Unsubscribes and spam reports', 'Spam reports')).toBe('T:Not measured');
  });

  it('shows "not measured" for spam reports that are measured but have no count', async () => {
    await renderLoaded({ analytics: analytics({ spamReports: { measured: true, count: null } }) });

    expect(value('T:Unsubscribes and spam reports', 'Spam reports')).toBe('T:Not measured');
  });

  it('shows 0 spam reports when they are measured as 0', async () => {
    await renderLoaded({ analytics: analytics({ spamReports: { measured: true, count: 0 } }) });

    expect(value('T:Unsubscribes and spam reports', 'Spam reports')).toBe('0');
  });

  it('shows dashes for missing settings and rates and the state of a newsletter not sent yet', async () => {
    await renderLoaded({
      info: info({ status: 'NotStarted', mailsPerMinute: undefined, remainingLimit: undefined }),
      analytics: analytics({
        firstSentAt: null,
        lastSentAt: null,
        delivery: { ...analytics().delivery, deliveryRate: null, bounceRate: null },
        opens: { ...analytics().opens, openRate: null, overTime: [] },
        clicks: { unique: 0, total: 0, clickToOpenRate: null, links: [] },
        unsubscribes: { count: 0, rate: null },
      }),
    });

    expect(value(KEY, 'Status')).toBe('T:Not started');
    expect(value(KEY, 'Mails per minute')).toBe('–');
    expect(value(KEY, 'Remaining limit')).toBe('–');
    expect(within(section(KEY)).getByText('T:Not sent yet')).toBeInTheDocument();
    expect(value('T:Delivery', 'Delivery rate')).toBe('–');
    expect(value('T:Delivery', 'Bounce rate')).toBe('–');
    expect(value('T:Opens', 'Open rate')).toBe('–');
    expect(within(section('T:Opens')).getByText('T:No opens yet')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'T:Unique opens over time' })).not.toBeInTheDocument();
    expect(value('T:Clicks', 'Click-to-open rate')).toBe('–');
    expect(within(section('T:Clicks')).getByText('T:No links')).toBeInTheDocument();
    expect(value('T:Unsubscribes and spam reports', 'Unsubscribe rate')).toBe('–');
  });

  it('shows "not sent yet" while the last send time is missing', async () => {
    await renderLoaded({ analytics: analytics({ lastSentAt: null }) });

    expect(within(section(KEY)).getByText('T:Not sent yet')).toBeInTheDocument();
  });

  it('says when the per-recipient data was aggregated', async () => {
    await renderLoaded({ analytics: analytics({ aggregatedAt: '2027-02-20T03:00:00.000Z' }) });

    expect(
      within(section(KEY)).getByText(
        `T:Per-recipient data was aggregated on ${formatSwissDateTime(
          '2027-02-20T03:00:00.000Z',
        )}; only the totals remain.`,
      ),
    ).toBeInTheDocument();
  });

  it.each([
    ['the newsletter', mockGetNewsletter],
    ['the analytics', mockGetAnalytics],
  ])('shows the error when %s cannot be loaded', async (_name, failing) => {
    mockGetNewsletter.mockResolvedValue(info());
    mockGetAnalytics.mockResolvedValue(analytics());
    mockGetPreflight.mockReturnValue(new Promise(() => undefined));
    failing.mockRejectedValue(new Error('Newsletter not found'));

    renderScreen();

    expect(await screen.findByRole('alert')).toHaveTextContent('Newsletter not found');
    expect(screen.queryByRole('heading', { level: 2 })).not.toBeInTheDocument();
  });

  it('keeps the analytics when only the preflight fails and shows its error in its section', async () => {
    mockGetNewsletter.mockResolvedValue(info());
    mockGetAnalytics.mockResolvedValue(analytics());
    mockGetPreflight.mockRejectedValue(new Error('Preflight failed'));

    renderScreen();

    expect(await within(await waitForSection('T:Preflight (dry run)')).findByRole('alert')).toHaveTextContent(
      'Preflight failed',
    );
    expect(value('T:Delivery', 'Delivered')).toBe('931');
  });

  it('shows a spinner in the preflight section while the dry run is still running', async () => {
    mockGetNewsletter.mockResolvedValue(info());
    mockGetAnalytics.mockResolvedValue(analytics());
    mockGetPreflight.mockReturnValue(new Promise(() => undefined));

    renderScreen();

    const preflightSection = await waitForSection('T:Preflight (dry run)');
    expect(within(preflightSection).getByText('loading MEDIUM')).toBeInTheDocument();
    expect(screen.queryByText('T:Addresses')).not.toBeInTheDocument();
  });
});

async function waitForSection(title: string): Promise<HTMLElement> {
  const heading = await screen.findByRole('heading', { level: 2, name: title });
  return heading.parentElement as HTMLElement;
}
