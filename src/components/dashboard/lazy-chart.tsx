import { ComponentProps, useEffect, useState } from 'react';
import Chart from 'react-apexcharts';

type ChartProps = ComponentProps<typeof Chart>;

// A chart this close to the visible area is drawn before it scrolls in.
export const LAZY_CHART_MARGIN = '200px';

// Draws an ApexChart only once its place comes near the visible area, so a page with many charts draws the visible ones
// at once and not all of them in one go, within the 100 ms of a page. Until then a placeholder of the same height
// holds the layout. Without IntersectionObserver the chart is drawn at once.
export default function LazyChart(props: ChartProps): JSX.Element {
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined');
  const [placeholder, setPlaceholder] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!placeholder) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setVisible(true);
      },
      { rootMargin: LAZY_CHART_MARGIN },
    );
    observer.observe(placeholder);

    return () => observer.disconnect();
  }, [placeholder]);

  if (visible) return <Chart {...props} />;

  return <div ref={setPlaceholder} data-testid="lazy-chart-placeholder" style={{ height: props.height }} />;
}
