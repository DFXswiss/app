// Last step of scripts/visual/render.mjs in its container (keep-matching.config.ts): keeps the committed
// baselines the gate still accepts. The logic is scripts/visual/keep-matching.cjs (tested by node --test);
// this spec only gives it Playwright's comparator, toMatchSnapshot at the gate's threshold.
import { expect, test } from '@playwright/test';
import { keepMatching } from './keep-matching.cjs';

test('keep the committed baselines that still match', () => {
  const { kept, changed } = keepMatching({
    committedDir: process.env.COMMITTED_DIR ?? '',
    renderedDir: process.env.RENDERED_DIR ?? '',
    snapshotDir: process.env.KEEP_SNAPSHOT_DIR ?? '/tmp/visual-keep-snapshots',
    matches: (rendered, snapshot) => {
      try {
        expect(rendered).toMatchSnapshot(snapshot);
        return true;
      } catch {
        return false;
      }
    },
  });
  console.log(`kept ${kept.length} committed baselines that still match, ${changed.length} changed`);
  for (const name of changed) console.log(`changed: ${name}`);
});
