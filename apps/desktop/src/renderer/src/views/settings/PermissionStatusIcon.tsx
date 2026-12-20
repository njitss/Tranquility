import { AlertCircle, CircleCheck, Clock, Icon } from "@tranquility/design-system";
import type { PermissionStatus } from "@tranquility/shared";

export interface PermissionStatusIconProps {
  status: PermissionStatus;
}

export function PermissionStatusIcon({ status }: PermissionStatusIconProps) {
  if (status === "granted") {
    return (
      <Icon
        icon={CircleCheck}
        size="xs"
        className="text-primary [&_circle]:fill-primary [&_path]:stroke-on-primary"
      />
    );
  }
  if (status === "denied") {
    return <Icon icon={AlertCircle} size="xs" className="text-status-err" />;
  }
  return <Icon icon={Clock} size="xs" className="text-status-warn" />;
}
