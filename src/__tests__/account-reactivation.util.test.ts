import { DEACTIVATED_STATUS } from 'src/util/account-reactivation.util';

describe('account reactivation', () => {
  it('names the status the API stores for a deleted account', () => {
    expect(DEACTIVATED_STATUS).toBe('Deactivated');
  });
});
