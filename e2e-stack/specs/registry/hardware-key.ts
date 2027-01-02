import type { RouteClaim } from './types';

const claims: RouteClaim[] = [
  { path: '/hardware-key', spec: 'hardware-key.spec.ts' },
  { path: '/hardware-key/add', spec: 'hardware-key.spec.ts' },
  { path: '/hardware-key/approve', spec: 'hardware-key.spec.ts' },
  { path: '/admin/hardware-keys', spec: 'hardware-key.spec.ts' },
];

export default claims;
