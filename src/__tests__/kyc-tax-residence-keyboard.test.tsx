// The KYC step TaxResidence for a customer who uses the keyboard or assistive technology: every control of the form
// has a name of its own, and the declaration can be completed with Tab, typing, Space and Enter alone. The controls
// are the real ones of the component library and of the app, none is replaced.

const mockGetTaxResidenceData = jest.fn();
const mockSetTaxResidenceData = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  ...jest.requireActual('@dfx.swiss/react'),
  useKyc: () => ({ getTaxResidenceData: mockGetTaxResidenceData, setTaxResidenceData: mockSetTaxResidenceData }),
}));

jest.mock('../components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div role="alert">{message}</div>,
}));

const country = (id: number, symbol: string, name: string, tin: Record<string, unknown> = {}) => ({
  id,
  symbol,
  name,
  tinIndividual: 'NotIssued',
  tinEntity: 'NotIssued',
  tinFormat: null,
  tinFormatDescription: null,
  ...tin,
});

// Switzerland issues no TIN, Germany requires one, and in Portugal a TIN is optional for both person types
const CH = country(1, 'CH', 'Switzerland');
const DE = country(2, 'DE', 'Germany', { tinIndividual: 'Required', tinEntity: 'Required' });
const PT = country(3, 'PT', 'Portugal', { tinIndividual: 'Optional', tinEntity: 'Optional' });

const mockSettings = {
  translate: (_namespace: string, text: string, interpolation?: Record<string, string | number>) =>
    text.replace(/{{(\w+)}}/g, (_, key) => String(interpolation?.[key])),
  translateError: (key: string) => `error:${key}`,
  countries: [CH, DE, PT],
};
jest.mock('../contexts/settings.context', () => ({ useSettingsContext: () => mockSettings }));

import { KycStepSession } from '@dfx.swiss/react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CheckboxRow } from '../components/checkbox-row';
import { KycTaxResidence } from '../components/kyc-tax-residence';

const STEP = { name: 'TaxResidence', status: 'InProgress', session: { url: 'tax-url' } } as unknown as KycStepSession;
const CONFIRMATION = /^I confirm that the information in this self-certification/;

const onDone = jest.fn();

async function openForm(info: Record<string, unknown>) {
  mockGetTaxResidenceData.mockResolvedValue(info);
  render(
    <KycTaxResidence
      rootRef={{ current: null }}
      code="CODE"
      isLoading={false}
      step={STEP}
      onDone={onDone}
      onBack={jest.fn()}
    />,
  );
  await screen.findByRole('button', { name: 'Next' });
}

// Moves the keyboard focus forward with Tab until it is on the element; fails when Tab never reaches it.
async function tabTo(element: HTMLElement) {
  for (let presses = 0; presses < 60 && document.activeElement !== element; presses++) {
    await act(async () => {
      userEvent.tab();
    });
  }
  expect(element).toHaveFocus();
}

async function press(keys: string) {
  await act(async () => {
    userEvent.keyboard(keys);
  });
}

const textbox = (name: string) => screen.getByRole('textbox', { name });
const checkbox = (name: string | RegExp) => screen.getByRole('checkbox', { name });
const button = (name: string | RegExp) => screen.getByRole('button', { name });

beforeEach(() => {
  jest.clearAllMocks();
  mockSetTaxResidenceData.mockResolvedValue(undefined);
});

describe('the checkbox row', () => {
  it('is a native checkbox named by its text that Tab reaches and Space ticks', async () => {
    const onChange = jest.fn();
    const { rerender } = render(
      <CheckboxRow checked={false} onChange={onChange}>
        I agree
      </CheckboxRow>,
    );

    const box = checkbox('I agree');
    expect(box).not.toBeChecked();
    await tabTo(box);
    await press('{space}');
    expect(onChange).toHaveBeenLastCalledWith(true);

    rerender(
      <CheckboxRow checked onChange={onChange}>
        I agree
      </CheckboxRow>,
    );
    expect(box).toBeChecked();
    await press('{space}');
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  it('is ticked by a click on its text', async () => {
    const onChange = jest.fn();
    render(
      <CheckboxRow checked={false} onChange={onChange} centered>
        I agree
      </CheckboxRow>,
    );

    await act(async () => {
      userEvent.click(screen.getByText('I agree'));
    });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith(true);
  });

  it('takes a name of its own where its text repeats, and hides the icon that shows its state', () => {
    const { container } = render(
      <CheckboxRow checked={false} onChange={jest.fn()} name="Row 2: I agree">
        I agree
      </CheckboxRow>,
    );

    expect(checkbox('Row 2: I agree')).toBeInTheDocument();
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
    expect(container.querySelector('[aria-hidden="true"]')).toContainElement(container.querySelector('svg'));
  });
});

describe('the names of the controls', () => {
  it('names the country, TIN, tick, date of birth and confirmation of an individual', async () => {
    await openForm({ accountType: 'Personal', birthdayRequired: true });

    await act(async () => {
      userEvent.type(textbox('Tax residence 1: Country of tax residence'), 'Portugal');
    });
    await act(async () => {
      userEvent.click(button('Add another country of tax residence'));
    });
    await act(async () => {
      userEvent.type(textbox('Tax residence 2: Country of tax residence'), 'Germany');
    });

    const names = [
      'Tax residence 1: Country of tax residence',
      'Tax residence 1: Tax identification number (TIN)',
      'Tax residence 2: Country of tax residence',
      'Tax residence 2: Tax identification number (TIN)',
      'Birthday',
    ];
    await waitFor(() => expect(screen.getAllByRole('textbox')).toHaveLength(names.length));
    // each name is that of exactly one field
    names.forEach((name) => expect(textbox(name)).toBeInTheDocument());

    expect(checkbox('Tax residence 1: I have not received a TIN from this country')).not.toBeChecked();
    expect(checkbox(CONFIRMATION)).not.toBeChecked();
    expect(screen.getAllByRole('checkbox')).toHaveLength(2);
  });

  it('names the lists and every field of each controlling person of an organization', async () => {
    await openForm({ accountType: 'Organization', birthdayRequired: false });

    // the lists that open from a button are named by their label and what is chosen
    await act(async () => {
      userEvent.click(button('Classification of the organisation: Select...'));
    });
    await act(async () => {
      // an option of the classification is named by its label and its description
      userEvent.click(button(/^Active entity/));
    });
    expect(button('Classification of the organisation: Active entity')).toBeInTheDocument();
    expect(button('Criterion the organisation meets: Select...')).toBeInTheDocument();
    await act(async () => {
      userEvent.click(button('Criterion the organisation meets: Select...'));
    });
    await act(async () => {
      userEvent.click(
        button('In liquidation or reorganisation and not a financial institution in the past five years'),
      );
    });
    await waitFor(() =>
      expect(
        button(
          'Criterion the organisation meets: In liquidation or reorganisation and not a financial institution in the past five years',
        ),
      ).toBeInTheDocument(),
    );

    await act(async () => {
      userEvent.click(button('Classification of the organisation: Active entity'));
    });
    await act(async () => {
      userEvent.click(button(/^Passive entity/));
    });
    await screen.findByText('Controlling person 1');
    await act(async () => {
      userEvent.click(button('Add another controlling person'));
    });
    await screen.findByText('Controlling person 2');

    const personFields = ['First name', 'Last name', 'Street', 'House nr.', 'ZIP code', 'City', 'Country', 'Birthday'];
    const names = [
      'Tax residence 1: Country of tax residence',
      ...[1, 2].flatMap((person) => [
        ...personFields.map((field) => `Controlling person ${person}: ${field}`),
        `Controlling person ${person}, Tax residence 1: Country of tax residence`,
      ]),
    ];
    expect(screen.getAllByRole('textbox')).toHaveLength(names.length);
    names.forEach((name) => expect(textbox(name)).toBeInTheDocument());

    // the roles of a person: named by the person, with the roles chosen
    await act(async () => {
      userEvent.click(button('Controlling person 2: Role: Select...'));
    });
    await act(async () => {
      userEvent.click(button('Controls the legal person by ownership'));
    });
    await act(async () => {
      userEvent.click(button('Settlor of the trust'));
    });
    expect(
      button('Controlling person 2: Role: Controls the legal person by ownership, Settlor of the trust'),
    ).toBeInTheDocument();
    expect(button('Controlling person 1: Role: Select...')).toBeInTheDocument();

    // an optional TIN of a controlling person: its field and its tick name the person and the row
    await act(async () => {
      userEvent.type(textbox('Controlling person 2, Tax residence 1: Country of tax residence'), 'Portugal');
    });
    expect(textbox('Controlling person 2, Tax residence 1: Tax identification number (TIN)')).toBeInTheDocument();
    expect(
      checkbox('Controlling person 2, Tax residence 1: I have not received a TIN from this country'),
    ).toBeInTheDocument();
  });
});

describe('the known answers of an organization', () => {
  it('stand in the real controls, also after another classification was chosen in between', async () => {
    await openForm({
      accountType: 'Organization',
      birthdayRequired: false,
      prefill: {
        source: 'SelfCertification',
        entityType: 'PassiveEntity',
        taxResidences: [{ country: { id: 2, symbol: 'DE' }, tin: 'E-1' }],
        controllingPersons: [
          {
            origin: 'BeneficialOwner',
            firstName: 'Ada',
            lastName: 'Lovelace',
            address: { street: 'Main Street', zip: '8000', city: 'Zurich', country: { id: 1, symbol: 'CH' } },
            roles: ['Ownership'],
          },
        ],
      },
    });

    const expectPerson = () => {
      expect(textbox('Controlling person 1: Last name')).toHaveValue('Lovelace');
      expect(textbox('Controlling person 1: Country')).toHaveValue('Switzerland');
      expect(button('Controlling person 1: Role: Controls the legal person by ownership')).toBeInTheDocument();
    };
    expect(button('Classification of the organisation: Passive entity')).toBeInTheDocument();
    expect(textbox('Tax residence 1: Country of tax residence')).toHaveValue('Germany');
    expect(textbox('Tax residence 1: Tax identification number (TIN)')).toHaveValue('E-1');
    expectPerson();

    await act(async () => {
      userEvent.click(button('Classification of the organisation: Passive entity'));
    });
    await act(async () => {
      userEvent.click(button(/^Active entity/));
    });
    expect(screen.queryByText('Controlling person 1')).not.toBeInTheDocument();
    await act(async () => {
      userEvent.click(button('Classification of the organisation: Active entity'));
    });
    await act(async () => {
      userEvent.click(button(/^Passive entity/));
    });
    expectPerson();
  });

  it('lets a known criterion go with its classification and a known country be replaced', async () => {
    await openForm({
      accountType: 'Organization',
      birthdayRequired: false,
      prefill: {
        source: 'SelfCertification',
        entityType: 'ActiveEntity',
        entityCriterion: 'StartUp',
        taxResidences: [{ country: { id: 2, symbol: 'DE' }, tin: 'E-1' }],
      },
    });
    expect(button(/^Criterion the organisation meets: Start-up/)).toHaveTextContent(/^Start-up/);

    await act(async () => {
      userEvent.click(button('Classification of the organisation: Active entity'));
    });
    await act(async () => {
      userEvent.click(button(/^Excluded person/));
    });
    // the name and the text of the dropdown agree: nothing is chosen
    expect(button('Criterion the organisation meets: Select...')).toHaveTextContent('Select...');

    const residence = textbox('Tax residence 1: Country of tax residence');
    await act(async () => {
      userEvent.clear(residence);
    });
    expect(residence).toHaveValue('');
    await act(async () => {
      userEvent.type(residence, 'Switzerland');
    });
    expect(residence).toHaveValue('Switzerland');
  });
});

describe('with the keyboard alone', () => {
  it('completes and sends the declaration of an individual', async () => {
    await openForm({ accountType: 'Personal', birthdayRequired: true });

    await tabTo(textbox('Tax residence 1: Country of tax residence'));
    await press('Portugal');

    // the declaration "no TIN received" replaces the TIN of a country where it is optional
    const noTin = checkbox('Tax residence 1: I have not received a TIN from this country');
    await tabTo(noTin);
    await press('{space}');
    expect(noTin).toBeChecked();
    expect(textbox('Tax residence 1: Tax identification number (TIN)')).toBeDisabled();

    await tabTo(textbox('Birthday'));
    await press('1980-01-31');

    const confirmation = checkbox(CONFIRMATION);
    await tabTo(confirmation);
    expect(button('Next')).toBeDisabled();
    await press('{space}');
    expect(confirmation).toBeChecked();

    await waitFor(() => expect(button('Next')).toBeEnabled());
    await tabTo(button('Next'));
    await press('{enter}');

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(mockSetTaxResidenceData).toHaveBeenCalledTimes(1);
    expect(mockSetTaxResidenceData).toHaveBeenCalledWith('CODE', 'tax-url', {
      taxResidences: [{ country: { id: 3 }, noTin: true }],
      birthday: '1980-01-31',
      confirmed: true,
    });
  });

  it('takes the tick back with Space, which asks the TIN again', async () => {
    await openForm({ accountType: 'Personal', birthdayRequired: false });

    await tabTo(textbox('Tax residence 1: Country of tax residence'));
    await press('Portugal');
    const noTin = checkbox('Tax residence 1: I have not received a TIN from this country');
    await tabTo(noTin);
    await press('{space}');
    await press('{space}');

    expect(noTin).not.toBeChecked();
    expect(textbox('Tax residence 1: Tax identification number (TIN)')).toBeEnabled();
    await tabTo(checkbox(CONFIRMATION));
    await press('{space}');
    // neither a TIN nor the declaration: the form is not complete
    expect(button('Next')).toBeDisabled();
  });
});
