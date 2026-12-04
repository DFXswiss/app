import { rmSync } from 'node:fs';
import { rm } from 'node:fs/promises';

export function createPreviewLifecycle({ processRef = process, remove = rm, removeSync = rmSync } = {}) {
  let outputDir;
  let server;
  let startupPromise;
  let shutdownPromise;
  let shutdownRequested = false;
  let exiting = false;

  function reportCleanupError(action, error) {
    try {
      const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
      processRef.stderr.write(`Preview ${action} failed: ${message}\n`);
    } catch {
      // Cleanup must remain best-effort even when diagnostics cannot be written.
    }
  }

  function removeOutputSync() {
    if (!outputDir) return;
    try {
      removeSync(outputDir, { recursive: true, force: true });
      outputDir = undefined;
    } catch (error) {
      reportCleanupError('exit cleanup', error);
    }
  }

  function shutdown() {
    shutdownRequested = true;
    if (shutdownPromise) return shutdownPromise;
    shutdownPromise = (async () => {
      const pendingStartup = startupPromise;
      if (pendingStartup) {
        try {
          await pendingStartup;
        } catch {
          // Startup reports its own error after shutdown has released its resources.
        }
      }

      const closingServer = server;
      server = undefined;
      if (closingServer) {
        await new Promise((resolve) => {
          closingServer.close((error) => {
            if (error && error.code !== 'ERR_SERVER_NOT_RUNNING') reportCleanupError('server close', error);
            resolve();
          });
        });
      }

      if (!outputDir) return;
      const directory = outputDir;
      try {
        await remove(directory, { recursive: true, force: true });
        outputDir = undefined;
      } catch (error) {
        reportCleanupError('temporary-directory cleanup', error);
      }
    })();
    return shutdownPromise;
  }

  function handleSignal() {
    if (exiting) return;
    exiting = true;
    void shutdown().finally(() => processRef.exit(0));
  }

  processRef.on('SIGINT', handleSignal);
  processRef.on('SIGTERM', handleSignal);
  processRef.once('exit', removeOutputSync);

  return {
    get shutdownRequested() {
      return shutdownRequested;
    },
    async waitForStartup(work) {
      startupPromise = Promise.resolve(work);
      try {
        return await startupPromise;
      } finally {
        startupPromise = undefined;
      }
    },
    setOutputDirectory(directory) {
      if (outputDir && outputDir !== directory) throw new Error('Preview output directory is already registered');
      outputDir = directory;
    },
    setServer(httpServer) {
      if (server && server !== httpServer) throw new Error('Preview server is already registered');
      server = httpServer;
    },
    shutdown,
  };
}
