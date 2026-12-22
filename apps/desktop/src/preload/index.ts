import type {
  AppRoute,
  AppSettings,
  CancelModelDownloadRequest,
  CloudSummaryResult,
  CreateCustomVoiceRequest,
  DeleteModelCacheRequest,
  DesktopAppState,
  GoogleDriveConnectPhase,
  GoogleDriveConnectResult,
  LibraryChangeEvent,
  LibraryRpcRequest,
  LoadModelRequest,
  McpServerStatus,
  OpenSettingsRequest,
  PartialAppSettings,
  ReadAloudActiveChapterRequest,
  ReadAloudChapterBoundaryRequest,
  ReadAloudCommandMessage,
  ReadAloudStopRequest,
  SetReadAloudSleepTimerRequest,
  SettingsSection,
  SyncStateSnapshot,
  TTSAudioStreamFrame,
  TTSControlRequest,
  TTSPlaybackConfig,
  TTSPlaybackProgress,
  TTSSpeakRequest,
  TTSStreamAck,
  TranquilityBridge,
  UnloadModelRequest,
  UpdateCustomVoiceRequest,
  UpdateStateSnapshot,
  VoiceDesignPreviewRequest,
} from "@tranquility/shared";
import { IPC_CHANNELS } from "@tranquility/shared/ipc-channels";
import { contextBridge, ipcRenderer } from "electron";

function subscribeChannel<T>(channel: string, listener: (payload: T) => void): () => void {
  const handler = (_event: Electron.IpcRendererEvent, payload: T) => {
    listener(payload);
  };
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const bridge: TranquilityBridge = {
  platform: process.platform,
  usesNativeNowPlaying: process.platform === "darwin",
  getSettings: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET),
  updateSettings: (patch: PartialAppSettings) =>
    ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_UPDATE, patch),
  getState: () => ipcRenderer.invoke(IPC_CHANNELS.STATE_GET),
  refreshWorker: () => ipcRenderer.invoke(IPC_CHANNELS.WORKER_REFRESH),
  listProviders: () => ipcRenderer.invoke(IPC_CHANNELS.PROVIDERS_LIST),
  loadModel: (request: LoadModelRequest) => ipcRenderer.invoke(IPC_CHANNELS.MODEL_LOAD, request),
  unloadModel: (request: UnloadModelRequest) =>
    ipcRenderer.invoke(IPC_CHANNELS.MODEL_UNLOAD, request),
  cancelModelDownload: (request: CancelModelDownloadRequest) =>
    ipcRenderer.invoke(IPC_CHANNELS.MODEL_DOWNLOAD_CANCEL, request),
  deleteModelCache: (request: DeleteModelCacheRequest) =>
    ipcRenderer.invoke(IPC_CHANNELS.MODEL_CACHE_DELETE, request),
  speak: (request: TTSSpeakRequest) => ipcRenderer.invoke(IPC_CHANNELS.TTS_SPEAK, request),
  controlSpeech: (request: TTSControlRequest) =>
    ipcRenderer.invoke(IPC_CHANNELS.TTS_CONTROL, request),
  toggleOverlay: (visible?: boolean) => ipcRenderer.invoke(IPC_CHANNELS.OVERLAY_TOGGLE, visible),
  onSettingsChanged: (listener: (settings: AppSettings) => void) =>
    subscribeChannel(IPC_CHANNELS.SETTINGS_CHANGED, listener),
  onStateChanged: (listener: (state: DesktopAppState) => void) =>
    subscribeChannel(IPC_CHANNELS.STATE_CHANGED, listener),
  onNavigate: (listener: (route: AppRoute) => void) =>
    subscribeChannel(IPC_CHANNELS.NAVIGATE, listener),
  openBookWindow: (bookId: string) => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_OPEN_BOOK, bookId),
  openSettings: (request?: OpenSettingsRequest) =>
    ipcRenderer.invoke(IPC_CHANNELS.WINDOW_OPEN_SETTINGS, request),
  onSettingsFocus: (listener: (section: SettingsSection) => void) =>
    subscribeChannel(IPC_CHANNELS.SETTINGS_FOCUS, listener),
  libraryCall: (request: LibraryRpcRequest) =>
    ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_CALL, request),
  onLibraryChanged: (listener: (event: LibraryChangeEvent) => void) =>
    subscribeChannel(IPC_CHANNELS.LIBRARY_CHANGED, listener),
  onReadAloudCommand: (listener: (message: ReadAloudCommandMessage) => void) =>
    subscribeChannel(IPC_CHANNELS.READ_ALOUD_COMMAND, listener),
  stopReadAloud: (request?: ReadAloudStopRequest) =>
    ipcRenderer.invoke(IPC_CHANNELS.READ_ALOUD_STOP, request),
  setReadAloudSleepTimer: (request: SetReadAloudSleepTimerRequest) =>
    ipcRenderer.invoke(IPC_CHANNELS.READ_ALOUD_TIMER_SET, request),
  reportReadAloudActiveChapter: (request: ReadAloudActiveChapterRequest) =>
    ipcRenderer.invoke(IPC_CHANNELS.READ_ALOUD_ACTIVE_CHAPTER, request),
  reportReadAloudChapterBoundary: (request: ReadAloudChapterBoundaryRequest) =>
    ipcRenderer.invoke(IPC_CHANNELS.READ_ALOUD_CHAPTER_BOUNDARY, request),
  onTtsAudioFrame: (listener: (frame: TTSAudioStreamFrame) => void) => {
    const unsub = subscribeChannel(IPC_CHANNELS.TTS_AUDIO_FRAME, listener);
    void ipcRenderer.invoke(IPC_CHANNELS.TTS_AUDIO_SUBSCRIBE);
    return () => {
      unsub();
      void ipcRenderer.invoke(IPC_CHANNELS.TTS_AUDIO_UNSUBSCRIBE);
    };
  },
  ackTtsSentence: (ack: TTSStreamAck) => ipcRenderer.invoke(IPC_CHANNELS.TTS_AUDIO_ACK, ack),
  getTtsPlaybackConfig: () => ipcRenderer.invoke(IPC_CHANNELS.TTS_PLAYBACK_CONFIG_GET),
  onTtsPlaybackConfigChanged: (listener: (config: TTSPlaybackConfig) => void) =>
    subscribeChannel(IPC_CHANNELS.TTS_PLAYBACK_CONFIG_CHANGED, listener),
  reportTtsPlaybackProgress: (progress: TTSPlaybackProgress) =>
    ipcRenderer.invoke(IPC_CHANNELS.TTS_PLAYBACK_PROGRESS, progress),
  listCustomVoices: () => ipcRenderer.invoke(IPC_CHANNELS.VOICES_LIST),
  createCustomVoice: (request: CreateCustomVoiceRequest) =>
    ipcRenderer.invoke(IPC_CHANNELS.VOICES_CREATE, request),
  updateCustomVoice: (request: UpdateCustomVoiceRequest) =>
    ipcRenderer.invoke(IPC_CHANNELS.VOICES_UPDATE, request),
  deleteCustomVoice: (voiceId: string) => ipcRenderer.invoke(IPC_CHANNELS.VOICES_DELETE, voiceId),
  previewVoiceDesign: (request: VoiceDesignPreviewRequest) =>
    ipcRenderer.invoke(IPC_CHANNELS.VOICE_DESIGN_PREVIEW, request),
  getCustomVoiceAudio: (voiceId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.VOICES_GET_AUDIO, voiceId),
  exportCustomVoice: (voiceId: string) => ipcRenderer.invoke(IPC_CHANNELS.VOICES_EXPORT, voiceId),
  importCustomVoices: () => ipcRenderer.invoke(IPC_CHANNELS.VOICES_IMPORT),
  requestMicrophonePermission: () => ipcRenderer.invoke(IPC_CHANNELS.PERMISSIONS_REQUEST_MIC),
  requestAccessibilityPermission: () =>
    ipcRenderer.invoke(IPC_CHANNELS.PERMISSIONS_REQUEST_ACCESSIBILITY),
  requestInputMonitoringPermission: () =>
    ipcRenderer.invoke(IPC_CHANNELS.PERMISSIONS_REQUEST_INPUT_MONITORING),
  requestSpeechRecognitionPermission: () =>
    ipcRenderer.invoke(IPC_CHANNELS.PERMISSIONS_REQUEST_SPEECH_RECOGNITION),
  downloadDictationLanguage: () => ipcRenderer.invoke(IPC_CHANNELS.DICTATION_DOWNLOAD_LANGUAGE),
  refreshPermissions: () => ipcRenderer.invoke(IPC_CHANNELS.PERMISSIONS_REFRESH),
  getMcpServerStatus: () => ipcRenderer.invoke(IPC_CHANNELS.MCP_SERVER_STATUS_GET),
  retryMcpServer: () => ipcRenderer.invoke(IPC_CHANNELS.MCP_SERVER_RETRY),
  regenerateMcpServerToken: () => ipcRenderer.invoke(IPC_CHANNELS.MCP_SERVER_REGENERATE_TOKEN),
  onMcpServerStatusChanged: (listener: (status: McpServerStatus) => void) =>
    subscribeChannel(IPC_CHANNELS.MCP_SERVER_STATUS_CHANGED, listener),
  getUpdateState: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_STATE_GET),
  checkForUpdates: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_CHECK),
  openUpdateRelease: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_OPEN_RELEASE),
  onUpdateStateChanged: (listener: (state: UpdateStateSnapshot) => void) =>
    subscribeChannel(IPC_CHANNELS.UPDATE_STATE_CHANGED, listener),
  getSyncState: () => ipcRenderer.invoke(IPC_CHANNELS.SYNC_STATE_GET),
  onSyncStateChanged: (listener: (state: SyncStateSnapshot) => void) =>
    subscribeChannel(IPC_CHANNELS.SYNC_STATE_CHANGED, listener),
  detectSyncFolders: () => ipcRenderer.invoke(IPC_CHANNELS.SYNC_DETECT_FOLDERS),
  pickSyncFolder: () => ipcRenderer.invoke(IPC_CHANNELS.SYNC_PICK_FOLDER),
  connectSyncFolder: (path: string) => ipcRenderer.invoke(IPC_CHANNELS.SYNC_CONNECT, path),
  openICloudSettings: () => ipcRenderer.invoke(IPC_CHANNELS.SYNC_OPEN_ICLOUD_SETTINGS),
  getGoogleDriveAvailability: (): Promise<boolean> =>
    ipcRenderer.invoke(IPC_CHANNELS.SYNC_GOOGLE_DRIVE_AVAILABILITY_GET),
  connectGoogleDrive: (): Promise<GoogleDriveConnectResult> =>
    ipcRenderer.invoke(IPC_CHANNELS.SYNC_GOOGLE_DRIVE_CONNECT),
  cancelGoogleDriveConnect: (): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.SYNC_GOOGLE_DRIVE_CANCEL_CONNECT),
  onGoogleDriveConnectPhaseChanged: (listener: (phase: GoogleDriveConnectPhase) => void) =>
    subscribeChannel(IPC_CHANNELS.SYNC_GOOGLE_DRIVE_CONNECT_PHASE_CHANGED, listener),
  getCloudSummary: (): Promise<CloudSummaryResult> =>
    ipcRenderer.invoke(IPC_CHANNELS.SYNC_GET_CLOUD_SUMMARY),
  disconnectSyncFolder: () => ipcRenderer.invoke(IPC_CHANNELS.SYNC_DISCONNECT),
  setSyncPaused: (paused: boolean) => ipcRenderer.invoke(IPC_CHANNELS.SYNC_SET_PAUSED, paused),
  syncNow: () => ipcRenderer.invoke(IPC_CHANNELS.SYNC_NOW),
  exportLibraryBackup: () => ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_BACKUP_EXPORT),
  prepareLibraryRestore: () => ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_BACKUP_RESTORE_PREPARE),
  confirmLibraryRestore: (restoreToken: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_BACKUP_RESTORE_CONFIRM, restoreToken),
  cancelLibraryRestore: (restoreToken: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_BACKUP_RESTORE_CANCEL, restoreToken),
};

contextBridge.exposeInMainWorld("tranquility", bridge);
