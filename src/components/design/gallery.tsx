// Every shared component in all its states, for the page of the handbook (e2e/design-components.spec.ts). It has no route:
// src/index.tsx renders it in place of the app in a development build that a test asks for it, and a production build
// does not contain it. `force` names a state the test sets, as a page cannot set hover, press or focus itself.
import { useRef, useState, type JSX, type ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { LayoutContextProvider } from '../../contexts/layout.context';
import {
  Amount,
  Badge,
  Button,
  Card,
  CheckBox,
  CopyButton,
  DataTable,
  EmptyState,
  EntryRow,
  FilterBar,
  FoldLine,
  IconButton,
  ICONS,
  ListRow,
  LoadingLine,
  Notice,
  OverflowMenu,
  Page,
  PageLoading,
  Pagination,
  Reveal,
  Rows,
  Section,
  SegmentedChoice,
  SegmentedTabs,
  Select,
  Sheet,
  Skeleton,
  SwitchRow,
  TabLine,
  TextArea,
  TextField,
  UnfoldingRow,
  ValueRow,
} from '.';
import './gallery.css';

const idle = () => undefined;
const IBAN = 'CH93 0076 2011 6238 5295 7';
const BANK = 'M4 10l8-5 8 5M5 10h14M7 10v7M12 10v7M17 10v7M4 19h16';
const BIN = 'M5 7h14M9 7V5h6v2M7 7l1 12h8l1-12';
const PERIODS = ['Day', 'Week', 'Month'].map((label) => ({ value: label, label }));
const COUNTRIES = [
  { value: 'CH', label: 'Switzerland' },
  { value: 'DE', label: 'Germany', detail: 'European Union' },
  { value: 'FR', label: 'France', detail: 'European Union' },
  { value: 'IT', label: 'Italy', detail: 'European Union' },
  { value: 'LI', label: 'Liechtenstein' },
];
const ACCOUNTS = [
  { value: 'CHF', label: 'Main account', detail: IBAN },
  { value: 'EUR', label: 'Second account', detail: 'DE89 3704 0044 0532 0130 00' },
];
const ACTIONS = [
  { label: 'Open', icon: ICONS.next, onPress: idle },
  { label: 'Copy', icon: ICONS.copy, onPress: idle },
  { label: 'Delete', icon: BIN, onPress: idle, danger: true },
];
const KINDS = ['primary', 'secondary', 'danger', 'text'] as const;
const FORCED = { Hover: 'hover', Pressed: 'hover active', Focus: 'focus focus-visible' };

interface Ticket {
  id: number;
  name: string;
  state?: string;
  // Of its state; absent: a neutral badge.
  tone?: 'warning';
  date: string;
  amount?: string;
}
const TICKETS: Ticket[] = [
  {
    id: 1042,
    name: 'Limit increase',
    state: 'Needs an answer',
    tone: 'warning',
    date: '30.12.2026',
    amount: '1,200.00',
  },
  {
    id: 1041,
    name: 'A question about a transfer that arrived later than expected',
    state: 'Paused',
    date: '29.12.2026',
  },
  { id: 1040, name: 'Change of address', date: '28.12.2026', amount: '75.50' },
];
const COLUMNS = [
  { key: 'id', head: 'Ticket', cell: (row: Ticket) => row.id, sortable: true, numeric: true },
  { key: 'state', head: 'State', cell: (row: Ticket) => row.state && <Badge tone={row.tone}>{row.state}</Badge> },
  { key: 'date', head: 'Date', cell: (row: Ticket) => row.date, sortable: true },
  { key: 'amount', head: 'Amount (CHF)', cell: (row: Ticket) => row.amount, numeric: true },
  { key: 'name', head: 'Subject', cell: (row: Ticket) => row.name, wrap: true },
];

const tabsOf = (labels: string[]) => labels.map((label) => ({ to: `/${label}`, label, current: label === 'Messages' }));

function Part({ name, title, children }: { name: string; title: string; children: ReactNode }): JSX.Element {
  return (
    <section data-testid={`design-${name}`} className="ds-gallery-part">
      <h2 className="ds-gallery-title">{title}</h2>
      <div className="ds-gallery-states">{children}</div>
    </section>
  );
}

function State({ name, force, children }: { name: string; force?: string; children: ReactNode }): JSX.Element {
  return (
    <div className="ds-gallery-state" data-force={force}>
      <h3 className="ds-gallery-name">{name}</h3>
      {children}
    </div>
  );
}

const forced = (content: ReactNode) =>
  Object.entries(FORCED).map(([name, force]) => (
    <State key={name} name={name} force={force}>
      {content}
    </State>
  ));

function Choices(): JSX.Element {
  const [period, setPeriod] = useState('Week');
  const [view, setView] = useState('text');
  const [on, setOn] = useState(true);
  return (
    <>
      <Part name="segmented" title="Segmented choice">
        <State name="Radio group">
          <SegmentedChoice label="Period" options={PERIODS} value={period} onChange={setPeriod} />
        </State>
        <State name="Tab list">
          <SegmentedTabs
            label="View"
            value={view}
            onChange={setView}
            options={[
              { value: 'text', label: 'Text', content: <Card>The payment as text</Card> },
              { value: 'code', label: 'QR code', content: <Card>The payment as a QR code</Card> },
            ]}
          />
        </State>
        {forced(<SegmentedChoice label="Period" options={PERIODS} value="Week" onChange={idle} />)}
        <State name="Disabled">
          <SegmentedChoice disabled label="Period" options={PERIODS} value="Week" onChange={idle} />
        </State>
      </Part>
      <Part name="toggles" title="Switch and check box">
        <State name="Switch on and off">
          <Rows>
            <SwitchRow title="Mails about transactions" checked={on} onChange={setOn} />
            <SwitchRow title="Newsletter" detail="Once a month" checked={!on} onChange={idle} />
          </Rows>
        </State>
        <State name="Switch loading and disabled">
          <Rows>
            <SwitchRow loading title="Saving" checked onChange={idle} />
            <SwitchRow
              disabled
              title="Mails about transactions"
              detail="Needs an e-mail address"
              checked={false}
              onChange={idle}
            />
          </Rows>
        </State>
        {forced(
          <Rows>
            <SwitchRow title="Newsletter" checked onChange={idle} />
          </Rows>,
        )}
        <State name="Check box">
          <Card>
            <CheckBox label="Not checked" />
            <CheckBox label="Checked" defaultChecked />
            <CheckBox label="Disabled" disabled />
            <CheckBox label="I have read the conditions" error="Confirm that you have read the conditions" />
          </Card>
        </State>
        <State name="Check box, focus" force="focus focus-visible">
          <Card>
            <CheckBox label="Checked" defaultChecked />
          </Card>
        </State>
      </Part>
    </>
  );
}

function Fields(): JSX.Element {
  const [country, setCountry] = useState('CH');
  const [countries, setCountries] = useState(['CH', 'LI']);
  return (
    <>
      <Part name="fields" title="Text field">
        <State name="Rest, with a hint">
          <TextField label="Name" optional hint="As on your ID" placeholder="For example Anna Muster" />
        </State>
        <State name="Filled">
          <TextField label="IBAN" defaultValue={IBAN} />
        </State>
        {forced(<TextField label="Name" defaultValue="Anna Muster" />)}
        <State name="Disabled">
          <TextField label="Name" defaultValue="Anna Muster" disabled />
        </State>
        <State name="Loading">
          <TextField label="IBAN" defaultValue={IBAN} loading />
        </State>
        <State name="Error">
          <TextField label="Amount" defaultValue="abc" error="Digits only, for example 1000.50" />
        </State>
        <State name="On a card, with an amount">
          <Card>
            <TextField amount label="You pay" defaultValue="1,000" inputMode="decimal" />
            <TextField amount label="You pay" defaultValue="5" error="At least 10 CHF" inputMode="decimal" />
            <TextArea onCard label="Message" defaultValue="Hello" hint="At most 4,000 characters" />
          </Card>
        </State>
      </Part>
      <Part name="select" title="Select">
        <State name="Rest">
          <Select label="Country" options={COUNTRIES} value={country} onChange={setCountry} />
        </State>
        <State name="Nothing chosen">
          <Select label="Country" options={COUNTRIES} onChange={idle} placeholder="Choose a country" />
        </State>
        {forced(<Select label="Country" options={COUNTRIES} value="CH" onChange={idle} />)}
        <State name="Disabled">
          <Select disabled label="Country" options={COUNTRIES} value="CH" onChange={idle} />
        </State>
        <State name="Loading">
          <Select loading label="Country" options={[]} onChange={idle} />
        </State>
        <State name="Error">
          <Select label="Country" options={COUNTRIES} onChange={idle} error="Choose the country you live in" />
        </State>
        <State name="Several, with a search">
          <Select
            multiple
            search
            label="Countries"
            options={COUNTRIES}
            value={countries}
            onChange={setCountries}
            action={{ label: 'Add another country', onPress: idle }}
          />
        </State>
      </Part>
    </>
  );
}

function RowParts(): JSX.Element {
  const [expanded, setExpanded] = useState(false);
  return (
    <>
      <Part name="rows" title="List row">
        <State name="Navigation">
          <Rows label="Settings">
            <ListRow icon={BANK} title="Bank accounts" detail="2 accounts" onPress={idle} />
            <ListRow title="Language" end="English" to="/language" />
            <ListRow icon={BANK} title="Chosen account" onPress={idle} selected />
            <ListRow icon={BANK} title="Pay out" detail="Needs a bank account" onPress={idle} disabled />
          </Rows>
        </State>
        {forced(
          <Rows>
            <ListRow icon={BANK} title="Bank accounts" detail="2 accounts" onPress={idle} />
          </Rows>,
        )}
        <State name="Values">
          <Rows>
            <ValueRow name="Recipient" value="DFX AG" />
            <ValueRow code name="IBAN" value={IBAN} copy={{ name: 'Copy IBAN', text: IBAN }} />
            <ValueRow highlighted name="Reference" value="A1B2-C3D4" copy={{ name: 'Copy reference', text: 'A1B2' }} />
          </Rows>
        </State>
        <State name="Entries">
          <Rows>
            <EntryRow title="Bought Bitcoin" details="30.12.2026" state="Done" tone="success" amount="0.0125 BTC" />
            <EntryRow
              title="Sold Bitcoin"
              state="Waits for the transfer"
              tone="warning"
              amount="250 CHF"
              onPress={idle}
            />
            <EntryRow title="Bought Ethereum" state="Payment failed" tone="danger" amount="100 CHF" />
            <EntryRow title="Received" state="Draft" amount="10 CHF" />
          </Rows>
        </State>
        <State name="Loading">
          <Card>
            <LoadingLine>Loading bank accounts…</LoadingLine>
          </Card>
        </State>
        <State name="Error">
          <Card>
            <Notice
              kind="error"
              title="The bank accounts could not be loaded."
              action={
                <Button kind="text" onClick={idle}>
                  Try again
                </Button>
              }
            />
          </Card>
        </State>
      </Part>
      <Part name="overflow" title="Overflow menu">
        <State name="Rest">
          <Rows>
            <ListRow
              title="Main account"
              detail={IBAN}
              end={<OverflowMenu label={`Actions for ${IBAN}`} actions={ACTIONS} />}
            />
          </Rows>
        </State>
        <State name="Loading">
          <Rows>
            <ListRow
              title="Main account"
              detail={IBAN}
              end={<OverflowMenu loading label="Actions" actions={ACTIONS} />}
            />
          </Rows>
        </State>
        {forced(<OverflowMenu label="Actions" actions={ACTIONS} />)}
      </Part>
      <Part name="unfolding" title="Unfolding row">
        <State name="Closed and open">
          <Rows>
            <UnfoldingRow title="Details" detail="Fees and rate">
              <p>The content enters the page with the first opening.</p>
            </UnfoldingRow>
            <UnfoldingRow open title="Display">
              <p>The content of the row.</p>
            </UnfoldingRow>
            <UnfoldingRow disabled title="Closed for now" detail="No payment yet">
              <p>Never shown</p>
            </UnfoldingRow>
          </Rows>
        </State>
        <State name="With a select at its end">
          <Rows>
            <UnfoldingRow open title="Pay out">
              <Select onCard label="Account" options={ACCOUNTS} value="CHF" onChange={idle} />
            </UnfoldingRow>
          </Rows>
        </State>
        {forced(
          <Rows>
            <UnfoldingRow title="Details">
              <p>The content of the row.</p>
            </UnfoldingRow>
          </Rows>,
        )}
        <State name="Loading">
          <Rows>
            <UnfoldingRow open title="Details">
              <LoadingLine>Loading details…</LoadingLine>
            </UnfoldingRow>
          </Rows>
        </State>
        <State name="Error">
          <Rows>
            <UnfoldingRow open title="Details">
              <Notice kind="error" title="The details could not be loaded. Try again." />
            </UnfoldingRow>
          </Rows>
        </State>
        <State name="Folded list">
          <Rows>
            <ListRow title="Bitcoin" end="0.0125" />
            <Reveal id="design-rest" open={expanded}>
              <ListRow title="Ethereum" end="1.5" />
            </Reveal>
            <FoldLine expanded={expanded} controls="design-rest" onToggle={() => setExpanded(!expanded)} />
          </Rows>
        </State>
        {forced(
          <Rows>
            <ListRow title="Bitcoin" end="0.0125" />
            <FoldLine expanded={false} controls="design-rest" onToggle={idle} />
          </Rows>,
        )}
      </Part>
    </>
  );
}

function StaffParts(): JSX.Element {
  const [sort, setSort] = useState({ key: 'id', descending: true });
  const [keys, setKeys] = useState(['1041']);
  const shared = { columns: COLUMNS, rowKey: ({ id }: Ticket) => `${id}`, empty: 'No tickets for this filter.' };
  return (
    <>
      <Part name="filters" title="Filters">
        <State name="Rest">
          <FilterBar onSearch={idle} onReset={idle} set={1} results="1,234 results">
            <TextField label="Subject" defaultValue="Transfer" />
            <Select label="Country" options={COUNTRIES} value="CH" onChange={idle} />
          </FilterBar>
        </State>
        <State name="Loading, with an error">
          <FilterBar loading onSearch={idle} onReset={idle}>
            <TextField label="From" defaultValue="32.12.2026" error="A date, for example 31.12.2026" />
          </FilterBar>
        </State>
      </Part>
      <Part name="tabs" title="Tabs">
        <State name="Rest">
          <TabLine label="Ticket" tabs={tabsOf(['Overview', 'Messages', 'Files', 'History', 'Notes'])} />
        </State>
        {forced(<TabLine label="Ticket" tabs={tabsOf(['Files', 'Overview', 'Messages', 'History', 'Notes'])} />)}
        <State name="Up to four">
          <TabLine label="Ticket" tabs={tabsOf(['Overview', 'Messages', 'Files'])} />
        </State>
        <State name="Longer than the line">
          <TabLine
            label="Customer"
            tabs={tabsOf(['Account and contact', 'Messages', 'Bank accounts', 'Transactions', 'Notes of the staff'])}
          />
        </State>
      </Part>
      <Part name="table" title="Table">
        <State name="Rows that open, sorted and selected">
          <DataTable
            {...shared}
            name="Tickets"
            rows={TICKETS}
            linkOf={({ id }) => `/ticket/${id}`}
            sort={sort}
            onSort={setSort}
            selection={{ keys, nameOf: ({ id }) => `Select ticket ${id}`, onChange: setKeys }}
            actions={({ id }) => <IconButton label={`Delete ticket ${id}`} icon={BIN} onClick={idle} />}
          />
          <Pagination from={1} to={50} total={1234} onNext={idle} />
          <Pagination from={51} to={100} total={1234} onPrevious={idle} onNext={idle} loading="next" />
        </State>
        {forced(
          <DataTable
            {...shared}
            name="Tickets"
            rows={TICKETS.slice(0, 2)}
            linkOf={({ id }) => `/ticket/${id}`}
            actions={({ id }) => <IconButton label={`Delete ticket ${id}`} icon={BIN} onClick={idle} />}
          />,
        )}
        <State name="First load">
          <DataTable {...shared} loading name="Tickets" rows={[]} />
        </State>
        <State name="Empty">
          <DataTable {...shared} name="Tickets" rows={[]} />
        </State>
        <State name="Error, with the old rows">
          <DataTable
            {...shared}
            name="Tickets"
            rows={TICKETS.slice(0, 1)}
            error={
              <Notice
                kind="error"
                title="The tickets could not be loaded. These are from 14:05."
                action={
                  <Button kind="text" onClick={idle}>
                    Try again
                  </Button>
                }
              />
            }
          />
        </State>
      </Part>
    </>
  );
}

function SheetPart(): JSX.Element {
  const [open, setOpen] = useState<'idle' | 'busy'>();
  const close = () => setOpen(undefined);
  return (
    <Part name="sheet" title="Dialog and sheet">
      <State name="Opens over the page">
        <Button kind="secondary" onClick={() => setOpen('idle')}>
          Delete the address
        </Button>
        <Button kind="secondary" onClick={() => setOpen('busy')}>
          Delete the address, while it runs
        </Button>
      </State>
      <Sheet isOpen={Boolean(open)} onClose={close} busy={open === 'busy'} title="Delete the address?">
        <p>Payments to this address are no longer assigned to your account.</p>
        {open === 'idle' && <Notice kind="error" title="The address could not be deleted. Nothing was changed." />}
        <Button kind="danger" loading={open === 'busy'} onClick={close}>
          Delete address
        </Button>
        <Button kind="secondary" disabled={open === 'busy'} onClick={close}>
          Cancel
        </Button>
      </Sheet>
    </Part>
  );
}

const pageOf = (cards: number): JSX.Element => (
  <Page title="Settings" onBack={idle} action={<Button onClick={idle}>Continue to transfer</Button>}>
    {Array.from({ length: cards }, (_, index) => (
      <Card key={index}>A card of the page</Card>
    ))}
  </Page>
);

export function DesignGallery(): JSX.Element {
  const root = useRef<HTMLDivElement>(null);
  return (
    <MemoryRouter>
      <LayoutContextProvider rootRef={root} modalRootRef={root} scrollRef={root}>
        <div ref={root} className="ds-gallery">
          <Part name="page" title="Page frame and header">
            <State name="Customer page">
              <Page
                title="Settings"
                onBack={idle}
                end={<IconButton raised label="Add" icon={ICONS.add} onClick={idle} />}
                action={<Button onClick={idle}>Continue to transfer</Button>}
              >
                <Card>The first card stands 12px below the header.</Card>
                <Section title="Display">
                  <Card>A group under a heading</Card>
                </Section>
                <Section main title="Main section">
                  <Card>A main section</Card>
                </Section>
              </Page>
            </State>
            <State name="Staff page">
              <Page
                wide
                onBack={idle}
                title="Tickets"
                end={
                  <Button small kind="secondary" onClick={idle}>
                    Export
                  </Button>
                }
              />
            </State>
            {forced(<IconButton raised label="Back" icon={ICONS.back} onClick={idle} />)}
            <State name="Shorter than the screen">
              <div className="ds-gallery-phone">{pageOf(1)}</div>
            </State>
            <State name="Shorter, in a form">
              <div className="ds-gallery-phone">
                <form>{pageOf(1)}</form>
              </div>
            </State>
            <State name="Longer than the screen">
              <div className="ds-gallery-phone">{pageOf(5)}</div>
            </State>
          </Part>
          <Part name="card" title="Card">
            <State name="Amount">
              <Card>
                <Amount label="You pay" value="1,000.00" unit="CHF" detail="about 0.0105 BTC" />
              </Card>
            </State>
            <State name="Hero">
              <Card hero>
                <Amount label="Balance" value="12,345.67" unit="CHF" detail="0.1301 BTC" />
              </Card>
            </State>
            <State name="Loading">
              <Card>
                <Skeleton lines={3} />
              </Card>
            </State>
            <State name="Longer than its line">
              <Card hero>
                <Amount label="Balance" value="1,234,567,890.12" unit="CHF" detail="13,010.45 BTC" />
              </Card>
            </State>
          </Part>
          <Part name="buttons" title="Buttons">
            <State name="Rest">
              {KINDS.map((kind) => (
                <Button key={kind} kind={kind}>{`The ${kind} button`}</Button>
              ))}
              <Button small icon={ICONS.add}>
                Small
              </Button>
              <Button small kind="secondary">
                Small
              </Button>
              <Button kind="text">OK</Button>
              <IconButton label="Delete" icon={BIN} />
              <CopyButton name="Copy IBAN" text={IBAN} />
            </State>
            {forced(
              <>
                {KINDS.map((kind) => (
                  <Button key={kind} kind={kind}>{`The ${kind} button`}</Button>
                ))}
                <IconButton label="Delete" icon={BIN} />
              </>,
            )}
            <State name="Disabled">
              {KINDS.map((kind) => (
                <Button key={kind} disabled kind={kind}>{`The ${kind} button`}</Button>
              ))}
              <IconButton disabled label="Delete" icon={BIN} />
            </State>
            <State name="Loading">
              {KINDS.map((kind) => (
                <Button key={kind} loading kind={kind}>{`The ${kind} button`}</Button>
              ))}
              <Button small loading>
                Small
              </Button>
              <IconButton loading label="Delete" icon={BIN} />
            </State>
          </Part>
          <Fields />
          <Choices />
          <RowParts />
          <Part name="notices" title="Notice and badge">
            <State name="One line">
              <Notice title="The transfer takes one to two working days." />
              <Notice kind="warning" title="Your identity is not verified yet." />
              <Notice kind="error" title="The payment could not be prepared. Nothing was sent." />
              <Notice kind="success" title="Your message was sent." />
            </State>
            <State name="With more text">
              <Notice
                kind="warning"
                title="Verify your identity"
                action={
                  <Button kind="text" onClick={idle}>
                    Start
                  </Button>
                }
              >
                Above this amount we need to know who you are.
              </Notice>
              <Card>
                <Notice onCard title="Use exactly this reference." />
              </Card>
            </State>
            <State name="Badges">
              <Card>
                <Badge>Draft</Badge> <Badge tone="warning">Waiting</Badge> <Badge tone="danger">Failed</Badge>{' '}
                <Badge tone="success">Done</Badge>
              </Card>
              <p>
                <Badge onGround>Draft</Badge>
              </p>
            </State>
          </Part>
          <Part name="loading" title="Loading and empty state">
            <State name="Whole page">
              <PageLoading>Loading the payment…</PageLoading>
            </State>
            <State name="A part">
              <Card>
                <LoadingLine />
              </Card>
            </State>
            <State name="Empty">
              <EmptyState
                action={
                  <Button kind="secondary" onClick={idle}>
                    Write to us
                  </Button>
                }
              >
                No tickets yet. As soon as you write to us, you will find the conversation here.
              </EmptyState>
            </State>
          </Part>
          <StaffParts />
          <SheetPart />
        </div>
      </LayoutContextProvider>
    </MemoryRouter>
  );
}
