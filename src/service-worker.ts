/* eslint-disable no-restricted-globals */
// The app-shell service worker. react-scripts builds this file into build/service-worker.js for the app (the widget
// build drops it, see config-overrides.js) and puts the list of this build's files in place of self.__WB_MANIFEST.
// src/pwa/app-shell-worker.ts says what the worker keeps and what it never keeps; the switch pwaAppShell of the
// environment's feature file decides whether it works or removes itself. Pages register it through
// startInstallableApp of src/pwa/installable-app.ts, called from src/index.tsx. No wallet file imports either.
import { FeatureFlags } from './config/feature-flags';
import { AppShellWorkerScope, installAppShellWorker, PrecacheEntry } from './pwa/app-shell-worker';

declare const self: AppShellWorkerScope & { __WB_MANIFEST: PrecacheEntry[] };

installAppShellWorker(self, self.__WB_MANIFEST, FeatureFlags.pwaAppShell);
