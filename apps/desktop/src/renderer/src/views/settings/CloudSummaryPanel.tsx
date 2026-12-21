import { Button, Icon, LoaderCircle, cn } from "@tranquility/design-system";
import type { CloudSummary, CloudSummaryErrorReason } from "@tranquility/shared";
import { CLOUD_SUMMARY_LOADING_COPY } from "./storageCopy.js";

export type CloudSummaryState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; summary: CloudSummary }
  | { status: "error"; reason: CloudSummaryErrorReason };

function formatCloudSummary(summary: CloudSummary): string {
  const books = summary.books === 1 ? "1 book" : `${summary.books} books`;
  const voices = summary.voices === 1 ? "1 voice" : `${summary.voices} voices`;
  return `${books} and ${voices} stored in the cloud`;
}

export interface CloudSummaryPanelProps {
  state: CloudSummaryState;
  emptyCopy: string;
  errorCopy: Record<CloudSummaryErrorReason, string>;
  onRetry: () => void;
}

export function CloudSummaryPanel({
  state,
  emptyCopy,
  errorCopy,
  onRetry,
}: CloudSummaryPanelProps) {
  const isEmpty =
    state.status === "ready" && state.summary.books === 0 && state.summary.voices === 0;
  return (
    <section
      aria-label="Cloud Summary"
      data-testid="cloud-summary"
      className="flex flex-col gap-2 border-t border-outline-variant/60 pt-2"
    >
      {state.status === "idle" || state.status === "loading" ? (
        <output
          aria-live="polite"
          aria-busy="true"
          className="flex items-center gap-1.5 font-ui text-ui-sm leading-snug text-on-surface-variant"
        >
          <Icon icon={LoaderCircle} size="sm" className="animate-spin" />
          <span>{CLOUD_SUMMARY_LOADING_COPY}</span>
        </output>
      ) : state.status === "ready" && isEmpty ? (
        <p className="m-0 font-ui text-ui-sm leading-snug text-on-surface-variant">{emptyCopy}</p>
      ) : state.status === "ready" ? (
        <p className="m-0 font-ui text-ui-sm leading-snug text-on-surface">
          {formatCloudSummary(state.summary)}
        </p>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p
            role={
              state.reason === "cancelled" || state.reason === "disconnected" ? "status" : "alert"
            }
            className={cn(
              "m-0 font-ui text-ui-sm leading-snug",
              state.reason === "cancelled" || state.reason === "disconnected"
                ? "text-on-surface-variant"
                : "text-status-err",
            )}
          >
            {errorCopy[state.reason]}
          </p>
          {state.reason !== "disconnected" ? (
            <Button variant="secondary" size="sm" onClick={onRetry}>
              Retry
            </Button>
          ) : null}
        </div>
      )}
    </section>
  );
}
