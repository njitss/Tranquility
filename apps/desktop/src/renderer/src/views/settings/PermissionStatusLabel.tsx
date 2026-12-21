import { Icon, type LucideIcon } from "@tranquility/design-system";
import type { PermissionStatus } from "@tranquility/shared";
import { PermissionStatusIcon } from "./PermissionStatusIcon.js";

export interface PermissionStatusLabelProps {
  label: string;
  icon: LucideIcon;
  status: PermissionStatus;
}

export function PermissionStatusLabel({ label, icon, status }: PermissionStatusLabelProps) {
  return (
    <span
      className="inline-flex items-center gap-1"
      title={`${label}: ${status}`}
      aria-label={`${label}: ${status}`}
      data-permission-status={status}
    >
      <Icon icon={icon} size="xs" />
      <span>{label}</span>
      <PermissionStatusIcon status={status} />
    </span>
  );
}
