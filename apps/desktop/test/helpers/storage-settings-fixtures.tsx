import { fireEvent, render, screen, within } from "@testing-library/react";
import type {
  CloudSummaryResult,
  DesktopAppState,
  SyncFolderCandidate,
  SyncStateSnapshot,
  TranquilityBridge,
} from "@tranquility/shared";
import { vi } from "vitest";
import {
  StorageSection,
  type StorageSectionProps,
} from "../../src/renderer/src/views/settings/StorageSection.js";
import { createTestBridge } from "./bridge-factory.js";
import { createTestProviders } from "./provider-fixtures.js";

export const NOT_CONNECTED: SyncStateSnapshot = {
  phase: "not-connected",
  connectedFolderPath: null,
  lastSyncedAt: null,
  pendingCount: 0,
  errorReason: null,
};

export const CANDIDATES: SyncFolderCandidate[] = [
  {
    label: "iCloud Drive",
    path: "/Users/reader/Library/Mobile Documents/com~apple~CloudDocs/Tranquility",
  },
  {
    label: "Google Drive",
    path: "/Users/reader/Library/CloudStorage/GoogleDrive-reader/My Drive/Tranquility",
  },
];

export function renderStorage(
  overrides?: Partial<StorageSectionProps>,
  options: { collapsed?: boolean } = {},
) {
  const props: StorageSectionProps = {
    syncState: NOT_CONNECTED,
    candidates: [],
    connecting: false,
    connectError: null,
    onClearConnectError: vi.fn(),
    onPickFolder: vi.fn(async () => ({ status: "cancelled" as const })),
    onConnectFolder: vi.fn(async () => ({ status: "connected" as const })),
    onSyncNow: vi.fn(),
    onPause: vi.fn(),
    onResume: vi.fn(),
    onDisconnect: vi.fn(),
    onExportBackup: vi.fn(async () => ({ status: "exported" as const })),
    onPrepareRestore: vi.fn(async () => ({ status: "cancelled" as const })),
    onConfirmRestore: vi.fn(async () => ({ status: "restored" as const })),
    onCancelRestore: vi.fn(async () => undefined),
    onGetCloudSummary: vi.fn(
      async (): Promise<CloudSummaryResult> => ({
        status: "ready",
        summary: { books: 0, voices: 0 },
      }),
    ),
    ...overrides,
  };
  const result = render(<StorageSection {...props} />);
  if (!options.collapsed) {
    const section = result.getByTestId("storage-section");
    const syncToggle = within(section).getByRole("button", { name: "Sync & Backup" });
    if (syncToggle.getAttribute("aria-expanded") === "false") {
      fireEvent.click(syncToggle);
    }
    const backupToggle = within(section).getByRole("button", { name: "Library Backup" });
    if (backupToggle.getAttribute("aria-expanded") === "false") {
      fireEvent.click(backupToggle);
    }
  }
  return { ...result, props };
}

export function createTestDesktopState(): DesktopAppState {
  return {
    workerConnected: true,
    workerHealth: {
      status: "ok",
      version: "0.1.0",
      pid: 4242,
      mock_mode: true,
      active_stt: {
        provider_id: "mock-stt",
        model_id: "mock-stt-base",
        state: "unloaded",
        error_message: null,
      },
      active_tts: {
        provider_id: "mock-tts",
        model_id: "mock-tts-qwen-warm",
        state: "unloaded",
        error_message: null,
      },
      playback_state: "idle",
    },
    providers: createTestProviders(),
    overlay: {
      phase: "idle",
      subtitle: null,
      sessionId: null,
      sentenceIndex: null,
      totalSentences: null,
      activeWord: null,
      errorMessage: null,
    },
    permissions: {
      microphone: "granted",
      accessibility: "granted",
      inputMonitoring: "granted",
      postEvent: "granted",
    },
    readAloudShortcut: {
      active: "Option+Fn",
      optionFnAvailable: true,
      fallbackAvailable: true,
      optionFnReason: null,
    },
  };
}

export function createSyncBridgeMock(overrides: Partial<TranquilityBridge> = {}) {
  let syncListener: ((state: SyncStateSnapshot) => void) | null = null;
  const unsubSync = vi.fn(() => {
    syncListener = null;
  });
  const initialState = createTestDesktopState();
  const bridge = createTestBridge(
    {
      loadModel: vi.fn(),
      unloadModel: vi.fn(),
      speak: vi.fn(),
      controlSpeech: vi.fn(),
      toggleOverlay: vi.fn(),
      getSyncState: vi.fn().mockResolvedValue(NOT_CONNECTED),
      onSyncStateChanged: vi.fn((listener) => {
        syncListener = listener;
        return unsubSync;
      }),
      detectSyncFolders: vi.fn().mockResolvedValue(CANDIDATES),
      pickSyncFolder: vi.fn().mockResolvedValue({ status: "cancelled" as const }),
      connectSyncFolder: vi.fn().mockResolvedValue({ status: "connected" as const }),
      getGoogleDriveAvailability: vi.fn().mockResolvedValue(true),
      connectGoogleDrive: vi
        .fn()
        .mockResolvedValue({ status: "error", reason: "authorization-failed" }),
      getCloudSummary: vi
        .fn()
        .mockResolvedValue({ status: "ready" as const, summary: { books: 0, voices: 0 } }),
      disconnectSyncFolder: vi.fn().mockResolvedValue(NOT_CONNECTED),
      setSyncPaused: vi.fn().mockResolvedValue(NOT_CONNECTED),
      syncNow: vi.fn().mockResolvedValue(NOT_CONNECTED),
      ...overrides,
    },
    initialState,
  );
  return {
    bridge,
    emitSyncState: (state: SyncStateSnapshot) => syncListener?.(state),
    unsubSync,
    syncListener: () => syncListener,
  };
}

export function openStorageSettings() {
  fireEvent.click(
    within(screen.getByRole("dialog", { name: "Settings" })).getByRole("button", {
      name: "Storage",
    }),
  );
  const section = screen.getByTestId("storage-section");
  for (const name of ["Sync & Backup", "Library Backup"]) {
    const toggle = within(section).getByRole("button", { name });
    if (toggle.getAttribute("aria-expanded") === "false") {
      fireEvent.click(toggle);
    }
  }
  return section;
}
