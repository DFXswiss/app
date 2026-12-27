import { launchedAtRootWithQuery, rememberLaunchUrl } from '../util/launch-url';

it('remembers a root launch with a query string', () => {
  rememberLaunchUrl('/', '?mode=buy');

  expect(launchedAtRootWithQuery()).toBe(true);
});

it('does not remember a bare root launch as a root launch with a query string', () => {
  rememberLaunchUrl('/', '');

  expect(launchedAtRootWithQuery()).toBe(false);
});

it('does not treat a lone query marker as a query string', () => {
  rememberLaunchUrl('/', '?');

  expect(launchedAtRootWithQuery()).toBe(false);
});

it('does not remember a deep-link query as a root launch with a query string', () => {
  rememberLaunchUrl('/buy', '?session=x');

  expect(launchedAtRootWithQuery()).toBe(false);
});

it('replaces the snapshot when another standalone app start is simulated', () => {
  rememberLaunchUrl('/', '?mode=buy');
  rememberLaunchUrl('/', '');

  expect(launchedAtRootWithQuery()).toBe(false);
});
