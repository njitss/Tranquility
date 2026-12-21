// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReadingRoomView } from "../src/renderer/src/views/ReadingRoomView.js";

import { createTestLibraryRepository } from "./helpers/library-fixtures.js";

import { createTestBridge, installTestBridge } from "./helpers/bridge-factory.js";

import {
  configureSections,
  createAutoPageMeasurer,
  headerSearchButton,
  makeDoc,
  makeEpubRepository,
  renderReadingRoom,
  resetReadingRoomSearchTestEnvironment,
  restoreReadingRoomSearchTestEnvironment,
} from "./helpers/reading-room-search-fixtures.js";

vi.mock("../src/renderer/src/vendor/foliate-js/view.js", () => ({}));

vi.mock("../src/renderer/src/views/reading-room/read-aloud-controller.js", async () => {
  const { MockReadingRoomReadAloudController } = await import(
    "./helpers/read-aloud-controller-mock.js"
  );
  return {
    ReadingRoomReadAloudController: MockReadingRoomReadAloudController,
    UNSUPPORTED_LANGUAGE_MESSAGE: "unsupported",
  };
});

describe("Reading Room in-book search dialog and shortcuts", () => {
  beforeEach(resetReadingRoomSearchTestEnvironment);

  afterEach(restoreReadingRoomSearchTestEnvironment);

  it("places the Search trigger after Formatting and before Annotations, opens via ⌘F, manages mutual exclusion/outside/Escape/focus, and ignores shortcuts during IME/Zen", async () => {
    configureSections({
      docs: [makeDoc("<p>alpha quiet room</p>")],
      hrefs: ["OEBPS/ch1.xhtml"],
      toc: [{ label: "Chapter One", href: "OEBPS/ch1.xhtml" }],
    });
    const { repository, epubBook } = await makeEpubRepository();
    let libraryListener: ((event: { kind: string; bookId?: string }) => void) | null = null;
    const unsubLibrary = vi.fn();
    installTestBridge(
      createTestBridge({
        onLibraryChanged: vi.fn((listener: (event: { kind: string; bookId?: string }) => void) => {
          libraryListener = listener;
          return unsubLibrary;
        }),
      }),
    );
    const { region } = await renderReadingRoom(repository, epubBook.id);

    const headerActions = within(region).getByTestId("reader-header-actions");
    const labels = within(headerActions)
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label"));
    expect(labels).toEqual(["TOC", "Formatting (Aa)", "Search in book", "Annotations", "Bookmark"]);

    const searchButton = headerSearchButton(region);
    expect(searchButton).toHaveAttribute("title", "Search in book (⌘F)");
    expect(searchButton).toHaveAttribute("aria-haspopup", "dialog");
    expect(searchButton).toHaveAttribute("aria-expanded", "false");
    expect(searchButton).toHaveAttribute("aria-controls", "search-popover");
    expect(searchButton).toHaveAttribute("aria-keyshortcuts", "Meta+F");

    // ⌘F opens Search, prevents default, and focuses the input.
    const shortcut = new KeyboardEvent("keydown", {
      key: "f",
      metaKey: true,
      cancelable: true,
      bubbles: true,
    });
    act(() => {
      window.dispatchEvent(shortcut);
    });
    expect(shortcut.defaultPrevented).toBe(true);
    let dialog = await screen.findByRole("dialog", { name: "Search in book" });
    let input = within(dialog).getByRole("searchbox", { name: "Search in book" });
    await waitFor(() => expect(input).toHaveFocus());
    expect(searchButton).toHaveAttribute("aria-expanded", "true");

    // Opening another header popover closes Search, and opening Search closes it.
    const anchorButton = within(headerActions).getByRole("button", { name: "TOC" });
    fireEvent.click(anchorButton);
    await screen.findByRole("dialog", { name: "Table of Contents" });
    expect(screen.queryByRole("dialog", { name: "Search in book" })).not.toBeInTheDocument();
    expect(searchButton).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(searchButton);
    await screen.findByRole("dialog", { name: "Search in book" });
    expect(screen.queryByRole("dialog", { name: "Table of Contents" })).not.toBeInTheDocument();

    for (const [buttonName, dialogName] of [
      ["Formatting (Aa)", "Themes and Settings"],
      ["Annotations", "Annotations"],
    ] as const) {
      fireEvent.click(within(headerActions).getByRole("button", { name: buttonName }));
      await screen.findByRole("dialog", { name: dialogName });
      expect(screen.queryByRole("dialog", { name: "Search in book" })).not.toBeInTheDocument();
      fireEvent.click(searchButton);
      await screen.findByRole("dialog", { name: "Search in book" });
      expect(screen.queryByRole("dialog", { name: dialogName })).not.toBeInTheDocument();
    }

    // Escape closes and returns focus to the Search trigger.
    dialog = screen.getByRole("dialog", { name: "Search in book" });
    input = within(dialog).getByRole("searchbox", { name: "Search in book" });
    input.focus();
    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Search in book" })).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(searchButton).toHaveFocus());

    // Outside click also closes and returns focus.
    fireEvent.click(searchButton);
    dialog = await screen.findByRole("dialog", { name: "Search in book" });
    expect(dialog).toBeInTheDocument();
    const outside = document.createElement("div");
    document.body.appendChild(outside);
    fireEvent.mouseDown(outside);
    fireEvent.click(outside);
    outside.remove();
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Search in book" })).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(searchButton).toHaveFocus());

    // Composition-time ⌘F is ignored.
    const composingShortcut = new KeyboardEvent("keydown", {
      key: "f",
      metaKey: true,
      cancelable: true,
      bubbles: true,
    });
    Object.defineProperty(composingShortcut, "isComposing", { value: true });
    act(() => {
      window.dispatchEvent(composingShortcut);
    });
    expect(composingShortcut.defaultPrevented).toBe(false);
    expect(screen.queryByRole("dialog", { name: "Search in book" })).not.toBeInTheDocument();

    // Zen Mode closes Search, hides the trigger, and ignores ⌘F.
    fireEvent.click(searchButton);
    await screen.findByRole("dialog", { name: "Search in book" });
    await repository.updateReaderFormatting({ zenMode: true });
    act(() => {
      libraryListener?.({ kind: "formatting", bookId: epubBook.id });
    });
    await waitFor(() => expect(region).toHaveAttribute("data-zen-mode", "true"));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Search in book" })).not.toBeInTheDocument(),
    );
    expect(
      within(region).queryByRole("button", { name: "Search in book" }),
    ).not.toBeInTheDocument();
    const zenShortcut = new KeyboardEvent("keydown", {
      key: "f",
      metaKey: true,
      cancelable: true,
      bubbles: true,
    });
    act(() => {
      window.dispatchEvent(zenShortcut);
    });
    expect(zenShortcut.defaultPrevented).toBe(false);
    expect(screen.queryByRole("dialog", { name: "Search in book" })).not.toBeInTheDocument();
  });

  it("keeps each Reading Room window's search state independent", async () => {
    configureSections({
      docs: [makeDoc("<p>alpha</p><p>beta</p>")],
      hrefs: ["OEBPS/ch1.xhtml"],
      toc: [{ label: "Chapter One", href: "OEBPS/ch1.xhtml" }],
    });
    const { repository, epubBook } = await makeEpubRepository();
    const firstMeasurer = createAutoPageMeasurer();
    const firstWindow = render(
      <ReadingRoomView
        repository={repository}
        bookId={epubBook.id}
        pageMeasurer={firstMeasurer.measurer}
      />,
    );
    const firstRegion = await screen.findByRole("region", { name: /Reading Room/i });
    await waitFor(() => expect(firstMeasurer.calls.length).toBeGreaterThan(0));
    fireEvent.click(headerSearchButton(firstRegion));
    const firstDialog = await within(firstRegion).findByRole("dialog", {
      name: "Search in book",
    });
    const firstInput = within(firstDialog).getByRole("searchbox", { name: "Search in book" });
    fireEvent.change(firstInput, { target: { value: "alpha" } });
    expect(firstInput).toHaveValue("alpha");
    firstWindow.unmount();

    const secondMeasurer = createAutoPageMeasurer();
    render(
      <ReadingRoomView
        repository={repository}
        bookId={epubBook.id}
        pageMeasurer={secondMeasurer.measurer}
      />,
    );
    const secondRegion = await screen.findByRole("region", { name: /Reading Room/i });
    await waitFor(() => expect(secondMeasurer.calls.length).toBeGreaterThan(0));
    fireEvent.click(headerSearchButton(secondRegion));
    const secondDialog = await within(secondRegion).findByRole("dialog", {
      name: "Search in book",
    });
    const secondInput = within(secondDialog).getByRole("searchbox", { name: "Search in book" });
    expect(secondInput).toHaveValue("");
    expect(secondInput).toHaveFocus();
    expect(
      within(secondDialog).getByText("Search the whole book for words or phrases."),
    ).toBeInTheDocument();
    fireEvent.change(secondInput, { target: { value: "beta" } });
    expect(secondInput).toHaveValue("beta");
  });

  it("hides Search for non-EPUB seed books and ignores the shortcut", async () => {
    const repository = createTestLibraryRepository();
    render(<ReadingRoomView repository={repository} bookId="book-sample-1" />);
    const region = await screen.findByRole("region", { name: /Reading Room/i });
    await within(region).findByText(/A quiet desk by a north window/i);

    expect(
      within(region).queryByRole("button", { name: "Search in book" }),
    ).not.toBeInTheDocument();
    const shortcut = new KeyboardEvent("keydown", {
      key: "f",
      metaKey: true,
      cancelable: true,
      bubbles: true,
    });
    act(() => {
      window.dispatchEvent(shortcut);
    });
    expect(shortcut.defaultPrevented).toBe(false);
    expect(screen.queryByRole("dialog", { name: "Search in book" })).not.toBeInTheDocument();
  });
});
