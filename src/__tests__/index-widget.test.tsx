// The widget entry registers <dfx-services> with the attributes a host page may set. This checks that the element
// exists after the entry ran and that an attribute such as invite reaches the widget's parameters.
import { act, waitFor } from '@testing-library/react';
import { WidgetParams } from '../App';

const mockWidget = jest.fn((_props: WidgetParams) => null);

jest.mock('../Main.widget', () => ({
  __esModule: true,
  default: (props: WidgetParams) => mockWidget(props),
}));
jest.mock('../index.css', () => ({}));

describe('index-widget', () => {
  beforeAll(() => {
    jest.isolateModules(() => {
      require('../index-widget');
    });
  });

  it('registers the dfx-services element', () => {
    expect(customElements.get('dfx-services')).toBeDefined();
  });

  it('hands the invite and wallet attributes to the widget', async () => {
    mockWidget.mockClear();
    const element = document.createElement('dfx-services');
    element.setAttribute('invite', 'Partner');
    element.setAttribute('wallet', 'Widget');

    await act(async () => document.body.append(element));

    await waitFor(() =>
      expect(mockWidget).toHaveBeenLastCalledWith(expect.objectContaining({ invite: 'Partner', wallet: 'Widget' })),
    );
    element.remove();
  });

  it('keeps an empty personal-iban attribute as set but empty', async () => {
    mockWidget.mockClear();
    const element = document.createElement('dfx-services');
    element.setAttribute('personal-iban', '');

    await act(async () => document.body.append(element));

    await waitFor(() => expect(mockWidget).toHaveBeenLastCalledWith(expect.objectContaining({ personalIban: '' })));
    element.remove();
  });
});
