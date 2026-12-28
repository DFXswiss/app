// CustodyAssets lives in a module of its own, so the home screen reads it without pulling the lazily loaded
// connect-address screen into the entry chunk (#1181).
import { readFileSync } from 'fs';
import { join } from 'path';
import { CustodyAssets } from '../components/home/wallet/custody-assets';

describe('CustodyAssets', () => {
  it('lists the assets of the custody sign-up', () => {
    expect(CustodyAssets).toEqual(['ZCHF', 'FPS', 'DEPSPresale']);
  });

  it('is what the home screen reads, not the connect-address screen', () => {
    const home = readFileSync(join(__dirname, '../screens/home.screen.tsx'), 'utf8');

    expect(home).toContain("from 'src/components/home/wallet/custody-assets'");
    expect(home).not.toMatch(/from ['"][^'"]*wallet\/connect-address['"]/);
  });
});
