import { ApexOptions } from 'apexcharts';
import { ComponentProps, type JSX, useEffect, useMemo, useState } from 'react';
import Chart from 'react-apexcharts';
import { useThemeContext } from 'src/contexts/theme.context';

type ChartProps = ComponentProps<typeof Chart> & {
  /** The chart stands on a surface that stays light in dark mode. */
  alwaysLight?: boolean;
};

// A chart this close to the visible area is drawn before it scrolls in.
export const LAZY_CHART_MARGIN = '200px';

// The element that scrolls the chart: the visible area the margin counts from. The layout scrolls its content in an
// element of its own (src/components/layout.tsx), which clips the chart before the window does; without such an element
// (null) it is the window.
export function scrollParent(element: Element): Element | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = window.getComputedStyle(node);
    if (overflowY === 'auto' || overflowY === 'scroll') return node;
  }
  return null;
}

// The options with a `mounted` event that reports the first drawing, besides the chart's own one, and without the
// animation: ApexCharts sends `mounted` once it has drawn, but an animated chart then still grows in for 800 ms, longer
// than a page may take. Without it, every path is drawn at its end state before `mounted`.
function withDrawn(options: ApexOptions | undefined, onDrawn: () => void): ApexOptions {
  const mounted = options?.chart?.events?.mounted;
  return {
    ...options,
    chart: {
      ...options?.chart,
      animations: { ...options?.chart?.animations, enabled: false },
      events: {
        ...options?.chart?.events,
        mounted: (chart: unknown, config?: unknown) => {
          onDrawn();
          mounted?.(chart, config);
        },
      },
    },
  };
}

// The colour of a single-colour chart in dark mode (dfxBlue.300): the dark blue it has in light mode would vanish.
const MONOCHROME_IN_DARK = '#5A81BB';

// The options in the dark theme of ApexCharts, unless the chart chose a theme itself.
function inDark(options: ApexOptions | undefined): ApexOptions {
  const theme: ApexOptions['theme'] = { mode: 'dark', ...options?.theme };
  if (theme.mode === 'dark' && theme.monochrome) theme.monochrome = { ...theme.monochrome, color: MONOCHROME_IN_DARK };
  return { ...options, theme };
}

// Draws an ApexChart only once its place comes near the visible area, so a page with many charts draws the visible ones
// at once and not all of them in one go, within the maximum response time of the page. Until then a placeholder of the
// same height holds the layout. Without IntersectionObserver the chart is drawn at once. Until the chart is drawn, its
// element carries `data-drawing`: the page measurement (e2e-stack/specs/response-times.spec.ts) waits for every such
// element in view.
export default function LazyChart({ alwaysLight, ...props }: ChartProps): JSX.Element {
  const { isDark } = useThemeContext();
  const dark = isDark && !alwaysLight;
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined');
  const [drawn, setDrawn] = useState(false);
  const [placeholder, setPlaceholder] = useState<HTMLDivElement | null>(null);
  const options = useMemo(
    () => withDrawn(dark ? inDark(props.options) : props.options, () => setDrawn(true)),
    [props.options, dark],
  );

  useEffect(() => {
    if (!placeholder) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setVisible(true);
      },
      { root: scrollParent(placeholder), rootMargin: LAZY_CHART_MARGIN },
    );
    observer.observe(placeholder);

    return () => observer.disconnect();
  }, [placeholder]);

  // A height in percent counts from the element around the chart, so that element takes it too; a height in pixels is
  // the chart's own.
  if (visible)
    return (
      <div
        data-drawing={drawn ? undefined : ''}
        style={typeof props.height === 'string' ? { height: props.height } : undefined}
      >
        <Chart {...props} options={options} />
      </div>
    );

  return (
    <div ref={setPlaceholder} data-testid="lazy-chart-placeholder" data-drawing="" style={{ height: props.height }} />
  );
}
