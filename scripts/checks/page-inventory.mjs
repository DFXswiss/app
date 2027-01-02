/*
 * docs/page-inventory.csv names every route of src/App.tsx once, with the screen file it shows, and nothing else. The
 * routes are parsed (scripts/response-times/routes.js), so a new, moved or removed page is red until the list follows.
 *
 *   node scripts/checks/page-inventory.mjs   (npm run design:pages)
 *
 * Columns: `route` as in docs/response-times.csv, `screen`, `audience`, `states` the code shows (`error` with its way to
 * try again, where it has one), `visual_tests` (e2e/, with baselines), `stack_test` (e2e-stack/specs/: first the spec
 * that claims the route; for a pilot and its neighbours also every other one that opens the page by its address, besides
 * the sweep of response-times.spec.ts), `screen_lines` and `component_lines` (the components it imports)
 * when the row was written, `contains`, where "library n" counts the components of @dfx.swiss/react-components, `risks`,
 * `status`, `reason` of an excluded page, and `order`, the step in which an open page moves to DESIGN.md. Several values
 * in one field stand apart by "; ", so no field needs quotes. Judged are only the route, the screen, the audience, the
 * status, the reason and the order.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT, runEntry } from '../design/generate.mjs';
import routes from '../response-times/routes.js';

export const LIST = 'docs/page-inventory.csv';
const ROUTER = 'src/App.tsx';
const COLUMNS = [
  'route',
  'screen',
  'audience',
  'states',
  'visual_tests',
  'stack_test',
  'screen_lines',
  'component_lines',
  'contains',
  'risks',
  'status',
  'reason',
  'order',
];
const AUDIENCES = ['customer', 'staff', 'vip-partner', 'own brand'];
const STATUSES = ['open', 'pilot', 'done', 'excluded'];

// Every route with the file it shows; a route that only redirects shows none. What the parser would leave out, and a path
// that is both a page and a redirect, is an error: no row could describe it.
export function screensOfRouter(text) {
  const [empty] = routes.emptyRoutesOfSource(text);
  if (empty) throw new Error(`${ROUTER}: ${empty} has neither an element nor children nor a loader`);
  const pages = new Map(
    [...routes.screensOfSource(text)].map(([route, screens]) => [
      route,
      screens.map(({ module }) => `${join('src', module)}.tsx`),
    ]),
  );
  const redirects = routes.redirectsOfSource(text);
  const both = redirects.find((route) => pages.has(route));
  if (both) throw new Error(`${ROUTER}: ${both} is a page and a redirect`);
  return new Map([...pages, ...redirects.map((route) => [route, ['']])]);
}

export function readRows(text) {
  const [head, ...lines] = text.replace(/\n+$/, '').split('\n');
  if (head !== COLUMNS.join(',')) throw new Error(`${LIST}: the first line is not ${COLUMNS.join(',')}`);
  return lines.map((line) => {
    const values = line.split(',');
    if (values.length !== COLUMNS.length) throw new Error(`${LIST}: not ${COLUMNS.length} fields: ${line}`);
    return Object.fromEntries(COLUMNS.map((column, index) => [column, values[index]]));
  });
}

function problemsOfRow({ route, screen, audience, status, reason, order }, screens, exists) {
  if (!screens) return [`${route}: no route of ${ROUTER}, remove the row`];
  const problems = [];
  if (screen && !exists(screen)) problems.push(`${route}: the file ${screen} does not exist`);
  else if (!screens.includes(screen)) problems.push(`${route}: shows ${screens.join(' ')}, not ${screen || 'nothing'}`);
  if (!AUDIENCES.includes(audience)) problems.push(`${route}: audience is none of ${AUDIENCES.join(', ')}`);
  if (!STATUSES.includes(status)) problems.push(`${route}: status is none of ${STATUSES.join(', ')}`);
  if (status === 'excluded') {
    if (!/^\S(.*\S)?$/.test(reason)) problems.push(`${route}: an excluded page needs a reason without outer space`);
  } else if (reason) problems.push(`${route}: only an excluded page has a reason`);
  if (['excluded', 'done'].includes(status)) {
    if (order) problems.push(`${route}: an excluded or done page has no order`);
  } else if (!/^[1-9]\d*$/.test(order)) problems.push(`${route}: the order is not a positive whole number`);
  return problems;
}

export function findProblems(rows, screensByRoute, exists) {
  const listed = rows.map(({ route }) => route);
  const missing = [...screensByRoute.keys()].filter((route) => !listed.includes(route));
  const twice = listed.filter((route, index) => listed.indexOf(route) !== index);
  return [
    ...missing.map((route) => `${route}: a route of ${ROUTER} without a row, add it to ${LIST}`),
    ...twice.map((route) => `${route}: more than one row`),
    ...rows.flatMap((row) => problemsOfRow(row, screensByRoute.get(row.route), exists)),
  ];
}

export function main({ root = REPO_ROOT, log = console.log, error = console.error } = {}) {
  const read = (file) => readFileSync(join(root, file), 'utf8');
  const rows = readRows(read(LIST));
  const problems = findProblems(rows, screensOfRouter(read(ROUTER)), (file) => existsSync(join(root, file)));
  for (const problem of problems) error(problem);
  if (!problems.length) log(`${LIST}: ${rows.length} routes, each with its screen`);
  return problems.length ? 1 : 0;
}

runEntry(import.meta.url, process.argv[1], main);
