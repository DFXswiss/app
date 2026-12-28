// SepaManualScreen: the staff form that sends one manual bank transaction to the API (POST bankTx/manual). The server
// validates the fields and builds the camt.053 statement; the screen only collects them, so the request carries the
// form values as JSON and no statement file.

const mockCall = jest.fn();
const mockGuard = jest.fn();
const mockLayout = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  Utils: {
    createRules: (rules: Record<string, any>) =>
      Object.fromEntries(
        Object.entries(rules).map(([key, value]) => [
          key,
          Array.isArray(value) ? value.reduce((previous, current) => ({ ...previous, ...current }), {}) : value,
        ]),
      ),
  },
  Validations: {
    get Required() {
      return { required: { value: true, message: 'required' } };
    },
    Iban: () => ({ validate: (value: string) => !value || value.length > 10 || 'iban' }),
  },
}));

jest.mock('@dfx.swiss/react-components', () => {
  // babel-plugin-jest-hoist runs this factory before file imports.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Controller } = require('react-hook-form');

  function enrich(children: any, form: any): any {
    return React.Children.map(children, (child: any) => {
      if (!React.isValidElement(child)) return child;
      const props: any = child.props;
      const nested = enrich(props.children, form);
      if (!props.name) return React.cloneElement(child, { children: nested });
      return React.cloneElement(child, {
        control: form.control,
        rules: form.rules?.[props.name],
        error: form.errors?.[props.name],
        translate: form.translate,
        children: nested,
      });
    });
  }

  const Form = ({ children, ...form }: any) => React.createElement('form', null, enrich(children, form));

  const field = (renderField: (props: any) => any) =>
    function Field({ control, name, rules, error, translate, ...props }: any) {
      return React.createElement(Controller, {
        control,
        name,
        rules,
        render: ({ field: controlled }: any) =>
          React.createElement(
            'div',
            null,
            renderField({ ...controlled, ...props, name }),
            error ? React.createElement('p', null, translate(error.message)) : null,
          ),
      });
    };

  const StyledInput = field(({ name, value, onChange, onBlur }) =>
    React.createElement('input', {
      'data-testid': name,
      value: value ?? '',
      onBlur,
      onChange: (event: any) => onChange(event.target.value),
    }),
  );

  const StyledDropdown = field(({ name, onChange, items, labelFunc }) =>
    React.createElement(
      'div',
      null,
      items.map((item: any, index: number) =>
        React.createElement(
          'button',
          { key: index, type: 'button', 'data-testid': `${name}-option-${index}`, onClick: () => onChange(item) },
          labelFunc(item),
        ),
      ),
    ),
  );

  // Mirrors the text input of the real StyledSearchDropdown: an autofilled text selects the one item matchFunc
  // accepts; any other text sets the value to null and shows unmatchedMessage, an empty text sets null without it.
  function SearchText({ name, items, matchFunc, unmatchedMessage, onChange }: any) {
    const [unmatched, setUnmatched] = React.useState(false);
    return React.createElement(
      React.Fragment,
      null,
      React.createElement('input', {
        'data-testid': `${name}-search`,
        onChange: (event: any) => {
          const text = event.target.value;
          const matches = items.filter((item: any) => matchFunc(item, text));
          onChange(matches.length === 1 ? matches[0] : null);
          setUnmatched(matches.length !== 1 && !!text.trim());
        },
      }),
      unmatched ? React.createElement('p', { 'data-testid': `${name}-unmatched` }, unmatchedMessage) : null,
    );
  }

  const StyledSearchDropdown = field(({ name, value, onChange, items, labelFunc, matchFunc, unmatchedMessage }) =>
    React.createElement(
      'div',
      null,
      React.createElement('output', { 'data-testid': `${name}-value` }, value ? labelFunc(value) : ''),
      React.createElement(SearchText, { name, items, matchFunc, unmatchedMessage, onChange }),
    ),
  );

  const StyledButton = ({ label, onClick, disabled, isLoading }: any) =>
    React.createElement('button', { type: 'button', onClick, disabled: disabled || isLoading }, label);
  const Stack = ({ children }: any) => React.createElement('div', null, children);

  return {
    DfxIcon: () => null,
    Form,
    IconSize: { SM: 'sm' },
    IconVariant: { CHECK: 'check' },
    StyledButton,
    StyledButtonWidth: { FULL: 'full' },
    StyledDropdown,
    StyledHorizontalStack: Stack,
    StyledInput,
    StyledSearchDropdown,
    StyledVerticalStack: Stack,
  };
});

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div data-testid="error-hint">{message}</div>,
}));

jest.mock('src/contexts/layout.context', () => ({ useLayoutContext: () => ({ rootRef: { current: null } }) }));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string) => text,
    translateError: (key: string) => `error:${key}`,
    allowedCountries: [
      { id: 1, symbol: 'CH', symbol3: 'CHE', name: 'Switzerland', foreignName: 'Schweiz' },
      { id: 2, symbol: 'DE', symbol3: 'DEU', name: 'Germany', foreignName: 'Deutschland' },
    ],
  }),
}));

jest.mock('src/hooks/guard.hook', () => ({ useAdminGuard: () => mockGuard() }));
jest.mock('src/hooks/guarded-api.hook', () => ({ useGuardedApi: () => ({ call: mockCall }) }));
jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: (options: unknown) => mockLayout(options) }));
jest.mock('src/util/compliance-helpers', () => ({ todayAsString: () => '2026-12-17' }));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import SepaManualScreen from 'src/screens/sepa-manual.screen';

const REQUIRED_TEXT: Record<string, string> = {
  amount: '100.50',
  accountOwner: 'DFX AG',
  accountIban: 'CH7880808002608614092',
  accountBank: 'Example Bank',
  name: 'Jane Doe',
  iban: 'DE89370400440532013000',
  remittanceInfo: 'ABCD-EFGH-IJKL',
};

async function type(name: string, value: string) {
  await act(async () => {
    fireEvent.change(screen.getByTestId(name), { target: { value } });
  });
}

async function fillRequired() {
  for (const [name, value] of Object.entries(REQUIRED_TEXT)) await type(name, value);
}

async function upload() {
  await waitFor(() => expect(screen.getByRole('button', { name: 'Upload' })).toBeEnabled());
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
  });
}

function sentData(): Record<string, unknown> {
  return mockCall.mock.calls[0][0].data;
}

describe('SepaManualScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCall.mockResolvedValue(undefined);
  });

  it('guards the screen for Admins, sets its title and starts with today', () => {
    render(<SepaManualScreen />);

    expect(mockGuard).toHaveBeenCalled();
    expect(mockLayout).toHaveBeenCalledWith({ title: 'Manual bank transaction' });
    expect(screen.getByTestId('bookingDate')).toHaveValue('2026-12-17');
    expect(screen.getByTestId('valueDate')).toHaveValue('2026-12-17');
  });

  it('shows the currencies and both directions', () => {
    render(<SepaManualScreen />);

    expect(screen.getByTestId('currency-option-1')).toHaveTextContent('CHF');
    expect(screen.getByTestId('direction-option-0')).toHaveTextContent('Credit (incoming)');
    expect(screen.getByTestId('direction-option-1')).toHaveTextContent('Debit (outgoing)');
  });

  it('sends exactly the form values as JSON, with the defaults EUR and a credit, and no statement file', async () => {
    render(<SepaManualScreen />);
    await fillRequired();
    await type('street', 'Bahnhofstrasse');
    await type('houseNumber', '1');
    await type('zip', '8001');
    await type('city', 'Zürich');
    await act(async () => {
      fireEvent.change(screen.getByTestId('country-search'), { target: { value: 'CH' } });
    });

    await upload();

    expect(mockCall).toHaveBeenCalledTimes(1);
    expect(mockCall).toHaveBeenCalledWith({
      url: 'bankTx/manual',
      method: 'POST',
      data: {
        ...REQUIRED_TEXT,
        bookingDate: '2026-12-17',
        valueDate: '2026-12-17',
        currency: 'EUR',
        direction: 'CRDT',
        street: 'Bahnhofstrasse',
        houseNumber: '1',
        zip: '8001',
        city: 'Zürich',
        country: 'CH',
      },
    });
    expect(JSON.stringify(sentData())).not.toContain('<Document');
  });

  it('names the missing fields when Upload is clicked', async () => {
    render(<SepaManualScreen />);
    expect(screen.getByRole('button', { name: 'Upload' })).toBeEnabled();
    expect(screen.queryByText('error:required')).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
    });

    expect((await screen.findAllByText('error:required')).length).toBe(Object.keys(REQUIRED_TEXT).length);
    expect(screen.getByRole('alert')).toHaveTextContent('Please complete the marked fields.');
    expect(mockCall).not.toHaveBeenCalled();
  });

  it('sends the form values as JSON to bankTx/manual, with the country a browser fills in its own language', async () => {
    render(<SepaManualScreen />);
    await fillRequired();
    await act(async () => {
      fireEvent.click(screen.getByTestId('direction-option-1'));
      fireEvent.change(screen.getByTestId('country-search'), { target: { value: 'Deutschland' } });
    });
    expect(screen.getByTestId('country-value')).toHaveTextContent('Germany');

    await upload();

    expect(mockCall).toHaveBeenCalledTimes(1);
    expect(mockCall).toHaveBeenCalledWith({
      url: 'bankTx/manual',
      method: 'POST',
      data: expect.objectContaining({ ...REQUIRED_TEXT, currency: 'EUR', direction: 'DBIT', country: 'DE' }),
    });
    expect(mockCall.mock.calls[0][0].noJson).toBeUndefined();
    expect(sentData()).not.toBeInstanceOf(FormData);

    // the notification shows and fades after two seconds, and the form starts over
    await waitFor(() => expect(screen.getByText('Uploaded').className).toContain('opacity-100'));
    expect(screen.getByTestId('amount')).toHaveValue('');
    await waitFor(() => expect(screen.getByText('Uploaded').className).toContain('opacity-0'), { timeout: 3000 });
  });

  it('sends no country when none is selected', async () => {
    render(<SepaManualScreen />);
    await fillRequired();

    await upload();

    expect(sentData().country).toBeUndefined();
  });

  it('shows the hint for a country text that names none and sends no country', async () => {
    render(<SepaManualScreen />);
    await fillRequired();
    await act(async () => {
      fireEvent.change(screen.getByTestId('country-search'), { target: { value: 'Deutschlan' } });
    });
    expect(screen.getByTestId('country-value')).toBeEmptyDOMElement();
    expect(screen.getByTestId('country-unmatched')).toHaveTextContent('Please select a country from the list');

    await upload();

    expect(sentData().country).toBeUndefined();
  });

  it('shows the API error and keeps the form', async () => {
    mockCall.mockRejectedValue({ message: 'Failed to store SEPA file' });
    render(<SepaManualScreen />);
    await fillRequired();

    await upload();

    expect(await screen.findByTestId('error-hint')).toHaveTextContent('Failed to store SEPA file');
    expect(screen.getByTestId('amount')).toHaveValue('100.50');
    expect(screen.getByRole('button', { name: 'Upload' })).toBeEnabled();
    expect(screen.getByText('Uploaded').className).toContain('opacity-0');
  });
});
