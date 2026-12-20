import { ConnectedFolderTransport } from "./connected-folder-transport.js";
import type { ProviderFileSystem } from "./provider-file-system.js";
import { WorkerProviderFileSystem } from "./provider-fs-worker-client.js";
import type { SyncTransportFactory } from "./sync-engine.js";

export interface DisposableProviderFileSystem extends ProviderFileSystem {
  dispose(): Promise<void>;
}

export interface ProviderSyncTransportFactoryOptions {
  userDataDir: string;
  appBundlePath: string;
  homeDir?: string;
  createFileSystem?: () => DisposableProviderFileSystem;
}

// Dispose cleanup runs on a fresh worker, so its first unlink also pays worker
// startup latency. Keep a wider but still bounded per-path budget than the
// 250ms in-flight temp cleanup used elsewhere.
const FRESH_WORKER_CLEANUP_TIMEOUT_MS = 1_500;

function createWorkerFileSystem(): DisposableProviderFileSystem {
  return new WorkerProviderFileSystem();
}

/**
 * Creates a disposable connected-folder transport per sync run. Disposal aborts
 * in-flight worker operations, terminates the worker, then best-effort removes
 * any tracked hidden temp files through a fresh worker so quit/disconnect never
 * leaves partial writes behind or touches completed remote data.
 */
export function createProviderSyncTransportFactory(
  options: ProviderSyncTransportFactoryOptions,
): SyncTransportFactory {
  const createFileSystem = options.createFileSystem ?? createWorkerFileSystem;
  return (folderPath, context) => {
    const providerFs = createFileSystem();
    const transport = new ConnectedFolderTransport({
      folderPath,
      fs: providerFs,
      userDataDir: options.userDataDir,
      appBundlePath: options.appBundlePath,
      ...(options.homeDir !== undefined ? { homeDir: options.homeDir } : {}),
    });
    let disposalPromise: Promise<void> | null = null;
    const onAbort = (): void => {
      void dispose();
    };
    const dispose = (): Promise<void> => {
      context.signal.removeEventListener("abort", onAbort);
      disposalPromise ??= (async () => {
        const tempPaths = new Set(transport.getActiveTempPaths());
        try {
          await providerFs.dispose();
        } catch {
          // Best-effort termination; temp cleanup still runs below.
        }
        for (const path of transport.getActiveTempPaths()) {
          tempPaths.add(path);
        }
        if (tempPaths.size > 0) {
          let cleanupFs: DisposableProviderFileSystem | null = null;
          try {
            cleanupFs = createFileSystem();
            await transport.cleanupTempPaths(
              [...tempPaths],
              cleanupFs,
              FRESH_WORKER_CLEANUP_TIMEOUT_MS,
            );
          } catch {
            // Best-effort cleanup; hidden temp files are ignored by scans.
          } finally {
            if (cleanupFs) {
              try {
                await cleanupFs.dispose();
              } catch {
                // Ignore cleanup worker disposal errors.
              }
            }
          }
        }
      })();
      return disposalPromise;
    };
    if (context.signal.aborted) {
      void dispose();
    } else {
      context.signal.addEventListener("abort", onAbort, { once: true });
    }
    return {
      validateFolder: () => transport.validateFolder(),
      scanSnapshots: () => transport.scanSnapshots(),
      readSnapshot: (deviceId) => transport.readSnapshot(deviceId),
      writeSnapshot: (deviceId, snapshot) => transport.writeSnapshot(deviceId, snapshot),
      scanBlobs: (kind) => transport.scanBlobs(kind),
      putBlob: (request) => transport.putBlob(request),
      readBlob: (request) => transport.readBlob(request),
      dispose,
    };
  };
}
