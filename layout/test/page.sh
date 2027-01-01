#!/bin/sh
# Runs the component tests (`*.test.tsx`) from a copy named pi-roam-layout: the test server names a plugin by its folder,
# and "layout" is a built-in one. Needs Node 26 on the PATH and a Chromium (CHROMIUM_BIN, or Playwright's).
set -eu
cd "$(dirname "$0")/.."
modules=$PWD/node_modules
copy=$(mktemp -d)
trap 'rm -rf "$copy"' EXIT
mkdir "$copy/pi-roam-layout"
tar -cf - --exclude ./node_modules . | tar -xf - -C "$copy/pi-roam-layout"
ln -s "$modules" "$copy/pi-roam-layout/node_modules"
cd "$copy/pi-roam-layout"
node --disable-warning=ExperimentalWarning --import @earendil-works/pi-roam/v1/testing/register \
	--test --test-timeout=120000 --test-force-exit "test/*.test.tsx"
