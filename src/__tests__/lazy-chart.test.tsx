import { act, render, screen } from '@testing-library/react';
import LazyChart, { LAZY_CHART_MARGIN } from 'src/components/dashboard/lazy-chart';

jest.mock('react-apexcharts', () => ({
  __esModule: true,
  default: (props: { type: string; height: number }) => (
    <div data-testid="apex-chart" data-type={props.type} data-height={props.height} />
  ),
}));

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

  afterEach(() => {
    global.IntersectionObserver = original;
    callback = undefined;
    options = undefined;
  });

  it('draws the chart at once without IntersectionObserver', () => {
    delete (global as { IntersectionObserver?: unknown }).IntersectionObserver;

    render(<LazyChart type="area" height={250} series={[]} options={{}} />);

    expect(screen.getByTestId('apex-chart')).toHaveAttribute('data-type', 'area');
    expect(screen.queryByTestId('lazy-chart-placeholder')).toBeNull();
  });

  it('holds the place with the chart height until the chart comes near the visible area', () => {
    install();

    render(<LazyChart type="line" height={300} series={[]} options={{}} />);

    const placeholder = screen.getByTestId('lazy-chart-placeholder');
    expect(placeholder).toHaveStyle({ height: '300px' });
    expect(observed).toEqual([placeholder]);
    expect(options).toEqual({ rootMargin: LAZY_CHART_MARGIN });
    expect(screen.queryByTestId('apex-chart')).toBeNull();

    intersect(false);
    expect(screen.queryByTestId('apex-chart')).toBeNull();

    intersect(true);
    expect(screen.getByTestId('apex-chart')).toHaveAttribute('data-height', '300');
    expect(screen.queryByTestId('lazy-chart-placeholder')).toBeNull();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('stops observing when it leaves the page before it was drawn', () => {
    install();

    const { unmount } = render(<LazyChart type="area" height={250} series={[]} options={{}} />);
    unmount();

    expect(disconnect).toHaveBeenCalledTimes(1);
  });
});
