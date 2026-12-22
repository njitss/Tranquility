import {
  CancelModelDownloadRequestSchema,
  type CloudSummaryResult,
  CreateCustomVoiceRequestSchema,
  type CustomVoiceExportResult,
  CustomVoiceIdSchema,
  type CustomVoiceImportResult,
  DICTATION_AVAILABLE,
  DeleteModelCacheRequestSchema,
  type GoogleDriveConnectPhase,
  type GoogleDriveConnectResult,
  IPC_CHANNELS,
  InMemoryLibraryRepository,
  type LibraryBackupExportResult,
  type LibraryBackupRestoreConfirmResult,
  type LibraryBackupRestorePrepareResult,
  type LibraryChangeEvent,
  type LibraryRepository,
  LoadModelRequestSchema,
  type McpServerStatus,
  type OpenSettingsRequest,
  OpenSettingsRequestSchema,
  PartialAppSettingsSchema,
  ReadAloudActiveChapterRequestSchema,
  ReadAloudChapterBoundaryRequestSchema,
  type ReadAloudStopRequest,
  ReadAloudStopRequestSchema,
  STOPPED_MCP_SERVER_STATUS,
  SetReadAloudSleepTimerRequestSchema,
  type SyncConnectResult,
  type SyncFolderCandidate,
  type SyncFolderPickResult,
  type SyncStateSnapshot,
  TTSControlRequestSchema,
  TTSPlaybackProgressSchema,
  TTSSpeakRequestSchema,
  TTSStreamAckSchema,
  UnloadModelRequestSchema,
  UpdateCustomVoiceRequestSchema,
  type UpdateStateSnapshot,
  VoiceDesignPreviewRequestSchema,
  customVoiceImportApplied,
} from "@tranquility/shared";
import { BrowserWindow, type WebContents, ipcMain } from "electron";
import { z } from "zod";
import type { AppController } from "./core/app-controller.js";
import { dispatchLibraryRpc } from "./core/library-ipc.js";

const OverlayToggleVisibleSchema = z.boolean().optional();
const OpenBookIdSchema = z.string().trim().min(1);

export interface McpServerIpcPort {
  getStatus(): McpServerStatus;
  retry(): Promise<McpServerStatus>;
  regenerateToken(): Promise<McpServerStatus>;
  onStatusChanged(listener: (status: McpServerStatus) => void): () => void;
}

export interface UpdateServiceIpcPort {
  getSnapshot(): UpdateStateSnapshot;
  checkForUpdates(): Promise<UpdateStateSnapshot>;
  openUpdateRelease(): Promise<void>;
  onStateChanged(listener: (state: UpdateStateSnapshot) => void): () => void;
}

export interface StorageSyncIpcPort {
  getSyncState(): SyncStateSnapshot;
  onSyncStateChanged(listener: (state: SyncStateSnapshot) => void): () => void;
  detectSyncFolders(): Promise<SyncFolderCandidate[]>;
  pickSyncFolder(): Promise<SyncFolderPickResult>;
  connectSyncFolder(path: string): Promise<SyncConnectResult>;
  openICloudSettings(): Promise<void>;
  getGoogleDriveAvailability(): boolean;
  connectGoogleDrive(): Promise<GoogleDriveConnectResult>;
  cancelGoogleDriveConnect(): Promise<void>;
  onGoogleDriveConnectPhaseChanged(listener: (phase: GoogleDriveConnectPhase) => void): () => void;
  getCloudSummary(): Promise<CloudSummaryResult>;
  disconnectSyncFolder(): Promise<SyncStateSnapshot>;
  setSyncPaused(paused: boolean): Promise<SyncStateSnapshot>;
  syncNow(): Promise<SyncStateSnapshot>;
}

export interface LibraryBackupIpcPort {
  exportLibraryBackup(): Promise<LibraryBackupExportResult>;
  prepareLibraryRestore(): Promise<LibraryBackupRestorePrepareResult>;
  confirmLibraryRestore(restoreToken: string): Promise<LibraryBackupRestoreConfirmResult>;
  cancelLibraryRestore(restoreToken: string): Promise<void>;
}

export interface VoiceTransferIpcPort {
  exportCustomVoice(voiceId: string): Promise<CustomVoiceExportResult>;
  importCustomVoices(): Promise<CustomVoiceImportResult>;
}

export interface IpcHandlerOptions {
  onOpenSettings?: (request?: OpenSettingsRequest) => Promise<void>;
  resolveOwnerBookId?: (webContentsId: number) => string | null;
  mcpServer?: McpServerIpcPort;
  stopReadAloud?: (request: ReadAloudStopRequest, requesterBookId?: string) => Promise<void> | void;
  updateService?: UpdateServiceIpcPort;
  sync?: StorageSyncIpcPort;
  libraryBackup?: LibraryBackupIpcPort;
  voiceTransfer?: VoiceTransferIpcPort;
  onLibraryMutated?: (event: LibraryChangeEvent) => void;
}

export type IpcHandlerController = Pick<
  AppController,
  | "getSettings"
  | "updateSettings"
  | "getState"
  | "refreshWorker"
  | "listProviders"
  | "loadModel"
  | "unloadModel"
  | "cancelModelDownload"
  | "deleteModelCache"
  | "speak"
  | "controlSpeech"
  | "setReadAloudSleepTimer"
  | "reportReadAloudActiveChapter"
  | "reportReadAloudChapterBoundary"
  | "setAudioHostConnected"
  | "subscribeToTtsAudioStream"
  | "sendTtsAck"
  | "getTtsPlaybackConfig"
  | "reportTtsPlaybackProgress"
  | "invalidatePronunciationLexiconCache"
  | "refreshTtsPlaybackConfig"
  | "listCustomVoices"
  | "createCustomVoice"
  | "updateCustomVoice"
  | "deleteCustomVoice"
  | "getCustomVoiceAudio"
  | "previewVoiceDesign"
  | "requestMicrophonePermission"
  | "requestAccessibilityPermission"
  | "requestInputMonitoringPermission"
  | "requestSpeechRecognitionPermission"
  | "refreshPermissions"
  | "downloadDictationLanguage"
  | "onSettingsChanged"
  | "onTtsPlaybackConfigChanged"
  | "onStateChanged"
>;

export function registerIpcHandlers(
  controller: IpcHandlerController,
  onToggleOverlay: (visible?: boolean) => Promise<boolean>,
  libraryRepository: LibraryRepository = new InMemoryLibraryRepository(),
  onOpenBookWindow?: (bookId: string) => Promise<void>,
  options: IpcHandlerOptions = {},
): () => void {
  const broadcast = (channel: string, payload: unknown): void => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send(channel, payload);
      }
    }
  };

  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET, () => controller.getSettings());
  ipcMain.handle(IPC_CHANNELS.SETTINGS_UPDATE, (_event, rawPatch: unknown) => {
    const patch = PartialAppSettingsSchema.parse(rawPatch);
    return controller.updateSettings(patch);
  });

  ipcMain.handle(IPC_CHANNELS.STATE_GET, () => controller.getState());
  ipcMain.handle(IPC_CHANNELS.WORKER_REFRESH, () => controller.refreshWorker());
  ipcMain.handle(IPC_CHANNELS.PROVIDERS_LIST, () => controller.listProviders());

  ipcMain.handle(IPC_CHANNELS.MODEL_LOAD, (_event, rawRequest: unknown) => {
    const req = LoadModelRequestSchema.parse(rawRequest);
    return controller.loadModel(req);
  });

  ipcMain.handle(IPC_CHANNELS.MODEL_UNLOAD, (_event, rawRequest: unknown) => {
    const req = UnloadModelRequestSchema.parse(rawRequest);
    return controller.unloadModel(req);
  });

  ipcMain.handle(IPC_CHANNELS.MODEL_DOWNLOAD_CANCEL, (_event, rawRequest: unknown) => {
    const req = CancelModelDownloadRequestSchema.parse(rawRequest);
    return controller.cancelModelDownload(req);
  });

  ipcMain.handle(IPC_CHANNELS.MODEL_CACHE_DELETE, (_event, rawRequest: unknown) => {
    const req = DeleteModelCacheRequestSchema.parse(rawRequest);
    return controller.deleteModelCache(req);
  });

  ipcMain.handle(IPC_CHANNELS.TTS_SPEAK, (event, rawRequest: unknown) => {
    const req = TTSSpeakRequestSchema.parse(rawRequest);
    const ownerBookId =
      typeof event?.sender?.id === "number"
        ? (options.resolveOwnerBookId?.(event.sender.id) ?? undefined)
        : undefined;
    if (req.preview_book_id !== undefined) {
      if (ownerBookId !== undefined) {
        throw new Error(
          "Preview book scope cannot be combined with an owned Reading Room request.",
        );
      }
      if (req.policy === "append") {
        throw new Error("Preview book scope cannot be used with append speech.");
      }
      return Promise.resolve()
        .then(() => libraryRepository.getBook(req.preview_book_id as string))
        .then((book) => {
          if (!book) {
            throw new Error(`Preview book not found: ${req.preview_book_id}`);
          }
          return controller.speak(req);
        });
    }
    return ownerBookId !== undefined ? controller.speak(req, ownerBookId) : controller.speak(req);
  });

  ipcMain.handle(IPC_CHANNELS.TTS_CONTROL, (_event, rawRequest: unknown) => {
    const req = TTSControlRequestSchema.parse(rawRequest);
    return controller.controlSpeech(req);
  });

  ipcMain.handle(IPC_CHANNELS.READ_ALOUD_STOP, (event, rawRequest: unknown) => {
    const req = ReadAloudStopRequestSchema.parse(rawRequest ?? {});
    if (!options.stopReadAloud) {
      return Promise.reject(new Error("Read-Aloud stop is unavailable."));
    }
    const requesterBookId =
      typeof event?.sender?.id === "number"
        ? (options.resolveOwnerBookId?.(event.sender.id) ?? undefined)
        : undefined;
    return requesterBookId !== undefined
      ? options.stopReadAloud(req, requesterBookId)
      : options.stopReadAloud(req);
  });

  ipcMain.handle(IPC_CHANNELS.READ_ALOUD_TIMER_SET, (event, rawRequest: unknown) => {
    const req = SetReadAloudSleepTimerRequestSchema.parse(rawRequest);
    const requesterBookId =
      typeof event?.sender?.id === "number"
        ? (options.resolveOwnerBookId?.(event.sender.id) ?? undefined)
        : undefined;
    return requesterBookId !== undefined
      ? controller.setReadAloudSleepTimer(req, requesterBookId)
      : controller.setReadAloudSleepTimer(req);
  });

  ipcMain.handle(IPC_CHANNELS.READ_ALOUD_ACTIVE_CHAPTER, (event, rawRequest: unknown) => {
    const req = ReadAloudActiveChapterRequestSchema.parse(rawRequest);
    const requesterBookId =
      typeof event?.sender?.id === "number"
        ? (options.resolveOwnerBookId?.(event.sender.id) ?? undefined)
        : undefined;
    controller.reportReadAloudActiveChapter(req, requesterBookId);
  });

  ipcMain.handle(IPC_CHANNELS.READ_ALOUD_CHAPTER_BOUNDARY, (event, rawRequest: unknown) => {
    const req = ReadAloudChapterBoundaryRequestSchema.parse(rawRequest);
    const requesterBookId =
      typeof event?.sender?.id === "number"
        ? (options.resolveOwnerBookId?.(event.sender.id) ?? undefined)
        : undefined;
    return requesterBookId !== undefined
      ? controller.reportReadAloudChapterBoundary(req, requesterBookId)
      : controller.reportReadAloudChapterBoundary(req);
  });

  let audioHostSender: WebContents | null = null;
  let audioHostUnsub: (() => void) | null = null;
  const detachAudioHost = (): void => {
    const sender = audioHostSender;
    audioHostSender = null;
    audioHostUnsub?.();
    audioHostUnsub = null;
    sender?.removeListener?.("destroyed", detachAudioHost);
    sender?.removeListener?.("render-process-gone", detachAudioHost);
    controller.setAudioHostConnected(false);
  };

  ipcMain.handle(IPC_CHANNELS.TTS_AUDIO_SUBSCRIBE, (event) => {
    detachAudioHost();
    audioHostSender = event.sender;
    event.sender.once?.("destroyed", detachAudioHost);
    event.sender.once?.("render-process-gone", detachAudioHost);
    controller.setAudioHostConnected(true);
    audioHostUnsub = controller.subscribeToTtsAudioStream((frame) => {
      if (!audioHostSender || audioHostSender.isDestroyed()) {
        detachAudioHost();
        return;
      }
      audioHostSender.send(IPC_CHANNELS.TTS_AUDIO_FRAME, frame);
    });
  });

  ipcMain.handle(IPC_CHANNELS.TTS_AUDIO_UNSUBSCRIBE, (event) => {
    if (event.sender === audioHostSender) {
      detachAudioHost();
    }
  });

  ipcMain.handle(IPC_CHANNELS.TTS_AUDIO_ACK, (_event, rawAck: unknown) => {
    const ack = TTSStreamAckSchema.parse(rawAck);
    controller.sendTtsAck(ack);
  });

  ipcMain.handle(IPC_CHANNELS.TTS_PLAYBACK_CONFIG_GET, () => controller.getTtsPlaybackConfig());

  ipcMain.handle(IPC_CHANNELS.TTS_PLAYBACK_PROGRESS, (_event, rawProgress: unknown) => {
    const progress = TTSPlaybackProgressSchema.parse(rawProgress);
    controller.reportTtsPlaybackProgress(progress);
  });

  ipcMain.handle(IPC_CHANNELS.OVERLAY_TOGGLE, (_event, rawVisible?: unknown) => {
    const visible = OverlayToggleVisibleSchema.parse(rawVisible);
    return onToggleOverlay(visible);
  });

  ipcMain.handle(IPC_CHANNELS.LIBRARY_CALL, (_event, rawRequest: unknown) =>
    dispatchLibraryRpc(libraryRepository, rawRequest, (changeEvent) => {
      if (changeEvent.kind === "pronunciation" || changeEvent.kind === "library") {
        controller.invalidatePronunciationLexiconCache?.();
      }
      if (changeEvent.kind === "narration") {
        controller.refreshTtsPlaybackConfig?.();
      }
      broadcast(IPC_CHANNELS.LIBRARY_CHANGED, changeEvent);
      if (changeEvent.kind !== "formatting") {
        options.onLibraryMutated?.(changeEvent);
      }
    }),
  );

  ipcMain.handle(IPC_CHANNELS.WINDOW_OPEN_BOOK, (_event, rawBookId: unknown) => {
    const bookId = OpenBookIdSchema.parse(rawBookId);
    if (!onOpenBookWindow) {
      return Promise.reject(new Error("ReaderWindowManager is unavailable"));
    }
    return onOpenBookWindow(bookId);
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_OPEN_SETTINGS, (_event, rawRequest?: unknown) => {
    const request =
      rawRequest === undefined ? undefined : OpenSettingsRequestSchema.parse(rawRequest);
    if (!options.onOpenSettings) {
      return Promise.reject(new Error("SettingsWindowController is unavailable"));
    }
    return request === undefined ? options.onOpenSettings() : options.onOpenSettings(request);
  });

  const notifyVoiceMutation = (): void => {
    const changeEvent: LibraryChangeEvent = { kind: "library" };
    broadcast(IPC_CHANNELS.LIBRARY_CHANGED, changeEvent);
    options.onLibraryMutated?.(changeEvent);
  };
  ipcMain.handle(IPC_CHANNELS.VOICES_LIST, () => controller.listCustomVoices());
  ipcMain.handle(IPC_CHANNELS.VOICES_CREATE, (_event, rawRequest: unknown) => {
    const req = CreateCustomVoiceRequestSchema.parse(rawRequest);
    return controller.createCustomVoice(req).then((created) => {
      notifyVoiceMutation();
      return created;
    });
  });
  ipcMain.handle(IPC_CHANNELS.VOICES_UPDATE, (_event, rawRequest: unknown) => {
    const req = UpdateCustomVoiceRequestSchema.parse(rawRequest);
    return controller.updateCustomVoice(req).then((updated) => {
      notifyVoiceMutation();
      return updated;
    });
  });
  ipcMain.handle(IPC_CHANNELS.VOICES_DELETE, (_event, rawId: unknown) => {
    const id = CustomVoiceIdSchema.parse(rawId);
    return controller.deleteCustomVoice(id).then((deleted) => {
      if (deleted) {
        notifyVoiceMutation();
      }
      return deleted;
    });
  });
  ipcMain.handle(IPC_CHANNELS.VOICES_GET_AUDIO, (_event, rawId: unknown) => {
    const id = CustomVoiceIdSchema.parse(rawId);
    return controller.getCustomVoiceAudio(id);
  });
  const unavailableVoiceTransfer = (): Promise<never> =>
    Promise.reject(new Error("Voice transfer service is unavailable."));
  ipcMain.handle(IPC_CHANNELS.VOICES_EXPORT, (_event, rawId: unknown) => {
    const id = CustomVoiceIdSchema.parse(rawId);
    if (!options.voiceTransfer) {
      return unavailableVoiceTransfer();
    }
    return options.voiceTransfer.exportCustomVoice(id);
  });
  ipcMain.handle(IPC_CHANNELS.VOICES_IMPORT, () => {
    if (!options.voiceTransfer) {
      return unavailableVoiceTransfer();
    }
    return options.voiceTransfer.importCustomVoices().then((result) => {
      if (customVoiceImportApplied(result)) {
        notifyVoiceMutation();
      }
      return result;
    });
  });
  ipcMain.handle(IPC_CHANNELS.VOICE_DESIGN_PREVIEW, (_event, rawRequest: unknown) => {
    const req = VoiceDesignPreviewRequestSchema.parse(rawRequest);
    return controller.previewVoiceDesign(req);
  });
  ipcMain.handle(IPC_CHANNELS.PERMISSIONS_REQUEST_MIC, () =>
    controller.requestMicrophonePermission(),
  );
  ipcMain.handle(IPC_CHANNELS.PERMISSIONS_REQUEST_ACCESSIBILITY, () =>
    controller.requestAccessibilityPermission(),
  );
  ipcMain.handle(IPC_CHANNELS.PERMISSIONS_REQUEST_INPUT_MONITORING, () =>
    controller.requestInputMonitoringPermission(),
  );
  ipcMain.handle(IPC_CHANNELS.PERMISSIONS_REQUEST_SPEECH_RECOGNITION, () =>
    controller.requestSpeechRecognitionPermission(),
  );
  ipcMain.handle(IPC_CHANNELS.PERMISSIONS_REFRESH, () => controller.refreshPermissions());
  if (DICTATION_AVAILABLE) {
    ipcMain.handle(IPC_CHANNELS.DICTATION_DOWNLOAD_LANGUAGE, () =>
      controller.downloadDictationLanguage(),
    );
  }

  ipcMain.handle(
    IPC_CHANNELS.MCP_SERVER_STATUS_GET,
    () => options.mcpServer?.getStatus() ?? STOPPED_MCP_SERVER_STATUS,
  );
  ipcMain.handle(IPC_CHANNELS.MCP_SERVER_RETRY, () => {
    if (!options.mcpServer) {
      return Promise.reject(new Error("MCP server is unavailable."));
    }
    return options.mcpServer.retry();
  });
  ipcMain.handle(IPC_CHANNELS.MCP_SERVER_REGENERATE_TOKEN, () => {
    if (!options.mcpServer) {
      return Promise.reject(new Error("MCP server is unavailable."));
    }
    return options.mcpServer.regenerateToken();
  });

  ipcMain.handle(IPC_CHANNELS.UPDATE_STATE_GET, () => {
    if (!options.updateService) {
      return Promise.reject(new Error("Update service is unavailable."));
    }
    return options.updateService.getSnapshot();
  });
  ipcMain.handle(IPC_CHANNELS.UPDATE_CHECK, () => {
    if (!options.updateService) {
      return Promise.reject(new Error("Update service is unavailable."));
    }
    return options.updateService.checkForUpdates();
  });
  ipcMain.handle(IPC_CHANNELS.UPDATE_OPEN_RELEASE, () => {
    if (!options.updateService) {
      return Promise.reject(new Error("Update service is unavailable."));
    }
    return options.updateService.openUpdateRelease();
  });

  const unavailableSync = (): Promise<never> =>
    Promise.reject(new Error("Sync service is unavailable."));

  ipcMain.handle(IPC_CHANNELS.SYNC_STATE_GET, () => {
    if (!options.sync) {
      return unavailableSync();
    }
    return options.sync.getSyncState();
  });
  ipcMain.handle(IPC_CHANNELS.SYNC_DETECT_FOLDERS, () => {
    if (!options.sync) {
      return unavailableSync();
    }
    return options.sync.detectSyncFolders();
  });
  ipcMain.handle(IPC_CHANNELS.SYNC_PICK_FOLDER, () => {
    if (!options.sync) {
      return unavailableSync();
    }
    return options.sync.pickSyncFolder();
  });
  ipcMain.handle(IPC_CHANNELS.SYNC_CONNECT, (_event, rawPath: unknown) => {
    const folderPath = z.string().min(1).parse(rawPath);
    if (!options.sync) {
      return unavailableSync();
    }
    return options.sync.connectSyncFolder(folderPath);
  });
  ipcMain.handle(IPC_CHANNELS.SYNC_OPEN_ICLOUD_SETTINGS, () => {
    if (!options.sync) {
      return unavailableSync();
    }
    return options.sync.openICloudSettings();
  });
  ipcMain.handle(IPC_CHANNELS.SYNC_GOOGLE_DRIVE_AVAILABILITY_GET, () => {
    if (!options.sync) {
      return unavailableSync();
    }
    return options.sync.getGoogleDriveAvailability();
  });
  ipcMain.handle(IPC_CHANNELS.SYNC_GOOGLE_DRIVE_CONNECT, () => {
    if (!options.sync) {
      return unavailableSync();
    }
    return options.sync.connectGoogleDrive();
  });
  ipcMain.handle(IPC_CHANNELS.SYNC_GOOGLE_DRIVE_CANCEL_CONNECT, () => {
    if (!options.sync) {
      return unavailableSync();
    }
    return options.sync.cancelGoogleDriveConnect();
  });
  ipcMain.handle(IPC_CHANNELS.SYNC_GET_CLOUD_SUMMARY, () => {
    if (!options.sync) {
      return unavailableSync();
    }
    return options.sync.getCloudSummary();
  });
  ipcMain.handle(IPC_CHANNELS.SYNC_DISCONNECT, () => {
    if (!options.sync) {
      return unavailableSync();
    }
    return options.sync.disconnectSyncFolder();
  });
  ipcMain.handle(IPC_CHANNELS.SYNC_SET_PAUSED, (_event, rawPaused: unknown) => {
    const paused = z.boolean().parse(rawPaused);
    if (!options.sync) {
      return unavailableSync();
    }
    return options.sync.setSyncPaused(paused);
  });
  ipcMain.handle(IPC_CHANNELS.SYNC_NOW, () => {
    if (!options.sync) {
      return unavailableSync();
    }
    return options.sync.syncNow();
  });

  const unavailableLibraryBackup = (): Promise<never> =>
    Promise.reject(new Error("Library backup service is unavailable."));
  const RestoreTokenSchema = z.string().trim().min(1);

  ipcMain.handle(IPC_CHANNELS.LIBRARY_BACKUP_EXPORT, () => {
    if (!options.libraryBackup) {
      return unavailableLibraryBackup();
    }
    return options.libraryBackup.exportLibraryBackup();
  });
  ipcMain.handle(IPC_CHANNELS.LIBRARY_BACKUP_RESTORE_PREPARE, () => {
    if (!options.libraryBackup) {
      return unavailableLibraryBackup();
    }
    return options.libraryBackup.prepareLibraryRestore();
  });
  ipcMain.handle(IPC_CHANNELS.LIBRARY_BACKUP_RESTORE_CONFIRM, (_event, rawToken: unknown) => {
    const restoreToken = RestoreTokenSchema.parse(rawToken);
    if (!options.libraryBackup) {
      return unavailableLibraryBackup();
    }
    return options.libraryBackup.confirmLibraryRestore(restoreToken);
  });
  ipcMain.handle(IPC_CHANNELS.LIBRARY_BACKUP_RESTORE_CANCEL, (_event, rawToken: unknown) => {
    const restoreToken = RestoreTokenSchema.parse(rawToken);
    if (!options.libraryBackup) {
      return unavailableLibraryBackup();
    }
    return options.libraryBackup.cancelLibraryRestore(restoreToken);
  });

  const unsubSettings = controller.onSettingsChanged((settings) => {
    broadcast(IPC_CHANNELS.SETTINGS_CHANGED, settings);
  });

  const unsubPlaybackConfig =
    controller.onTtsPlaybackConfigChanged?.((config) => {
      broadcast(IPC_CHANNELS.TTS_PLAYBACK_CONFIG_CHANGED, config);
    }) ?? (() => {});

  const unsubState = controller.onStateChanged((state) => {
    broadcast(IPC_CHANNELS.STATE_CHANGED, state);
  });

  const unsubMcpStatus = options.mcpServer
    ? options.mcpServer.onStatusChanged((status) => {
        broadcast(IPC_CHANNELS.MCP_SERVER_STATUS_CHANGED, status);
      })
    : () => {};

  const unsubUpdateState = options.updateService
    ? options.updateService.onStateChanged((state) => {
        broadcast(IPC_CHANNELS.UPDATE_STATE_CHANGED, state);
      })
    : () => {};

  const unsubSyncState = options.sync
    ? options.sync.onSyncStateChanged((state) => {
        broadcast(IPC_CHANNELS.SYNC_STATE_CHANGED, state);
      })
    : () => {};

  const unsubGoogleDrivePhase = options.sync
    ? options.sync.onGoogleDriveConnectPhaseChanged((phase) => {
        broadcast(IPC_CHANNELS.SYNC_GOOGLE_DRIVE_CONNECT_PHASE_CHANGED, phase);
      })
    : () => {};

  return () => {
    detachAudioHost();
    unsubSettings();
    unsubPlaybackConfig();
    unsubState();
    unsubMcpStatus();
    unsubUpdateState();
    unsubSyncState();
    unsubGoogleDrivePhase();
    for (const channel of Object.values(IPC_CHANNELS)) {
      ipcMain.removeHandler(channel);
    }
  };
}
