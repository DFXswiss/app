import type { RouteClaim } from './types';

const claims: RouteClaim[] = [
  { path: '/routes', spec: 'payment-links.spec.ts' },
  { path: '/pl', spec: 'payment-links.spec.ts' },
  { path: '/pl/assign', spec: 'payment-links.spec.ts' },
  { path: '/pl/pos', spec: 'payment-links.spec.ts' },
  { path: '/pl/result', spec: 'payment-links.spec.ts' },
  // its only case moved to the shared file (the redirect of the old address, opened without a session)
  { path: '/payment-link', spec: 'shared/payment-link-pages.spec.ts' },
  { path: '/invoice', spec: 'payment-links.spec.ts' },
];

export default claims;
