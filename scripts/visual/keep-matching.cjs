'use strict';

// Keeps the committed baselines the gate still accepts (render job of .github/workflows/visual-update.yml,
// through keep-matching.spec.ts). The render shards render every screenshot anew; a page renders a few
// pixels differently on another runner machine (dithering, edges), within the gate's threshold. Without
// this step every update run would rewrite such baselines of screens the change does not touch.
//
// For each rendered `*-chromium-linux.png` with a committed version, `matches(renderedBytes, snapshotName)`
// decides, with the committed file copied to `<snapshotDir>/<snapshotName>` (Playwright's toMatchSnapshot
// at the gate's threshold in the spec). A match puts the committed bytes back, so the commit job sees no
// change; a real difference keeps the new file; a file without a committed version is new and stays.

const fs = require('node:fs');
const path = require('node:path');

const LINUX = /-chromium-linux\.png$/;

function keepMatching({ committedDir, renderedDir, snapshotDir, matches }) {
  for (const [name, dir] of [
    ['COMMITTED_DIR', committedDir],
    ['RENDERED_DIR', renderedDir],
  ]) {
    if (!dir || !fs.existsSync(dir)) throw new Error(`${name} does not exist: ${String(dir)}`);
  }
  fs.rmSync(snapshotDir, { recursive: true, force: true });
  fs.mkdirSync(snapshotDir, { recursive: true });

  const kept = [];
  const changed = [];
  const names = fs
    .readdirSync(renderedDir)
    .filter((name) => LINUX.test(name))
    .sort();
  names.forEach((name, index) => {
    const committed = path.join(committedDir, name);
    if (!fs.existsSync(committed)) return;
    // Playwright's snapshot path template turns the dots of a name into dashes, so each pair gets a number.
    const snapshot = `${index}.png`;
    fs.copyFileSync(committed, path.join(snapshotDir, snapshot));
    const rendered = path.join(renderedDir, name);
    if (matches(fs.readFileSync(rendered), snapshot)) {
      fs.copyFileSync(committed, rendered);
      kept.push(name);
    } else {
      changed.push(name);
    }
  });
  return { kept, changed };
}

module.exports = { LINUX, keepMatching };
