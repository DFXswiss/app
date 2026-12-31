---
name: visual-baselines
description: Update the Playwright visual-regression baselines of this repository after a UI change. Use when a change alters the rendered UI, when a gate screenshot is new or missing, or when a visual test run reports a difference. Baselines are made outside the CI with scripts/visual/render.mjs, only in the pinned image.
---

# Visual baselines

The gate compares the app with the committed baselines in `e2e/screenshots/baseline/`. Baselines are
rendered only in one pinned image, outside the CI, and end in `-chromium-linux.png`. The rules are in
`CONTRIBUTING.md`, section "Visual regression tests (Playwright)"; this is the short procedure.

## Update the baselines of your branch

1. Finish the UI change and its spec in your checkout.
2. List the specs your change needs: the new or changed spec files of `e2e/` in the diff, and the specs
   whose comparison failed in the last visual run of the branch (its output names them):

   ```
   git diff --name-only --diff-filter=AM origin/develop...HEAD -- 'e2e/*.spec.ts'
   ```

3. Render them in the checkout you commit from. It needs Docker on an arm64 machine with 8 cores and
   16 GiB of memory. When the change touches only the screens of these specs, name them; their
   baselines change, every other one stays:

   ```
   node scripts/visual/render.mjs a.spec.ts b.spec.ts
   ```

   Otherwise render everything, in parts when it takes longer than the machine lives:

   ```
   node scripts/visual/render.mjs
   node scripts/visual/render.mjs --part 1/3
   ```

   After an error nothing has changed, unless it says that it stopped while replacing files: then
   `git status` shows the changed ones. Start the same call again.

4. The script lists every file it added, changed or removed. A spec that rendered nothing ends the run
   without a change, but within a spec that rendered, the baseline of a skipped test is removed. Look at
   every listed image. Only screens your change touches may differ. If another one changed, find the
   cause before you go on.
5. Commit the listed files, the removed ones included, with a signed commit.
6. Compare the new head outside the CI. This run, not the script, decides, and enters its row:

   ```
   node scripts/test-runs/start.js "visual/<name>"
   ```

   `node scripts/test-runs/touched.js origin/develop` names the runs the branch needs. No workflow renders
   or compares.

## Rules

- Never commit a screenshot taken outside the pinned image, and never run `--update-snapshots` for a gate
  spec yourself.
- A gate spec imports `test` and `expect` from `e2e/visual/fixtures.ts`, answers its API calls with
  `page.route` and sets no tolerance of its own.
- Fix the clock (`page.clock`) when the page shows today's date or a time span up to now. Wait for the
  last part of the page to appear before the screenshot.
- Specs in `e2e/visual/live-backend-specs.json` are not in the gate. No run compares their old
  `-chromium-darwin.png` baselines.
- A new or changed state of the DFX Web Wallet also needs its entry in `e2e/visual/passkey-catalog.json`
  (see `CONTRIBUTING.md`, "DFX Web Wallet coverage").
