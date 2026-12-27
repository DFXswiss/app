/**
 * Stops a run whose app images were built with another switch set than the run follows (global.setup.ts). Every build
 * serves the name of its set as /e2e-switch-set.txt; feature-switches.unit.spec.ts runs each answer of an image.
 *
 * @param builds the address of each app service, by its name in compose.yml
 * @param expected the switch set of the run
 */
export async function checkSwitchSetOfTheBuilds(
  builds: Readonly<Record<string, string>>,
  expected: string,
): Promise<void> {
  for (const [service, base] of Object.entries(builds)) {
    const response = await fetch(`${base}/e2e-switch-set.txt`);
    const built = response.ok ? (await response.text()).trim() : `HTTP ${response.status}`;
    // An image without the file answers with the start page of the app.
    if (built.startsWith('<')) {
      throw new Error(`${service} serves no /e2e-switch-set.txt: its image is older than E2E_SWITCH_SET`);
    }
    if (built !== expected) {
      throw new Error(
        `${service} was built with the switch set '${built}', the run follows '${expected}' (E2E_SWITCH_SET)`,
      );
    }
  }
}
