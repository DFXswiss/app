import { act, render, screen } from '@testing-library/react';
import { ApexOptions } from 'apexcharts';
import { ComponentProps } from 'react';
import LazyChart, { LAZY_CHART_MARGIN, scrollParent } from 'src/components/dashboard/lazy-chart';
import { ThemeContextProvider } from 'src/contexts/theme.context';

const drawn: ApexOptions[] = [];

jest.mock('react-apexcharts', () => ({
  __esModule: true,
  default: (props: { type: string; height: number; options: ApexOptions }) => {
    drawn.push(props.options);
    return <div data-testid="apex-chart" data-type={props.type} data-height={props.height} />;
  },
}));

// The `mounted` event ApexCharts sends once it has drawn the chart.
const mount = (options: ApexOptions | undefined): void =>
  act(() => options?.chart?.events?.mounted?.({ id: 'chart' }, { config: true }));

describe('LazyChart', () => {
  const original = global.IntersectionObserver;
  let callback: IntersectionObserverCallback | undefined;
  let options: IntersectionObserverInit | undefined;
  let observed: Element[];
  let disconnect: jest.Mock;

  const install = (): void => {
    observed = [];
    disconnect = jest.fn();
    global.IntersectionObserver = class {
      constructor(next: IntersectionObserverCallback, init?: IntersectionObserverInit) {
        callback = next;
        options = init;
      }
      observe(element: Element): void {
        observed.push(element);
      }
      disconnect = disconnect;
    } as unknown as typeof IntersectionObserver;
  };

  const intersect = (isIntersecting: boolean): void =>
    act(() => callback?.([{ isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver));

  beforeEach(() => {
    drawn.length = 0;
  });

  afterEach(() => {
    global.IntersectionObserver = original;
    callback = undefined;
    options = undefined;
  });

  it('draws the chart at once without IntersectionObserver and is drawing until ApexCharts reports it drawn', () => {
    delete (global as { IntersectionObserver?: unknown }).IntersectionObserver;

    render(<LazyChart type="area" height={250} series={[]} options={{ colors: ['#22c55e'] }} />);

    const chart = screen.getByTestId('apex-chart');
    expect(chart).toHaveAttribute('data-type', 'area');
    expect(screen.queryByTestId('lazy-chart-placeholder')).toBeNull();
    expect(drawn[0].colors).toEqual(['#22c55e']);
    expect(chart.parentElement).toHaveAttribute('data-drawing');

    mount(drawn[drawn.length - 1]);
    expect(chart.parentElement).not.toHaveAttribute('data-drawing');
  });

  it('keeps the own mounted event and the other options of the chart', () => {
    delete (global as { IntersectionObserver?: unknown }).IntersectionObserver;
    const mounted = jest.fn();
    const animationEnd = jest.fn();

    render(
      <LazyChart
        type="line"
        height={250}
        series={[]}
        options={{ chart: { stacked: true, events: { mounted, animationEnd } } }}
      />,
    );

    const [chartOptions] = drawn;
    expect(chartOptions.chart).toMatchObject({ stacked: true });
    expect(chartOptions.chart?.events?.animationEnd).toBe(animationEnd);
    mount(chartOptions);
    expect(mounted).toHaveBeenCalledWith({ id: 'chart' }, { config: true });
    expect(screen.getByTestId('apex-chart').parentElement).not.toHaveAttribute('data-drawing');
  });

  it('draws without animation, so the chart is complete when ApexCharts reports it drawn', () => {
    delete (global as { IntersectionObserver?: unknown }).IntersectionObserver;

    render(
      <LazyChart
        type="area"
        height={250}
        series={[]}
        options={{ chart: { animations: { enabled: true, speed: 800, dynamicAnimation: { enabled: true } } } }}
      />,
    );

    expect(drawn[0].chart?.animations).toEqual({ enabled: false, speed: 800, dynamicAnimation: { enabled: true } });
  });

  it('gives a height in percent to the element around the chart, and none for a height in pixels', () => {
    delete (global as { IntersectionObserver?: unknown }).IntersectionObserver;

    const { unmount } = render(<LazyChart type="area" height="100%" series={[]} />);
    expect(screen.getByTestId('apex-chart').parentElement).toHaveStyle({ height: '100%' });
    unmount();

    render(<LazyChart type="area" height={250} series={[]} />);
    expect(screen.getByTestId('apex-chart').parentElement).not.toHaveAttribute('style');
  });

  it('draws a chart without options', () => {
    delete (global as { IntersectionObserver?: unknown }).IntersectionObserver;

    render(<LazyChart type="bar" height={100} series={[]} />);

    expect(drawn[0].chart?.animations).toEqual({ enabled: false });

    mount(drawn[0]);
    expect(screen.getByTestId('apex-chart').parentElement).not.toHaveAttribute('data-drawing');
  });

  describe('in dark mode', () => {
    beforeEach(() => {
      delete (global as { IntersectionObserver?: unknown }).IntersectionObserver;
      window.localStorage.setItem('dfx.srv.darkMode', 'true');
    });

    afterEach(() => window.localStorage.clear());

    const theme = (props: Partial<ComponentProps<typeof LazyChart>>): ApexOptions['theme'] => {
      render(<LazyChart type="area" height={250} series={[]} {...props} />, { wrapper: ThemeContextProvider });
      return drawn[0].theme;
    };

    it('draws a chart without options dark', () => {
      expect(theme({})).toEqual({ mode: 'dark' });
    });

    const monochrome = { color: '#092f62', enabled: true, shadeIntensity: 0.5 };

    it('gives a single-colour chart a colour that shows on the dark ground and keeps its other theme options', () => {
      const options: ApexOptions = { theme: { palette: 'palette2', monochrome } };
      expect(theme({ options })).toEqual({
        mode: 'dark',
        palette: 'palette2',
        monochrome: { color: '#5A81BB', enabled: true, shadeIntensity: 0.5 },
      });
      expect(options.theme?.monochrome).toEqual({ color: '#092f62', enabled: true, shadeIntensity: 0.5 });
    });

    it('leaves a chart that chose its theme alone', () => {
      expect(theme({ options: { theme: { mode: 'light', monochrome } } })).toEqual({ mode: 'light', monochrome });
    });

    it('keeps the colour of a single-colour chart in light mode', () => {
      window.localStorage.setItem('dfx.srv.darkMode', 'false');
      expect(theme({ options: { theme: { monochrome } } })).toEqual({ monochrome });
    });

    it('leaves a chart on an always light surface alone', () => {
      expect(theme({ alwaysLight: true })).toBeUndefined();
    });
  });

  it('holds the place with the chart height until the chart comes near the visible area of the window', () => {
    install();

    render(<LazyChart type="line" height={300} series={[]} options={{}} />);

    const placeholder = screen.getByTestId('lazy-chart-placeholder');
    expect(placeholder).toHaveStyle({ height: '300px' });
    expect(placeholder).toHaveAttribute('data-drawing');
    expect(observed).toEqual([placeholder]);
    expect(options).toEqual({ root: null, rootMargin: LAZY_CHART_MARGIN });
    expect(screen.queryByTestId('apex-chart')).toBeNull();

    intersect(false);
    expect(screen.queryByTestId('apex-chart')).toBeNull();

    intersect(true);
    expect(screen.getByTestId('apex-chart')).toHaveAttribute('data-height', '300');
    expect(screen.queryByTestId('lazy-chart-placeholder')).toBeNull();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('counts the margin from the element that scrolls the chart', () => {
    install();

    render(
      <div data-testid="scroller" style={{ overflowY: 'auto' }}>
        <div>
          <LazyChart type="line" height={300} series={[]} options={{}} />
        </div>
      </div>,
    );

    expect(options).toEqual({ root: screen.getByTestId('scroller'), rootMargin: LAZY_CHART_MARGIN });
  });

  it('stops observing when it leaves the page before it was drawn', () => {
    install();

    const { unmount } = render(<LazyChart type="area" height={250} series={[]} options={{}} />);
    unmount();

    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  describe('scrollParent', () => {
    it.each(['auto', 'scroll'])('finds the nearest ancestor that scrolls with overflow %s', (overflowY) => {
      const outer = document.createElement('div');
      outer.style.overflowY = 'auto';
      const inner = document.createElement('div');
      inner.style.overflowY = overflowY;
      const plain = document.createElement('div');
      const element = document.createElement('div');
      outer.appendChild(inner).appendChild(plain).appendChild(element);
      document.body.appendChild(outer);

      expect(scrollParent(element)).toBe(inner);

      outer.remove();
    });

    it('gives null, the window, when no ancestor scrolls', () => {
      const element = document.createElement('div');
      document.body.appendChild(document.createElement('div')).appendChild(element);

      expect(scrollParent(element)).toBeNull();

      element.parentElement?.remove();
    });
  });
});
