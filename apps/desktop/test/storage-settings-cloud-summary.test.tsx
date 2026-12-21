// @vitest-environment jsdom
import { act, screen, waitFor, within } from "@testing-library/react";
import type { CloudSummaryResult, SyncStateSnapshot } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { StorageSection } from "../src/renderer/src/views/settings/StorageSection.js";
import {
  FOLDER_CLOUD_SUMMARY_EMPTY_COPY,
  FOLDER_CLOUD_SUMMARY_ERROR_COPY,
  GOOGLE_DRIVE_CLOUD_SUMMARY_EMPTY_COPY,
  GOOGLE_DRIVE_CLOUD_SUMMARY_ERROR_COPY,
  ICLOUD_DRIVE_CLOUD_SUMMARY_EMPTY_COPY,
  ICLOUD_DRIVE_CLOUD_SUMMARY_ERROR_COPY,
} from "../src/renderer/src/views/settings/storageCopy.js";
import { CANDIDATES, NOT_CONNECTED, renderStorage } from "./helpers/storage-settings-fixtures.js";

const GOOGLE_DRIVE_STATE: SyncStateSnapshot = {
  phase: "synced",
  connectedFolderPath: null,
  connectedProvider: "google-drive",
  lastSyncedAt: "2026-12-20T17:14:00.000Z",
  pendingCount: 0,
  errorReason: null,
};

const ICLOUD_DRIVE_STATE: SyncStateSnapshot = {
  phase: "synced",
  connectedFolderPath: CANDIDATES[0].path,
  connectedProvider: "local-folder",
  lastSyncedAt: "2026-12-20T17:14:00.000Z",
  pendingCount: 0,
  errorReason: null,
};

const ANOTHER_FOLDER_STATE: SyncStateSnapshot = {
  phase: "synced",
  connectedFolderPath: "/Users/reader/Dropbox/Tranquility",
  connectedProvider: "local-folder",
  lastSyncedAt: "2026-12-20T17:14:00.000Z",
  pendingCount: 0,
  errorReason: null,
};

const PROVIDERS = [
  {
    name: "Google Drive",
    syncState: GOOGLE_DRIVE_STATE,
    candidates: [] as typeof CANDIDATES,
    emptyCopy: GOOGLE_DRIVE_CLOUD_SUMMARY_EMPTY_COPY,
    errorCopy: GOOGLE_DRIVE_CLOUD_SUMMARY_ERROR_COPY,
  },
  {
    name: "iCloud Drive",
    syncState: ICLOUD_DRIVE_STATE,
    candidates: CANDIDATES,
    emptyCopy: ICLOUD_DRIVE_CLOUD_SUMMARY_EMPTY_COPY,
    errorCopy: ICLOUD_DRIVE_CLOUD_SUMMARY_ERROR_COPY,
  },
  {
    name: "Another Folder",
    syncState: ANOTHER_FOLDER_STATE,
    candidates: CANDIDATES,
    emptyCopy: FOLDER_CLOUD_SUMMARY_EMPTY_COPY,
    errorCopy: FOLDER_CLOUD_SUMMARY_ERROR_COPY,
  },
];

function expectCloudSummaryLoading(region: HTMLElement): void {
  const loadingText = within(region).getByText("Loading books and voices stored in the cloud…");
  const busyRegion = loadingText.closest("[aria-busy]");
  expect(busyRegion).not.toBeNull();
  expect(busyRegion).toHaveAttribute("aria-busy", "true");
}

describe("StorageSettings — Cloud Summary", () => {
  it("hides the Cloud Summary when disconnected and never requests totals", async () => {
    const onGetCloudSummary = vi.fn(
      async (): Promise<CloudSummaryResult> => ({
        status: "ready",
        summary: { books: 2, voices: 1 },
      }),
    );
    renderStorage({ syncState: NOT_CONNECTED, onGetCloudSummary });
    const card = screen.getByTestId("sync-backup-card");
    expect(within(card).queryByRole("region", { name: "Cloud Summary" })).not.toBeInTheDocument();
    expect(within(card).queryByTestId("cloud-summary")).not.toBeInTheDocument();
    expect(within(card).queryByText(/stored in the cloud/i)).not.toBeInTheDocument();
    expect(onGetCloudSummary).not.toHaveBeenCalled();
  });

  it("shows a compact loading summary and active book and voice totals for every connected provider", async () => {
    for (const provider of PROVIDERS) {
      let resolveSummary!: (result: CloudSummaryResult) => void;
      const onGetCloudSummary = vi.fn(
        () =>
          new Promise<CloudSummaryResult>((resolve) => {
            resolveSummary = resolve;
          }),
      );
      const result = renderStorage({
        syncState: provider.syncState,
        candidates: provider.candidates,
        onGetCloudSummary,
      });
      const card = within(result.container).getByTestId("sync-backup-card");
      const summaryRegion = within(card).getByRole("region", { name: "Cloud Summary" });
      expect(summaryRegion, provider.name).toBeVisible();
      expect(onGetCloudSummary, provider.name).toHaveBeenCalledTimes(1);
      expectCloudSummaryLoading(summaryRegion);

      await act(async () => {
        resolveSummary({
          status: "ready",
          summary: { books: 2, voices: 1 },
        });
      });

      expect(summaryRegion, provider.name).toHaveTextContent(
        "2 books and 1 voice stored in the cloud",
      );
      expect(within(summaryRegion).queryByRole("list")).not.toBeInTheDocument();
      expect(within(summaryRegion).queryByRole("listbox")).not.toBeInTheDocument();
      expect(within(summaryRegion).queryByRole("searchbox")).not.toBeInTheDocument();
      expect(within(summaryRegion).queryByRole("textbox")).not.toBeInTheDocument();
      expect(
        within(summaryRegion).queryByRole("button", { name: /books stored in the cloud/i }),
      ).not.toBeInTheDocument();
      for (const hidden of [
        "Tranquility/devices",
        ".json",
        "device-",
        "blobs",
        "sha256",
        "Title — Author",
      ]) {
        expect(summaryRegion).not.toHaveTextContent(hidden);
      }
      expect(within(card).queryByRole("searchbox")).not.toBeInTheDocument();
      result.unmount();
    }
  });

  it("formats singular and zero totals calmly", async () => {
    const cases: Array<{ summary: { books: number; voices: number }; copy: string }> = [
      { summary: { books: 1, voices: 1 }, copy: "1 book and 1 voice stored in the cloud" },
      { summary: { books: 0, voices: 1 }, copy: "0 books and 1 voice stored in the cloud" },
      { summary: { books: 1, voices: 0 }, copy: "1 book and 0 voices stored in the cloud" },
    ];
    for (const testCase of cases) {
      const result = renderStorage({
        syncState: GOOGLE_DRIVE_STATE,
        onGetCloudSummary: vi.fn(async () => ({
          status: "ready" as const,
          summary: testCase.summary,
        })),
      });
      const summaryRegion = within(result.container).getByRole("region", {
        name: "Cloud Summary",
      });
      expect(await within(summaryRegion).findByText(testCase.copy)).toBeVisible();
      result.unmount();
    }
  });

  it("shows a calm empty state when no books or voices are stored in the cloud", async () => {
    for (const provider of PROVIDERS) {
      const onGetCloudSummary = vi.fn(
        async (): Promise<CloudSummaryResult> => ({
          status: "ready",
          summary: { books: 0, voices: 0 },
        }),
      );
      const result = renderStorage({
        syncState: provider.syncState,
        candidates: provider.candidates,
        onGetCloudSummary,
      });
      const summaryRegion = within(result.container).getByRole("region", {
        name: "Cloud Summary",
      });
      expect(
        await within(summaryRegion).findByText(provider.emptyCopy),
        provider.name,
      ).toBeVisible();
      expect(within(summaryRegion).queryByRole("alert")).not.toBeInTheDocument();
      expect(within(summaryRegion).queryByRole("searchbox")).not.toBeInTheDocument();
      expect(within(summaryRegion).queryByRole("list")).not.toBeInTheDocument();
      result.unmount();
    }
  });

  it("shows provider-specific errors with accessible status/alert roles and retries", async () => {
    const errorCases: Array<{
      reason: keyof typeof GOOGLE_DRIVE_CLOUD_SUMMARY_ERROR_COPY;
      role: "status" | "alert";
      retry: boolean;
    }> = [
      { reason: "auth", role: "alert", retry: true },
      { reason: "permission", role: "alert", retry: true },
      { reason: "offline", role: "alert", retry: true },
      { reason: "timeout", role: "alert", retry: true },
      { reason: "corrupt", role: "alert", retry: true },
      { reason: "error", role: "alert", retry: true },
      { reason: "cancelled", role: "status", retry: true },
      { reason: "disconnected", role: "status", retry: false },
    ];
    for (const provider of PROVIDERS) {
      for (const errorCase of errorCases) {
        const onGetCloudSummary = vi
          .fn<() => Promise<CloudSummaryResult>>()
          .mockResolvedValueOnce({ status: "error", reason: errorCase.reason })
          .mockResolvedValueOnce({
            status: "ready",
            summary: { books: 1, voices: 2 },
          });
        const result = renderStorage({
          syncState: provider.syncState,
          candidates: provider.candidates,
          onGetCloudSummary,
        });
        const summaryRegion = within(result.container).getByRole("region", {
          name: "Cloud Summary",
        });
        await waitFor(() => {
          expect(within(summaryRegion).getByRole(errorCase.role)).toHaveTextContent(
            provider.errorCopy[errorCase.reason],
          );
        });
        if (errorCase.retry) {
          const retry = within(summaryRegion).getByRole("button", { name: "Retry" });
          expect(retry).toBeEnabled();
          act(() => {
            retry.click();
          });
          expect(
            await within(summaryRegion).findByText("1 book and 2 voices stored in the cloud"),
          ).toBeVisible();
          expect(onGetCloudSummary).toHaveBeenCalledTimes(2);
        } else {
          expect(
            within(summaryRegion).queryByRole("button", { name: "Retry" }),
          ).not.toBeInTheDocument();
        }
        result.unmount();
      }
    }
  });

  it("maps a thrown summary bridge failure to a calm error with Retry", async () => {
    const onGetCloudSummary = vi
      .fn<() => Promise<CloudSummaryResult>>()
      .mockRejectedValueOnce(new Error("bridge failed"));
    renderStorage({
      syncState: GOOGLE_DRIVE_STATE,
      onGetCloudSummary,
    });
    const summaryRegion = screen.getByRole("region", { name: "Cloud Summary" });
    await waitFor(() => {
      expect(within(summaryRegion).getByRole("alert")).toHaveTextContent(
        GOOGLE_DRIVE_CLOUD_SUMMARY_ERROR_COPY.error,
      );
    });
    expect(within(summaryRegion).getByRole("button", { name: "Retry" })).toBeEnabled();
  });

  it("reloads on sync or provider changes, drops stale results, and resets when disconnected", async () => {
    const pending: Array<(result: CloudSummaryResult) => void> = [];
    const onGetCloudSummary = vi.fn(
      () =>
        new Promise<CloudSummaryResult>((resolve) => {
          pending.push(resolve);
        }),
    );
    const { rerender, props } = renderStorage({
      syncState: GOOGLE_DRIVE_STATE,
      onGetCloudSummary,
    });
    const card = screen.getByTestId("sync-backup-card");
    const summaryRegion = within(card).getByRole("region", { name: "Cloud Summary" });
    expectCloudSummaryLoading(summaryRegion);
    expect(onGetCloudSummary).toHaveBeenCalledTimes(1);

    rerender(
      <StorageSection
        {...props}
        syncState={{ ...GOOGLE_DRIVE_STATE, lastSyncedAt: "2026-12-20T18:00:00.000Z" }}
      />,
    );
    await waitFor(() => expect(onGetCloudSummary).toHaveBeenCalledTimes(2));

    await act(async () => {
      pending[0]?.({
        status: "ready",
        summary: { books: 9, voices: 9 },
      });
    });
    expectCloudSummaryLoading(summaryRegion);
    expect(card).not.toHaveTextContent("9 books and 9 voices");

    await act(async () => {
      pending[1]?.({
        status: "ready",
        summary: { books: 3, voices: 2 },
      });
    });
    expect(await within(card).findByText("3 books and 2 voices stored in the cloud")).toBeVisible();

    rerender(<StorageSection {...props} syncState={ICLOUD_DRIVE_STATE} candidates={CANDIDATES} />);
    await waitFor(() => expect(onGetCloudSummary).toHaveBeenCalledTimes(3));
    expectCloudSummaryLoading(summaryRegion);
    await act(async () => {
      pending[2]?.({
        status: "ready",
        summary: { books: 1, voices: 0 },
      });
    });
    expect(await within(card).findByText("1 book and 0 voices stored in the cloud")).toBeVisible();

    rerender(<StorageSection {...props} syncState={NOT_CONNECTED} candidates={CANDIDATES} />);
    expect(within(card).queryByRole("region", { name: "Cloud Summary" })).not.toBeInTheDocument();
    expect(within(card).queryByTestId("cloud-summary")).not.toBeInTheDocument();

    rerender(<StorageSection {...props} syncState={GOOGLE_DRIVE_STATE} />);
    await waitFor(() => expect(onGetCloudSummary).toHaveBeenCalledTimes(4));
  });
});
