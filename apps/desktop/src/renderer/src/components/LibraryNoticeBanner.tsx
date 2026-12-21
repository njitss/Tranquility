import { Badge, Button, Card, Icon, Text, X } from "@tranquility/design-system";

export interface LibraryNotice {
  tone: "info" | "error";
  badge: string;
  message: string;
}

export interface LibraryNoticeBannerAction {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}

export interface LibraryNoticeBannerProps extends LibraryNotice {
  onDismiss: () => void;
  action?: LibraryNoticeBannerAction;
}

/**
 * Non-blocking Library notice banner shared by the Library view and AppShell.
 */
export function LibraryNoticeBanner({
  tone,
  badge,
  message,
  onDismiss,
  action,
}: LibraryNoticeBannerProps) {
  return (
    <Card
      as="div"
      role={tone === "error" ? "alert" : "status"}
      aria-live="polite"
      className="py-gutter-sm px-panel-padding flex items-center justify-between gap-gutter-md bg-surface-container"
    >
      <div className="flex items-center gap-gutter-sm min-w-0">
        <Badge variant="status" tone={tone === "error" ? "err" : "warn"}>
          {badge}
        </Badge>
        <Text variant="ui-md" tone={tone === "error" ? "error" : "default"}>
          {message}
        </Text>
      </div>
      <div className="flex items-center gap-gutter-sm shrink-0">
        {action ? (
          <Button variant="secondary" size="sm" disabled={action.disabled} onClick={action.onClick}>
            {action.label}
          </Button>
        ) : null}
        <Button
          variant="tertiary"
          size="icon"
          aria-label="Dismiss Library notice"
          onClick={onDismiss}
          className="h-8 w-8 shrink-0"
        >
          <Icon icon={X} size="sm" />
        </Button>
      </div>
    </Card>
  );
}
