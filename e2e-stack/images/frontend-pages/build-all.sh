#!/bin/sh
# The builds of the frontend-pages service (e2e-stack/images/frontend-pages/Dockerfile), one after the other, so the
# image build never runs two bundlers at once:
#
#   a        the commit under test, as the other app builds of this harness build it (test switch set test.json).
#   b        the next deploy: the same commit with one change in a split chunk, the buy screen (next-deploy.mjs),
#            and its own build ID, which the menu shows. Its main script, its buy chunk and its service worker therefore
#            have other content hashes than those of a; every other file is the same.
#   b-broken b with one file of the app shell missing (icons/icon-512.png): a deploy whose worker cannot keep its shell.
#   off      a with the switch pwaAppShell off (the test switch set with that one switch off) and its own build ID.
#
# Each build is moved to /builds/<name>. The source changes of b and off are undone before the next build.
set -eu

build() {
  name="$1"
  node scripts/generate-version.js
  REACT_APP_BUILD_ID="e2e-pages-${name}" npx react-app-rewired build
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

cp src/config/features/test.json /tmp/test.json
node "${here}/switch-off.mjs" src/config/features/test.json pwaAppShell
build off
cp /tmp/test.json src/config/features/test.json

# The builds a and b must differ exactly where a deploy of this change differs: the main script, the buy chunk and
# the worker. A bundler that put the change elsewhere, or nowhere, would let the update cases pass without an update.
node "${here}/check-builds.mjs" /builds/a /builds/b
