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
  sentenceIndex: null,
  totalSentences: null,
  activeWord: null,
  errorMessage: null,
};

function OverlayApp() {
  const [overlay, setOverlay] = useState<OverlayViewState>(INITIAL_OVERLAY);
  const [theme, setTheme] = useState<AppTheme>("system");

  useSyncTheme(theme);

  useEffect(() => {
    const bridge = window.tranquility;
    if (!bridge) {
      return;
    }

    void Promise.all([bridge.getState(), bridge.getSettings()]).then(([state, settings]) => {
      setOverlay(state.overlay);
      setTheme(settings.general.theme);
    });

    const unsubState = bridge.onStateChanged((state) => {
      setOverlay(state.overlay);
    });
    const unsubSettings = bridge.onSettingsChanged((settings) => {
      setTheme(settings.general.theme);
    });

    return () => {
      unsubState();
      unsubSettings();
    };
  }, []);

  return <OverlayPill overlay={overlay} />;
}

const rootEl = document.getElementById("overlay-root");
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <OverlayApp />
    </StrictMode>,
  );
}
