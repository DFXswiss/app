// RefundCreditorFields with the real StyledSearchDropdown of @dfx.swiss/react-components (no mock of the package):
// a country a browser fills in its own language must select the country, as the real input's change event does.
import { Country } from '@dfx.swiss/react';
import { fireEvent, render, screen } from '@testing-library/react';
import { useRef, type JSX } from 'react';
import { useForm } from 'react-hook-form';
import { RefundCreditorFields } from 'src/components/refund/refund-creditor-fields';

const mockCountries = [
  { id: 1, symbol: 'AT', symbol3: 'AUT', name: 'Austria', foreignName: 'Österreich' },
  { id: 2, symbol: 'DE', symbol3: 'DEU', name: 'Germany', foreignName: 'Deutschland' },
  { id: 3, symbol: 'CH', symbol3: 'CHE', name: 'Switzerland', foreignName: 'Schweiz' },
] as unknown as Country[];

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string) => text,
    translateError: (key: string) => `error:${key}`,
    allowedCountries: mockCountries,
  }),
}));

interface HarnessProps {
  readonly errors?: Record<string, unknown>;
  readonly showIban?: boolean;
  readonly showName?: boolean;
}

function Harness({ errors, showIban, showName }: HarnessProps): JSX.Element {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const { control, watch } = useForm<{ creditorCountry?: Country | null }>();
  const country = watch('creditorCountry');

  return (
    <div ref={rootRef}>
      <RefundCreditorFields
        rootRef={rootRef}
        control={control}
        errors={errors}
        showIban={showIban}
        showName={showName}
      />
      <output data-testid="country">{country === null ? 'null' : (country?.symbol ?? '')}</output>
    </div>
  );
}

function countryInput(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>('input[name="country"]');
  if (!input) throw new Error('country input not rendered');
  return input;
}

describe('RefundCreditorFields', () => {
  it.each(['Schweiz', 'Suisse', 'Svizzera', 'Switzerland', 'CHE'])(
    'selects Switzerland when the browser fills the country with %p',
    (text) => {
      render(<Harness />);

      // autofill: the value is set without focus, only the change event follows
      fireEvent.change(countryInput(), { target: { value: text } });

      expect(screen.getByTestId('country')).toHaveTextContent('CH');
      expect(countryInput()).not.toHaveAttribute('aria-invalid', 'true');
      expect(screen.queryByText('Please select a country from the list')).not.toBeInTheDocument();
    },
  );

  it('empties the country and shows the translated hint for an autofilled text that names none', () => {
    render(<Harness />);

    fireEvent.change(countryInput(), { target: { value: 'Schwei' } });

    expect(screen.getByTestId('country')).toHaveTextContent('null');
    expect(countryInput()).toHaveValue('Schwei');
    expect(countryInput()).toHaveAttribute('aria-invalid', 'true');
    const hint = screen.getByText('Please select a country from the list');
    expect(countryInput()).toHaveAttribute('aria-describedby', hint.id);
  });

  it('replaces the hint with the country once the text names one', () => {
    render(<Harness />);

    fireEvent.change(countryInput(), { target: { value: 'Schwei' } });
    fireEvent.change(countryInput(), { target: { value: 'Schweiz' } });

    expect(screen.getByTestId('country')).toHaveTextContent('CH');
    expect(screen.queryByText('Please select a country from the list')).not.toBeInTheDocument();
  });

  it('lists the countries the search finds by any of their names', () => {
    render(<Harness />);

    fireEvent.focus(countryInput());
    fireEvent.change(countryInput(), { target: { value: 'reich' } });

    expect(screen.getByRole('button', { name: 'Austria' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Germany' })).not.toBeInTheDocument();
  });

  it('shows the IBAN and name fields by default and translates field errors that carry a message', () => {
    render(
      <Harness errors={{ creditorName: { type: 'required', message: 'required' }, creditorCity: { type: 'x' } }} />,
    );

    expect(screen.getByText('Chargeback IBAN')).toBeInTheDocument();
    expect(screen.getByText('Name')).toBeInTheDocument();
    expect(screen.getByText('error:required')).toBeInTheDocument();
  });

  it('hides the IBAN and name fields when the caller fixes them', () => {
    render(<Harness showIban={false} showName={false} />);

    expect(screen.queryByText('Chargeback IBAN')).not.toBeInTheDocument();
    expect(screen.queryByText('Name')).not.toBeInTheDocument();
    expect(screen.getByText('Country')).toBeInTheDocument();
  });
});
