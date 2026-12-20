import {
  type ReadAloudSleepTimerMode,
  type ReadAloudSleepTimerSnapshot,
  readAloudSleepTimerMinutes,
} from "@tranquility/shared";
import { useEffect, useRef, useState } from "react";

/**
 * Announces Sleep timer arm, change, cancel, and expiry transitions through a polite live region,
 * ignoring countdown ticks that keep the same mode.
 */
export function useSleepTimerAnnouncement(
  sleepTimer: ReadAloudSleepTimerSnapshot,
  options: { enabled?: boolean } = {},
): string {
  const { enabled = true } = options;
  const [announcement, setAnnouncement] = useState("");
  const previousRef = useRef<{
    mode: ReadAloudSleepTimerMode;
    available: boolean;
  } | null>(null);
  const { mode, available, lastChange } = sleepTimer;

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const previous = previousRef.current;
    if (!previous) {
      previousRef.current = { mode, available };
      return;
    }
    if (previous.mode !== mode) {
      if (mode === "end-of-chapter") {
        setAnnouncement("Sleep timer set to end of chapter.");
      } else {
        const minutes = readAloudSleepTimerMinutes(mode);
        if (minutes !== null) {
          setAnnouncement(`Sleep timer set to ${minutes} minutes.`);
        } else {
          setAnnouncement(lastChange === "expired" ? "Sleep timer ended." : "Sleep timer off.");
        }
      }
    }
    previousRef.current = { mode, available };
  }, [enabled, mode, available, lastChange]);

  return announcement;
}
