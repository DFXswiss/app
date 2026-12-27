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
2. List the specs your change needs: the new or changed spec files of `e2e/` in the diff, and the specs
   whose comparison failed in the last `visual.yml` run of the branch:

   ```
   git diff --name-only --diff-filter=AM origin/develop...HEAD -- 'e2e/*.spec.ts'
   gh run view <run id> --repo DFXswiss/app --log-failed | grep -o 'e2e/[a-z0-9-]*\.spec\.ts' | sort -u
   ```

3. Start the update by hand. No label, comment or push starts it. When the change touches only the
   screens of these specs (at most 15), render only them; their baselines change, every other one stays:

   ```
   gh workflow run visual-update.yml --repo DFXswiss/app --ref <branch> -f specs='a.spec.ts b.spec.ts'
   ```

   Otherwise, or for more specs, render everything:

   ```
   gh workflow run visual-update.yml --repo DFXswiss/app --ref <branch>
   ```

   When a shard or part fails for a reason outside your change, continue the run with
   `gh run rerun <run id> --repo DFXswiss/app --failed` (only the failed shards render again, the green
   ones keep their screenshots). The green shards' screenshots are kept for seven days; after that, or
   after a push of the branch, which cancels the run, start a new one. A full run that fails in every
   shard (for example a broken install) runs all remaining shards; cancel it with
   `gh run cancel <run id> --repo DFXswiss/app`.

4. The workflow commits the changed and new baselines to the branch and removes the ones no test takes
   any more (in a partial run only those of the named specs). A named spec that rendered nothing keeps
   its baselines, but within a spec that rendered, the baseline of a test that was skipped or failed to
   capture is removed, in a partial run as in a full one. Pull that commit before you continue.
5. Look at every changed image in the pull-request diff. Only screens your change touches may differ. If
   another one changed, find the cause before you go on.
6. Compare the new head. This run, not the update, decides:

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
  (see `CONTRIBUTING.md`, "DFX Web Wallet coverage").
