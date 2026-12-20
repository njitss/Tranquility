import { useSyncTheme } from "@tranquility/design-system";
import type { AppTheme, OverlayViewState } from "@tranquility/shared";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { OverlayPill } from "./components/OverlayPill.js";
import "./styles.css";

const INITIAL_OVERLAY: OverlayViewState = {
  phase: "idle",
  subtitle: null,
  sessionId: null,
  ownerBookId: null,
  sentenceIndex: null,
  totalSentences: null,
  activeWord: null,
  errorMessage: null,
};

export function OverlayApp() {
  const [overlay, setOverlay] = useState<OverlayViewState>(INITIAL_OVERLAY);
  const [theme, setTheme] = useState<AppTheme>("system");

  useSyncTheme(theme);

  useEffect(() => {
    const bridge = window.tranquility;
    if (!bridge) {
      return;
    }

    let active = true;
    let receivedLiveState = false;
    let receivedLiveSettings = false;

    const unsubState = bridge.onStateChanged((state) => {
      receivedLiveState = true;
      setOverlay(state.overlay);
    });
    const unsubSettings = bridge.onSettingsChanged((settings) => {
      receivedLiveSettings = true;
      setTheme(settings.general.theme);
    });

    void bridge
      .getState()
      .then((state) => {
        if (active && !receivedLiveState) {
          setOverlay(state.overlay);
        }
      })
      .catch(() => {});

    void bridge
      .getSettings()
      .then((settings) => {
        if (active && !receivedLiveSettings) {
          setTheme(settings.general.theme);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
      unsubState();
      unsubSettings();
    };
  }, []);

  const dispatchControl = (action: "pause" | "resume"): void => {
    const bridge = window.tranquility;
    if (!bridge) {
      return;
    }
    const sessionId = overlay.sessionId ?? undefined;
    void bridge
      .controlSpeech(sessionId ? { action, session_id: sessionId } : { action })
      .catch(() => {});
  };

  const dispatchStop = (): void => {
    const bridge = window.tranquility;
    if (typeof bridge?.stopReadAloud !== "function") {
      return;
    }
    const sessionId = overlay.sessionId ?? undefined;
    void bridge.stopReadAloud(sessionId ? { expectedSessionId: sessionId } : {}).catch(() => {});
  };

  return (
    <OverlayPill
      overlay={overlay}
      onPause={() => dispatchControl("pause")}
      onResume={() => dispatchControl("resume")}
      onStop={dispatchStop}
    />
  );
}

const rootEl = document.getElementById("overlay-root");
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <OverlayApp />
    </StrictMode>,
  );
}
