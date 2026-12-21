#!/bin/sh
# The builds of the frontend-pages service (e2e-stack/images/frontend-pages/Dockerfile), one after the other, so the
# image build never runs two bundlers at once:
#
#   a        the commit under test, as the other app builds of this harness build it (the switch set of the run,
#            REACT_APP_FEATURE_ENV: test.json or prd.json).
#   b        the next deploy: the same commit with one change in a split chunk, the buy screen (next-deploy.mjs),
#            and its own build ID, which the menu shows. Its main script, its buy chunk and its service worker therefore
#            have other content hashes than those of a; every other file is the same.
#   b-broken b with one file of the app shell missing (icons/icon-512.png): a deploy whose worker cannot keep its shell.
#   off      a with the switch pwaAppShell off (the switch set of the run with that one switch off) and its own build ID.
#
# Each build is moved to /builds/<name>. The source changes of b and off are undone before the next build.
set -eu

build() {
  name="$1"
  node scripts/generate-version.js
  REACT_APP_BUILD_ID="e2e-pages-${name}" npx react-app-rewired build
  # The name of the switch set of the run, as images/frontend/Dockerfile writes it: specs/global.setup.ts stops a run
  # whose builds used another set. Every build has it (off as well: the set of the run with pwaAppShell off).
  printf '%s\n' "$REACT_APP_FEATURE_ENV" > build/e2e-switch-set.txt
  rm -rf "/builds/${name}"
  mv build "/builds/${name}"
}

here=e2e-stack/images/frontend-pages
mkdir -p /builds

build a

cp src/screens/buy.screen.tsx /tmp/buy.screen.tsx
node "${here}/next-deploy.mjs" src/screens/buy.screen.tsx
build b
cp /tmp/buy.screen.tsx src/screens/buy.screen.tsx

cp -R /builds/b /builds/b-broken
rm /builds/b-broken/icons/icon-512.png

set_file="src/config/features/${REACT_APP_FEATURE_ENV}.json"
cp "$set_file" /tmp/switch-set.json
node "${here}/switch-off.mjs" "$set_file" pwaAppShell
build off
cp /tmp/switch-set.json "$set_file"

# The builds a and b must differ exactly where a deploy of this change differs: the main script, the buy chunk and
# the worker. A bundler that put the change elsewhere, or nowhere, would let the update cases pass without an update.
node "${here}/check-builds.mjs" /builds/a /builds/b
