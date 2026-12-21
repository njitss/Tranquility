import {
  Button,
  ChevronDown,
  ChevronRight,
  Eye,
  Icon,
  LoaderCircle,
  cn,
} from "@tranquility/design-system";
import type { GoogleDriveRemoteFile, GoogleDriveRemoteFilesErrorReason } from "@tranquility/shared";
import {
  GOOGLE_DRIVE_REMOTE_FILES_DESCRIPTION,
  GOOGLE_DRIVE_REMOTE_FILES_EMPTY_COPY,
  GOOGLE_DRIVE_REMOTE_FILES_ERROR_COPY,
  GOOGLE_DRIVE_REMOTE_FILES_LOADING_COPY,
} from "./storageCopy.js";

export type RemoteFilesState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "listed"; files: GoogleDriveRemoteFile[] }
  | { status: "error"; reason: GoogleDriveRemoteFilesErrorReason };

interface RemoteFileGroup {
  folder: string;
  label: string;
  count: number;
  files: string[];
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function formatRemoteFileCount(count: number): string {
  return count === 1 ? "1 file" : `${count} files`;
}

function remoteFilesFolderLabel(folder: string): string {
  switch (folder) {
    case "Tranquility/devices":
      return "Snapshots";
    case "Tranquility/blobs/epubs":
      return "EPUB blobs";
    case "Tranquility/blobs/covers":
      return "Cover blobs";
    default:
      return folder.length > 0 ? folder : "Files";
  }
}

function groupRemoteFiles(files: readonly GoogleDriveRemoteFile[]): RemoteFileGroup[] {
  const grouped = new Map<string, string[]>();
  for (const file of files) {
    const slash = file.path.lastIndexOf("/");
    const folder = slash >= 0 ? file.path.slice(0, slash) : "";
    const name = slash >= 0 ? file.path.slice(slash + 1) : file.path;
    const names = grouped.get(folder);
    if (names) {
      if (!names.includes(name)) {
        names.push(name);
      }
    } else {
      grouped.set(folder, [name]);
    }
  }
  return [...grouped.entries()]
    .sort(([a], [b]) => compareText(a, b))
    .map(([folder, names]) => ({
      folder,
      label: remoteFilesFolderLabel(folder),
      count: names.length,
      files: [...names].sort(compareText),
    }));
}

export interface GoogleDriveRemoteFilesPanelProps {
  remoteFilesOpen: boolean;
  panelId: string;
  remoteFilesState: RemoteFilesState;
  onToggle: () => void;
  onRetry: () => void;
}

export function GoogleDriveRemoteFilesPanel({
  remoteFilesOpen,
  panelId,
  remoteFilesState,
  onToggle,
  onRetry,
}: GoogleDriveRemoteFilesPanelProps) {
  return (
    <div
      data-testid="google-drive-remote-files"
      className="flex flex-col gap-2 border-t border-outline-variant/60 pt-2"
    >
      <div className="flex flex-col gap-0.5">
        <Button
          size="unstyled"
          variant="utility"
          type="button"
          aria-expanded={remoteFilesOpen}
          aria-controls={panelId}
          aria-label={remoteFilesOpen ? "Hide remote files" : "View remote files"}
          onClick={onToggle}
          className="-ml-1.5 inline-flex min-w-0 cursor-pointer items-center justify-start gap-1.5 rounded-default px-1.5 py-1 text-left hover:bg-surface-container focus-visible:outline-2 focus-visible:outline-primary"
        >
          <Icon icon={Eye} size="xs" className="text-on-surface-variant" />
          <span className="font-label text-label-md text-on-surface">Remote files</span>
          <Icon
            icon={remoteFilesOpen ? ChevronDown : ChevronRight}
            size="xs"
            className="text-on-surface-variant"
          />
        </Button>
        <p className="m-0 pl-4 font-ui text-ui-sm leading-snug text-on-surface-variant">
          {GOOGLE_DRIVE_REMOTE_FILES_DESCRIPTION}
        </p>
      </div>
      <div
        id={panelId}
        data-testid="google-drive-remote-files-panel"
        hidden={!remoteFilesOpen}
        className="flex flex-col gap-2"
      >
        {remoteFilesOpen &&
        (remoteFilesState.status === "idle" || remoteFilesState.status === "loading") ? (
          <output
            aria-live="polite"
            aria-busy="true"
            className="flex items-center gap-1.5 font-ui text-ui-sm leading-snug text-on-surface-variant"
          >
            <Icon icon={LoaderCircle} size="sm" className="animate-spin" />
            <span>{GOOGLE_DRIVE_REMOTE_FILES_LOADING_COPY}</span>
          </output>
        ) : remoteFilesOpen &&
          remoteFilesState.status === "listed" &&
          remoteFilesState.files.length === 0 ? (
          <p className="m-0 font-ui text-ui-sm leading-snug text-on-surface-variant">
            {GOOGLE_DRIVE_REMOTE_FILES_EMPTY_COPY}
          </p>
        ) : remoteFilesOpen && remoteFilesState.status === "listed" ? (
          <div className="flex flex-col gap-1.5">
            <p className="m-0 font-ui text-ui-sm leading-snug text-on-surface-variant">
              {`${formatRemoteFileCount(remoteFilesState.files.length)} in Google Drive’s hidden app data folder.`}
            </p>
            {groupRemoteFiles(remoteFilesState.files).map((group) => (
              <section
                key={group.folder}
                aria-label={`${group.label}: ${group.folder}`}
                data-testid="google-drive-remote-files-group"
                className="flex flex-col gap-1 rounded-default border border-outline-variant bg-surface-container-low px-2.5 py-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <h4 className="m-0 font-label text-label-md font-semibold text-on-surface">
                    {group.label}
                  </h4>
                  <span className="font-mono text-mono-sm leading-snug text-on-surface-variant">
                    {formatRemoteFileCount(group.count)}
                  </span>
                </div>
                {group.folder ? (
                  <span className="font-mono text-mono-sm leading-snug text-on-surface-variant">
                    {group.folder}
                  </span>
                ) : null}
                <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
                  {group.files.map((name) => (
                    <li
                      key={name}
                      className="break-all font-mono text-mono-sm leading-snug text-on-surface"
                    >
                      {name}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        ) : remoteFilesOpen && remoteFilesState.status === "error" ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p
              role={
                remoteFilesState.reason === "cancelled" ||
                remoteFilesState.reason === "disconnected"
                  ? "status"
                  : "alert"
              }
              className={cn(
                "m-0 font-ui text-ui-sm leading-snug",
                remoteFilesState.reason === "cancelled" ||
                  remoteFilesState.reason === "disconnected"
                  ? "text-on-surface-variant"
                  : "text-status-err",
              )}
            >
              {GOOGLE_DRIVE_REMOTE_FILES_ERROR_COPY[remoteFilesState.reason]}
            </p>
            {remoteFilesState.reason !== "disconnected" ? (
              <Button variant="secondary" size="sm" onClick={onRetry}>
                Retry
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
