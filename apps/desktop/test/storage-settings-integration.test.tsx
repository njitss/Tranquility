// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  type AppSettings,
  DEFAULT_APP_SETTINGS,
  type GoogleDriveConnectPhase,
  type GoogleDriveConnectResult,
  type SyncConnectResult,
  type SyncStateSnapshot,
} from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { SettingsView } from "../src/renderer/src/views/SettingsView.js";
import {
  CANDIDATES,
  NOT_CONNECTED,
  createSyncBridgeMock,
  openStorageSettings,
} from "./helpers/storage-settings-fixtures.js";

describe("StorageSettings — integration", () => {
  it("selects Storage from left navigation with collapsed subsections, auto-expands them by search, and shows matching content for every approved term", async () => {
    const { bridge } = createSyncBridgeMock({
      getSyncState: vi.fn().mockResolvedValue({
        phase: "synced",
        connectedFolderPath: "/Users/reader/Drive/Tranquility",
        lastSyncedAt: "2026-12-20T17:14:00.000Z",
        pendingCount: 0,
        errorReason: null,
      }),
    });
    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS) as AppSettings}
        onUpdateSettings={vi.fn()}
      />,
    );

    expect(screen.getByTestId("general-section")).toBeVisible();
    expect(screen.queryByTestId("storage-section")).not.toBeInTheDocument();
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Storage" }));

    const storage = screen.getByTestId("storage-section");
    expect(storage).toBeVisible();
    expect(screen.queryByTestId("general-section")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(within(storage).getByTestId("storage-status-badge")).toHaveTextContent("Synced");
    });
    const syncToggle = within(storage).getByRole("button", { name: "Sync & Backup" });
    const backupToggle = within(storage).getByRole("button", { name: "Library Backup" });
    expect(syncToggle).toHaveAttribute("aria-expanded", "false");
    expect(backupToggle).toHaveAttribute("aria-expanded", "false");

    const searchInput = screen.getByLabelText("Search settings");
    const terms = [
      "Storage",
      "Sync",
      "Syncing",
      "Synced",
      "Paused",
      "Pause",
      "Resume",
      "Disconnect",
      "Connect Google Drive",
      "Connected folder",
      "Cloud Summary",
      "books and voices stored in the cloud",
      "voices stored in the cloud",
      "stored in the cloud",
      "Custom Voices",
      "Sync folder",
      "Sync providers",
      "iCloud",
      "iCloud Drive",
      "Connect iCloud Drive",
      "Open iCloud Settings",
      "Check again",
      "Apple Account",
      "Google Drive",
      "Choose Another Folder",
      "Another Folder",
      "CloudStorage",
      "OneDrive",
      "Dropbox",
      "Tranquility folder",
      "Folder",
      "Backup",
      "Back up",
      "Restore",
      "Library backup",
      "Export",
      "Import",
      "Last synced",
      "Downloading",
      "Pending",
    ];
    for (const term of terms) {
      fireEvent.change(searchInput, { target: { value: term } });
      expect(screen.getByTestId("storage-section")).toBeVisible();
      expect(
        within(screen.getByTestId("storage-section")).getByRole("button", {
          name: "Sync & Backup",
        }),
      ).toHaveAttribute("aria-expanded", "true");
      expect(
        within(screen.getByTestId("storage-section")).getByTestId("sync-backup-card"),
      ).toBeVisible();
      expect(
        within(screen.getByTestId("storage-section")).getByTestId("library-backup-card"),
      ).toBeVisible();
      expect(
        within(screen.getByTestId("storage-section")).getByTestId("library-backup-panel"),
      ).toBeVisible();
      expect(
        within(screen.getByTestId("storage-section")).getByTestId("sync-backup-panel"),
      ).toBeVisible();
      expect(
        within(screen.getByTestId("storage-section")).getByRole("button", {
          name: "About Sync and Backup",
        }),
      ).toBeVisible();
    }

    fireEvent.change(searchInput, { target: { value: "nonexistent-storage-xyz" } });
    expect(screen.queryByTestId("storage-section")).not.toBeInTheDocument();
    expect(screen.getByText(/No settings match/i)).toBeInTheDocument();
  });

  it("wires the platform from the bridge so macOS always shows the iCloud Drive row", async () => {
    const mac = createSyncBridgeMock({
      platform: "darwin",
      detectSyncFolders: vi.fn().mockResolvedValue([]),
    });
    const macRender = render(
      <SettingsView
        bridge={mac.bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS) as AppSettings}
        onUpdateSettings={vi.fn()}
      />,
    );
    openStorageSettings();
    await waitFor(() => expect(mac.bridge.detectSyncFolders).toHaveBeenCalledTimes(1));
    expect(
      within(screen.getByTestId("sync-backup-card")).getByRole("region", {
        name: "iCloud Drive sync option",
      }),
    ).toBeVisible();
    macRender.unmount();

    const nonMac = createSyncBridgeMock({
      platform: "linux",
      detectSyncFolders: vi.fn().mockResolvedValue([]),
    });
    render(
      <SettingsView
        bridge={nonMac.bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS) as AppSettings}
        onUpdateSettings={vi.fn()}
      />,
    );
    openStorageSettings();
    await waitFor(() => expect(nonMac.bridge.detectSyncFolders).toHaveBeenCalledTimes(1));
    expect(
      within(screen.getByTestId("sync-backup-card")).queryByRole("region", {
        name: "iCloud Drive sync option",
      }),
    ).not.toBeInTheDocument();
  });

  it("wires Open iCloud Settings from missing-drive guidance through the bridge", async () => {
    const openICloudSettings = vi.fn(async () => undefined);
    const { bridge } = createSyncBridgeMock({
      platform: "darwin",
      detectSyncFolders: vi.fn().mockResolvedValue([]),
      openICloudSettings,
    });
    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS) as AppSettings}
        onUpdateSettings={vi.fn()}
      />,
    );
    openStorageSettings();
    await waitFor(() => expect(bridge.detectSyncFolders).toHaveBeenCalledTimes(1));
    const card = screen.getByTestId("sync-backup-card");
    const iCloudOption = within(card).getByRole("region", {
      name: "iCloud Drive sync option",
    });
    fireEvent.click(within(iCloudOption).getByRole("button", { name: "Connect iCloud Drive" }));
    fireEvent.click(within(iCloudOption).getByRole("button", { name: "Open iCloud Settings" }));
    await waitFor(() => expect(openICloudSettings).toHaveBeenCalledTimes(1));
  });

  it("re-checks iCloud availability on Settings focus and auto-connects once the folder appears", async () => {
    const iCloudPath = "/Users/reader/Library/Mobile Documents/com~apple~CloudDocs";
    let resolveConnect!: (result: SyncConnectResult) => void;
    const connectSyncFolder = vi.fn(
      () =>
        new Promise<SyncConnectResult>((resolve) => {
          resolveConnect = resolve;
        }),
    );
    const detectSyncFolders = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ label: "iCloud Drive", path: iCloudPath }]);
    const { bridge, emitSyncState } = createSyncBridgeMock({
      platform: "darwin",
      detectSyncFolders,
      connectSyncFolder,
    });
    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS) as AppSettings}
        onUpdateSettings={vi.fn()}
      />,
    );
    openStorageSettings();
    await waitFor(() => expect(detectSyncFolders).toHaveBeenCalledTimes(1));
    const card = screen.getByTestId("sync-backup-card");
    const iCloudOption = within(card).getByRole("region", {
      name: "iCloud Drive sync option",
    });
    fireEvent.click(within(iCloudOption).getByRole("button", { name: "Connect iCloud Drive" }));
    expect(within(iCloudOption).getByRole("button", { name: "Check again" })).toBeEnabled();

    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(detectSyncFolders).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(connectSyncFolder).toHaveBeenCalledWith(iCloudPath));
    expect(connectSyncFolder).toHaveBeenCalledTimes(1);
    expect(
      await within(card).findByRole("button", { name: "Connecting to iCloud Drive…" }),
    ).toBeDisabled();
    expect(
      within(card).queryByText(/iCloud Drive isn’t available on this Mac/),
    ).not.toBeInTheDocument();

    act(() => {
      resolveConnect({ status: "connected" });
      emitSyncState({
        phase: "synced",
        connectedFolderPath: iCloudPath,
        lastSyncedAt: "2026-12-20T17:14:00.000Z",
        pendingCount: 0,
        errorReason: null,
      });
    });
    await waitFor(() =>
      expect(within(card).getByRole("status", { name: "Sync status" })).toHaveTextContent("Synced"),
    );
  });

  it("wires Check again through SettingsView to re-detect and connect automatically", async () => {
    const iCloudPath = "/Users/reader/Library/Mobile Documents/com~apple~CloudDocs";
    const detectSyncFolders = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ label: "iCloud Drive", path: iCloudPath }]);
    const connectSyncFolder = vi.fn(async () => ({ status: "connected" as const }));
    const { bridge } = createSyncBridgeMock({
      platform: "darwin",
      detectSyncFolders,
      connectSyncFolder,
    });
    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS) as AppSettings}
        onUpdateSettings={vi.fn()}
      />,
    );
    openStorageSettings();
    await waitFor(() => expect(detectSyncFolders).toHaveBeenCalledTimes(1));
    const card = screen.getByTestId("sync-backup-card");
    const iCloudOption = within(card).getByRole("region", {
      name: "iCloud Drive sync option",
    });
    fireEvent.click(within(iCloudOption).getByRole("button", { name: "Connect iCloud Drive" }));
    fireEvent.click(within(iCloudOption).getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(detectSyncFolders).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(connectSyncFolder).toHaveBeenCalledWith(iCloudPath));
    expect(connectSyncFolder).toHaveBeenCalledTimes(1);
  });

  it("owns the sync bridge subscription and wires connect, pause, resume, sync now, disconnect, and candidates", async () => {
    let resolveConnect!: (result: SyncConnectResult) => void;
    const connected: SyncStateSnapshot = {
      phase: "synced",
      connectedFolderPath: CANDIDATES[0].path,
      lastSyncedAt: "2026-12-20T17:14:00.000Z",
      pendingCount: 0,
      errorReason: null,
    };
    const paused: SyncStateSnapshot = { ...connected, phase: "paused" };
    const syncing: SyncStateSnapshot = { ...connected, phase: "syncing" };
    const { bridge, emitSyncState, unsubSync } = createSyncBridgeMock({
      connectSyncFolder: vi.fn(
        () =>
          new Promise<SyncConnectResult>((resolve) => {
            resolveConnect = resolve;
          }),
      ),
      setSyncPaused: vi.fn(async (value: boolean) => (value ? paused : connected)),
      syncNow: vi.fn(async () => syncing),
      disconnectSyncFolder: vi.fn(async () => NOT_CONNECTED),
    });

    const { unmount } = render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS) as AppSettings}
        onUpdateSettings={vi.fn()}
      />,
    );
    openStorageSettings();

    await waitFor(() => expect(bridge.getSyncState).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(bridge.detectSyncFolders).toHaveBeenCalledTimes(1));
    expect(bridge.onSyncStateChanged).toHaveBeenCalledTimes(1);
    expect(
      within(screen.getByTestId("sync-backup-card")).getByRole("status", { name: "Sync status" }),
    ).toHaveTextContent("Not connected");

    // Connect flow inline with live busy state and state subscription on success.
    await within(screen.getByTestId("sync-backup-card")).findByRole("button", {
      name: "Connect iCloud Drive",
    });
    fireEvent.click(screen.getByRole("button", { name: "Connect iCloud Drive" }));
    expect(bridge.connectSyncFolder).toHaveBeenCalledWith(CANDIDATES[0].path);
    expect(
      await screen.findByRole("button", { name: "Connecting to iCloud Drive…" }),
    ).toBeVisible();
    expect(
      within(screen.getByTestId("sync-backup-card")).getByRole("status", { name: "Sync status" }),
    ).toHaveTextContent("Connecting…");
    expect(screen.getAllByRole("dialog")).toHaveLength(1);

    act(() => {
      emitSyncState(connected);
      resolveConnect({ status: "connected" });
    });
    await waitFor(() =>
      expect(
        within(screen.getByTestId("sync-backup-card")).getByRole("status", { name: "Sync status" }),
      ).toHaveTextContent("Synced"),
    );
    expect(
      within(screen.getByTestId("sync-backup-card")).queryByRole("list", {
        name: "Sync providers",
      }),
    ).not.toBeInTheDocument();

    fireEvent.click(
      within(screen.getByTestId("sync-backup-card")).getByRole("button", { name: "Pause" }),
    );
    await waitFor(() => expect(bridge.setSyncPaused).toHaveBeenCalledWith(true));
    await waitFor(() =>
      expect(
        within(screen.getByTestId("sync-backup-card")).getByRole("status", { name: "Sync status" }),
      ).toHaveTextContent("Paused"),
    );

    fireEvent.click(
      within(screen.getByTestId("sync-backup-card")).getByRole("button", { name: "Resume" }),
    );
    await waitFor(() => expect(bridge.setSyncPaused).toHaveBeenCalledWith(false));
    await waitFor(() =>
      expect(
        within(screen.getByTestId("sync-backup-card")).getByRole("status", { name: "Sync status" }),
      ).toHaveTextContent("Synced"),
    );
    expect(
      within(screen.getByTestId("sync-backup-card")).getByRole("button", { name: "Sync now" }),
    ).toBeEnabled();

    fireEvent.click(
      within(screen.getByTestId("sync-backup-card")).getByRole("button", { name: "Sync now" }),
    );
    expect(bridge.syncNow).toHaveBeenCalledTimes(1);

    act(() => {
      emitSyncState(connected);
    });
    fireEvent.click(
      within(screen.getByTestId("sync-backup-card")).getByRole("button", { name: "Disconnect" }),
    );
    const confirm = within(screen.getByTestId("sync-backup-card")).getByTestId(
      "disconnect-confirm",
    );
    fireEvent.click(within(confirm).getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(bridge.disconnectSyncFolder).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(
        within(screen.getByTestId("sync-backup-card")).getByRole("status", { name: "Sync status" }),
      ).toHaveTextContent("Not connected"),
    );
    expect(
      within(screen.getByTestId("sync-backup-card")).getByRole("button", {
        name: "Connect iCloud Drive",
      }),
    ).toBeEnabled();

    unmount();
    expect(unsubSync).toHaveBeenCalledTimes(1);
  });

  it("wires Library backup export and restore bridge actions and surfaces post-restore sync failure only in the Sync & Backup card", async () => {
    const connected: SyncStateSnapshot = {
      phase: "synced",
      connectedFolderPath: CANDIDATES[0].path,
      lastSyncedAt: "2026-12-20T17:14:00.000Z",
      pendingCount: 0,
      errorReason: null,
    };
    const { bridge, emitSyncState } = createSyncBridgeMock({
      getSyncState: vi.fn().mockResolvedValue(connected),
      exportLibraryBackup: vi.fn(async () => ({ status: "exported" as const })),
      prepareLibraryRestore: vi.fn(async () => ({
        status: "ready" as const,
        restoreToken: "restore-token-1",
        summary: {
          createdAt: "2026-12-20T10:00:00.000Z",
          books: 2,
          collections: 1,
          annotations: 3,
        },
      })),
      confirmLibraryRestore: vi.fn(async () => ({ status: "restored" as const })),
      cancelLibraryRestore: vi.fn(async () => undefined),
    });
    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS) as AppSettings}
        onUpdateSettings={vi.fn()}
      />,
    );
    openStorageSettings();
    await waitFor(() =>
      expect(
        within(screen.getByTestId("sync-backup-card")).getByRole("status", { name: "Sync status" }),
      ).toHaveTextContent("Synced"),
    );
    const backupCard = screen.getByTestId("library-backup-card");

    fireEvent.click(within(backupCard).getByRole("button", { name: "Back Up Now…" }));
    await waitFor(() => expect(bridge.exportLibraryBackup).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(within(backupCard).getByRole("status")).toHaveTextContent("Library backup saved."),
    );

    fireEvent.click(within(backupCard).getByRole("button", { name: "Restore…" }));
    let dialog = await screen.findByRole("dialog", { name: "Restore Library Backup?" });
    expect(bridge.prepareLibraryRestore).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(bridge.cancelLibraryRestore).toHaveBeenCalledWith("restore-token-1"),
    );
    expect(
      screen.queryByRole("dialog", { name: "Restore Library Backup?" }),
    ).not.toBeInTheDocument();

    fireEvent.click(within(backupCard).getByRole("button", { name: "Restore…" }));
    dialog = await screen.findByRole("dialog", { name: "Restore Library Backup?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Restore Backup" }));
    await waitFor(() =>
      expect(bridge.confirmLibraryRestore).toHaveBeenCalledWith("restore-token-1"),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Restore Library Backup?" }),
      ).not.toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(within(backupCard).getByRole("status")).toHaveTextContent("Library restored."),
    );

    act(() => {
      emitSyncState({
        phase: "error",
        connectedFolderPath: CANDIDATES[0].path,
        lastSyncedAt: "2026-12-20T17:14:00.000Z",
        pendingCount: 0,
        errorReason: "folder-unavailable",
      });
    });
    expect(within(screen.getByTestId("sync-backup-card")).getByRole("alert")).toHaveTextContent(
      "iCloud Drive isn’t available right now. Check that iCloud Drive is turned on in System Settings.",
    );
    expect(within(backupCard).getByRole("status")).toHaveTextContent("Library restored.");
    expect(within(backupCard).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("surfaces connect validation errors from the bridge inline and keeps provider options available", async () => {
    const { bridge, emitSyncState } = createSyncBridgeMock({
      connectSyncFolder: vi
        .fn()
        .mockResolvedValueOnce({ status: "error", reason: "permission-denied" }),
    });
    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS) as AppSettings}
        onUpdateSettings={vi.fn()}
      />,
    );
    openStorageSettings();
    await waitFor(() => expect(bridge.detectSyncFolders).toHaveBeenCalledTimes(1));
    const card = screen.getByTestId("sync-backup-card");
    await within(card).findByRole("button", { name: "Connect iCloud Drive" });
    fireEvent.click(within(card).getByRole("button", { name: "Connect iCloud Drive" }));
    await waitFor(() => {
      expect(within(card).getByRole("alert")).toHaveTextContent(
        "Tranquility can’t access that folder. Check Files and Folders permission in System Settings or choose another folder.",
      );
    });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(within(card).getByRole("button", { name: "Connect iCloud Drive" })).toBeEnabled();
    expect(within(card).getByRole("button", { name: "Connect Google Drive…" })).toBeEnabled();
    expect(within(card).getByRole("button", { name: "Choose Another Folder…" })).toBeEnabled();

    // Update notification from the bridge keeps the card in sync.
    act(() => {
      emitSyncState({
        phase: "error",
        connectedFolderPath: CANDIDATES[0].path,
        lastSyncedAt: null,
        pendingCount: 0,
        errorReason: "newer-format",
      });
    });
    expect(within(card).getByRole("alert")).toHaveTextContent(
      "This iCloud Drive sync folder was saved by a newer version of Tranquility. Update Tranquility before syncing.",
    );
    expect(within(card).queryByText(/iCloud Drive:/)).toBeInTheDocument();
  });

  it("keeps the inline disconnect confirmation busy and open until bridge disconnect resolves", async () => {
    const connected: SyncStateSnapshot = {
      phase: "synced",
      connectedFolderPath: CANDIDATES[0].path,
      lastSyncedAt: "2026-12-20T17:14:00.000Z",
      pendingCount: 0,
      errorReason: null,
    };
    let resolveDisconnect!: (state: SyncStateSnapshot) => void;
    const disconnectSyncFolder = vi.fn(
      () =>
        new Promise<SyncStateSnapshot>((resolve) => {
          resolveDisconnect = resolve;
        }),
    );
    const { bridge } = createSyncBridgeMock({
      getSyncState: vi.fn().mockResolvedValue(connected),
      disconnectSyncFolder,
    });
    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS) as AppSettings}
        onUpdateSettings={vi.fn()}
      />,
    );
    openStorageSettings();
    await waitFor(() =>
      expect(
        within(screen.getByTestId("sync-backup-card")).getByRole("status", { name: "Sync status" }),
      ).toHaveTextContent("Synced"),
    );

    const card = screen.getByTestId("sync-backup-card");
    fireEvent.click(within(card).getByRole("button", { name: "Disconnect" }));
    const confirm = within(card).getByTestId("disconnect-confirm");
    const confirmButton = within(confirm).getByRole("button", { name: "Disconnect" });
    fireEvent.click(confirmButton);

    expect(disconnectSyncFolder).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(confirmButton).toBeDisabled());
    expect(confirmButton).toHaveAttribute("aria-busy", "true");
    expect(within(confirm).getByRole("button", { name: "Cancel" })).toBeDisabled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(within(card).getByTestId("disconnect-confirm")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeInTheDocument();

    await act(async () => {
      resolveDisconnect(NOT_CONNECTED);
    });
    await waitFor(() => {
      expect(within(card).queryByTestId("disconnect-confirm")).not.toBeInTheDocument();
      expect(within(card).getByRole("status", { name: "Sync status" })).toHaveTextContent(
        "Not connected",
      );
    });
  });

  it("wires Google Drive connect, cancel, phase events, and search terms through the bridge", async () => {
    let resolveGoogleDrive!: (result: GoogleDriveConnectResult) => void;
    const connectGoogleDrive = vi.fn(
      () =>
        new Promise<GoogleDriveConnectResult>((resolve) => {
          resolveGoogleDrive = resolve;
        }),
    );
    const cancelGoogleDriveConnect = vi.fn(async () => undefined);
    let phaseListener: ((phase: GoogleDriveConnectPhase) => void) | null = null;
    const unsubPhase = vi.fn(() => {
      phaseListener = null;
    });
    const onGoogleDriveConnectPhaseChanged = vi.fn(
      (listener: (phase: GoogleDriveConnectPhase) => void) => {
        phaseListener = listener;
        return unsubPhase;
      },
    );
    const { bridge } = createSyncBridgeMock({
      connectGoogleDrive,
      cancelGoogleDriveConnect,
      onGoogleDriveConnectPhaseChanged,
    });
    const { unmount } = render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS) as AppSettings}
        onUpdateSettings={vi.fn()}
      />,
    );
    await waitFor(() => expect(bridge.detectSyncFolders).toHaveBeenCalledTimes(1));
    expect(onGoogleDriveConnectPhaseChanged).toHaveBeenCalledTimes(1);
    openStorageSettings();

    const searchInput = screen.getByLabelText("Search settings");
    for (const term of [
      "Connect Google Drive",
      "Google Drive sign-in",
      "Google Drive OAuth",
      "Google account",
      "app data folder",
      "OAuth",
    ]) {
      fireEvent.change(searchInput, { target: { value: term } });
      expect(screen.getByTestId("storage-section")).toBeVisible();
      expect(
        within(screen.getByTestId("storage-section")).getByTestId("sync-backup-card"),
      ).toBeVisible();
    }
    fireEvent.change(searchInput, { target: { value: "" } });

    const card = screen.getByTestId("sync-backup-card");
    const googleOption = within(card).getByRole("region", { name: "Google Drive sync option" });
    fireEvent.click(within(googleOption).getByRole("button", { name: "Connect Google Drive…" }));
    expect(connectGoogleDrive).toHaveBeenCalledTimes(1);
    await within(googleOption).findByRole("button", { name: "Connecting…" });

    act(() => {
      phaseListener?.("waiting");
    });
    expect(
      await within(googleOption).findByRole("button", { name: "Waiting for browser…" }),
    ).toBeDisabled();
    expect(within(googleOption).getByRole("status")).toHaveTextContent(
      "Waiting for you to finish signing in with your browser…",
    );
    fireEvent.click(within(googleOption).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(cancelGoogleDriveConnect).toHaveBeenCalledTimes(1));
    expect(screen.getAllByRole("dialog")).toHaveLength(1);

    await act(async () => {
      resolveGoogleDrive({ status: "connected" });
    });
    await waitFor(() =>
      expect(
        within(googleOption).getByRole("button", { name: "Connect Google Drive…" }),
      ).toBeEnabled(),
    );
    unmount();
    expect(unsubPhase).toHaveBeenCalledTimes(1);
  });

  it("wires Cloud Summary bridge loading and Storage search terms through SettingsView", async () => {
    const connectedState: SyncStateSnapshot = {
      phase: "synced",
      connectedFolderPath: null,
      connectedProvider: "google-drive",
      lastSyncedAt: "2026-12-20T17:14:00.000Z",
      pendingCount: 0,
      errorReason: null,
    };
    const getCloudSummary = vi.fn(async () => ({
      status: "ready" as const,
      summary: { books: 2, voices: 1 },
    }));
    const { bridge } = createSyncBridgeMock({
      getSyncState: vi.fn().mockResolvedValue(connectedState),
      getCloudSummary,
    });
    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS) as AppSettings}
        onUpdateSettings={vi.fn()}
      />,
    );
    await waitFor(() => expect(bridge.getSyncState).toHaveBeenCalledTimes(1));
    const storage = openStorageSettings();
    await waitFor(() => {
      expect(within(storage).getByText("Sync provider: Google Drive")).toBeVisible();
    });
    const searchInput = screen.getByLabelText("Search settings");
    for (const term of [
      "Cloud Summary",
      "books and voices stored in the cloud",
      "voices stored in the cloud",
      "stored in the cloud",
    ]) {
      fireEvent.change(searchInput, { target: { value: term } });
      expect(screen.getByTestId("storage-section")).toBeVisible();
      expect(
        within(screen.getByTestId("storage-section")).getByTestId("sync-backup-card"),
      ).toBeVisible();
    }
    fireEvent.change(searchInput, { target: { value: "" } });

    const card = within(storage).getByTestId("sync-backup-card");
    expect(await within(card).findByText("2 books and 1 voice stored in the cloud")).toBeVisible();
    expect(getCloudSummary).toHaveBeenCalledTimes(1);
    expect(within(card).queryByRole("searchbox")).not.toBeInTheDocument();
    expect(within(card).queryByRole("list")).not.toBeInTheDocument();
  });

  it("enables Google Drive out of the box and starts OAuth connect without a not-configured path", async () => {
    const { bridge } = createSyncBridgeMock({
      getGoogleDriveAvailability: vi.fn().mockResolvedValue(false),
      connectGoogleDrive: vi.fn().mockResolvedValue({ status: "connected" as const }),
    });
    render(
      <SettingsView
        bridge={bridge}
        settings={structuredClone(DEFAULT_APP_SETTINGS) as AppSettings}
        onUpdateSettings={vi.fn()}
      />,
    );
    openStorageSettings();
    const card = screen.getByTestId("sync-backup-card");
    const googleOption = within(card).getByRole("region", { name: "Google Drive sync option" });
    const connectButton = within(googleOption).getByRole("button", {
      name: "Connect Google Drive…",
    });
    expect(connectButton).toBeEnabled();
    expect(googleOption).not.toHaveTextContent(/isn’t available in this build|not-configured/i);
    expect(within(googleOption).queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(connectButton);
    await waitFor(() => expect(bridge.connectGoogleDrive).toHaveBeenCalledTimes(1));
    expect(bridge.getGoogleDriveAvailability).not.toHaveBeenCalled();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });
});
