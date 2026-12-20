import { Button, Icon, LoaderCircle } from "@tranquility/design-system";
import type { PermissionStatus } from "@tranquility/shared";

export interface PermissionActionButtonProps {
  label: string;
  status: PermissionStatus;
  busy: boolean;
  disabled: boolean;
  forceOpen?: boolean;
  onClick: () => void;
}

export function PermissionActionButton({
  label,
  status,
  busy,
  disabled,
  forceOpen = false,
  onClick,
}: PermissionActionButtonProps) {
  if (status === "granted" && !forceOpen) {
    return null;
  }
  if (busy) {
    return (
      <Button
        variant="secondary"
        size="sm"
        disabled
        aria-busy="true"
        className="gap-1 px-2 py-1 text-[11px]"
      >
        <Icon icon={LoaderCircle} size="xs" className="animate-spin" />
        <span>Requesting…</span>
      </Button>
    );
  }
  const actionLabel =
    status === "prompt" && !forceOpen ? `Allow ${label}` : `Open ${label} Settings`;
  return (
    <Button
      variant="secondary"
      size="sm"
      disabled={disabled}
      onClick={onClick}
      className="gap-1 px-2 py-1 text-[11px]"
    >
      {actionLabel}
    </Button>
  );
}
