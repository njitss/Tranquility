import { z } from "zod";
import {
  type CancelModelDownloadRequest,
  type CancelModelDownloadResponse,
  type DeleteModelCacheRequest,
  type DeleteModelCacheResponse,
  HealthResponseSchema,
  type LoadModelRequest,
  ModelDownloadProgressEventSchema,
  type ModelStateResponse,
  type ReadAloudCommandMessage,
  type ReadAloudStopRequest,
  type TTSControlRequest,
  type TTSControlResponse,
  type TTSPlaybackConfig,
  type TTSPlaybackProgress,
  type TTSSpeakRequest,
  type TTSSpeakResponse,
  type TTSStreamAck,
  type TTSStreamEvent,
  type UnloadModelRequest,
} from "./api.js";
import type {
  LibraryBackupExportResult,
  LibraryBackupRestoreConfirmResult,
  LibraryBackupRestorePrepareResult,
} from "./backup.js";
import { type DictationStatus, DictationStatusSchema } from "./dictation.js";
import type { LibraryChangeEvent, LibraryRpcRequest } from "./library.js";
import type { McpServerStatus } from "./mcp.js";
import { type ProvidersResponse, ProvidersResponseSchema } from "./providers.js";
import {
  DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
  type ReadAloudActiveChapterRequest,
  type ReadAloudChapterBoundaryRequest,
  type ReadAloudChapterBoundaryResult,
  type ReadAloudSleepTimerSnapshot,
  ReadAloudSleepTimerSnapshotSchema,
  type SetReadAloudSleepTimerRequest,
} from "./read-aloud-sleep-timer.js";
import { type AppSettings, OverlayPhaseSchema, type PartialAppSettings } from "./settings.js";
import type {
  CloudSummaryResult,
  GoogleDriveConnectPhase,
  GoogleDriveConnectResult,
  SyncConnectResult,
  SyncFolderCandidate,
  SyncFolderPickResult,
  SyncStateSnapshot,
} from "./sync.js";
import type { UpdateStateSnapshot } from "./updates.js";
import type {
  CreateCustomVoiceRequest,
  CustomVoice,
  CustomVoiceExportResult,
  CustomVoiceImportResult,
  UpdateCustomVoiceRequest,
  VoiceDesignPreviewRequest,
  VoiceDesignPreviewResponse,
} from "./voices.js";

export { IPC_CHANNELS } from "./ipc-channels.js";

export const AppRouteSchema = z.enum(["home", "library", "voice-design"]);
export type AppRoute = z.infer<typeof AppRouteSchema>;

export const SettingsSectionSchema = z.enum([
  "general",
  "appearance",
  "storage",
  "read-aloud",
  "dictation",
  "mcp-server",
]);
export type SettingsSection = z.infer<typeof SettingsSectionSchema>;

export const OpenSettingsRequestSchema = z
  .object({
    section: SettingsSectionSchema.optional(),
  })
  .strict();
export type OpenSettingsRequest = z.infer<typeof OpenSettingsRequestSchema>;

export const PermissionStatusSchema = z.enum(["granted", "denied", "prompt"]);
export type PermissionStatus = z.infer<typeof PermissionStatusSchema>;

export const ReadAloudShortcutStateSchema = z.object({
  active: z.enum(["Option+Fn", "Option+S", "unavailable"]),
  optionFnAvailable: z.boolean(),
  fallbackAvailable: z.boolean(),
  optionFnReason: z
    .enum([
      "conflict",
      "invalid-accelerator",
      "input-monitoring",
      "helper-unavailable",
      "unsupported-fn",
    ])
    .nullable(),
});
export type ReadAloudShortcutState = z.infer<typeof ReadAloudShortcutStateSchema>;

export const DEFAULT_READ_ALOUD_SHORTCUT_STATE: ReadAloudShortcutState = {
  active: "Option+Fn",
  optionFnAvailable: true,
  fallbackAvailable: true,
  optionFnReason: null,
};

export const ActiveWordHighlightSchema = z.object({
  sessionId: z.string(),
  sentenceIndex: z.number().int().nonnegative(),
  wordIndex: z.number().int().nonnegative(),
  word: z.string(),
  charStart: z.number().int().nonnegative(),
  charEnd: z.number().int().nonnegative(),
});
export type ActiveWordHighlight = z.infer<typeof ActiveWordHighlightSchema>;

export const OverlayViewStateSchema = z.object({
  phase: OverlayPhaseSchema,
  subtitle: z.string().nullable(),
  sessionId: z.string().nullable(),
  source: z.enum(["dictation", "read-aloud"]).optional(),
  ownerBookId: z.string().nullable().optional(),
  sentenceIndex: z.number().int().nonnegative().nullable(),
  totalSentences: z.number().int().nonnegative().nullable(),
  activeWord: ActiveWordHighlightSchema.nullable().default(null),
  errorMessage: z.string().nullable(),
});
export type OverlayViewState = z.infer<typeof OverlayViewStateSchema>;

export const DesktopAppStateSchema = z.object({
  workerConnected: z.boolean(),
  workerHealth: HealthResponseSchema.nullable(),
  providers: ProvidersResponseSchema,
  overlay: OverlayViewStateSchema,
  permissions: z.object({
    microphone: PermissionStatusSchema,
    accessibility: PermissionStatusSchema,
    speechRecognition: PermissionStatusSchema.default("prompt"),
    inputMonitoring: PermissionStatusSchema.default("prompt"),
    postEvent: PermissionStatusSchema.default("prompt"),
  }),
  readAloudShortcut: ReadAloudShortcutStateSchema.default(DEFAULT_READ_ALOUD_SHORTCUT_STATE),
  dictation: DictationStatusSchema.default({}),
  modelDownloads: z.record(ModelDownloadProgressEventSchema).optional(),
  readAloudTimer: ReadAloudSleepTimerSnapshotSchema.default(
    DEFAULT_READ_ALOUD_SLEEP_TIMER_SNAPSHOT,
  ),
  nativeNowPlayingAvailable: z.boolean().optional(),
});
export type DesktopAppState = z.infer<typeof DesktopAppStateSchema>;

export interface TTSAudioStreamFrame {
  event: TTSStreamEvent;
  pcmBytes?: Uint8Array;
  playbackConfig?: TTSPlaybackConfig;
}

export interface TranquilityBridge {
  platform?: string;
  /**
   * Initial native macOS Now Playing hint. The renderer defers to the live
   * `DesktopAppState.nativeNowPlayingAvailable` value and keeps the
   * navigator.mediaSession fallback enabled whenever the native bridge is absent
   * or unavailable.
   */
  readonly usesNativeNowPlaying?: boolean;
  getSettings(): Promise<AppSettings>;
  updateSettings(patch: PartialAppSettings): Promise<AppSettings>;
  getState(): Promise<DesktopAppState>;
  refreshWorker(): Promise<DesktopAppState>;
  listProviders(): Promise<ProvidersResponse>;
  loadModel(request: LoadModelRequest): Promise<ModelStateResponse>;
  unloadModel(request: UnloadModelRequest): Promise<ModelStateResponse>;
  cancelModelDownload?(request: CancelModelDownloadRequest): Promise<CancelModelDownloadResponse>;
  deleteModelCache?(request: DeleteModelCacheRequest): Promise<DeleteModelCacheResponse>;
  speak(request: TTSSpeakRequest): Promise<TTSSpeakResponse>;
  controlSpeech(request: TTSControlRequest): Promise<TTSControlResponse>;
  toggleOverlay(visible?: boolean): Promise<boolean>;
  onSettingsChanged(listener: (settings: AppSettings) => void): () => void;
  onStateChanged(listener: (state: DesktopAppState) => void): () => void;
  onNavigate(listener: (route: AppRoute) => void): () => void;
  openBookWindow?(bookId: string): Promise<void>;
  openSettings?(request?: OpenSettingsRequest): Promise<void>;
  onSettingsFocus?(listener: (section: SettingsSection) => void): () => void;
  libraryCall?(request: LibraryRpcRequest): Promise<unknown>;
  onLibraryChanged?(listener: (event: LibraryChangeEvent) => void): () => void;
  onReadAloudCommand?(listener: (message: ReadAloudCommandMessage) => void): () => void;
  stopReadAloud?(request?: ReadAloudStopRequest): Promise<void>;
  setReadAloudSleepTimer?(
    request: SetReadAloudSleepTimerRequest,
  ): Promise<ReadAloudSleepTimerSnapshot>;
  reportReadAloudActiveChapter?(request: ReadAloudActiveChapterRequest): Promise<void>;
  reportReadAloudChapterBoundary?(
    request: ReadAloudChapterBoundaryRequest,
  ): Promise<ReadAloudChapterBoundaryResult>;
  onTtsAudioFrame?(listener: (frame: TTSAudioStreamFrame) => void): () => void;
  ackTtsSentence?(ack: TTSStreamAck): Promise<void>;
  getTtsPlaybackConfig?(): Promise<TTSPlaybackConfig>;
  onTtsPlaybackConfigChanged?(listener: (config: TTSPlaybackConfig) => void): () => void;
  reportTtsPlaybackProgress?(progress: TTSPlaybackProgress): Promise<void>;
  listCustomVoices?(): Promise<CustomVoice[]>;
  createCustomVoice?(request: CreateCustomVoiceRequest): Promise<CustomVoice>;
  updateCustomVoice?(request: UpdateCustomVoiceRequest): Promise<CustomVoice>;
  deleteCustomVoice?(voiceId: string): Promise<boolean>;
  exportCustomVoice?(voiceId: string): Promise<CustomVoiceExportResult>;
  importCustomVoices?(): Promise<CustomVoiceImportResult>;
  previewVoiceDesign?(request: VoiceDesignPreviewRequest): Promise<VoiceDesignPreviewResponse>;
  getCustomVoiceAudio?(voiceId: string): Promise<Uint8Array>;
  requestMicrophonePermission?(): Promise<PermissionStatus>;
  requestAccessibilityPermission?(): Promise<PermissionStatus>;
  requestInputMonitoringPermission?(): Promise<PermissionStatus>;
  requestSpeechRecognitionPermission?(): Promise<PermissionStatus>;
  downloadDictationLanguage?(): Promise<DictationStatus>;
  refreshPermissions?(): Promise<DesktopAppState>;
  getMcpServerStatus?(): Promise<McpServerStatus>;
  retryMcpServer?(): Promise<McpServerStatus>;
  regenerateMcpServerToken?(): Promise<McpServerStatus>;
  onMcpServerStatusChanged?(listener: (status: McpServerStatus) => void): () => void;
  getUpdateState?(): Promise<UpdateStateSnapshot>;
  checkForUpdates?(): Promise<UpdateStateSnapshot>;
  openUpdateRelease?(): Promise<void>;
  onUpdateStateChanged?(listener: (state: UpdateStateSnapshot) => void): () => void;
  getSyncState?(): Promise<SyncStateSnapshot>;
  onSyncStateChanged?(listener: (state: SyncStateSnapshot) => void): () => void;
  detectSyncFolders?(): Promise<SyncFolderCandidate[]>;
  pickSyncFolder?(): Promise<SyncFolderPickResult>;
  connectSyncFolder?(path: string): Promise<SyncConnectResult>;
  openICloudSettings?(): Promise<void>;
  getGoogleDriveAvailability?(): Promise<boolean>;
  connectGoogleDrive?(): Promise<GoogleDriveConnectResult>;
  cancelGoogleDriveConnect?(): Promise<void>;
  onGoogleDriveConnectPhaseChanged?(listener: (phase: GoogleDriveConnectPhase) => void): () => void;
  getCloudSummary?(): Promise<CloudSummaryResult>;
  disconnectSyncFolder?(): Promise<SyncStateSnapshot>;
  setSyncPaused?(paused: boolean): Promise<SyncStateSnapshot>;
  syncNow?(): Promise<SyncStateSnapshot>;
  exportLibraryBackup?(): Promise<LibraryBackupExportResult>;
  prepareLibraryRestore?(): Promise<LibraryBackupRestorePrepareResult>;
  confirmLibraryRestore?(restoreToken: string): Promise<LibraryBackupRestoreConfirmResult>;
  cancelLibraryRestore?(restoreToken: string): Promise<void>;
}
