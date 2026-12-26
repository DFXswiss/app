---
name: visual-baselines
description: Update the Playwright visual-regression baselines of this repository after a UI change. Use when a change alters the rendered UI, when a gate screenshot is new or missing, or when the visual regression run reports a difference. Baselines are made in CI, never on a local machine.
---

# Visual baselines

The gate compares the app with the committed baselines in `e2e/screenshots/baseline/`. Baselines are
rendered only in CI, in one pinned image, and end in `-chromium-linux.png`. The rules are in
`CONTRIBUTING.md`, section "Visual regression tests (Playwright)"; this is the short procedure.

## Update the baselines of your branch

1. Commit and push the UI change and its spec. The branch must be in this repository; for a fork, run
   the same workflow in the fork.
2. Start the update by hand. No label, comment or push starts it:

   ```
   gh workflow run visual-update.yml --repo DFXswiss/app --ref <branch>
   ```

3. The workflow commits the changed and new baselines to the branch and removes the ones no test takes
   any more. Pull that commit before you continue.
4. Look at every changed image in the pull-request diff. Only screens your change touches may differ. If
   another one changed, find the cause before you go on.
5. Compare the new head:

   ```
   gh workflow run visual.yml --repo DFXswiss/app --ref <branch>
   ```

   When it fails, its `visual-diff-*` artifact holds the expected, actual and diff images.

## Rules

- Never commit a screenshot from your own machine, and never run `--update-snapshots` for a gate spec.
- A gate spec imports `test` and `expect` from `e2e/visual/fixtures.ts`, answers its API calls with
  `page.route` and sets no tolerance of its own.
- Fix the clock (`page.clock`) when the page shows today's date or a time span up to now. Wait for the
  last part of the page to appear before the screenshot.
- Specs in `e2e/visual/live-backend-specs.json` are not in the gate. No CI run compares their old
  `-chromium-darwin.png` baselines.
- A new or changed state of the DFX Web Wallet also needs its entry in `e2e/visual/passkey-catalog.json`
  (see `CONTRIBUTING.md`, "Passkey wallet coverage").
