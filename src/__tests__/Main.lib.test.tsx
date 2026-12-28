// called while Main.lib is imported: a jest.fn of the factory, read from the module registry in the test
jest.mock('../util/client-error', () => ({
  markEmbedded: jest.fn(),
}));

// the order of the session reset and the App render within one render pass, and the props App gets
const mockRenderOrder: string[] = [];
const mockAppProps: any[] = [];
jest.mock('../hooks/widget-session.hook', () => ({
  useWidgetSessionReset: () => mockRenderOrder.push('reset'),
}));

jest.mock('../App', () => ({
  __esModule: true,
  default: function AppStub(props: any) {
    mockRenderOrder.push('app');
    mockAppProps.push(props);
    return <div data-testid="app-stub" />;
  },
}));

jest.mock('react-router-dom', () => ({
  createMemoryRouter: jest.fn(),
}));

import { render, screen } from '@testing-library/react';
import { createMemoryRouter } from 'react-router-dom';
import MainLib from '../Main.lib';

describe('MainLib', () => {
  beforeEach(() => {
    mockRenderOrder.length = 0;
    mockAppProps.length = 0;
  });

  it('marks the build as embedded when it is imported', () => {
    // mocks are reset before each test, so import a fresh copy here instead of counting the import above
    let isolatedMarkEmbedded: jest.Mock | undefined;
    jest.isolateModules(() => {
      /* eslint-disable @typescript-eslint/no-var-requires */
      require('../Main.lib');
      isolatedMarkEmbedded = require('../util/client-error').markEmbedded;
      /* eslint-enable @typescript-eslint/no-var-requires */
    });

    expect(isolatedMarkEmbedded).toHaveBeenCalledTimes(1);
  });

  it('renders App with a memory router and the props as widget params, and keeps the font link', () => {
    const { container } = render(<MainLib wallet="Partner" lang="de" />);

    expect(screen.getByTestId('app-stub')).toBeInTheDocument();
    expect(mockAppProps[0].routerFactory).toBe(createMemoryRouter);
    expect(mockAppProps[0].params).toEqual({ wallet: 'Partner', lang: 'de' });
    const links = Array.from(container.querySelectorAll('link'));
    expect(links.some((link) => (link.getAttribute('href') ?? '').includes('fonts.googleapis.com'))).toBe(true);
  });

  it('runs the widget session reset before App renders, on every render (SEC-076)', () => {
    const { rerender } = render(<MainLib lang="en" />);
    rerender(<MainLib lang="de" />);

    // the hook itself limits the reset to the first render of a mount (widget-session.hook.test.ts)
    expect(mockRenderOrder).toEqual(['reset', 'app', 'reset', 'app']);
  });
});
