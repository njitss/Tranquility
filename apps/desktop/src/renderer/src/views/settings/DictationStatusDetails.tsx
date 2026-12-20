import {
  AlertCircle,
  Button,
  CircleCheck,
  Download,
  Icon,
  Info,
  LoaderCircle,
  ProgressBar,
  RefreshCw,
} from "@tranquility/design-system";
import type { DictationStatus } from "@tranquility/shared";
import { requestedLanguageName } from "./dictationHelpers.js";

export interface DictationStatusDetailsProps {
  dictation: DictationStatus;
  onDownloadLanguage?: () => void;
  downloadProgress?: number | null;
  downloadError?: boolean;
  canDownload: boolean;
  downloadInProgress: boolean;
}

export function DictationStatusDetails({
  dictation,
  onDownloadLanguage,
  downloadProgress,
  downloadError,
  canDownload,
  downloadInProgress,
}: DictationStatusDetailsProps) {
  if (dictation.state === "checking") {
    return null;
  }
  if (dictation.state === "ready" && dictation.engine === "mock") {
    return (
      <p className="m-0 font-ui text-[11px] leading-snug text-on-surface-variant">
        Test builds use a deterministic mock transcript.
      </p>
    );
  }
  if (dictation.state === "ready") {
    return (
      <div
        data-testid="dictation-engine-status"
        className="flex flex-wrap items-center gap-1.5 font-ui text-[12px] leading-snug text-on-surface"
      >
        <Icon icon={CircleCheck} size="xs" className="text-primary" />
        <span>Apple Speech · On-device · Ready</span>
      </div>
    );
  }

  const reason = dictation.reason;
  if (reason === "assets-downloading" && downloadInProgress) {
    const languageName = requestedLanguageName(dictation);
    const progress = downloadProgress;
    return (
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-ui text-[11px] leading-snug text-on-surface-variant">
            Downloading on-device speech for {languageName}…
          </span>
          <Button
            variant="secondary"
            size="sm"
            disabled
            aria-busy="true"
            className="gap-1 px-2.5 py-1"
          >
            <Icon icon={LoaderCircle} size="xs" className="animate-spin" />
            <span>Downloading…</span>
          </Button>
        </div>
        <ProgressBar
          value={progress ?? 0}
          indeterminate={progress === null || progress === undefined}
          aria-label={`Downloading on-device speech for ${languageName}`}
          className="w-full"
        />
      </div>
    );
  }
  if (reason === "assets-missing" && canDownload) {
    if (downloadError) {
      return (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 font-ui text-[11px] leading-snug text-status-err"
        >
          <span className="inline-flex items-start gap-1.5">
            <Icon icon={AlertCircle} size="xs" className="mt-0.5 shrink-0" />
            <span>Couldn’t download on-device speech. Try again.</span>
          </span>
          <Button
            variant="utility"
            size="sm"
            disabled={!onDownloadLanguage}
            onClick={onDownloadLanguage}
            className="gap-1 px-2 py-1 text-status-err hover:text-status-err"
          >
            <Icon icon={RefreshCw} size="xs" />
            <span>Retry</span>
          </Button>
        </div>
      );
    }
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 font-ui text-[11px] leading-snug text-on-surface-variant">
        <span className="inline-flex items-start gap-1.5">
          <Icon icon={Info} size="xs" className="mt-0.5 shrink-0" />
          <span>On-device speech for {requestedLanguageName(dictation)} isn’t installed yet.</span>
        </span>
        <Button
          variant="secondary"
          size="sm"
          disabled={!onDownloadLanguage}
          onClick={onDownloadLanguage}
          className="gap-1 px-2.5 py-1"
        >
          <Icon icon={Download} size="xs" />
          <span>Download Language</span>
        </Button>
      </div>
    );
  }
  if (reason === "helper-unavailable" || reason === "helper-crashed") {
    return (
      <div className="flex items-start gap-1.5 font-ui text-[11px] leading-snug text-status-err">
        <Icon icon={AlertCircle} size="xs" className="mt-0.5 shrink-0" />
        <span>On-device Dictation is unavailable. Restart Tranquility to try again.</span>
      </div>
    );
  }
  const copy =
    reason === "locale-unsupported" ||
    reason === "assets-missing" ||
    reason === "assets-downloading"
      ? "On-device Dictation isn’t available for this language on this Mac."
      : reason === "not-darwin"
        ? "On-device Dictation isn’t available on this Mac."
        : "On-device Dictation isn’t available on this version of macOS.";
  return (
    <div className="flex items-start gap-1.5 font-ui text-[11px] leading-snug text-on-surface-variant">
      <Icon icon={Info} size="xs" className="mt-0.5 shrink-0" />
      <span>{copy}</span>
    </div>
  );
}
