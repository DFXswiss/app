// Unit tests of the Admin screen for manual bank transactions (src/screens/sepa-manual.screen.tsx). The screen only
// collects the fields: the server validates them and builds the bank statement (POST bankTx/manual), so the request
// carries the form values as JSON and no statement file.
//
// @dfx.swiss/react and @dfx.swiss/react-components are fully mocked (object-literal factories, no requireActual):
// loading the real packages under this repo's test command fails on their ESM `export` syntax. The inputs are wired
// through react-hook-form Controller, so the screen's own form state, rules and validity drive the test.

const mockCall = jest.fn();
const mockGuard = jest.fn();
const mockLayout = jest.fn();

const COUNTRIES = [
  { id: 1, name: 'Switzerland', symbol: 'CH' },
  { id: 2, name: 'Germany', symbol: 'DE' },
];

jest.mock('@dfx.swiss/react', () => ({
  Utils: {
    createRules: (rules: Record<string, unknown[]>) =>
      Object.fromEntries(Object.entries(rules).map(([key, list]) => [key, Object.assign({}, ...(list as object[]))])),
  },
  Validations: {
    get Required() {
      return { required: { value: true, message: 'required' } };
    },
    // the real rule checks the IBAN against the allowed countries; here a blank-free value of at least 15 characters
    Iban: (countries: unknown[]) => ({
      validate: (value: string) => (countries.length > 0 && (value ?? '').replace(/\s/g, '').length >= 15) || 'iban',
    }),
  },
}));

jest.mock('@dfx.swiss/react-components', () => {
  // the factory is hoisted above the imports, so React and react-hook-form are required here
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Controller } = require('react-hook-form');
  const { Children, cloneElement, isValidElement, useState } = React;

  function enrich(children: any, control: any, rules: any): any {
    return Children.map(children, (child: any) => {
      if (!isValidElement(child)) return child;
      const props: any = child.props ?? {};
      const next = enrich(props.children, control, rules);
      if (props.name) return cloneElement(child, { control, rules: rules?.[props.name], children: next });
      return cloneElement(child, { children: next });
    });
  }

  return {
    DfxIcon: () => null,
    IconSize: { SM: 'sm' },
    IconVariant: { CHECK: 'check' },
    StyledButtonWidth: { FULL: 'full' },
    Form: ({ children, control, rules }: any) => React.createElement('form', null, enrich(children, control, rules)),
    StyledVerticalStack: ({ children }: any) => React.createElement('div', null, children),
    StyledHorizontalStack: ({ children }: any) => React.createElement('div', null, children),
    StyledButton: ({ label, onClick, disabled, isLoading }: any) =>
      React.createElement(
        'button',
        { type: 'button', onClick, disabled, 'data-loading': isLoading ? 'true' : 'false' },
        label,
      ),
    StyledInput: ({ control, name, label, rules, type }: any) =>
      React.createElement(Controller, {
        control,
        name,
        rules,
        render: ({ field: { onChange, value } }: any) =>
          React.createElement('input', {
            'aria-label': label,
            type: type ?? 'text',
            value: value ?? '',
            onChange: (e: any) => onChange(e.target.value),
          }),
      }),
    StyledDropdown: ({ control, name, label, items, labelFunc }: any) =>
      React.createElement(Controller, {
        control,
        name,
        render: ({ field: { onChange, value } }: any) =>
          React.createElement(
            'select',
            { 'aria-label': label, value: value ?? '', onChange: (e: any) => onChange(e.target.value) },
            items.map((item: string) => React.createElement('option', { key: item, value: item }, labelFunc(item))),
          ),
      }),
    StyledSearchDropdown: function StyledSearchDropdown({
      control,
      name,
      label,
      items,
      labelFunc,
      filterFunc,
      matchFunc,
    }: any) {
      const [search, setSearch] = useState('');
      return React.createElement(Controller, {
        control,
        name,
        render: ({ field: { onChange, value } }: any) =>
          React.createElement(
            'div',
            null,
            React.createElement('input', {
              'aria-label': label,
              value: search,
              onChange: (e: any) => setSearch(e.target.value),
              onBlur: () => {
                const match = items.find((item: any) => matchFunc(item, search));
                if (match) onChange(match);
              },
            }),
            React.createElement('span', { 'data-testid': `${name}-value` }, value ? labelFunc(value) : ''),
            items
              .filter((item: any) => filterFunc(item, search))
              .map((item: any) =>
                React.createElement(
                  'button',
                  { type: 'button', key: item.symbol, onClick: () => onChange(item) },
                  labelFunc(item),
                ),
              ),
          ),
      });
    },
  };
});

jest.mock('src/hooks/guarded-api.hook', () => ({ useGuardedApi: () => ({ call: mockCall }) }));
jest.mock('../hooks/guarded-api.hook', () => ({ useGuardedApi: () => ({ call: mockCall }) }));
jest.mock('../hooks/guard.hook', () => ({ useAdminGuard: () => mockGuard() }));
jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: (options: unknown) => mockLayout(options) }));
jest.mock('src/contexts/layout.context', () => ({ useLayoutContext: () => ({ rootRef: { current: null } }) }));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, key: string) => key,
    translateError: (_ns: string, key: string) => key,
    allowedCountries: COUNTRIES,
  }),
}));
jest.mock('src/util/compliance-helpers', () => ({ todayAsString: () => '2026-12-17' }));
jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <p role="alert">{message}</p>,
}));

import { act, fireEvent, render, screen } from '@testing-library/react';
import SepaManualScreen from 'src/screens/sepa-manual.screen';

function type(label: string, value: string): void {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function uploadButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: 'Upload' }) as HTMLButtonElement;
}

async function fillRequired(): Promise<void> {
  await act(async () => {
    type('Amount', '1250.5');
    type('Account owner', 'DFX AG');
    type('Account IBAN', 'CH78 8080 8002 6086 1409 2');
    type('Bank name', 'Raiffeisenbank');
    type('Name', 'Erika Muster');
    type('IBAN', 'DE89 3704 0044 0532 0130 00');
    type('Remittance info', 'ABCD-1234-EF56');
  });
}

describe('SepaManualScreen', () => {
  beforeEach(() => {
    mockCall.mockReset();
    mockGuard.mockReset();
    mockLayout.mockReset();
  });

  afterEach(() => jest.useRealTimers());

  it('guards the screen for Admins, sets its title and starts with today, EUR and a credit', () => {
    render(<SepaManualScreen />);

    expect(mockGuard).toHaveBeenCalled();
    expect(mockLayout).toHaveBeenCalledWith({ title: 'Manual bank transaction' });
    expect((screen.getByLabelText('Booking date') as HTMLInputElement).value).toBe('2026-12-17');
    expect((screen.getByLabelText('Value date') as HTMLInputElement).value).toBe('2026-12-17');
    expect((screen.getByLabelText('Currency') as HTMLSelectElement).value).toBe('EUR');
    expect((screen.getByLabelText('Direction') as HTMLSelectElement).value).toBe('CRDT');
    expect(screen.getByRole('option', { name: 'Credit (incoming)' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Debit (outgoing)' })).toBeTruthy();
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'EUR',
      'CHF',
      'USD',
      'Credit (incoming)',
      'Debit (outgoing)',
    ]);
  });

  it('keeps the upload disabled until every required field is valid', async () => {
    render(<SepaManualScreen />);
    expect(uploadButton().disabled).toBe(true);

    await fillRequired();
    expect(uploadButton().disabled).toBe(false);

    await act(async () => type('IBAN', 'short'));
    expect(uploadButton().disabled).toBe(true);
  });

  it('sends the form values as JSON to bankTx/manual, without a statement file, then confirms and clears the form', async () => {
    jest.useFakeTimers();
    mockCall.mockResolvedValue(undefined);
    render(<SepaManualScreen />);
    await fillRequired();
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Currency'), { target: { value: 'CHF' } });
      fireEvent.change(screen.getByLabelText('Direction'), { target: { value: 'DBIT' } });
      type('Street', 'Bahnhofstrasse');
      type('House nr.', '1');
      type('ZIP code', '8001');
      type('City', 'Zürich');
      type('Country', 'switz');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Switzerland' }));

    await act(async () => fireEvent.click(uploadButton()));

    expect(mockCall).toHaveBeenCalledTimes(1);
    expect(mockCall).toHaveBeenCalledWith({
      url: 'bankTx/manual',
      method: 'POST',
      data: {
        bookingDate: '2026-12-17',
        valueDate: '2026-12-17',
        amount: '1250.5',
        currency: 'CHF',
        direction: 'DBIT',
        accountOwner: 'DFX AG',
        accountIban: 'CH78 8080 8002 6086 1409 2',
        accountBank: 'Raiffeisenbank',
        name: 'Erika Muster',
        street: 'Bahnhofstrasse',
        houseNumber: '1',
        zip: '8001',
        city: 'Zürich',
        country: 'CH',
        iban: 'DE89 3704 0044 0532 0130 00',
        remittanceInfo: 'ABCD-1234-EF56',
      },
    });
    expect(mockCall.mock.calls[0][0].noJson).toBeUndefined();
    expect(screen.getByText('Uploaded').className).toContain('opacity-100');
    expect((screen.getByLabelText('Amount') as HTMLInputElement).value).toBe('');
    expect(uploadButton().getAttribute('data-loading')).toBe('false');

    act(() => jest.advanceTimersByTime(2000));
    expect(screen.getByText('Uploaded').className).toContain('opacity-0');
  });

  it('sends no country when none is chosen and matches a typed country name only exactly', async () => {
    mockCall.mockResolvedValue(undefined);
    render(<SepaManualScreen />);
    await fillRequired();
    await act(async () => {
      type('Country', 'switz');
      fireEvent.blur(screen.getByLabelText('Country'));
    });
    expect(screen.getByTestId('country-value').textContent).toBe('');

    await act(async () => fireEvent.click(uploadButton()));

    expect(mockCall.mock.calls[0][0].data.country).toBeUndefined();
  });

  it('takes a typed country name that matches exactly and filters the list by name and symbol', async () => {
    render(<SepaManualScreen />);
    expect(screen.getAllByRole('button', { name: /Switzerland|Germany/ })).toHaveLength(2);

    await act(async () => type('Country', 'de'));
    expect(screen.getAllByRole('button', { name: /Switzerland|Germany/ }).map((b) => b.textContent)).toEqual([
      'Germany',
    ]);

    await act(async () => {
      type('Country', 'GERMANY');
      fireEvent.blur(screen.getByLabelText('Country'));
    });
    expect(screen.getByTestId('country-value').textContent).toBe('Germany');
  });

  it('shows the message of a refused upload and keeps the values', async () => {
    mockCall.mockRejectedValue({ message: 'Failed to store SEPA file' });
    render(<SepaManualScreen />);
    await fillRequired();

    await act(async () => fireEvent.click(uploadButton()));

    expect(screen.getByRole('alert').textContent).toBe('Failed to store SEPA file');
    expect((screen.getByLabelText('Amount') as HTMLInputElement).value).toBe('1250.5');
    expect(uploadButton().getAttribute('data-loading')).toBe('false');
    expect(screen.getByText('Uploaded').className).toContain('opacity-0');
  });
});
