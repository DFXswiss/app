// Keeps the committed baselines the gate still accepts. The render shards of visual-update.yml render every
// screenshot anew; a page renders a few pixels differently on another runner machine (dithering, edges),
// within the gate's threshold. Without this step every update run would rewrite such baselines of screens
// the change does not touch. For each rendered `*-chromium-linux.png` that has a committed version
// (COMMITTED_DIR), it compares the two with Playwright's own comparator at the gate's threshold
// (keep-matching.config.ts) and, when they match, puts the committed bytes back into RENDERED_DIR, so the
// commit job sees no change. A real difference keeps the new file.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const COMMITTED_DIR = process.env.COMMITTED_DIR ?? '';
const RENDERED_DIR = process.env.RENDERED_DIR ?? '';
const SNAPSHOT_DIR = process.env.KEEP_SNAPSHOT_DIR ?? '/tmp/visual-keep-snapshots';

test('keep the committed baselines that still match', () => {
  expect(fs.existsSync(COMMITTED_DIR), `COMMITTED_DIR ${COMMITTED_DIR}`).toBe(true);
  expect(fs.existsSync(RENDERED_DIR), `RENDERED_DIR ${RENDERED_DIR}`).toBe(true);
  fs.rmSync(SNAPSHOT_DIR, { recursive: true, force: true });
  fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });

  const names = fs.readdirSync(RENDERED_DIR).filter((name) => name.endsWith('-chromium-linux.png'));
  const kept: string[] = [];
  const changed: string[] = [];
  names.forEach((name, index) => {
    const committed = path.join(COMMITTED_DIR, name);
    if (!fs.existsSync(committed)) return;
    // Snapshot names lose their dots in Playwright's path template, so each pair is compared under a number.
    fs.copyFileSync(committed, path.join(SNAPSHOT_DIR, `${index}.png`));
    const rendered = path.join(RENDERED_DIR, name);
    try {
      expect(fs.readFileSync(rendered)).toMatchSnapshot(`${index}.png`);
      fs.copyFileSync(committed, rendered);
      kept.push(name);
    } catch {
      changed.push(name);
    }
  });
  console.log(`kept ${kept.length} committed baselines that still match, ${changed.length} changed`);
  for (const name of changed) console.log(`changed: ${name}`);
});
