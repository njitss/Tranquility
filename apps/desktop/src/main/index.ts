import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  IPC_CHANNELS,
  type LibraryChangeEvent,
  type ReadAloudCommand,
  resolveNativeThemeSource,
} from "@tranquility/shared";
import {
  net,
  BrowserWindow,
  app,
  dialog,
  nativeImage,
  nativeTheme,
  powerMonitor,
  protocol,
  safeStorage,
  shell,
} from "electron";
import { GitHubReleasesChecker } from "./adapters/github-releases.js";
import {
  applyAppIdentity,
  applyRuntimeAppIdentity,
  migrateLegacyDevUserData,
} from "./app-identity.js";
import {
  createAdaptersForRuntime,
  createDictationEngineForRuntime,
  createNowPlayingAdapterForRuntime,
  resolveMacHelperPath,
  resolveRuntimeConfig,
} from "./bootstrap.js";
import { resolveAppIconPath, resolveTrayAssetDir } from "./brand-assets.js";
import { AppController } from "./core/app-controller.js";
import { AppLifecycleController, CleanupRunner } from "./core/app-lifecycle.js";
import { resolveBlobProtocolRequest } from "./core/blob-protocol.js";
import { BookBlobStore } from "./core/book-blob-store.js";
import { createBookBlobPass } from "./core/book-blob-sync.js";
import { CloudFolderDetector, createNativeSyncFolderPicker } from "./core/cloud-folder-detector.js";
import { CustomVoiceStore } from "./core/custom-voice-store.js";
import { DockPolicyController } from "./core/dock-policy.js";
import { createNativeEpubPicker } from "./core/epub-import-dialog.js";
import { GoogleDriveApiClient } from "./core/google-drive-api.js";
import {
  GoogleDriveOAuthClient,
  resolveGoogleDriveOAuthConfig,
} from "./core/google-drive-oauth.js";
import { GoogleDriveRemoteBooksLister } from "./core/google-drive-remote-books.js";
import {
  GoogleDriveConnectionService,
  createGoogleDriveSyncTransportFactory,
} from "./core/google-drive-sync-controller.js";
import {
  GoogleDriveTokenStore,
  createElectronSafeStorageCipher,
} from "./core/google-drive-token-store.js";
import { openICloudSettings } from "./core/icloud-drive.js";
import { exportLibraryBackup } from "./core/library-backup-archive.js";
import { LibraryBackupRestoreService } from "./core/library-backup-restore.js";
import { McpHttpServerController } from "./core/mcp-http-server.js";
import { AppControllerSpeechAdapter } from "./core/mcp-speech-adapter.js";
import { WorkerProviderFileSystem } from "./core/provider-fs-worker-client.js";
import { createProviderSyncTransportFactory } from "./core/provider-sync-transport.js";
import { ReadAloudCommandDispatcher } from "./core/read-aloud-command-dispatcher.js";
import { RemoteBooksListingService } from "./core/remote-books-listing.js";
import { SettingsStore } from "./core/settings-store.js";
import { SqliteLibraryRepository } from "./core/sqlite-library-repository.js";
import { SyncEngine } from "./core/sync-engine.js";
import { UpdateService } from "./core/update-service.js";
import {
  createCustomVoiceExportSource,
  exportCustomVoiceArchive,
  importCustomVoiceArchives,
} from "./core/voice-transfer.js";
import { InferenceWorkerClient } from "./core/worker-client.js";
import { WorkerManager } from "./core/worker-manager.js";
import {
  type LibraryBackupIpcPort,
  type StorageSyncIpcPort,
  type VoiceTransferIpcPort,
  registerIpcHandlers,
} from "./ipc-handlers.js";
import { createElectronDockPlatformPort } from "./windows/dock-platform.js";
import { OverlayController } from "./windows/overlay-controller.js";
import { ReaderWindowManager } from "./windows/reader-window-manager.js";
import { SettingsWindowController } from "./windows/settings-window.js";
import { TrayController } from "./windows/tray-controller.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const appRootDir = resolve(__dirname, "../..");

applyAppIdentity(app, process);
migrateLegacyDevUserData({
  isPackaged: app.isPackaged,
  env: process.env,
  appDataDir: app.getPath("appData"),
  logError: (message) => {
    process.stderr.write(`${message}\n`);
  },
});

if (process.env.TRANQUILITY_USER_DATA_DIR) {
  app.setPath("userData", process.env.TRANQUILITY_USER_DATA_DIR);
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: "tranquility-blob",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

const cleanup = new CleanupRunner();
let activeSettingsWindow: SettingsWindowController | null = null;
const lifecycleController = new AppLifecycleController({
  cleanup,
  quit: () => app.quit(),
  relaunch: () => app.relaunch(),
  exit: (code) => app.exit(code),
  isPackaged: app.isPackaged,
  env: process.env,
});

let signalShutdownRequested = false;

function requestShutdownFromSignal(): void {
  if (signalShutdownRequested || lifecycleController.isQuitting()) {
    return;
  }
  signalShutdownRequested = true;
  const forceExitTimer = setTimeout(() => {
    app.exit(1);
  }, 15_000);
  forceExitTimer.unref?.();
  lifecycleController.requestQuit();
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, requestShutdownFromSignal);
}

async function bootstrapApplication(): Promise<void> {
  const brandAssetPaths = {
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    appRootDir,
  };
  const appIconPath = resolveAppIconPath(brandAssetPaths);
  applyRuntimeAppIdentity({
    platform: process.platform,
    app,
    iconPath: appIconPath,
    loadImage: (path) => nativeImage.createFromPath(path),
  });
  const runtime = resolveRuntimeConfig(app.getPath("userData"), appRootDir, app.isPackaged);
  const voicesDir = process.env.TRANQUILITY_VOICES_DIR || join(runtime.userDataDir, "voices");
  const settingsStore = new SettingsStore({ storageDir: runtime.userDataDir });
  const initialSettings = settingsStore.get();
  nativeTheme.themeSource = resolveNativeThemeSource(initialSettings);
  const helperPath = resolveMacHelperPath({
    appRootDir,
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
  });
  const adapters = createAdaptersForRuntime(runtime.mockMode, process.platform, {
    headlessE2e: runtime.headlessE2e,
    helperPath,
  });
  const dictationEngine = createDictationEngineForRuntime(runtime.mockMode, process.platform, {
    headlessE2e: runtime.headlessE2e,
    helperPath,
    getLanguage: () => settingsStore.get().stt.language,
  });
  const nowPlayingAdapter = createNowPlayingAdapterForRuntime(runtime.mockMode, process.platform, {
    headlessE2e: runtime.headlessE2e,
    helperPath,
  });

  const updateService = new UpdateService({
    currentVersion: app.getVersion(),
    isPackaged: app.isPackaged,
    mockMode: runtime.mockMode,
    headlessE2e: runtime.headlessE2e,
    env: process.env,
    checker: new GitHubReleasesChecker(),
    openExternal: (url) => shell.openExternal(url),
  });
  cleanup.add("update-service", () => updateService.dispose());

  const workerManager = new WorkerManager({
    inferenceDir: runtime.inferenceDir,
    userDataDir: runtime.userDataDir,
    voicesDir,
    mockMode: runtime.mockMode,
    attachUrl: runtime.attachWorkerUrl,
    attachToken: runtime.attachWorkerToken,
    pythonBin: runtime.pythonBin,
  });

  cleanup.add("inference-worker", () => workerManager.stop());
  const workerInfo = await workerManager.start();
  if (lifecycleController.isQuitting()) {
    return;
  }
  const workerClient = new InferenceWorkerClient(workerInfo.baseUrl, workerInfo.token);

  const preloadPath = join(__dirname, "../preload/index.cjs");
  const rendererDevUrl = process.env.ELECTRON_RENDERER_URL;
  const rendererHtmlPath = join(__dirname, "../renderer/index.html");
  const overlayHtmlPath = join(__dirname, "../renderer/overlay.html");

  const overlayController = new OverlayController({
    preloadPath,
    overlayHtmlPath,
    overlayDevUrl: rendererDevUrl,
    headlessE2e: runtime.headlessE2e,
  });
  cleanup.add("overlay", () => overlayController.destroy());

  let settingsWindow: SettingsWindowController | null = null;

  const dockPolicy = new DockPolicyController({
    platform: process.platform,
    port: createElectronDockPlatformPort(
      () => settingsWindow?.getWindow() ?? null,
      runtime.headlessE2e,
    ),
    initialMode: initialSettings.general.dockMode,
    startMinimizedToTray: initialSettings.general.startMinimizedToTray,
  });

  settingsWindow = new SettingsWindowController({
    preloadPath,
    rendererHtmlPath,
    rendererDevUrl,
    skipTaskbar: dockPolicy.shouldSkipTaskbarOnCreate(),
    appIconPath,
    headlessE2e: runtime.headlessE2e,
    onShow: () => dockPolicy.onWindowShown(),
    onHide: () => dockPolicy.onWindowHidden(),
    isQuitting: () => lifecycleController.isQuitting(),
  });
  activeSettingsWindow = settingsWindow;
  cleanup.add("settings-window", () => {
    activeSettingsWindow = null;
    settingsWindow?.destroy();
  });

  const blobStore = new BookBlobStore(runtime.userDataDir);
  protocol.handle("tranquility-blob", (request) => {
    const resolved = resolveBlobProtocolRequest(request.url, blobStore);
    if (!resolved.ok) {
      return new Response(null, { status: resolved.status });
    }
    return net.fetch(pathToFileURL(resolved.filePath).toString());
  });
  cleanup.add("blob-protocol", () => {
    protocol.unhandle("tranquility-blob");
  });

  const libraryRepository = await SqliteLibraryRepository.open({
    userDataDir: runtime.userDataDir,
    blobStore,
    pickEpubFiles: createNativeEpubPicker(
      (options, parent) =>
        parent
          ? dialog.showOpenDialog(parent as BrowserWindow, options)
          : dialog.showOpenDialog(options),
      () => settingsWindow?.getWindow() ?? null,
    ),
  });
  cleanup.add("library-repository", () => libraryRepository.close());
  const customVoiceStore = new CustomVoiceStore({
    voicesDir,
    repository: libraryRepository,
  });

  let mcpServer: McpHttpServerController | null = null;
  const appController = new AppController({
    settingsStore,
    customVoiceStore,
    narrationSettingsReader: libraryRepository,
    previewBookReader: libraryRepository,
    workerClient,
    adapters,
    dictationEngine,
    onOverlayVisibilityChange: (visible) => {
      overlayController.setEnabled(visible);
    },
    onDockModeChange: (mode) => {
      dockPolicy.setMode(mode);
    },
    onThemeChange: (theme) => {
      nativeTheme.themeSource = theme;
    },
    onMcpServerEnabledChange: async (enabled) => {
      await mcpServer?.setEnabled(enabled);
    },
    getPronunciationEntries: (bookId) => libraryRepository.listPronunciationEntries(bookId),
    nowPlaying: nowPlayingAdapter ?? undefined,
  });
  cleanup.add("app-controller", () => appController.dispose());

  const onPowerResume = (): void => {
    appController.handleSystemWake();
  };
  if (typeof powerMonitor?.on === "function") {
    powerMonitor.on("resume", onPowerResume);
    cleanup.add("power-resume-listener", () => {
      powerMonitor.removeListener("resume", onPowerResume);
    });
  }

  const mcpSpeechAdapter = new AppControllerSpeechAdapter(appController);
  const mcpServerController = new McpHttpServerController({
    userDataDir: runtime.userDataDir,
    speechPort: mcpSpeechAdapter,
  });
  mcpServer = mcpServerController;
  cleanup.add("mcp-server", () => mcpServerController.stop().then(() => undefined));

  const unsubOverlayState = appController.onStateChanged((state) => {
    overlayController.setOverlayState(state.overlay);
  });
  cleanup.add("overlay-state-subscription", () => unsubOverlayState());

  const broadcastLibraryChanged = (): void => {
    appController.invalidatePronunciationLexiconCache();
    appController.refreshTtsPlaybackConfig();
    const changeEvent: LibraryChangeEvent = { kind: "library" };
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.LIBRARY_CHANGED, changeEvent);
      }
    }
  };
  const handleSyncLibraryChanged = (): void => {
    try {
      customVoiceStore.reconcileProjections();
    } catch {
      // Projection materialization is derived state; sync must keep the merged Library data.
    }
    broadcastLibraryChanged();
    void appController.refreshWorker().catch(() => undefined);
  };
  const createSyncTransport = createProviderSyncTransportFactory({
    userDataDir: runtime.userDataDir,
    appBundlePath: app.getAppPath(),
  });
  const googleDriveOAuthConfig = resolveGoogleDriveOAuthConfig(process.env);
  const googleDriveOAuth = new GoogleDriveOAuthClient({
    config: googleDriveOAuthConfig,
    tokenStore: new GoogleDriveTokenStore({
      storageDir: runtime.userDataDir,
      cipher: createElectronSafeStorageCipher(safeStorage),
    }),
    openExternal: (url) => shell.openExternal(url),
  });
  const syncEngineRef: { current: SyncEngine | null } = { current: null };
  const googleDriveService = new GoogleDriveConnectionService({
    oauth: googleDriveOAuth,
    createTransport: createGoogleDriveSyncTransportFactory({
      getAccessToken: (options) => googleDriveOAuth.getAccessToken(options),
    }),
    beforeDisconnect: () => syncEngineRef.current?.abortActiveSyncWork(),
  });
  const syncEngine = new SyncEngine({
    settingsStore,
    storage: libraryRepository,
    appVersion: app.getVersion(),
    createTransport: createSyncTransport,
    createGoogleDriveTransport: googleDriveService.createTransport,
    runBlobPass: createBookBlobPass(blobStore),
    onLibraryChanged: handleSyncLibraryChanged,
  });
  syncEngineRef.current = syncEngine;
  cleanup.add("google-drive-connect", () => googleDriveService.cancelConnect());
  cleanup.add("sync-engine", () => syncEngine.dispose());
  const onBrowserWindowFocus = (): void => {
    if (!lifecycleController.isQuitting()) {
      syncEngine.notifyAppFocused();
      void appController.refreshPermissions().catch(() => {});
    }
  };
  app.on("browser-window-focus", onBrowserWindowFocus);
  cleanup.add("browser-window-focus-listener", () => {
    app.removeListener("browser-window-focus", onBrowserWindowFocus);
  });

  const detectorFs = new WorkerProviderFileSystem();
  cleanup.add("sync-folder-detector", () => detectorFs.dispose());
  const syncFolderDetector = new CloudFolderDetector({
    fs: detectorFs,
    pickFolder: createNativeSyncFolderPicker(async (options) => {
      const parent = settingsWindow?.getWindow() ?? undefined;
      return parent ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options);
    }),
  });

  const readerWindowManager = new ReaderWindowManager({
    preloadPath,
    rendererHtmlPath,
    rendererDevUrl,
    libraryRepository,
    appIconPath,
    headlessE2e: runtime.headlessE2e,
    onWindowCountChange: (count) => {
      dockPolicy.setOpenReaderWindowCount(count);
    },
    onBookWindowClosed: (bookId) => {
      void appController.handleReaderWindowClosed(bookId);
    },
    onFocusedBookChange: (bookId) => {
      overlayController.setFocusedReaderBookId(bookId);
    },
  });
  cleanup.add("reading-room-windows", () => readerWindowManager.destroyAll());

  const readAloudCommandDispatcher = new ReadAloudCommandDispatcher({
    getActivePlayback: () => appController.getActivePlayback(),
    getLastOwnerPlayback: () => appController.getLastOwnerPlayback(),
    getTerminalErrorPlayback: () => appController.getTerminalErrorPlayback(),
    sendToReadingRoomWindow: (bookId, message) =>
      readerWindowManager.sendReadAloudCommand(bookId, message),
    dispatchGeneric: (command, options) =>
      appController.dispatchGenericReadAloudCommand(
        command,
        options?.expectedSessionId,
        options?.requesterBookId,
      ),
  });
  appController.setReadAloudSleepTimerStopHandler((request) =>
    readAloudCommandDispatcher.dispatch("stop", {
      expectedSessionId: request.expectedSessionId,
      requesterBookId: request.requesterBookId,
    }),
  );
  appController.setReadAloudCommandHandler((command) =>
    readAloudCommandDispatcher.dispatch(command),
  );

  if (runtime.headlessE2e) {
    const e2eGlobal = globalThis as typeof globalThis & {
      __tranquilityE2e?: {
        dispatchReadAloudCommand(command: ReadAloudCommand): Promise<void>;
        triggerDictationHotkey(event: "down" | "up"): void;
        readDictationInjectedTexts(): string[];
      };
    };
    const e2eHotkeys = adapters.hotkeys as typeof adapters.hotkeys & {
      triggerDown?: (action: "dictate") => void;
      triggerUp?: (action: "dictate") => void;
    };
    const e2eInjector = adapters.textInjector as { injectedTexts?: string[] };
    e2eGlobal.__tranquilityE2e = {
      dispatchReadAloudCommand: (command) => readAloudCommandDispatcher.dispatch(command),
      triggerDictationHotkey: (event) => {
        if (event === "down") {
          if (!e2eHotkeys.triggerDown) {
            throw new Error("Headless E2E Dictation hotkey trigger is unavailable.");
          }
          e2eHotkeys.triggerDown("dictate");
          return;
        }
        if (!e2eHotkeys.triggerUp) {
          throw new Error("Headless E2E Dictation hotkey trigger is unavailable.");
        }
        e2eHotkeys.triggerUp("dictate");
      },
      readDictationInjectedTexts: () => [...(e2eInjector.injectedTexts ?? [])],
    };
    cleanup.add("e2e-hooks", () => {
      e2eGlobal.__tranquilityE2e = undefined;
    });
  }

  const trayAssetDir = resolveTrayAssetDir(brandAssetPaths);
  const trayController = new TrayController(
    {
      onOpenLibrary: () => settingsWindow?.openRoute("library") ?? Promise.resolve(),
      onOpenSettings: () => settingsWindow?.openSettings() ?? Promise.resolve(),
      onReloadApp: () => {
        lifecycleController.requestReloadApp();
      },
      onQuit: () => {
        lifecycleController.requestQuit();
      },
      onReadAloudCommand: (command: ReadAloudCommand) => {
        void readAloudCommandDispatcher
          .dispatch(command)
          .catch((err) => {
            process.stderr.write(`Tranquility tray Read-Aloud command failed: ${String(err)}\n`);
          })
          .finally(() => {
            if (command === "stop") {
              appController.clearReadAloudSleepTimer();
            }
          });
      },
    },
    {
      platform: process.platform,
      assetDir: trayAssetDir,
      stateStream: {
        getOverlay: () => appController.getState().overlay,
        subscribe: (listener) => appController.onStateChanged((state) => listener(state.overlay)),
        getReadAloudTimer: () => appController.getReadAloudSleepTimer(),
        subscribeReadAloudTimer: (listener) =>
          appController.onStateChanged((state) => listener(state.readAloudTimer)),
      },
    },
  );
  cleanup.add("tray", () => trayController.destroy());

  const isGoogleDriveConnectedInSettings = (): boolean => {
    const storage = settingsStore.get().storage;
    return storage.syncProvider === "google-drive" && storage.googleDriveConnection != null;
  };
  const googleDriveRemoteBooks = new GoogleDriveRemoteBooksLister({
    client: new GoogleDriveApiClient({
      getAccessToken: (options) => googleDriveOAuth.getAccessToken(options),
    }),
    isConnected: isGoogleDriveConnectedInSettings,
  });
  const remoteBooksListing = new RemoteBooksListingService({
    isGoogleDriveConnected: isGoogleDriveConnectedInSettings,
    googleDriveLister: googleDriveRemoteBooks,
    getConnectedFolderPath: () => settingsStore.get().storage.syncFolderPath,
    isFolderConnected: (folderPath) => {
      const storage = settingsStore.get().storage;
      return storage.syncProvider !== "google-drive" && storage.syncFolderPath === folderPath;
    },
  });
  cleanup.add("remote-books-listing", () => remoteBooksListing.dispose());
  const storageSyncPort: StorageSyncIpcPort = {
    getSyncState: () => syncEngine.getSyncState(),
    onSyncStateChanged: (listener) => syncEngine.onSyncStateChanged(listener),
    detectSyncFolders: () => syncFolderDetector.detectCandidates(),
    pickSyncFolder: () => syncFolderDetector.pickFolder(),
    connectSyncFolder: async (folderPath) => {
      const wasGoogleDrive = isGoogleDriveConnectedInSettings();
      const result = await syncEngine.connectSyncFolder(folderPath);
      if (wasGoogleDrive && result.status === "connected") {
        try {
          await googleDriveService.disconnect();
        } catch {
          // Switching providers is complete; best-effort old token cleanup failed.
        }
      }
      return result;
    },
    openICloudSettings: () => openICloudSettings(shell),
    getGoogleDriveAvailability: () => true,
    connectGoogleDrive: () =>
      googleDriveService.connect((signal) => syncEngine.connectGoogleDrive({ signal })),
    cancelGoogleDriveConnect: () => googleDriveService.cancelConnect(),
    onGoogleDriveConnectPhaseChanged: (listener) =>
      googleDriveService.onConnectPhaseChanged(listener),
    listRemoteBooks: () => remoteBooksListing.listBooks(),
    disconnectSyncFolder: async () => {
      if (isGoogleDriveConnectedInSettings()) {
        await googleDriveService.disconnect();
      }
      return syncEngine.disconnectSyncFolder();
    },
    setSyncPaused: (paused) => syncEngine.setSyncPaused(paused),
    syncNow: () => syncEngine.syncNow(),
  };
  const libraryBackupRestoreService = new LibraryBackupRestoreService({
    storage: libraryRepository,
    userDataDir: runtime.userDataDir,
    pickArchivePath: async (options) => {
      const parent = settingsWindow?.getWindow() ?? undefined;
      const openOptions = {
        title: options.title,
        filters: options.filters.map((filter) => ({
          name: filter.name,
          extensions: [...filter.extensions],
        })),
        properties: options.properties.map((property) => property),
      };
      const result = parent
        ? await dialog.showOpenDialog(parent, openOptions)
        : await dialog.showOpenDialog(openOptions);
      if (result.canceled || result.filePaths.length === 0) {
        return null;
      }
      return result.filePaths[0] ?? null;
    },
    closeReadingRoomWindows: () => {
      readerWindowManager.closeAllReaderWindows();
    },
    onLibraryChanged: () => {
      broadcastLibraryChanged();
    },
    sync: syncEngine,
  });
  const pickSavePath = async (options: {
    readonly title: string;
    readonly defaultPath: string;
    readonly filters: readonly {
      readonly name: string;
      readonly extensions: readonly string[];
    }[];
  }): Promise<string | null> => {
    const parent = settingsWindow?.getWindow() ?? undefined;
    const saveOptions = {
      title: options.title,
      defaultPath: options.defaultPath,
      filters: options.filters.map((filter) => ({
        name: filter.name,
        extensions: [...filter.extensions],
      })),
    };
    const result = parent
      ? await dialog.showSaveDialog(parent, saveOptions)
      : await dialog.showSaveDialog(saveOptions);
    if (result.canceled || !result.filePath) {
      return null;
    }
    return result.filePath;
  };
  const libraryBackupPort: LibraryBackupIpcPort = {
    exportLibraryBackup: () =>
      exportLibraryBackup({
        source: libraryRepository,
        pickSavePath,
        documentsDir: app.getPath("documents"),
        appVersion: app.getVersion(),
        withSyncHold: (task) => syncEngine.withExportHold(task),
      }),
    prepareLibraryRestore: () => libraryBackupRestoreService.prepareLibraryRestore(),
    confirmLibraryRestore: (restoreToken) =>
      libraryBackupRestoreService.confirmLibraryRestore(restoreToken),
    cancelLibraryRestore: (restoreToken) =>
      libraryBackupRestoreService.cancelLibraryRestore(restoreToken),
  };
  const voiceExportSource = createCustomVoiceExportSource({
    repository: libraryRepository,
    blobStore,
  });
  const pickVoiceArchivePaths = async (options: {
    readonly title: string;
    readonly filters: readonly {
      readonly name: string;
      readonly extensions: readonly string[];
    }[];
    readonly properties: readonly ("openFile" | "multiSelections")[];
  }): Promise<readonly string[] | null> => {
    const parent = settingsWindow?.getWindow() ?? undefined;
    const openOptions = {
      title: options.title,
      filters: options.filters.map((filter) => ({
        name: filter.name,
        extensions: [...filter.extensions],
      })),
      properties: options.properties.map((property) => property),
    };
    const result = parent
      ? await dialog.showOpenDialog(parent, openOptions)
      : await dialog.showOpenDialog(openOptions);
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return result.filePaths;
  };
  const voiceTransferPort: VoiceTransferIpcPort = {
    exportCustomVoice: (voiceId) =>
      exportCustomVoiceArchive({
        voiceId,
        source: voiceExportSource,
        documentsDir: app.getPath("documents"),
        pickSavePath,
      }),
    importCustomVoices: async () => {
      const result = await importCustomVoiceArchives({
        customVoiceStore,
        pickArchivePaths: pickVoiceArchivePaths,
      });
      if (
        result.status === "completed" &&
        result.outcomes.some(
          (outcome) => outcome.status === "imported" || outcome.status === "imported-copy",
        )
      ) {
        await appController.syncWorkerVoices();
      }
      return result;
    },
  };
  const unregisterIpc = registerIpcHandlers(
    appController,
    async (visible) => {
      const next =
        visible !== undefined ? visible : !appController.getSettings().general.showOverlay;
      await appController.updateSettings({ general: { showOverlay: next } });
      return next;
    },
    libraryRepository,
    async (bookId) => {
      await readerWindowManager.openBook(bookId);
    },
    {
      onOpenSettings: async (request) => {
        await settingsWindow?.openSettings(request?.section);
      },
      resolveOwnerBookId: (webContentsId) =>
        readerWindowManager.getBookIdForWebContents(webContentsId),
      mcpServer: mcpServerController,
      stopReadAloud: (request, requesterBookId) =>
        readAloudCommandDispatcher
          .dispatch("stop", {
            expectedSessionId: request.expectedSessionId,
            requesterBookId,
          })
          .finally(() => {
            appController.clearReadAloudSleepTimer();
          }),
      updateService,
      sync: storageSyncPort,
      libraryBackup: libraryBackupPort,
      voiceTransfer: voiceTransferPort,
      onLibraryMutated: () => {
        if (!lifecycleController.isQuitting()) {
          syncEngine.notifyLibraryChanged();
        }
      },
    },
  );
  cleanup.add("ipc-handlers", () => unregisterIpc());

  await appController.initialize();
  if (lifecycleController.isQuitting()) {
    return;
  }
  await mcpServerController.setEnabled(initialSettings.general.mcpServerEnabled);
  if (lifecycleController.isQuitting()) {
    return;
  }
  dockPolicy.applyStartup();

  trayController.create();

  await overlayController.create(initialSettings.general.showOverlay);
  if (lifecycleController.isQuitting()) {
    return;
  }
  await settingsWindow.createOrShow(dockPolicy.shouldShowWindowInitially());
  if (lifecycleController.isQuitting()) {
    return;
  }
  updateService.scheduleLaunchCheck();
  if (!isGoogleDriveConnectedInSettings()) {
    await googleDriveOAuth.revokeAndClearTokens().catch(() => {});
  }
  syncEngine.start();
}

app.on("activate", () => {
  if (lifecycleController.isQuitting()) {
    return;
  }
  void activeSettingsWindow?.createOrShow(true);
});

app.on("window-all-closed", () => {
  // Tray-resident application remains alive when windows are closed.
});

app.on("before-quit", (event) => {
  lifecycleController.handleBeforeQuit(event);
});

if (
  !app.isPackaged &&
  process.env.TRANQUILITY_E2E_HEADLESS === "1" &&
  process.platform === "darwin"
) {
  app.dock?.hide();
}

void app.whenReady().then(async () => {
  try {
    await bootstrapApplication();
  } catch (err) {
    process.stderr.write(`Tranquility bootstrap failed: ${String(err)}\n`);
    await lifecycleController.exitAfterStartupFailure();
  }
});
