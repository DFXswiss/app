const mockInstallAppShellWorker = jest.fn();

jest.mock('../pwa/app-shell-worker', () => ({
  installAppShellWorker: (...args: unknown[]) => mockInstallAppShellWorker(...args),
}));

describe('service-worker', () => {
  const global = self as unknown as { __WB_MANIFEST?: unknown };

  afterEach(() => {
    delete global.__WB_MANIFEST;
  });

  it.each([true, false])(
    'starts the app-shell worker on its own scope with the build file list and the switch %s',
    (enabled) => {
      const manifest = [{ url: '/static/js/main.0123abcd.js', revision: null }];
      global.__WB_MANIFEST = manifest;

      jest.isolateModules(() => {
        // The worker reads the switch of the module registry it is loaded in.
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        require('../config/feature-flags').FeatureFlags.pwaAppShell = enabled;
        require('../service-worker');
      });

      expect(mockInstallAppShellWorker).toHaveBeenLastCalledWith(self, manifest, enabled);
    },
  );
});
