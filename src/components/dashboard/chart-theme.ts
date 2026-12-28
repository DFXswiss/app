import { ApexOptions } from 'apexcharts';

/** The theme and the grid colour of a dashboard chart. A light chart keeps the default theme of ApexCharts. */
export function chartTheme(dark?: boolean): ApexOptions {
  return dark
    ? { theme: { mode: 'dark' }, grid: { borderColor: '#0A355C' } } // dfxBlue.500
    : { grid: { borderColor: '#e5e7eb' } };
}
