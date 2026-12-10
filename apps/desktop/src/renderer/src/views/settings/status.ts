import type { ModelLifecycleState, PermissionStatus } from "@tranquility/shared";

export function permissionTone(status: PermissionStatus): "ok" | "err" | "warn" {
  if (status === "granted") {
    return "ok";
  }
  if (status === "denied") {
    return "err";
  }
  return "warn";
}

export function modelStateTone(state: ModelLifecycleState): "ok" | "warn" | "err" | "neutral" {
  if (state === "ready") {
    return "ok";
  }
  if (state === "loading" || state === "downloading") {
    return "warn";
  }
  if (state === "error") {
    return "err";
  }
  return "neutral";
}
