import type { UpdateCheckOutcome } from "@tranquility/shared";

export interface UpdateReleaseChecker {
  check(currentVersion: string, signal: AbortSignal): Promise<UpdateCheckOutcome>;
}
