import type { Page } from '@playwright/test';
import { gotoWithSession, loginAs, type TestRole } from './auth';
import { followSwitch } from './follow-switch';
import { expectUnknownPage } from './switch-off';

/**
 * The switch `internalPages` off: a session of `role`, which may open the staff pages `paths` while the switch is on,
 * gets for each of them what the app shows for an unknown path. The unknown path is one of the root: a sibling of a
 * staff page can be a staff page itself (`/compliance/user/:id`).
 */
export async function expectStaffPagesClosed(page: Page, role: TestRole, paths: readonly string[]): Promise<void> {
  const { jwt } = await loginAs(role);
  await gotoWithSession(page, '/', jwt);
  for (const path of paths) {
    await expectUnknownPage(
      page,
      process.env.E2E_FRONTEND_URL ?? 'http://frontend.e2e.test',
      path,
      '/e2e-no-such-page',
    );
  }
}

/**
 * The switch `internalPages` in the switch set of the run, followed and recorded for the running case. On: true, and the
 * case goes on. Off: `paths` are proven closed (expectStaffPagesClosed), the answer is false, and the case ends there; it
 * never skips.
 */
export async function staffPagesOn(page: Page, role: TestRole, ...paths: string[]): Promise<boolean> {
  if (followSwitch('internalPages')) return true;
  await expectStaffPagesClosed(page, role, paths);
  return false;
}
