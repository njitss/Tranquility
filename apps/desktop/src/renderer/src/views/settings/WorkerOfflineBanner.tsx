import { AlertCircle, Button, Icon, Text } from "@tranquility/design-system";

export interface WorkerOfflineBannerProps {
  canRetry: boolean;
  refreshing: boolean;
  onRetry: () => void;
}

export function WorkerOfflineBanner({ canRetry, refreshing, onRetry }: WorkerOfflineBannerProps) {
  return (
    <output
      data-testid="worker-offline-banner"
      className="mb-gutter-sm flex items-center justify-between gap-gutter-sm rounded-control border border-outline-variant bg-surface-container-low px-3 py-2"
    >
      <div className="flex items-center gap-gutter-sm min-w-0">
        <Icon icon={AlertCircle} size="xs" className="text-status-warn" />
        <Text variant="ui-md" tone="muted" className="truncate">
          Inference worker is unreachable.
        </Text>
      </div>
      {canRetry ? (
        <Button variant="utility" size="sm" disabled={refreshing} onClick={onRetry}>
          {refreshing ? "Refreshing…" : "Retry"}
        </Button>
      ) : null}
    </output>
  );
}
