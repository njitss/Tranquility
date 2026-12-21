// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  type DesktopAppState,
  SPOKEN_PLACE_RESUME_CAPTION,
  SPOKEN_PLACE_UNRESOLVED_NOTICE,
} from "@tranquility/shared";
import { forwardRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReadingRoomView } from "../src/renderer/src/views/ReadingRoomView.js";
import { installTestBridge } from "./helpers/bridge-factory.js";

import { controllerMocks } from "./helpers/read-aloud-controller-mock.js";
import { createBridgeMock, makeEpubRepository } from "./helpers/reading-room-narration-fixtures.js";

vi.mock("../src/renderer/src/views/reading-room/read-aloud-controller.js", async () => {
  const { MockReadingRoomReadAloudController } = await import(
    "./helpers/read-aloud-controller-mock.js"
  );
  return {
    ReadingRoomReadAloudController: MockReadingRoomReadAloudController,
    UNSUPPORTED_LANGUAGE_MESSAGE: "unsupported",
  };
});

vi.mock("../src/renderer/src/views/reading-room/FoliateReaderCanvas.js", () => ({
  FoliateReaderCanvas: forwardRef(function MockFoliateReaderCanvas() {
    return <div data-testid="mock-foliate-reader">Stable reading column</div>;
  }),
}));

describe("Reading Room Narration readiness, Zen Mode, and Spoken Place", () => {
  afterEach(() => {
    controllerMocks.instances.length = 0;
  });

  it("shows quiet inline readiness copy for downloading, failed load, will-load-on-play, and hides it when ready", async () => {
    const { repository, epubBook } = await makeEpubRepository();
    let stateListener: ((state: DesktopAppState) => void) | null = null;
    const { bridge, desktopState } = createBridgeMock({
      onStateChanged: vi.fn((listener) => {
        stateListener = listener;
        return () => {};
      }),
    });
    installTestBridge(bridge);

    render(<ReadingRoomView repository={repository} bookId={epubBook.id} />);
    await screen.findByTestId("mock-foliate-reader");
    const fab = await screen.findByTestId("read-aloud-fab");
    fireEvent.click(within(fab).getByRole("button", { name: "Narration settings" }));
    const dialog = await screen.findByRole("dialog", { name: "Narration" });
    const willLoadCopy = "This book’s Speech Engine will load when you press Play.";
    await waitFor(() => expect(within(dialog).getByText(willLoadCopy)).toBeInTheDocument());

    const emitState = (mutate: (state: DesktopAppState) => void) => {
      const next = structuredClone(desktopState);
      mutate(next);
      act(() => {
        stateListener?.(next);
      });
    };

    emitState((state) => {
      state.modelDownloads = {
        "mock-tts:mock-tts-qwen-warm": {
          type: "model_download_progress",
          provider_id: "mock-tts",
          model_id: "mock-tts-qwen-warm",
          downloaded_bytes: 10,
          total_bytes: 100,
          percent: 10,
          state: "downloading",
        },
      };
    });
    expect(
      within(dialog).getByText(
        "This book’s Speech Engine is downloading. Check Read-Aloud Settings.",
      ),
    ).toBeInTheDocument();

    emitState((state) => {
      state.modelDownloads = {};
      if (state.workerHealth) {
        state.workerHealth.active_tts = {
          ...state.workerHealth.active_tts,
          state: "error",
          error_message: "Simulated load failure",
        };
      }
    });
    expect(
      within(dialog).getByText(
        "This book’s Speech Engine couldn’t load. Check Read-Aloud Settings.",
      ),
    ).toBeInTheDocument();

    emitState((state) => {
      if (state.workerHealth) {
        state.workerHealth.active_tts = {
          ...state.workerHealth.active_tts,
          state: "unloaded",
          error_message: null,
        };
      }
    });
    expect(within(dialog).getByText(willLoadCopy)).toBeInTheDocument();

    emitState((state) => {
      if (state.workerHealth) {
        state.workerHealth.active_tts = {
          ...state.workerHealth.active_tts,
          state: "ready",
          error_message: null,
        };
      }
    });
    expect(within(dialog).queryByText(/This book’s Speech Engine/)).not.toBeInTheDocument();
  });

  it("keeps Narration available in Zen Mode through the active FAB while idle Zen hides the FAB", async () => {
    const { repository, epubBook } = await makeEpubRepository(true);
    const { bridge } = createBridgeMock();
    installTestBridge(bridge);

    render(<ReadingRoomView repository={repository} bookId={epubBook.id} />);
    await screen.findByTestId("mock-foliate-reader");
    expect(screen.queryByTestId("read-aloud-fab")).not.toBeInTheDocument();
    const controller = controllerMocks.instances.at(-1);
    if (!controller) {
      throw new Error("Expected read-aloud controller");
    }

    act(() => {
      controller.options.onChange({
        status: "playing",
        autoFollow: true,
        errorMessage: null,
        isUnsupportedLanguage: false,
        activeCfi: null,
        resumeCfi: null,
      });
    });
    const fab = await screen.findByTestId("read-aloud-fab");
    fireEvent.click(within(fab).getByRole("button", { name: "Narration settings" }));
    expect(await screen.findByRole("dialog", { name: "Narration" })).toBeInTheDocument();

    act(() => {
      controller.options.onChange({
        status: "idle",
        autoFollow: true,
        errorMessage: null,
        isUnsupportedLanguage: false,
        activeCfi: null,
        resumeCfi: null,
      });
    });
    await waitFor(() => expect(screen.queryByTestId("read-aloud-fab")).not.toBeInTheDocument());
    expect(screen.queryByRole("dialog", { name: "Narration" })).not.toBeInTheDocument();
  });

  it("wires persisted Spoken Place hydration, resume cue/Play state, inline unresolved status, and close/quit flushes", async () => {
    const { repository, epubBook } = await makeEpubRepository();
    const savedPlace = await repository.saveSpokenPlace(epubBook.id, {
      cfi: "epubcfi(/6/4!/4/2/1:0)",
      quote: "Saved spoken sentence.",
      sectionIndex: 1,
    });
    const { bridge } = createBridgeMock();
    installTestBridge(bridge);

    const { unmount } = render(<ReadingRoomView repository={repository} bookId={epubBook.id} />);
    await screen.findByTestId("mock-foliate-reader");
    const controller = controllerMocks.instances.at(-1);
    if (!controller) {
      throw new Error("Expected read-aloud controller");
    }
    expect(controller.options.spokenPlace).toBe(repository);
    await expect(controller.options.spokenPlace?.getSpokenPlace(epubBook.id)).resolves.toEqual(
      savedPlace,
    );

    act(() => {
      controller.options.onChange({
        status: "idle",
        autoFollow: true,
        errorMessage: null,
        isUnsupportedLanguage: false,
        activeCfi: null,
        resumeCfi: savedPlace.cfi,
        hasSpokenPlace: true,
        spokenPlaceNotice: null,
      });
    });
    const fab = await screen.findByTestId("read-aloud-fab");
    const resumeButton = within(fab).getByRole("button", { name: "Resume Read-Aloud" });
    expect(resumeButton).toHaveAttribute("title", "Resume from last spoken sentence");

    fireEvent.click(within(fab).getByRole("button", { name: "Narration settings" }));
    let dialog = await screen.findByRole("dialog", { name: "Narration" });
    expect(within(dialog).getByText(SPOKEN_PLACE_RESUME_CAPTION)).toBeInTheDocument();
    expect(within(dialog).queryByText(SPOKEN_PLACE_UNRESOLVED_NOTICE)).not.toBeInTheDocument();

    act(() => {
      controller.options.onChange({
        status: "playing",
        autoFollow: true,
        errorMessage: null,
        isUnsupportedLanguage: false,
        activeCfi: savedPlace.cfi,
        resumeCfi: savedPlace.cfi,
        hasSpokenPlace: true,
        spokenPlaceNotice: SPOKEN_PLACE_UNRESOLVED_NOTICE,
      });
    });
    dialog = await screen.findByRole("dialog", { name: "Narration" });
    expect(within(dialog).getByText(SPOKEN_PLACE_UNRESOLVED_NOTICE)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    expect(controller.flushSpokenPlace).toHaveBeenCalledTimes(0);
    window.dispatchEvent(new Event("pagehide"));
    window.dispatchEvent(new Event("beforeunload"));
    expect(controller.flushSpokenPlace).toHaveBeenCalledTimes(2);

    act(() => {
      controller.options.onChange({
        status: "idle",
        autoFollow: true,
        errorMessage: null,
        isUnsupportedLanguage: false,
        activeCfi: null,
        resumeCfi: null,
        hasSpokenPlace: false,
        spokenPlaceNotice: null,
      });
    });
    expect(within(fab).getByRole("button", { name: "Play Read-Aloud" })).toHaveAttribute(
      "title",
      "Play Read-Aloud",
    );
    expect(within(dialog).queryByText(SPOKEN_PLACE_RESUME_CAPTION)).not.toBeInTheDocument();
    unmount();
  });
});
