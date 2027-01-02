// The shared components of DESIGN.md (src/components/design): what each renders in every state, its names and roles, and
// what the keyboard does.
const mockCopy = jest.fn();
jest.mock('copy-to-clipboard', () => (text: string) => mockCopy(text));
// undefined: a render without the settings context.
let mockSettings: { translate: jest.Mock } | undefined;
jest.mock('../contexts/settings.context', () => ({ useSettingsContext: () => mockSettings }));

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { createRef, useState, type JSX, type ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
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
  Icon,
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
  type Column,
} from '../components/design';
import { Modal } from '../components/modal';
import { LayoutContextProvider } from '../contexts/layout.context';

const pathOf = (element: Element) => element.querySelector('path')?.getAttribute('d');
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const key = (element: Element, name: string, more = {}) => fireEvent.keyDown(element, { key: name, ...more });

function Address(): JSX.Element {
  return <output data-testid="address">{useLocation().pathname}</output>;
}
const inRouter = (content: ReactNode) => (
  <MemoryRouter initialEntries={['/start']}>
    {content}
    <Address />
  </MemoryRouter>
);
const address = () => screen.getByTestId('address').textContent;

beforeEach(() => {
  mockSettings = undefined;
  mockCopy.mockReset();
});

describe('the texts of the components', () => {
  it('go through the catalogs, and stay English without the settings context', () => {
    mockSettings = { translate: jest.fn((_namespace, text) => `[${text}]`) };
    const { unmount } = render(<Pagination from={1} to={50} total={1234} />);
    expect(screen.getByText('[{{from}}–{{to}} of {{total}}]')).toBeInTheDocument();
    expect(mockSettings.translate).toHaveBeenCalledWith('components/design', '{{from}}–{{to}} of {{total}}', {
      from: '1',
      to: '50',
      total: '1,234',
    });
    expect(mockSettings.translate).toHaveBeenCalledWith('components/design', 'Next', {});
    unmount();
    mockSettings = undefined;
    render(<Pagination from={1} to={50} total={1234} />);
    expect(screen.getByText('1–50 of 1,234')).toBeInTheDocument();
  });
});

describe('icon', () => {
  it('is hidden from screen readers and takes the attributes of its svg', () => {
    const { container, rerender } = render(<Icon path={ICONS.add} />);
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(container.querySelector('svg')).toHaveClass('ds-icon');
    rerender(<Icon path={ICONS.add} className="other" strokeLinecap={undefined} />);
    expect(container.querySelector('svg')).toHaveAttribute('class', 'other');
    expect(container.querySelector('svg')).not.toHaveAttribute('stroke-linecap');
  });
});

describe('page frame', () => {
  it('has one h1, a way back, an action in the header and the main action last', () => {
    const back = jest.fn();
    const { container } = render(
      <Page title="Settings" onBack={back} end={<Badge>New</Badge>} action={<Button>Save</Button>}>
        <Section title="Display">content</Section>
        <Section main title="Main">
          content
        </Section>
      </Page>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    press('Back');
    expect(back).toHaveBeenCalledTimes(1);
    expect(screen.getByText('New').parentElement).toHaveClass('ds-page-end');
    expect(container.firstElementChild?.lastElementChild).toContainElement(
      screen.getByRole('button', { name: 'Save' }),
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Display' })).not.toHaveClass('ds-section-title-main');
    expect(screen.getByRole('heading', { level: 2, name: 'Main' })).toHaveClass('ds-section-title-main');
  });

  it('is wide for staff, and has no way back where none is given', () => {
    const { container } = render(<Page wide title="Tickets" />);
    expect(container.firstElementChild).toHaveClass('ds-page-wide');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('card', () => {
  it('shows an amount with its unit, a hero, rows and an empty list', () => {
    const { container } = render(
      <>
        <Card>
          <Amount label="You pay" value="10" unit="CHF" detail="about 1" />
        </Card>
        <Card hero>
          <Amount label="Balance" value="20" unit="EUR" />
        </Card>
        <Rows label="Assets">
          <p>one</p>
          {false}
          <p>two</p>
        </Rows>
        <EmptyState action={<Button>Start</Button>}>Nothing yet</EmptyState>
      </>,
    );
    expect(screen.getByText('about 1')).toHaveClass('ds-amount-detail');
    expect(container.querySelectorAll('.ds-amount-detail')).toHaveLength(1);
    expect(container.querySelectorAll('.ds-card-hero')).toHaveLength(1);
    expect(within(screen.getByRole('list', { name: 'Assets' })).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText('Nothing yet').parentElement).toContainElement(screen.getByRole('button'));
  });

  describe('an amount', () => {
    const observer = globalThis.ResizeObserver;
    const fonts = (value: unknown) => Object.defineProperty(document, 'fonts', { configurable: true, value });
    // In this page an element has no size: a letter is 10 wide here, and a line as wide as the test says.
    let line = 100;
    beforeEach(() => {
      line = 100;
      const wide = (width: (element: Element) => number) => ({
        configurable: true,
        get(this: Element) {
          return width(this);
        },
      });
      Object.defineProperty(
        HTMLElement.prototype,
        'scrollWidth',
        wide(({ textContent }) => 10 * `${textContent}`.length),
      );
      Object.defineProperty(
        HTMLElement.prototype,
        'clientWidth',
        wide(() => line),
      );
    });
    afterEach(() => {
      Reflect.deleteProperty(HTMLElement.prototype, 'scrollWidth');
      Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
      Reflect.deleteProperty(document, 'fonts');
      globalThis.ResizeObserver = observer;
    });

    it('steps down to the size of a title while it is longer than its line', () => {
      const amount = (value: string) => <Amount label="Balance" value={value} unit="CHF" />;
      const { rerender } = render(amount('1,234,567,890.12'));
      expect(screen.getByText('1,234,567,890.12')).toHaveClass('ds-amount', 'ds-amount-small');
      rerender(amount('12.50'));
      expect(screen.getByText('12.50')).toHaveAttribute('class', 'ds-amount');
      rerender(amount('12,345,678.90'));
      expect(screen.getByText('12,345,678.90')).toHaveClass('ds-amount-small');
    });

    it('is measured again with a new width of its line and with the fonts, until it leaves', () => {
      const disconnect = jest.fn();
      const observe = jest.fn();
      const measures: (() => void)[] = [];
      globalThis.ResizeObserver = jest.fn((measure: () => void) => {
        measures.push(measure);
        return { observe, disconnect };
      }) as never;
      const faces = new EventTarget();
      fonts(faces);
      const { unmount } = render(<Amount label="Balance" value="12,345.67" unit="CHF" />);
      const amount = screen.getByText('12,345.67');
      // Not the line, whose height the size of the amount changes: a browser reports that as an uncaught error.
      expect(observe.mock.calls).toEqual([[screen.getByText('Balance')]]);
      expect(amount).not.toHaveClass('ds-amount-small');
      line = 50;
      measures[0]();
      expect(amount).toHaveClass('ds-amount-small');
      line = 100;
      faces.dispatchEvent(new Event('loadingdone'));
      expect(amount).not.toHaveClass('ds-amount-small');
      unmount();
      expect(disconnect).toHaveBeenCalledTimes(1);
      line = 50;
      faces.dispatchEvent(new Event('loadingdone'));
      expect(amount).not.toHaveClass('ds-amount-small');
    });
  });
});

describe('buttons', () => {
  it.each(['primary', 'secondary', 'danger', 'text'] as const)('renders a %s button that acts', (kind) => {
    const act = jest.fn();
    render(
      <Button kind={kind} onClick={act}>
        Go on
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Go on' });
    expect(button).toHaveClass('ds-button', `ds-button-${kind}`);
    expect(button).toHaveAttribute('type', 'button');
    expect(button).not.toHaveAttribute('aria-busy');
    fireEvent.click(button);
    expect(act).toHaveBeenCalledTimes(1);
  });

  it('keeps its label and ignores presses while it loads, and sends no form', () => {
    const act = jest.fn();
    const submit = jest.fn((event) => event.preventDefault());
    const { container, rerender } = render(
      <form onSubmit={submit}>
        <Button small loading type="submit" onClick={act}>
          Save
        </Button>
      </form>,
    );
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).toHaveClass('ds-button-small');
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toBeEnabled();
    expect(container.querySelector('.ds-spinner')).toBeInTheDocument();
    fireEvent.click(button);
    expect(act).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    rerender(
      <form onSubmit={submit}>
        <Button small icon={ICONS.add} type="submit">
          Save
        </Button>
      </form>,
    );
    expect(pathOf(button)).toBe(ICONS.add);
    fireEvent.click(button);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('makes room for the spinner of a small button without an icon to replace', () => {
    render(
      <>
        <Button small loading>
          Search
        </Button>
        <Button small loading icon={ICONS.add}>
          Add
        </Button>
        <Button small loading kind="text">
          Reset
        </Button>
        <Button loading>Save</Button>
        <Button small>Close</Button>
      </>,
    );
    const withRoom = screen.getAllByRole('button').filter((button) => button.classList.contains('ds-button-room'));
    expect(withRoom).toEqual([screen.getByRole('button', { name: 'Search' })]);
  });

  it('does nothing while it is disabled', () => {
    const act = jest.fn();
    render(
      <Button disabled onClick={act}>
        Save
      </Button>,
    );
    press('Save');
    expect(act).not.toHaveBeenCalled();
    expect(screen.getByRole('button')).toBeDisabled();
  });

  it('names an icon button, on the ground or not, and hands out its element', () => {
    const act = jest.fn();
    const ref = createRef<HTMLButtonElement>();
    const { rerender } = render(<IconButton ref={ref} label="Delete" icon={ICONS.add} onClick={act} />);
    expect(ref.current).toBe(screen.getByRole('button', { name: 'Delete' }));
    expect(ref.current).not.toHaveClass('ds-icon-button-raised');
    press('Delete');
    rerender(<IconButton raised loading label="Delete" icon={ICONS.add} onClick={act} />);
    expect(ref.current ?? screen.getByRole('button')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button')).toHaveClass('ds-icon-button-raised');
    press('Delete');
    expect(act).toHaveBeenCalledTimes(1);
  });
});

describe('copy button', () => {
  const clipboard = (value: unknown) => Object.defineProperty(navigator, 'clipboard', { configurable: true, value });
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    jest.useRealTimers();
    clipboard(undefined);
  });
  const copyIban = async () => {
    await act(async () => {
      press('Copy IBAN');
    });
  };

  it('says "Copied" for two seconds, with a check as its icon', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    clipboard({ writeText });
    render(<CopyButton name="Copy IBAN" text="CH93" />);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    await copyIban();
    expect(writeText).toHaveBeenCalledWith('CH93');
    expect(screen.getByRole('status')).toHaveTextContent('Copied');
    expect(pathOf(screen.getByRole('button'))).toBe(ICONS.check);
    act(() => jest.advanceTimersByTime(2_000));
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    expect(pathOf(screen.getByRole('button'))).toBe(ICONS.copy);
  });

  it('takes the older way without a clipboard, and says when that fails too', async () => {
    mockCopy.mockReturnValueOnce(true).mockReturnValueOnce(false);
    render(<CopyButton name="Copy IBAN" text="CH93" />);
    await copyIban();
    expect(screen.getByRole('status')).toHaveTextContent('Copied');
    await copyIban();
    expect(screen.getByRole('status')).toHaveTextContent('Not copied');
    expect(screen.getByRole('status')).toHaveClass('ds-copy-failed');
    expect(pathOf(screen.getByRole('button'))).toBe(ICONS.copy);
  });
});

describe('text field', () => {
  it('links its label, its hint and its error, and hands out its element', () => {
    const ref = createRef<HTMLInputElement>();
    const { rerender } = render(<TextField ref={ref} label="Name" optional hint="As on your ID" />);
    const input = screen.getByRole('textbox', { name: 'Name (optional)' });
    expect(ref.current).toBe(input);
    expect(input).toHaveAttribute('type', 'text');
    expect(input).toHaveAccessibleDescription('As on your ID');
    expect(input).not.toHaveAttribute('aria-invalid');
    rerender(<TextField ref={ref} label="Name" hint="As on your ID" error="Fill in your name" />);
    expect(screen.getByRole('textbox', { name: 'Name' })).toBe(input);
    expect(input).toBeInvalid();
    expect(input).toHaveAccessibleDescription('Fill in your name');
    expect(screen.getByText('Fill in your name')).toHaveClass('ds-field-error');
    rerender(<TextField ref={ref} label="Name" />);
    expect(input).not.toHaveAttribute('aria-describedby');
  });

  it('shows that it loads, stands on a card, and can be the amount of a card', () => {
    const { container, rerender } = render(<TextField id="iban" label="IBAN" loading onCard type="search" disabled />);
    expect(screen.getByRole('searchbox', { name: 'IBAN' })).toHaveAttribute('id', 'iban');
    expect(screen.getByRole('searchbox')).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Loading …');
    expect(container.firstElementChild).toHaveClass('ds-field-on-card');
    rerender(<TextField id="iban" amount label="You pay" />);
    expect(container.firstElementChild).toHaveClass('ds-field-amount');
  });

  it('follows the same rules with several lines', () => {
    const { rerender } = render(<TextArea label="Message" hint="At most 4,000 characters" />);
    const area = screen.getByRole('textbox', { name: 'Message' });
    expect(area).toHaveAttribute('rows', '3');
    expect(area).toHaveAccessibleDescription('At most 4,000 characters');
    expect(area).toBeValid();
    rerender(<TextArea id="message" label="Message" error="Write something" />);
    expect(screen.getByRole('textbox')).toBeInvalid();
    expect(screen.getByRole('textbox')).toHaveAttribute('id', 'message');
  });
});

describe('select', () => {
  const OPTIONS = [
    { value: 'CH', label: 'Switzerland' },
    { value: 'DE', label: 'Germany', detail: 'European Union' },
    { value: 'FR', label: 'France', detail: 'European Union' },
  ];
  const field = () => screen.getByRole('combobox', { name: 'Country' });
  const list = () => screen.getByRole('listbox', { name: 'Country' });
  const active = () => document.getElementById(document.activeElement?.getAttribute('aria-activedescendant') ?? '');

  it('opens at the chosen option, moves with the keys and chooses with Enter', () => {
    const change = jest.fn();
    render(<Select label="Country" options={OPTIONS} value="DE" onChange={change} />);
    expect(field()).toHaveTextContent('Germany');
    expect(field()).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(field());
    expect(field()).toHaveAttribute('aria-expanded', 'true');
    expect(list()).toHaveFocus();
    expect(active()).toHaveTextContent('Germany');
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent('Germany');
    key(list(), 'ArrowDown');
    expect(active()).toHaveTextContent('France');
    key(list(), 'ArrowDown');
    expect(active()).toHaveTextContent('France');
    key(list(), 'Home');
    key(list(), 'ArrowUp');
    expect(active()).toHaveTextContent('Switzerland');
    key(list(), 'End');
    key(list(), 'x');
    expect(active()).toHaveTextContent('France');
    key(list(), 'Enter');
    expect(change).toHaveBeenCalledWith('FR');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(field()).toHaveFocus();
  });

  it('opens with an arrow, chooses with the space key or a press, and keeps the active option in sight', () => {
    const scroll = jest.fn();
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scroll });
    try {
      const change = jest.fn();
      render(<Select label="Country" options={OPTIONS} onChange={change} placeholder="Choose" />);
      expect(field()).toHaveTextContent('Choose');
      key(field(), 'Tab');
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      key(field(), 'ArrowDown');
      expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
      key(list(), ' ');
      expect(change).toHaveBeenLastCalledWith('CH');
      key(field(), 'ArrowUp');
      fireEvent.click(screen.getByRole('option', { name: /France/ }));
      expect(change).toHaveBeenLastCalledWith('FR');
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it('closes with Escape without closing the dialog around it, with a second press and when the focus leaves', () => {
    const outside = jest.fn();
    document.addEventListener('keydown', outside);
    try {
      render(
        <>
          <Select label="Country" options={OPTIONS} onChange={jest.fn()} />
          <button>Elsewhere</button>
        </>,
      );
      expect(fireEvent.mouseDown(field())).toBe(true);
      fireEvent.click(field());
      key(list(), 'Escape');
      expect(outside).not.toHaveBeenCalled();
      expect(field()).toHaveFocus();
      fireEvent.click(field());
      // The focus stays in the list, so the same press does not open it again.
      expect(fireEvent.mouseDown(field())).toBe(false);
      key(field(), 'ArrowDown');
      fireEvent.click(field());
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      fireEvent.click(field());
      fireEvent.blur(list(), { relatedTarget: field() });
      expect(list()).toBeInTheDocument();
      fireEvent.blur(list(), { relatedTarget: screen.getByRole('button', { name: 'Elsewhere' }) });
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    } finally {
      document.removeEventListener('keydown', outside);
    }
  });

  it('closes alone with Escape from everywhere in it: its field, its list and its last entry', () => {
    const outside = jest.fn();
    document.addEventListener('keydown', outside);
    try {
      render(
        <Select
          label="Country"
          options={OPTIONS}
          onChange={jest.fn()}
          action={{ label: 'Add country', onPress: jest.fn() }}
        />,
      );
      for (const from of [field, list, () => screen.getByRole('button', { name: 'Add country' })]) {
        fireEvent.click(field());
        from().focus();
        expect(list()).toBeInTheDocument();
        key(from(), 'Escape');
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
        expect(field()).toHaveFocus();
      }
      expect(outside).not.toHaveBeenCalled();
      // Closed, the key belongs to the dialog around it.
      key(field(), 'Escape');
      expect(outside).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener('keydown', outside);
    }
  });

  it('searches a long list, and says when nothing fits', () => {
    const change = jest.fn();
    const add = jest.fn();
    render(
      <Select
        search
        label="Country"
        options={OPTIONS}
        value="FR"
        onChange={change}
        action={{ label: 'Add country', onPress: add }}
      />,
    );
    fireEvent.click(field());
    const search = screen.getByRole('combobox', { name: 'Search' });
    expect(search).toHaveFocus();
    expect(list()).toHaveAttribute('tabindex', '-1');
    fireEvent.change(search, { target: { value: ' european ' } });
    expect(screen.getAllByRole('option')).toHaveLength(2);
    expect(active()).toHaveTextContent('Germany');
    // A space belongs to the search.
    key(search, ' ');
    expect(change).not.toHaveBeenCalled();
    fireEvent.change(search, { target: { value: 'xyz' } });
    expect(screen.getByRole('status')).toHaveTextContent('No results');
    expect(search).not.toHaveAttribute('aria-activedescendant');
    key(search, 'ArrowDown');
    key(search, 'Enter');
    expect(change).not.toHaveBeenCalled();
    press('Add country');
    expect(add).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('acts with its last entry also where a pressed button takes no focus, as in Safari', () => {
    const add = jest.fn();
    render(
      <Select
        label="Country"
        hint="Where you live"
        options={OPTIONS}
        onChange={jest.fn()}
        action={{ label: 'Add country', onPress: add }}
      />,
    );
    fireEvent.click(field());
    // The menu hangs on the box of the field, not below its hint.
    expect(list().closest('.ds-menu')?.parentElement).toHaveClass('ds-field-box');
    const action = screen.getByRole('button', { name: 'Add country' });
    // What Safari does with a press that is not held back: the list loses the focus to nothing.
    if (fireEvent.mouseDown(action)) fireEvent.blur(list());
    fireEvent.click(action);
    expect(add).toHaveBeenCalledTimes(1);
  });

  it('stays open for several choices, each with a check box', () => {
    function Several(): JSX.Element {
      const [value, setValue] = useState(['CH']);
      return <Select multiple label="Country" options={OPTIONS} value={value} onChange={setValue} />;
    }
    const { container } = render(<Several />);
    fireEvent.click(field());
    expect(list()).toHaveAttribute('aria-multiselectable', 'true');
    fireEvent.click(screen.getByRole('option', { name: /Germany/ }));
    expect(field()).toHaveTextContent('Switzerland, Germany');
    expect(container.querySelectorAll("[data-checked='true']")).toHaveLength(2);
    fireEvent.click(screen.getByRole('option', { name: 'Switzerland' }));
    expect(field()).toHaveTextContent(/^Germany$/);
  });

  it('is invalid with an error, off while disabled and shows a spinner while it loads', () => {
    const { container, rerender } = render(
      <Select label="Country" options={OPTIONS} onChange={jest.fn()} error="Choose a country" />,
    );
    expect(field()).toBeInvalid();
    expect(field()).toHaveAccessibleDescription('Choose a country');
    expect(field()).toHaveTextContent('Select');
    rerender(<Select disabled loading label="Country" options={[]} onChange={jest.fn()} />);
    expect(field()).toBeDisabled();
    expect(container.querySelector('.ds-turn')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Loading …');
  });
});

describe('segmented choice', () => {
  const OPTIONS = ['Day', 'Week', 'Month'].map((label) => ({ value: label, label }));

  it('is a radio group whose thumb stands at the chosen part', () => {
    const change = jest.fn();
    const { rerender } = render(<SegmentedChoice label="Period" options={OPTIONS} value="Week" onChange={change} />);
    const group = screen.getByRole('radiogroup', { name: 'Period' });
    expect(group).toHaveStyle({ '--ds-segments': '3', '--ds-segment': '1' });
    expect(screen.getByRole('radio', { name: 'Week' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: 'Month' }));
    expect(change).toHaveBeenCalledWith('Month');
    rerender(<SegmentedChoice disabled label="Period" options={OPTIONS} value="Week" onChange={change} />);
    expect(group).toHaveAttribute('aria-disabled', 'true');
    for (const radio of screen.getAllByRole('radio')) expect(radio).toBeDisabled();
  });

  it('is a tab list with its panel where it switches views', () => {
    function Views(): JSX.Element {
      const [value, setValue] = useState('Day');
      const options = OPTIONS.map((option) => ({ ...option, content: `The ${option.label}` }));
      return <SegmentedTabs label="View" options={options} value={value} onChange={setValue} />;
    }
    render(<Views />);
    const tab = (name: string) => screen.getByRole('tab', { name });
    expect(tab('Day')).toHaveAttribute('aria-selected', 'true');
    expect(tab('Week')).toHaveAttribute('tabindex', '-1');
    expect(screen.getByRole('tabpanel', { name: 'Day' })).toHaveTextContent('The Day');
    key(tab('Day'), 'ArrowRight');
    expect(tab('Week')).toHaveFocus();
    key(tab('Week'), 'ArrowLeft');
    key(tab('Day'), 'ArrowLeft');
    expect(tab('Month')).toHaveFocus();
    key(tab('Month'), 'Enter');
    expect(screen.getByRole('tabpanel', { name: 'Month' })).toHaveTextContent('The Month');
    fireEvent.click(tab('Week'));
    expect(screen.getByRole('tabpanel', { name: 'Week' })).toHaveTextContent('The Week');
  });

  it('shows no panel while the value is none of the options, and the keyboard still reaches the tabs', () => {
    const change = jest.fn();
    const options = OPTIONS.map((option) => ({ ...option, content: `The ${option.label}` }));
    render(<SegmentedTabs label="View" options={options} value="Year" onChange={change} />);
    expect(screen.getByRole('tabpanel')).toBeEmptyDOMElement();
    expect(screen.getByRole('tabpanel')).not.toHaveAttribute('aria-labelledby');
    expect(screen.queryByRole('tab', { selected: true })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Day' })).toHaveAttribute('tabindex', '0');
    key(screen.getByRole('tab', { name: 'Day' }), 'ArrowRight');
    expect(change).toHaveBeenCalledWith('Week');
  });
});

describe('switch and check box', () => {
  it('turns a setting with the whole row, and is locked while the value is on its way', () => {
    const change = jest.fn();
    const row = (more = {}) => <SwitchRow title="Newsletter" checked={false} onChange={change} {...more} />;
    const { rerender } = render(row());
    const control = screen.getByRole('switch', { name: 'Newsletter' });
    expect(control).not.toHaveAttribute('aria-describedby');
    fireEvent.click(screen.getByText('Newsletter'));
    expect(change).toHaveBeenCalledWith(true);
    change.mockClear();
    rerender(row({ loading: true, checked: true, detail: 'Once a month' }));
    expect(control).toBeChecked();
    expect(control).toHaveAttribute('aria-busy', 'true');
    expect(control).toHaveAccessibleDescription('Once a month');
    fireEvent.click(control);
    expect(change).not.toHaveBeenCalled();
    rerender(row({ disabled: true }));
    expect(control).toBeDisabled();
  });

  it('has a check box whose label is part of its area and whose error is read with it', () => {
    const change = jest.fn();
    const { rerender } = render(<CheckBox label="I agree" onChange={change} />);
    const box = screen.getByRole('checkbox', { name: 'I agree' });
    fireEvent.click(screen.getByText('I agree'));
    expect(change).toHaveBeenCalledTimes(1);
    expect(box).toBeValid();
    rerender(<CheckBox label="I agree" error="Confirm it first" />);
    expect(box).toBeInvalid();
    expect(box).toHaveAccessibleDescription('Confirm it first');
  });
});

describe('list row', () => {
  it('is text without a target, and one button or link with one', () => {
    const open = jest.fn();
    const { container } = render(
      inRouter(
        <>
          <ListRow title="Only text" end="English" />
          <ListRow icon={ICONS.add} title="Acts" detail="A second line" onPress={open} />
          <ListRow title="Opens a page" to="/next" />
          <ListRow title="Opens a site" href="https://example.com/" />
        </>,
      ),
    );
    expect(container.querySelector('div.ds-row')).toHaveTextContent('Only textEnglish');
    press('Acts A second line');
    expect(open).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('link', { name: 'Opens a site' })).toHaveAttribute('rel', 'noopener noreferrer');
    fireEvent.click(screen.getByRole('link', { name: 'Opens a page' }));
    expect(address()).toBe('/next');
  });

  it('shows the chosen one with a check, and a disabled one without a chevron', () => {
    render(
      inRouter(
        <>
          <ListRow selected title="Chosen" onPress={jest.fn()} />
          <ListRow disabled title="Off" to="/next" />
          <ListRow disabled title="Also off" href="https://example.com/" />
        </>,
      ),
    );
    const chosen = screen.getByRole('button', { name: 'Chosen' });
    expect(chosen).toHaveAttribute('aria-current', 'true');
    expect(pathOf(chosen)).toBe(ICONS.check);
    for (const name of ['Off', 'Also off']) {
      expect(screen.getByRole('button', { name })).toBeDisabled();
      expect(screen.getByRole('button', { name }).querySelector('svg')).toBeNull();
    }
  });

  it('shows a value with its copy button, and an entry with its state', () => {
    const { container } = render(
      <>
        <ValueRow name="Recipient" value="DFX AG" />
        <ValueRow code highlighted name="IBAN" value="CH93 0076" copy={{ name: 'Copy IBAN', text: 'CH930076' }} />
        <EntryRow title="Bought" details="today" state="Failed" tone="danger" amount="10 CHF" />
        <EntryRow title="Sold" state="Draft" amount="20 CHF" />
      </>,
    );
    expect(screen.getByText('DFX AG')).not.toHaveClass('ds-value-code');
    expect(screen.getByText('CH93 0076')).toHaveClass('ds-value-code');
    expect(screen.getAllByRole('button')).toEqual([screen.getByRole('button', { name: 'Copy IBAN' })]);
    expect(container.querySelectorAll('.ds-row-highlighted')).toHaveLength(1);
    expect(screen.getByText('Failed')).toHaveClass('ds-tone-danger');
    expect(screen.getByText('Draft')).toHaveClass('ds-tone-neutral');
    expect(screen.getByText('10 CHF')).toHaveClass('ds-row-amount');
  });
});

describe('overflow menu', () => {
  const remove = jest.fn();
  const ACTIONS = [
    { label: 'Open', icon: ICONS.next, onPress: jest.fn() },
    { label: 'Delete', icon: ICONS.failed, onPress: remove, danger: true },
  ];
  const button = () => screen.getByRole('button', { name: 'Actions for CH93' });
  const item = (name: string) => screen.getByRole('menuitem', { name });

  it('opens with the focus on its first action, moves with the keys and returns the focus', () => {
    const outside = jest.fn();
    document.addEventListener('keydown', outside);
    try {
      render(<OverflowMenu label="Actions for CH93" actions={ACTIONS} />);
      expect(button()).toHaveAttribute('aria-haspopup', 'menu');
      expect(button()).toHaveAttribute('aria-expanded', 'false');
      expect(fireEvent.mouseDown(button())).toBe(true);
      fireEvent.click(button());
      expect(button()).toHaveAttribute('aria-expanded', 'true');
      expect(item('Open')).toHaveFocus();
      key(item('Open'), 'ArrowDown');
      expect(item('Delete')).toHaveFocus();
      expect(item('Delete')).toHaveClass('ds-option-danger');
      outside.mockClear();
      key(item('Delete'), 'x');
      key(item('Delete'), 'Escape');
      expect(outside).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      expect(button()).toHaveFocus();
      // Also from its button, where Shift and Tab lead.
      fireEvent.click(button());
      button().focus();
      key(button(), 'Escape');
      expect(outside).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    } finally {
      document.removeEventListener('keydown', outside);
    }
  });

  it('acts and closes, closes with a second press and when the focus leaves', () => {
    render(<OverflowMenu label="Actions for CH93" actions={ACTIONS} />);
    fireEvent.click(button());
    fireEvent.click(item('Delete'));
    expect(remove).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    fireEvent.click(button());
    expect(fireEvent.mouseDown(button())).toBe(false);
    fireEvent.click(button());
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    fireEvent.click(button());
    fireEvent.blur(item('Open'), { relatedTarget: item('Delete') });
    expect(screen.getByRole('menu')).toBeInTheDocument();
    fireEvent.blur(item('Open'));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('acts also where a pressed button takes no focus, as in Safari', () => {
    const open = jest.fn();
    render(<OverflowMenu label="Actions for CH93" actions={[{ label: 'Open', icon: ICONS.next, onPress: open }]} />);
    fireEvent.click(button());
    const action = item('Open');
    // What Safari does with a press that is not held back: the menu loses the focus to nothing.
    if (fireEvent.mouseDown(action)) fireEvent.blur(action);
    fireEvent.click(action);
    expect(open).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('shows a spinner in place of the button while an action runs', () => {
    render(<OverflowMenu loading label="Actions for CH93" actions={ACTIONS} />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Loading …');
  });
});

describe('unfolding row', () => {
  it('opens and closes, and keeps its content in the page once it was open', () => {
    render(
      <UnfoldingRow title="Details" detail="Fees">
        <p>The content</p>
      </UnfoldingRow>,
    );
    const row = screen.getByRole('button', { name: 'Details Fees' });
    expect(row).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('The content')).not.toBeInTheDocument();
    fireEvent.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('The content')).toBeVisible();
    expect(document.getElementById(row.getAttribute('aria-controls') as string)).toContainElement(
      screen.getByText('The content'),
    );
    fireEvent.click(row);
    expect(screen.getByText('The content')).not.toBeVisible();
  });

  it('is open where something holds it, and closed while disabled', () => {
    render(
      <>
        <UnfoldingRow open title="Held">
          Seen
        </UnfoldingRow>
        <UnfoldingRow disabled title="Off">
          Hidden
        </UnfoldingRow>
      </>,
    );
    expect(screen.getByText('Seen')).toBeVisible();
    expect(pathOf(screen.getByRole('button', { name: 'Held' }))).toBe(ICONS.down);
    expect(screen.getByRole('button', { name: 'Off' }).querySelector('svg')).toBeNull();
    press('Off');
    expect(screen.queryByText('Hidden')).not.toBeInTheDocument();
  });

  it('has a panel of its own, and a line that folds a list', () => {
    const toggle = jest.fn();
    const { rerender } = render(
      <>
        <Reveal id="rest" open={false} className="own">
          The rest
        </Reveal>
        <FoldLine expanded={false} controls="rest" onToggle={toggle} />
      </>,
    );
    expect(screen.getByText('The rest')).not.toBeVisible();
    expect(screen.getByText('The rest')).toHaveClass('own');
    press('Show all');
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button')).toHaveAttribute('aria-controls', 'rest');
    rerender(<FoldLine expanded controls="rest" onToggle={toggle} />);
    expect(screen.getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button')).toHaveClass('ds-fold-line');
  });
});

describe('notice and badge', () => {
  it('announces an error at once and a success politely', () => {
    render(
      <>
        <Notice title="Know this" />
        <Notice kind="warning" title="Take care" onCard />
        <Notice kind="error" title="It failed" action={<Button kind="text">Try again</Button>}>
          Nothing was sent.
        </Notice>
        <Notice kind="success" title="Done" />
      </>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('It failedNothing was sent.Try again');
    expect(screen.getByRole('status')).toHaveTextContent('Done');
    expect(screen.getByText('It failed')).toHaveClass('ds-notice-heading');
    expect(screen.getByText('Know this')).not.toHaveClass('ds-notice-heading');
    expect(screen.getByText('Take care').closest('.ds-notice')).toHaveClass('ds-notice-warning', 'ds-notice-on-card');
  });

  it('has a badge with words', () => {
    render(
      <>
        <Badge>Draft</Badge>
        <Badge tone="success">Done</Badge>
        <Badge onGround>Paused</Badge>
      </>,
    );
    expect(screen.getByText('Draft')).toHaveClass('ds-badge-neutral');
    expect(screen.getByText('Draft')).not.toHaveClass('ds-badge-on-ground');
    expect(screen.getByText('Done')).toHaveClass('ds-badge-success');
    expect(screen.getByText('Paused')).toHaveClass('ds-badge-neutral', 'ds-badge-on-ground');
  });
});

describe('loading', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('says what loads, and after ten seconds that it takes longer', () => {
    const { container, unmount } = render(
      <>
        <LoadingLine />
        <PageLoading>Loading the payment…</PageLoading>
        <Skeleton lines={3} />
      </>,
    );
    const texts = () => screen.getAllByRole('status').map((status) => status.textContent);
    expect(texts()).toEqual(['Loading …', 'Loading the payment…', 'Loading …']);
    expect(container.querySelectorAll('.ds-skeleton-line')).toHaveLength(3);
    act(() => jest.advanceTimersByTime(10_000));
    expect(texts()[1]).toBe('Loading the payment… This is taking longer than usual.');
    unmount();
  });
});

describe('sheet', () => {
  const close = jest.fn();
  beforeEach(() => close.mockReset());

  function Around({
    children,
    busy,
    withoutOpener,
  }: {
    children: ReactNode;
    busy?: boolean;
    withoutOpener?: boolean;
  }): JSX.Element {
    const [root] = useState(() => ({ current: document.body as HTMLDivElement }));
    const [open, setOpen] = useState(false);
    return (
      <LayoutContextProvider rootRef={root} modalRootRef={root} scrollRef={root}>
        {!withoutOpener && <button onClick={() => setOpen(true)}>Open</button>}
        <Sheet
          isOpen={open}
          busy={busy}
          title="Delete it?"
          onClose={() => {
            close();
            setOpen(false);
          }}
        >
          {children}
        </Sheet>
      </LayoutContextProvider>
    );
  }
  const open = () => {
    const opener = screen.getByRole('button', { name: 'Open' });
    opener.focus();
    fireEvent.click(opener);
    return opener;
  };

  it('starts on its close button, keeps the focus inside and returns it', () => {
    render(
      <Around>
        <button tabIndex={-1}>Not in the order</button>
        <button>Delete</button>
      </Around>,
    );
    const opener = open();
    const dialog = screen.getByRole('dialog', { name: 'Delete it?' });
    const first = within(dialog).getByRole('button', { name: 'Close' });
    const last = within(dialog).getByRole('button', { name: 'Delete' });
    expect(within(dialog).getByRole('heading', { level: 2, name: 'Delete it?' })).toBeInTheDocument();
    expect(first).toHaveFocus();
    key(first, 'a');
    // Within the sheet the browser moves the focus.
    expect(key(first, 'Tab')).toBe(true);
    expect(key(first, 'Tab', { shiftKey: true })).toBe(false);
    expect(last).toHaveFocus();
    expect(key(last, 'Tab')).toBe(false);
    expect(first).toHaveFocus();
    opener.focus();
    key(opener, 'Tab');
    expect(first).toHaveFocus();
    key(first, 'Escape');
    expect(close).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it('leaves the focus in a field that takes it, and returns it to the opener all the same', () => {
    render(
      <Around>
        <input autoFocus aria-label="Code" />
      </Around>,
    );
    const opener = open();
    expect(screen.getByRole('textbox', { name: 'Code' })).toHaveFocus();
    key(document.body, 'Escape');
    expect(opener).toHaveFocus();
  });

  it('returns the focus nowhere when its opener is gone', () => {
    const { rerender } = render(<Around>Text</Around>);
    open();
    rerender(<Around withoutOpener>Text</Around>);
    key(document.body, 'Escape');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.body).toHaveFocus();
  });

  it('cannot be left while it is busy, and has the focus also where nothing in it can be used', () => {
    render(<Around busy>It runs</Around>);
    const opener = open();
    const content = screen.getByText('It runs');
    expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled();
    // Not on the button behind it, which Enter would press.
    expect(content).toHaveFocus();
    expect(key(content, 'Tab')).toBe(false);
    expect(content).toHaveFocus();
    opener.focus();
    expect(key(opener, 'Tab', { shiftKey: true })).toBe(false);
    expect(content).toHaveFocus();
    key(content, 'Escape');
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('keeps the focus when the button that had it starts the task and the whole sheet is off', async () => {
    const sheet = (busy: boolean) => (
      <Around busy={busy}>
        <p>Text</p>
        <button disabled={busy}>Delete</button>
      </Around>
    );
    const { rerender } = render(sheet(false));
    open();
    screen.getByRole('button', { name: 'Delete' }).focus();
    await act(async () => rerender(sheet(true)));
    const content = screen.getByText('Text').parentElement as HTMLElement;
    expect(content).toHaveFocus();
    expect(key(content, 'Tab')).toBe(false);
    expect(content).toHaveFocus();
  });

  it('gives the focus of what is taken away or hidden to its first stop, and leaves any other where it is', async () => {
    const sheet = (shown: string[], hidden = false) => (
      <Around>
        {shown.map((name) => (
          <button key={name}>{name}</button>
        ))}
        <div hidden={hidden}>
          <button>In a panel</button>
        </div>
      </Around>
    );
    const { rerender } = render(sheet(['One', 'Two']));
    const opener = open();
    const button = (name: string) => screen.getByRole('button', { name });
    const change = (next: JSX.Element) => act(async () => rerender(next));
    button('Two').focus();
    await change(sheet(['Two']));
    expect(button('Two')).toHaveFocus();
    await change(sheet([]));
    expect(button('Close')).toHaveFocus();
    button('In a panel').focus();
    await change(sheet([], true));
    expect(button('Close')).toHaveFocus();
    // Where something else has the focus by now, it stays there.
    await change(sheet(['One']));
    button('One').focus();
    opener.focus();
    await change(sheet([]));
    expect(opener).toHaveFocus();
  });

  it('names its layer and its surface for its look, has the close button first, and closes beside its surface', () => {
    render(<Around>Text</Around>);
    open();
    const surface = screen.getByRole('dialog', { name: 'Delete it?' });
    const layer = screen.getByTestId('modal-backdrop');
    expect(layer).toHaveClass('ds-sheet');
    expect(surface).toHaveClass('ds-sheet-surface');
    expect(surface).toHaveAttribute('aria-modal', 'true');
    // What design.css finds the header and the place of the surface by.
    expect(layer.firstElementChild?.firstElementChild).toBe(surface);
    const header = surface.firstElementChild?.firstElementChild as HTMLElement;
    expect(header.firstElementChild).toBe(screen.getByRole('button', { name: 'Close' }));
    expect(header.lastElementChild).toContainElement(screen.getByRole('heading', { name: 'Delete it?' }));
    fireEvent.mouseDown(layer);
    fireEvent.click(layer);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('keeps the focus inside where its last elements take none', () => {
    const radio = (name: string, label: string, more = {}) => (
      <input type="radio" name={name} aria-label={label} onChange={jest.fn()} {...more} />
    );
    const form = (chosen: boolean) => (
      <Around>
        <input aria-label="Name" />
        {radio('', 'Alone')}
        {radio('period', 'Day')}
        {radio('period', 'Week', { checked: chosen })}
        {radio('period', 'Month')}
        <div hidden>
          <button>In a closed panel</button>
        </div>
        <button style={{ visibility: 'hidden' }}>Not visible</button>
        <button disabled>Off</button>
        <p tabIndex={-1}>After the last stop</p>
      </Around>
    );
    const { rerender } = render(form(true));
    open();
    const first = screen.getByRole('button', { name: 'Close' });
    const tab = (shiftKey = false) => key(document.activeElement as HTMLElement, 'Tab', { shiftKey });
    expect(first).toHaveFocus();
    expect(tab()).toBe(true);
    expect(tab(true)).toBe(false);
    expect(screen.getByRole('radio', { name: 'Week' })).toHaveFocus();
    expect(tab(true)).toBe(true);
    expect(tab()).toBe(false);
    expect(first).toHaveFocus();
    // From behind the last stop the way on leads to the first one, and the way back stays with the browser.
    screen.getByText('After the last stop').focus();
    expect(tab(true)).toBe(true);
    expect(tab()).toBe(false);
    expect(first).toHaveFocus();
    // A group without a choice is entered at its first one, and a radio without a name is a group of its own.
    rerender(form(false));
    tab(true);
    expect(screen.getByRole('radio', { name: 'Day' })).toHaveFocus();
    screen.getByRole('radio', { name: 'Alone' }).focus();
    expect(tab()).toBe(true);
  });

  it.each(['dialog', 'fullscreen'] as const)('leaves the focus to a %s that lies over it', (variant) => {
    const root = { current: document.body as HTMLDivElement };
    const tree = (second: boolean) => (
      <LayoutContextProvider rootRef={root} modalRootRef={root} scrollRef={root}>
        <Sheet isOpen title="Sheet" onClose={jest.fn()}>
          Text
        </Sheet>
        <Modal isOpen={second} onClose={jest.fn()} variant={variant} label="Above" />
      </LayoutContextProvider>
    );
    const observer = globalThis.ResizeObserver;
    globalThis.ResizeObserver = jest.fn(() => ({ observe: jest.fn(), disconnect: jest.fn() })) as never;
    try {
      const { rerender } = render(tree(false));
      rerender(tree(true));
      const above = within(screen.getByRole('dialog', { name: 'Above' })).getByRole('button', { name: 'Close' });
      above.focus();
      expect(key(above, 'Tab')).toBe(true);
      expect(above).toHaveFocus();
      rerender(tree(false));
      expect(key(document.body, 'Tab')).toBe(false);
      expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    } finally {
      globalThis.ResizeObserver = observer;
    }
  });
});

describe('table', () => {
  interface Entry {
    id: number;
    name?: string | null;
  }
  const ROWS: Entry[] = [{ id: 1, name: 'First' }, { id: 2, name: '' }, { id: 3, name: null }, { id: 4 }];
  const COLUMNS: Column<Entry>[] = [
    { key: 'id', head: 'ID', cell: ({ id }) => id, numeric: true, sortable: true },
    { key: 'name', head: 'Name', cell: ({ name }) => name, wrap: true },
    { key: 'age', head: 'Age', cell: () => 'old', sortable: true },
  ];
  const shared = { name: 'Entries', columns: COLUMNS, rowKey: ({ id }: Entry) => `${id}`, empty: 'Nothing found.' };

  it('has a name, heads with a scope, a region the keyboard can scroll, and a dash for no value', () => {
    const ref = createRef<HTMLDivElement>();
    render(<DataTable {...shared} ref={ref} rows={ROWS} />);
    expect(ref.current).toBe(screen.getByRole('region', { name: 'Entries, scrollable area' }));
    expect(ref.current).toHaveAttribute('tabindex', '0');
    const table = screen.getByRole('table', { name: 'Entries' });
    expect(within(table).getAllByRole('columnheader')).toHaveLength(3);
    for (const head of within(table).getAllByRole('columnheader')) expect(head).toHaveAttribute('scope', 'col');
    expect(screen.getAllByText('–')).toHaveLength(3);
    expect(screen.getByText('First')).toHaveClass('ds-table-wrap');
    fireEvent.click(screen.getByText('First'));
    press('ID');
  });

  it('sorts by its heads', () => {
    const sort = jest.fn();
    const { rerender } = render(
      <DataTable {...shared} rows={ROWS} onSort={sort} sort={{ key: 'id', descending: false }} />,
    );
    const head = (name: string) => screen.getByRole('columnheader', { name });
    expect(head('ID')).toHaveAttribute('aria-sort', 'ascending');
    expect(head('Age')).toHaveAttribute('aria-sort', 'none');
    expect(head('Name')).not.toHaveAttribute('aria-sort');
    press('ID');
    expect(sort).toHaveBeenLastCalledWith({ key: 'id', descending: true });
    press('Age');
    expect(sort).toHaveBeenLastCalledWith({ key: 'age', descending: false });
    rerender(<DataTable {...shared} rows={ROWS} onSort={sort} sort={{ key: 'id', descending: true }} />);
    expect(head('ID')).toHaveAttribute('aria-sort', 'descending');
    expect(pathOf(head('ID'))).toBe(ICONS.sortDown);
  });

  it('opens a row by the link in its first cell or a press elsewhere in it', () => {
    const remove = jest.fn();
    render(
      inRouter(
        <DataTable
          {...shared}
          rows={ROWS}
          linkOf={({ id }) => `/entry/${id}`}
          actions={() => <IconButton label="Delete" icon={ICONS.failed} onClick={remove} />}
        />,
      ),
    );
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[1]);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(address()).toBe('/start');
    fireEvent.click(screen.getByText('First'));
    expect(address()).toBe('/entry/1');
    fireEvent.click(screen.getByRole('link', { name: '3' }));
    expect(address()).toBe('/entry/3');
    expect(screen.getByRole('columnheader', { name: 'Actions' })).toBeInTheDocument();
  });

  it('selects rows', () => {
    const change = jest.fn();
    const selection = { keys: ['2'], nameOf: ({ id }: Entry) => `Select ${id}`, onChange: change };
    render(<DataTable {...shared} rows={ROWS} selection={selection} />);
    expect(screen.getByRole('checkbox', { name: 'Select 2' }).closest('tr')).toHaveAttribute('data-selected', 'true');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select 2' }));
    expect(change).toHaveBeenLastCalledWith([]);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select 3' }));
    expect(change).toHaveBeenLastCalledWith(['2', '3']);
  });

  it('keeps its container while it loads, is empty or failed', () => {
    const { rerender } = render(<DataTable {...shared} loading rows={[]} />);
    const table = screen.getByRole('table');
    expect(table).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('status').closest('td')).toHaveAttribute('colspan', '3');
    expect(screen.queryByText('Nothing found.')).not.toBeInTheDocument();
    rerender(<DataTable {...shared} rows={[]} />);
    expect(screen.getByText('Nothing found.')).toBeInTheDocument();
    rerender(<DataTable {...shared} loading rows={ROWS} />);
    expect(table).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('First')).toBeInTheDocument();
    rerender(<DataTable {...shared} rows={[]} error={<Notice kind="error" title="It failed" />} />);
    expect(within(table).getByRole('alert')).toHaveTextContent('It failed');
    expect(screen.queryByText('Nothing found.')).not.toBeInTheDocument();
  });
});

describe('filters, tabs and pagination', () => {
  it('searches with its button, resets, and says how many filters are set', () => {
    const search = jest.fn();
    const reset = jest.fn();
    const bar = (more = {}) => (
      <FilterBar onSearch={search} onReset={reset} set={2} results="3 results" {...more}>
        <TextField label="Name" />
      </FilterBar>
    );
    const { rerender } = render(bar());
    press('Search');
    expect(search).toHaveBeenCalledTimes(1);
    press('Reset filters');
    expect(reset).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent('3 results');
    const fold = screen.getByRole('button', { name: 'Filters (2)' });
    const fields = document.getElementById(fold.getAttribute('aria-controls') as string);
    expect(fields).toHaveAttribute('data-open', 'false');
    fireEvent.click(fold);
    expect(fields).toHaveAttribute('data-open', 'true');
    rerender(bar({ loading: true }));
    fireEvent.submit(screen.getByRole('search'));
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('needs no button where the filters act at once', () => {
    render(
      <FilterBar onReset={jest.fn()}>
        <TextField label="Name" />
      </FilterBar>,
    );
    expect(screen.getByRole('button', { name: 'Filters' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Search' })).not.toBeInTheDocument();
    expect(fireEvent.submit(screen.getByRole('search'))).toBe(false);
  });

  it('has links as tabs, the current one marked', () => {
    render(
      inRouter(
        <TabLine
          label="Ticket"
          tabs={[
            { to: '/files', label: 'Files', current: false },
            { to: '/notes', label: 'Notes', current: true },
          ]}
        />,
      ),
    );
    expect(screen.getByRole('navigation', { name: 'Ticket' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Notes' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Files' })).not.toHaveAttribute('aria-current');
    fireEvent.click(screen.getByRole('link', { name: 'Files' }));
    expect(address()).toBe('/files');
  });

  it('shows up to four tabs as a segmented choice and more as a line', () => {
    const tabs = ['a', 'b', 'c', 'd', 'e'].map((label) => ({ to: `/${label}`, label, current: label === 'b' }));
    const { rerender } = render(inRouter(<TabLine label="Ticket" tabs={tabs.slice(0, 4)} />));
    const nav = screen.getByRole('navigation', { name: 'Ticket' });
    expect(nav).toHaveClass('ds-segmented');
    expect(nav).toHaveStyle({ '--ds-segments': '4', '--ds-segment': '1' });
    expect(screen.getByRole('link', { name: 'b' })).toHaveClass('ds-segment');

    rerender(inRouter(<TabLine label="Ticket" tabs={tabs} />));
    expect(screen.getByRole('navigation', { name: 'Ticket' })).toHaveClass('ds-tabs');
    expect(screen.getByRole('navigation', { name: 'Ticket' }).style).toHaveLength(0);
    expect(screen.getByRole('link', { name: 'b' })).toHaveClass('ds-tab');
  });

  it('turns the pages, and its button is off at the first and the last one', () => {
    const next = jest.fn();
    const { rerender } = render(<Pagination from={1} to={50} total={90} onNext={next} />);
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    press('Next');
    expect(next).toHaveBeenCalledTimes(1);
    rerender(<Pagination from={51} to={90} total={90} onPrevious={jest.fn()} loading="previous" />);
    expect(screen.getByRole('button', { name: 'Previous' })).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });
});
