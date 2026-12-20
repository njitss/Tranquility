// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { type PronunciationEntry, pronunciationEntryId } from "@tranquility/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PRONUNCIATION_LEXICON_DELETE_ERROR_COPY,
  PRONUNCIATION_LEXICON_DESCRIPTION,
  PRONUNCIATION_LEXICON_EMPTY_COPY,
  PRONUNCIATION_LEXICON_INFO_COPY,
  PRONUNCIATION_LEXICON_LIMIT_COPY,
  PRONUNCIATION_LEXICON_LOADING_COPY,
  PRONUNCIATION_LEXICON_LOAD_ERROR_COPY,
  PRONUNCIATION_LEXICON_MATCHING_HELPER,
  PRONUNCIATION_LEXICON_MOCK_NOTE,
  PRONUNCIATION_LEXICON_PAGE_SIZE,
  PRONUNCIATION_LEXICON_SAVE_ERROR_COPY,
  PronunciationLexiconCard,
  type PronunciationLexiconCardProps,
} from "../src/renderer/src/views/settings/PronunciationLexiconCard.js";

function makeEntry(phrase: string, respelling: string): PronunciationEntry {
  return {
    id: pronunciationEntryId(null, phrase),
    bookId: null,
    phrase,
    respelling,
    createdAt: "2026-12-10T09:30:00.000Z",
    updatedAt: "2026-12-10T09:30:00.000Z",
  };
}

function makeBookEntry(bookId: string, phrase: string, respelling: string): PronunciationEntry {
  return {
    ...makeEntry(phrase, respelling),
    id: pronunciationEntryId(bookId, phrase),
    bookId,
  };
}

const BOOKS = [
  { id: "book-1", title: "The Poetics of Space", author: "Gaston Bachelard" },
  { id: "book-2", title: "Ways of Seeing", author: "John Berger" },
];

const SAVED = [makeEntry("Siobhan", "Shiv-awn"), makeEntry("oneiric", "oh-nye-rik")];

function makeProps(
  overrides: Partial<PronunciationLexiconCardProps> = {},
): PronunciationLexiconCardProps {
  return {
    entries: SAVED,
    loading: false,
    loadError: false,
    saving: false,
    saveError: null,
    deleteError: null,
    previewBusy: false,
    previewError: null,
    previewingDraft: false,
    previewingEntryId: null,
    isMockTts: false,
    searchActive: true,
    onRetryLoad: vi.fn(),
    onSaveEntry: vi.fn().mockResolvedValue(true),
    onDeleteEntry: vi.fn().mockResolvedValue(true),
    onPreviewDraft: vi.fn(),
    onPreviewEntry: vi.fn(),
    onStopPreview: vi.fn(),
    onClearDeleteError: vi.fn(),
    ...overrides,
  };
}

describe("PronunciationLexiconCard", () => {
  afterEach(() => {
    cleanup();
  });

  it("starts collapsed as its own flat card with description and info, then expands to compact progressive-disclosure content and rows", () => {
    const props = makeProps({ searchActive: false });
    render(<PronunciationLexiconCard {...props} />);

    const card = screen.getByTestId("pronunciation-lexicon-card");
    expect(card).toHaveClass("rounded-shell");
    expect(card).not.toHaveClass("tq-nested-card");
    expect(PRONUNCIATION_LEXICON_DESCRIPTION).toBe("Change how the TTS reader pronounces words");
    expect(within(card).getByRole("heading", { name: "Pronunciation Lexicon" })).toBeVisible();
    expect(within(card).getByText(PRONUNCIATION_LEXICON_DESCRIPTION)).toBeVisible();
    expect(
      within(card).getByRole("button", { name: "About pronunciation respellings" }),
    ).toBeVisible();
    const headerToggle = within(card).getByRole("button", { name: /Pronunciation Lexicon/ });
    expect(headerToggle).toHaveAttribute("aria-expanded", "false");
    expect(within(card).queryByRole("table")).not.toBeInTheDocument();

    fireEvent.click(headerToggle);
    expect(headerToggle).toHaveAttribute("aria-expanded", "true");
    expect(within(card).getByRole("button", { name: "Add pronunciation" })).toBeEnabled();

    const table = within(card).getByRole("table", { name: "Global pronunciation entries" });
    expect(within(table).getByRole("columnheader", { name: "Phrase" })).toBeVisible();
    expect(within(table).getByRole("columnheader", { name: "Respelling" })).toBeVisible();
    expect(within(table).getByRole("columnheader", { name: "Scope" })).toBeVisible();
    expect(within(table).getByRole("columnheader", { name: "Actions" })).toBeVisible();
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    const siobhanRow = within(table).getByTestId(
      `pronunciation-row-${pronunciationEntryId(null, "Siobhan")}`,
    );
    expect(siobhanRow.tagName).toBe("TR");
    expect(within(siobhanRow).getByRole("cell", { name: "Siobhan" })).toBeVisible();
    expect(within(siobhanRow).getByRole("cell", { name: "Shiv-awn" })).toBeVisible();
    expect(within(siobhanRow).getByRole("cell", { name: "Global" })).toBeVisible();
    expect(within(siobhanRow).queryByText("→")).not.toBeInTheDocument();

    // Progressive disclosure: no form helper, validation, delete confirm, limit, or Mock notes initially.
    expect(within(card).queryByText(PRONUNCIATION_LEXICON_MATCHING_HELPER)).not.toBeInTheDocument();
    expect(within(card).queryByText(PRONUNCIATION_LEXICON_LIMIT_COPY)).not.toBeInTheDocument();
    expect(within(card).queryByText(PRONUNCIATION_LEXICON_MOCK_NOTE)).not.toBeInTheDocument();
    expect(within(card).queryByRole("alert")).not.toBeInTheDocument();
    expect(within(card).queryByRole("form")).not.toBeInTheDocument();
    expect(within(card).queryByText(/Remove “Siobhan”/)).not.toBeInTheDocument();

    const previewButton = within(card).getByRole("button", { name: "Preview “Siobhan”" });
    const editButton = within(card).getByRole("button", { name: "Edit “Siobhan”" });
    const deleteButton = within(card).getByRole("button", { name: "Delete “Siobhan”" });
    expect(previewButton).toHaveAttribute("title", "Preview “Siobhan”");
    expect(editButton).toHaveAttribute("title", "Edit “Siobhan”");
    expect(deleteButton).toHaveAttribute("title", "Delete “Siobhan”");

    fireEvent.click(previewButton);
    expect(props.onPreviewEntry).toHaveBeenCalledWith(SAVED[0]);

    fireEvent.click(headerToggle);
    expect(headerToggle).toHaveAttribute("aria-expanded", "false");
    expect(within(card).queryByRole("table")).not.toBeInTheDocument();
    fireEvent.click(headerToggle);
    expect(within(card).getByRole("table")).toBeVisible();
  });

  it("folds detailed respelling guidance into a keyboard-accessible info tooltip", () => {
    render(<PronunciationLexiconCard {...makeProps()} />);
    const infoButton = screen.getByRole("button", { name: "About pronunciation respellings" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    fireEvent.click(infoButton);
    const tooltip = screen.getByRole("tooltip");
    expect(infoButton).toHaveAttribute("aria-describedby");
    expect(infoButton.getAttribute("aria-describedby")).toBe(tooltip.id);
    expect(PRONUNCIATION_LEXICON_INFO_COPY).toBe(
      "Add pronunciations to words. Pronunciation varies by engine voice and language.",
    );
    expect(tooltip).toHaveTextContent(PRONUNCIATION_LEXICON_INFO_COPY);
    expect(tooltip).toHaveTextContent(
      "Add pronunciations to words. Pronunciation varies by engine voice and language.",
    );
    expect(tooltip.textContent).toBe(
      "Add pronunciations to words. Pronunciation varies by engine voice and language.",
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    act(() => infoButton.focus());
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
  });

  it("renders loading, load-error with Try again, and calm empty states", () => {
    const onRetryLoad = vi.fn();
    const { rerender } = render(
      <PronunciationLexiconCard {...makeProps({ loading: true, entries: [] })} />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(PRONUNCIATION_LEXICON_LOADING_COPY);
    expect(screen.queryByRole("button", { name: /Add pronunciation/ })).not.toBeInTheDocument();

    rerender(
      <PronunciationLexiconCard {...makeProps({ loadError: true, entries: [], onRetryLoad })} />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(PRONUNCIATION_LEXICON_LOAD_ERROR_COPY);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetryLoad).toHaveBeenCalledTimes(1);

    rerender(<PronunciationLexiconCard {...makeProps({ entries: [] })} />);
    expect(PRONUNCIATION_LEXICON_EMPTY_COPY).toBe("No global pronunciations yet.");
    expect(screen.getByText(PRONUNCIATION_LEXICON_EMPTY_COPY)).toBeVisible();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("opens an inline add form with labels, placeholders, matching helper only in form, validation/duplicate errors, and busy save", async () => {
    const onSaveEntry = vi.fn().mockResolvedValue(true);
    const { rerender } = render(<PronunciationLexiconCard {...makeProps({ onSaveEntry })} />);
    fireEvent.click(
      within(screen.getByTestId("pronunciation-lexicon-card")).getByRole("button", {
        name: /Add pronunciation/,
      }),
    );
    const form = screen.getByRole("form", { name: "Add pronunciation entry" });
    expect(within(form).getByLabelText("Word or phrase")).toHaveFocus();
    expect(within(form).getByLabelText("Word or phrase")).toHaveAttribute(
      "placeholder",
      "e.g. Siobhan",
    );
    expect(within(form).getByLabelText("Phonetic respelling")).toHaveAttribute(
      "placeholder",
      "e.g. Shiv-awn",
    );
    expect(within(form).getByText(PRONUNCIATION_LEXICON_MATCHING_HELPER)).toBeVisible();
    expect(within(form).getByRole("button", { name: "Preview" })).toBeVisible();
    expect(within(form).getByRole("button", { name: "Cancel" })).toBeVisible();

    // Empty submit shows per-field validation errors linked with aria-describedby and role=alert.
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(onSaveEntry).not.toHaveBeenCalled();
    const phraseInput = within(form).getByLabelText("Word or phrase");
    const respellingInput = within(form).getByLabelText("Phonetic respelling");
    expect(phraseInput).toHaveAttribute("aria-invalid", "true");
    expect(respellingInput).toHaveAttribute("aria-invalid", "true");
    const phraseError = within(form).getByText("Enter a word or phrase.");
    const respellingError = within(form).getByText("Enter a phonetic respelling.");
    expect(phraseError).toHaveAttribute("role", "alert");
    expect(respellingError).toHaveAttribute("role", "alert");
    expect(phraseInput.getAttribute("aria-describedby")).toContain(phraseError.id);
    expect(respellingInput.getAttribute("aria-describedby")).toContain(respellingError.id);

    fireEvent.change(phraseInput, { target: { value: "SIOBHAN" } });
    fireEvent.change(respellingInput, { target: { value: "Shiv-awn" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(within(form).getByRole("alert")).toHaveTextContent(
      "“SIOBHAN” already has a respelling here. Edit the existing entry instead.",
    );
    expect(onSaveEntry).not.toHaveBeenCalled();

    fireEvent.change(phraseInput, { target: { value: "Bachelard" } });
    fireEvent.change(respellingInput, { target: { value: "Bah-shuh-lar" } });
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    });
    expect(onSaveEntry).toHaveBeenCalledWith(null, {
      phrase: "Bachelard",
      respelling: "Bah-shuh-lar",
    });
    await waitFor(() =>
      expect(
        screen.queryByRole("form", { name: "Add pronunciation entry" }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("button", { name: /Add pronunciation/ })).toHaveFocus();

    // Busy save exposes aria-busy and Saving… copy.
    fireEvent.click(screen.getByRole("button", { name: /Add pronunciation/ }));
    rerender(
      <PronunciationLexiconCard
        {...makeProps({ saving: true, saveError: PRONUNCIATION_LEXICON_SAVE_ERROR_COPY })}
      />,
    );
    const busyForm = screen.getByRole("form", { name: "Add pronunciation entry" });
    expect(busyForm).toHaveAttribute("aria-busy", "true");
    expect(within(busyForm).getByRole("button", { name: "Saving…" })).toBeDisabled();
    expect(within(busyForm).getByRole("alert")).toHaveTextContent(
      PRONUNCIATION_LEXICON_SAVE_ERROR_COPY,
    );
  });

  it("edits an entry inline with prefilled values, calls update callback, and supports Cancel", async () => {
    const onSaveEntry = vi.fn().mockResolvedValue(true);
    render(<PronunciationLexiconCard {...makeProps({ onSaveEntry })} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit “oneiric”" }));
    const form = screen.getByRole("form", { name: "Edit pronunciation entry" });
    const phraseInput = within(form).getByLabelText("Word or phrase");
    const respellingInput = within(form).getByLabelText("Phonetic respelling");
    expect(phraseInput).toHaveFocus();
    expect(phraseInput).toHaveValue("oneiric");
    expect(respellingInput).toHaveValue("oh-nye-rik");

    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Edit “oneiric”" }));
    const reopened = screen.getByRole("form", { name: "Edit pronunciation entry" });
    fireEvent.change(within(reopened).getByLabelText("Phonetic respelling"), {
      target: { value: "oh-nye-rick" },
    });
    await act(async () => {
      fireEvent.click(within(reopened).getByRole("button", { name: "Save" }));
    });
    expect(onSaveEntry).toHaveBeenCalledWith(SAVED[1]?.id, {
      phrase: "oneiric",
      respelling: "oh-nye-rick",
    });
  });

  it("previews drafts through callback, exposes Stop/busy/error/Mock note only when relevant, and validates invalid drafts", async () => {
    const onPreviewDraft = vi.fn();
    const onStopPreview = vi.fn();
    const { rerender } = render(
      <PronunciationLexiconCard {...makeProps({ onPreviewDraft, onStopPreview })} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Add pronunciation/ }));
    let form = screen.getByRole("form");
    fireEvent.change(within(form).getByLabelText("Word or phrase"), {
      target: { value: "  Siobhan " },
    });
    fireEvent.change(within(form).getByLabelText("Phonetic respelling"), {
      target: { value: "Shiv-4wn" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Preview" }));
    expect(within(form).getByRole("alert")).toHaveTextContent(
      "Use only letters, spaces, hyphens, and apostrophes.",
    );
    expect(onPreviewDraft).not.toHaveBeenCalled();

    fireEvent.change(within(form).getByLabelText("Phonetic respelling"), {
      target: { value: " Shiv-awn " },
    });
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Preview" }));
    });
    expect(onPreviewDraft).toHaveBeenCalledWith({
      phrase: "Siobhan",
      respelling: "Shiv-awn",
    });

    rerender(
      <PronunciationLexiconCard
        {...makeProps({
          onPreviewDraft,
          onStopPreview,
          previewingDraft: true,
          isMockTts: true,
          previewError: "Read-Aloud Model is downloading.",
          previewBusy: false,
        })}
      />,
    );
    form = screen.getByRole("form");
    expect(within(form).getByRole("button", { name: "Stop" })).toBeEnabled();
    expect(within(form).getByText(PRONUNCIATION_LEXICON_MOCK_NOTE)).toBeVisible();
    expect(within(form).getByRole("alert")).toHaveTextContent("Read-Aloud Model is downloading.");
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Stop" }));
    });
    expect(onStopPreview).toHaveBeenCalledTimes(1);
  });

  it("stops draft previews and clears stale errors on Cancel, card close, and save success", async () => {
    const onStopPreview = vi.fn();
    const onSaveEntry = vi.fn().mockResolvedValue(true);
    const onClearSaveError = vi.fn();
    const onClearPreviewError = vi.fn();
    const base = {
      searchActive: false,
      onStopPreview,
      onSaveEntry,
      onClearSaveError,
      onClearPreviewError,
    };
    const { rerender } = render(
      <PronunciationLexiconCard {...makeProps({ ...base, searchActive: false })} />,
    );
    const card = screen.getByTestId("pronunciation-lexicon-card");
    fireEvent.click(within(card).getByRole("button", { name: /Pronunciation Lexicon/ }));

    // Cancel without an active preview still clears stale error state.
    fireEvent.click(within(card).getByRole("button", { name: /Add pronunciation/ }));
    let form = screen.getByRole("form");
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    });
    expect(onStopPreview).not.toHaveBeenCalled();
    expect(onClearSaveError).toHaveBeenCalled();
    expect(onClearPreviewError).toHaveBeenCalled();

    // Cancelling an active draft preview stops playback and closes the form.
    fireEvent.click(within(card).getByRole("button", { name: /Add pronunciation/ }));
    rerender(
      <PronunciationLexiconCard
        {...makeProps({
          ...base,
          previewingDraft: true,
          previewError: "Preview failed.",
          saveError: PRONUNCIATION_LEXICON_SAVE_ERROR_COPY,
        })}
      />,
    );
    form = screen.getByRole("form");
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    });
    expect(onStopPreview).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("form")).not.toBeInTheDocument();

    // Collapsing the card while a draft preview is active stops preview and clears errors.
    fireEvent.click(within(card).getByRole("button", { name: /Add pronunciation/ }));
    rerender(
      <PronunciationLexiconCard
        {...makeProps({
          ...base,
          previewingDraft: true,
          previewError: "Preview failed.",
          saveError: PRONUNCIATION_LEXICON_SAVE_ERROR_COPY,
        })}
      />,
    );
    await act(async () => {
      fireEvent.click(within(card).getByRole("button", { name: /Pronunciation Lexicon/ }));
    });
    expect(onStopPreview).toHaveBeenCalledTimes(2);
    expect(within(card).getByRole("button", { name: /Pronunciation Lexicon/ })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await act(async () => {
      fireEvent.click(within(card).getByRole("button", { name: /Pronunciation Lexicon/ }));
    });
    form = screen.getByRole("form");

    // Saving while previewing a draft stops preview before the form closes.
    fireEvent.change(within(form).getByLabelText("Word or phrase"), {
      target: { value: "Bachelard" },
    });
    fireEvent.change(within(form).getByLabelText("Phonetic respelling"), {
      target: { value: "Bah-shuh-lar" },
    });
    rerender(<PronunciationLexiconCard {...makeProps({ ...base, previewingDraft: true })} />);
    form = screen.getByRole("form");
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    });
    expect(onSaveEntry).toHaveBeenCalledWith(null, {
      phrase: "Bachelard",
      respelling: "Bah-shuh-lar",
    });
    expect(onStopPreview).toHaveBeenCalledTimes(3);
    expect(onClearSaveError).toHaveBeenCalled();
    expect(onClearPreviewError).toHaveBeenCalled();
  });

  it("supports saved-entry Preview/Stop, busy state, and inline preview errors", () => {
    const onPreviewEntry = vi.fn();
    const onStopPreview = vi.fn();
    const { rerender } = render(
      <PronunciationLexiconCard {...makeProps({ onPreviewEntry, onStopPreview })} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Preview “Siobhan”" }));
    expect(onPreviewEntry).toHaveBeenCalledWith(SAVED[0]);

    rerender(
      <PronunciationLexiconCard
        {...makeProps({
          onPreviewEntry,
          onStopPreview,
          previewingEntryId: SAVED[0]?.id ?? null,
          isMockTts: true,
        })}
      />,
    );
    expect(screen.getByRole("button", { name: "Stop “Siobhan”" })).toBeEnabled();
    expect(screen.getByTestId("mock-tts-note")).toHaveTextContent(PRONUNCIATION_LEXICON_MOCK_NOTE);
    fireEvent.click(screen.getByRole("button", { name: "Stop “Siobhan”" }));
    expect(onStopPreview).toHaveBeenCalledTimes(1);

    rerender(
      <PronunciationLexiconCard
        {...makeProps({
          previewingEntryId: SAVED[0]?.id ?? null,
          previewBusy: true,
          previewError: "Model download failed.",
          isMockTts: false,
        })}
      />,
    );
    const stopButton = screen.getByRole("button", { name: "Stop “Siobhan”" });
    expect(stopButton).toBeDisabled();
    expect(stopButton).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("Model download failed.");
    expect(screen.queryByTestId("mock-tts-note")).not.toBeInTheDocument();
  });

  it("uses inline global delete confirmation with focus management, delete error, and sensible focus return", async () => {
    const onDeleteEntry = vi.fn().mockResolvedValue(true);
    const onClearDeleteError = vi.fn();
    const { rerender } = render(
      <PronunciationLexiconCard {...makeProps({ onDeleteEntry, onClearDeleteError })} />,
    );
    const deleteButton = screen.getByRole("button", { name: "Delete “Siobhan”" });
    fireEvent.click(deleteButton);
    const confirmation = screen.getByRole("group", {
      name: "Confirm removal of “Siobhan”",
    });
    expect(confirmation).toHaveTextContent(
      "Remove “Siobhan” from the global Pronunciation Lexicon? Per-book overrides for this phrase will stay.",
    );
    expect(within(confirmation).getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(onClearDeleteError).toHaveBeenCalled();

    fireEvent.click(within(confirmation).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group", { name: /Confirm removal/ })).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Delete “Siobhan”" })).toHaveFocus(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Delete “Siobhan”" }));
    await act(async () => {
      fireEvent.click(within(screen.getByRole("group")).getByRole("button", { name: "Remove" }));
    });
    expect(onDeleteEntry).toHaveBeenCalledWith(SAVED[0]?.id);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Add pronunciation/ })).toHaveFocus(),
    );

    rerender(
      <PronunciationLexiconCard
        {...makeProps({
          onDeleteEntry: vi.fn().mockResolvedValue(false),
          deleteError: PRONUNCIATION_LEXICON_DELETE_ERROR_COPY,
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete “Siobhan”" }));
    expect(within(screen.getByRole("group")).getByRole("alert")).toHaveTextContent(
      PRONUNCIATION_LEXICON_DELETE_ERROR_COPY,
    );
    expect(within(screen.getByRole("group")).getByRole("button", { name: "Remove" })).toBeVisible();
  });

  it("adds Global/Per-book scope tabs, Book selector, per-book rows with Overrides global, and exact empty states", () => {
    const props = makeProps({
      entries: [makeEntry("Siobhan", "Shiv-awn")],
      books: BOOKS,
      bookEntries: [
        makeBookEntry("book-1", "Siobhan", "Sho-vawn"),
        makeBookEntry("book-1", "Bachelard", "Bah-shuh-lar"),
      ],
    });
    render(<PronunciationLexiconCard {...props} />);

    const tablist = screen.getByRole("tablist", { name: "Pronunciation scope" });
    const globalTab = within(tablist).getByRole("tab", { name: "Global" });
    const bookTab = within(tablist).getByRole("tab", { name: "Per-book" });
    expect(globalTab).toHaveAttribute("aria-selected", "true");
    expect(bookTab).toHaveAttribute("aria-selected", "false");

    fireEvent.click(bookTab);
    expect(bookTab).toHaveAttribute("aria-selected", "true");
    const bookSelect = screen.getByRole("combobox", { name: "Book" });
    expect(within(bookSelect).getByRole("option", { name: "Choose a book" })).toBeInTheDocument();
    expect(
      within(bookSelect).getByRole("option", { name: "The Poetics of Space — Gaston Bachelard" }),
    ).toBeInTheDocument();
    expect(
      within(bookSelect).getByRole("option", { name: "Ways of Seeing — John Berger" }),
    ).toBeInTheDocument();
    expect(bookSelect).toHaveValue("");
    expect(screen.getByText("Choose a book to manage its overrides.")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Add pronunciation/ })).not.toBeInTheDocument();

    fireEvent.change(bookSelect, { target: { value: "book-1" } });
    const table = screen.getByRole("table", {
      name: "The Poetics of Space pronunciation overrides",
    });
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    const overrideRow = within(table).getByTestId(
      `pronunciation-row-${pronunciationEntryId("book-1", "Siobhan")}`,
    );
    expect(overrideRow).toHaveTextContent("Overrides global");
    expect(
      within(table).getByTestId(`pronunciation-row-${pronunciationEntryId("book-1", "Bachelard")}`),
    ).not.toHaveTextContent("Overrides global");
    expect(screen.getByRole("button", { name: "Preview “Siobhan”" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Edit “Siobhan”" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Delete “Siobhan”" })).toBeVisible();

    // Global scope remains reachable by switching back.
    fireEvent.click(globalTab);
    expect(screen.getByRole("table", { name: "Global pronunciation entries" })).toHaveTextContent(
      "Siobhan",
    );
  });

  it("shows per-book no-overrides and no-books empty states", () => {
    const { rerender } = render(
      <PronunciationLexiconCard {...makeProps({ books: BOOKS, bookEntries: [] })} />,
    );
    fireEvent.click(screen.getByRole("tab", { name: "Per-book" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Book" }), {
      target: { value: "book-1" },
    });
    expect(
      screen.getByText("No overrides for The Poetics of Space. Global pronunciations still apply."),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: /Add pronunciation/ })).toBeEnabled();

    rerender(<PronunciationLexiconCard {...makeProps({ books: [], bookEntries: [] })} />);
    fireEvent.click(screen.getByRole("tab", { name: "Per-book" }));
    expect(screen.getByText("No books in your Library yet.")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Add pronunciation/ })).not.toBeInTheDocument();
  });

  it("shows the matching-global replace hint only in per-book forms, allows cross-scope duplicates, and validates same-scope duplicates", async () => {
    const onSaveEntry = vi.fn().mockResolvedValue(true);
    render(
      <PronunciationLexiconCard
        {...makeProps({
          books: BOOKS,
          bookEntries: [makeBookEntry("book-1", "Oneiric", "oh-nye-rik")],
          onSaveEntry,
        })}
      />,
    );
    fireEvent.click(screen.getByRole("tab", { name: "Per-book" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Book" }), {
      target: { value: "book-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Add pronunciation/ }));
    let form = screen.getByRole("form", { name: "Add pronunciation entry" });
    const phraseInput = within(form).getByLabelText("Word or phrase");
    const respellingInput = within(form).getByLabelText("Phonetic respelling");
    expect(within(form).queryByText("This will replace the global respelling for this book.")).toBe(
      null,
    );
    fireEvent.change(phraseInput, { target: { value: "SIOBHAN" } });
    expect(
      within(form).getByText("This will replace the global respelling for this book."),
    ).toBeVisible();
    fireEvent.change(respellingInput, { target: { value: "Sho-vawn" } });
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    });
    expect(onSaveEntry).toHaveBeenCalledWith(null, { phrase: "SIOBHAN", respelling: "Sho-vawn" });

    fireEvent.click(screen.getByRole("button", { name: /Add pronunciation/ }));
    form = screen.getByRole("form", { name: "Add pronunciation entry" });
    fireEvent.change(within(form).getByLabelText("Word or phrase"), {
      target: { value: "ONEIRIC" },
    });
    fireEvent.change(within(form).getByLabelText("Phonetic respelling"), {
      target: { value: "Oh-nye-rik" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(within(form).getByRole("alert")).toHaveTextContent(
      "“ONEIRIC” already has a respelling here. Edit the existing entry instead.",
    );
    expect(onSaveEntry).toHaveBeenCalledTimes(1);
  });

  it("uses exact per-book delete confirmation copy with and without a global match", async () => {
    const onDeleteEntry = vi.fn().mockResolvedValue(true);
    render(
      <PronunciationLexiconCard
        {...makeProps({
          books: BOOKS,
          bookEntries: [
            makeBookEntry("book-1", "Siobhan", "Sho-vawn"),
            makeBookEntry("book-1", "Bachelard", "Bah-shuh-lar"),
          ],
          onDeleteEntry,
        })}
      />,
    );
    fireEvent.click(screen.getByRole("tab", { name: "Per-book" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Book" }), {
      target: { value: "book-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Delete “Siobhan”" }));
    expect(screen.getByRole("group", { name: "Confirm removal of “Siobhan”" })).toHaveTextContent(
      "Remove “Siobhan” from The Poetics of Space? The global respelling will apply again.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete “Bachelard”" }));
    expect(screen.getByRole("group", { name: "Confirm removal of “Bachelard”" })).toHaveTextContent(
      "Remove “Bachelard” from The Poetics of Space?",
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    });
    expect(onDeleteEntry).toHaveBeenCalledWith(pronunciationEntryId("book-1", "Bachelard"));
  });

  it("renders loading and load-error states in the per-book panel with Try again", () => {
    const onRetryLoad = vi.fn();
    const { rerender } = render(
      <PronunciationLexiconCard
        {...makeProps({ books: BOOKS, loading: true, loadError: false, onRetryLoad })}
      />,
    );
    fireEvent.click(screen.getByRole("tab", { name: "Per-book" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Book" }), {
      target: { value: "book-1" },
    });
    expect(screen.getByRole("status")).toHaveTextContent(PRONUNCIATION_LEXICON_LOADING_COPY);
    rerender(
      <PronunciationLexiconCard
        {...makeProps({ books: BOOKS, loading: false, loadError: true, onRetryLoad })}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(PRONUNCIATION_LEXICON_LOAD_ERROR_COPY);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetryLoad).toHaveBeenCalledTimes(1);
  });
  it("paginates the table with Previous/Next controls, accessible page status, and resets or clamps on scope, book, and entry changes", () => {
    const entries = Array.from({ length: 23 }, (_, index) =>
      makeEntry(`Term ${index}`, `Resp ${index}`),
    );
    const bookEntries = Array.from({ length: 12 }, (_, index) =>
      makeBookEntry("book-1", `Book term ${index}`, `Book resp ${index}`),
    );
    const { rerender } = render(
      <PronunciationLexiconCard {...makeProps({ entries, books: BOOKS, bookEntries })} />,
    );

    expect(PRONUNCIATION_LEXICON_PAGE_SIZE).toBeGreaterThanOrEqual(10);
    expect(PRONUNCIATION_LEXICON_PAGE_SIZE).toBeLessThanOrEqual(20);
    const globalTable = screen.getByRole("table", { name: "Global pronunciation entries" });
    expect(within(globalTable).getAllByRole("row")).toHaveLength(
      PRONUNCIATION_LEXICON_PAGE_SIZE + 1,
    );
    expect(within(globalTable).getByText("Term 0")).toBeVisible();
    expect(within(globalTable).queryByText("Term 10")).not.toBeInTheDocument();

    const pagination = screen.getByRole("navigation", {
      name: "Pronunciation Lexicon pagination",
    });
    const status = within(pagination).getByRole("status");
    expect(status).toHaveTextContent("Page 1 of 3");
    const previous = within(pagination).getByRole("button", { name: "Previous" });
    const next = within(pagination).getByRole("button", { name: "Next" });
    expect(previous).toBeDisabled();
    expect(next).toBeEnabled();

    fireEvent.click(next);
    expect(within(pagination).getByRole("status")).toHaveTextContent("Page 2 of 3");
    expect(screen.getByRole("table", { name: "Global pronunciation entries" })).toHaveTextContent(
      "Term 10",
    );
    expect(screen.queryByText("Term 0")).not.toBeInTheDocument();

    fireEvent.click(next);
    expect(within(pagination).getByRole("status")).toHaveTextContent("Page 3 of 3");
    expect(screen.getByRole("table", { name: "Global pronunciation entries" })).toHaveTextContent(
      "Term 20",
    );
    expect(within(pagination).getByRole("button", { name: "Next" })).toBeDisabled();
    expect(within(pagination).getByRole("button", { name: "Previous" })).toBeEnabled();

    // Clamp to the last valid page when entries shrink.
    rerender(
      <PronunciationLexiconCard
        {...makeProps({ entries: entries.slice(0, 12), books: BOOKS, bookEntries })}
      />,
    );
    expect(within(pagination).getByRole("status")).toHaveTextContent("Page 2 of 2");
    expect(screen.getByRole("table", { name: "Global pronunciation entries" })).toHaveTextContent(
      "Term 10",
    );

    // Switching scope and book resets pagination to page 1.
    fireEvent.click(screen.getByRole("tab", { name: "Per-book" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Book" }), {
      target: { value: "book-1" },
    });
    expect(
      within(
        screen.getByRole("navigation", { name: "Pronunciation Lexicon pagination" }),
      ).getByRole("status"),
    ).toHaveTextContent("Page 1 of 2");
    expect(
      screen.getByRole("table", { name: "The Poetics of Space pronunciation overrides" }),
    ).toHaveTextContent("Book term 0");
    fireEvent.click(
      within(
        screen.getByRole("navigation", { name: "Pronunciation Lexicon pagination" }),
      ).getByRole("button", { name: "Next" }),
    );
    expect(
      within(
        screen.getByRole("navigation", { name: "Pronunciation Lexicon pagination" }),
      ).getByRole("status"),
    ).toHaveTextContent("Page 2 of 2");
    fireEvent.change(screen.getByRole("combobox", { name: "Book" }), {
      target: { value: "book-2" },
    });
    expect(
      within(
        screen.getByRole("navigation", { name: "Pronunciation Lexicon pagination" }),
      ).getByRole("status"),
    ).toHaveTextContent("Page 1 of 2");
    fireEvent.click(screen.getByRole("tab", { name: "Global" }));
    expect(
      within(
        screen.getByRole("navigation", { name: "Pronunciation Lexicon pagination" }),
      ).getByRole("status"),
    ).toHaveTextContent("Page 1 of 2");
  });

  it("locks pagination during delete confirmation and in-flight deletion so inline errors and confirmation state stay visible", async () => {
    const entries = Array.from({ length: 23 }, (_, index) =>
      makeEntry(`Term ${index}`, `Resp ${index}`),
    );
    let releaseDelete: ((value: boolean) => void) | null = null;
    const onDeleteEntry = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          releaseDelete = resolve;
        }),
    );
    const { rerender } = render(
      <PronunciationLexiconCard {...makeProps({ entries, onDeleteEntry })} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("button", { name: "Previous" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Delete “Term 10”" }));
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    fireEvent.click(
      within(screen.getByRole("group", { name: "Confirm removal of “Term 10”" })).getByRole(
        "button",
        { name: "Cancel" },
      ),
    );
    expect(screen.getByRole("button", { name: "Previous" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Delete “Term 10”" }));
    fireEvent.click(
      within(screen.getByRole("group", { name: "Confirm removal of “Term 10”" })).getByRole(
        "button",
        { name: "Remove" },
      ),
    );
    expect(onDeleteEntry).toHaveBeenCalledWith(entries[10]?.id);
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    expect(screen.getByText("Term 10")).toBeVisible();
    expect(screen.getByRole("group", { name: "Confirm removal of “Term 10”" })).toBeVisible();

    await act(async () => {
      releaseDelete?.(false);
      await Promise.resolve();
      await Promise.resolve();
    });
    rerender(
      <PronunciationLexiconCard
        {...makeProps({
          entries,
          onDeleteEntry,
          deleteError: PRONUNCIATION_LEXICON_DELETE_ERROR_COPY,
        })}
      />,
    );
    const stillOpen = screen.getByRole("group", { name: "Confirm removal of “Term 10”" });
    expect(within(stillOpen).getByRole("alert")).toHaveTextContent(
      PRONUNCIATION_LEXICON_DELETE_ERROR_COPY,
    );
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    fireEvent.click(within(stillOpen).getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Previous" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();
  });

  it(
    "disables Add pronunciation and shows the quiet limit at 2,000 paginated entries",
    { timeout: 15_000 },
    () => {
      const entries = Array.from({ length: 2000 }, (_, index) => ({
        id: pronunciationEntryId(null, `Term ${index}`),
        bookId: null,
        phrase: `Term ${index}`,
        respelling: "Resp-a",
        createdAt: "2026-12-10T09:30:00.000Z",
        updatedAt: "2026-12-10T09:30:00.000Z",
      }));
      render(<PronunciationLexiconCard {...makeProps({ entries })} />);
      expect(screen.getByText(PRONUNCIATION_LEXICON_LIMIT_COPY)).toBeVisible();
      const addButton = screen.getByText("Add pronunciation").closest("button");
      expect(addButton).toBeDisabled();
      const table = screen.getByRole("table", { name: "Global pronunciation entries" });
      expect(within(table).getAllByRole("row")).toHaveLength(PRONUNCIATION_LEXICON_PAGE_SIZE + 1);
      expect(within(table).getByText("Term 0")).toBeInTheDocument();
      expect(within(table).queryByText("Term 1999")).not.toBeInTheDocument();
      expect(
        within(
          screen.getByRole("navigation", { name: "Pronunciation Lexicon pagination" }),
        ).getByRole("status"),
      ).toHaveTextContent(`Page 1 of ${2000 / PRONUNCIATION_LEXICON_PAGE_SIZE}`);
    },
  );

  it("ignores stale per-book delete completion after switching Book so new confirmations and busy states stay intact", async () => {
    const bookOne = makeBookEntry("book-1", "Siobhan", "Sho-vawn");
    const bookTwo = makeBookEntry("book-2", "Bachelard", "Bah-shuh-lar");
    let releaseFirstDelete: ((value: boolean) => void) | null = null;
    let releaseSecondDelete: ((value: boolean) => void) | null = null;
    const onDeleteEntry = vi.fn((entryId: string) => {
      if (entryId === bookOne.id) {
        return new Promise<boolean>((resolve) => {
          releaseFirstDelete = resolve;
        });
      }
      return new Promise<boolean>((resolve) => {
        releaseSecondDelete = resolve;
      });
    });
    render(
      <PronunciationLexiconCard
        {...makeProps({
          entries: [],
          books: BOOKS,
          bookEntries: [bookOne, bookTwo],
          onDeleteEntry,
        })}
      />,
    );
    fireEvent.click(screen.getByRole("tab", { name: "Per-book" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Book" }), {
      target: { value: "book-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Delete “Siobhan”" }));
    fireEvent.click(
      within(screen.getByRole("group", { name: "Confirm removal of “Siobhan”" })).getByRole(
        "button",
        { name: "Remove" },
      ),
    );
    expect(onDeleteEntry).toHaveBeenCalledWith(bookOne.id);

    fireEvent.change(screen.getByRole("combobox", { name: "Book" }), {
      target: { value: "book-2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Delete “Bachelard”" }));
    const secondConfirmation = screen.getByRole("group", {
      name: "Confirm removal of “Bachelard”",
    });
    fireEvent.click(within(secondConfirmation).getByRole("button", { name: "Remove" }));
    expect(onDeleteEntry).toHaveBeenCalledWith(bookTwo.id);
    expect(within(secondConfirmation).getByRole("button", { name: "Removing…" })).toBeDisabled();

    await act(async () => {
      releaseFirstDelete?.(true);
      await Promise.resolve();
      await Promise.resolve();
    });

    const stillOpen = screen.getByRole("group", { name: "Confirm removal of “Bachelard”" });
    const stillRemoving = within(stillOpen).getByRole("button", { name: "Removing…" });
    expect(stillRemoving).toBeDisabled();
    expect(stillRemoving).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: /Add pronunciation/ })).not.toHaveFocus();

    await act(async () => {
      releaseSecondDelete?.(true);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.queryByRole("group", { name: /Confirm removal/ })).not.toBeInTheDocument();
  });

  it("prevents opening a second delete confirmation in the same book while a delete is in flight", async () => {
    let releaseDelete: ((value: boolean) => void) | null = null;
    const onDeleteEntry = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          releaseDelete = resolve;
        }),
    );
    render(<PronunciationLexiconCard {...makeProps({ onDeleteEntry })} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete “Siobhan”" }));
    fireEvent.click(
      within(screen.getByRole("group", { name: "Confirm removal of “Siobhan”" })).getByRole(
        "button",
        { name: "Remove" },
      ),
    );
    expect(onDeleteEntry).toHaveBeenCalledWith(SAVED[0]?.id);
    const otherDelete = screen.getByRole("button", { name: "Delete “oneiric”" });
    expect(otherDelete).toBeDisabled();
    expect(screen.getByRole("button", { name: "Delete “Siobhan”" })).toBeDisabled();
    fireEvent.click(otherDelete);
    expect(
      screen.queryByRole("group", { name: "Confirm removal of “oneiric”" }),
    ).not.toBeInTheDocument();
    expect(onDeleteEntry).toHaveBeenCalledTimes(1);

    await act(async () => {
      releaseDelete?.(true);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.queryByRole("group", { name: /Confirm removal/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete “oneiric”" })).toBeEnabled();
  });

  it("keeps Add and Edit mutually exclusive with an in-flight delete and restores Add focus after success", async () => {
    let releaseDelete: ((value: boolean) => void) | null = null;
    const onDeleteEntry = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          releaseDelete = resolve;
        }),
    );
    const onPreviewEntry = vi.fn();
    render(
      <PronunciationLexiconCard
        {...makeProps({
          onDeleteEntry,
          onPreviewEntry,
          saveError: null,
        })}
      />,
    );

    // Delete is unavailable while an Add/Edit form is open.
    fireEvent.click(screen.getByRole("button", { name: /Add pronunciation/ }));
    expect(screen.getByRole("form", { name: "Add pronunciation entry" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Delete “Siobhan”" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Delete “Siobhan”" }));
    expect(screen.queryByRole("group", { name: /Confirm removal/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    fireEvent.click(screen.getByRole("button", { name: "Delete “Siobhan”" }));
    fireEvent.click(
      within(screen.getByRole("group", { name: "Confirm removal of “Siobhan”" })).getByRole(
        "button",
        { name: "Remove" },
      ),
    );
    expect(onDeleteEntry).toHaveBeenCalledWith(SAVED[0]?.id);
    const addButton = screen.getByRole("button", { name: /Add pronunciation/ });
    expect(addButton).toBeDisabled();
    expect(screen.getByRole("button", { name: "Edit “oneiric”" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Preview “oneiric”" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Delete “oneiric”" })).toBeDisabled();

    fireEvent.click(addButton);
    fireEvent.click(screen.getByRole("button", { name: "Edit “oneiric”" }));
    fireEvent.click(screen.getByRole("button", { name: "Preview “oneiric”" }));
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    expect(onPreviewEntry).not.toHaveBeenCalled();

    await act(async () => {
      releaseDelete?.(true);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.queryByRole("group", { name: /Confirm removal/ })).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Add pronunciation/ })).toHaveFocus(),
    );
  });

  it("preserves delete confirmation and failure alert when Add/Edit are attempted during an in-flight delete", async () => {
    let releaseDelete: ((value: boolean) => void) | null = null;
    const onDeleteEntry = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          releaseDelete = resolve;
        }),
    );
    const { rerender } = render(<PronunciationLexiconCard {...makeProps({ onDeleteEntry })} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete “Siobhan”" }));
    const confirmation = screen.getByRole("group", { name: "Confirm removal of “Siobhan”" });
    fireEvent.click(within(confirmation).getByRole("button", { name: "Remove" }));
    expect(screen.getByRole("button", { name: /Add pronunciation/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Edit “oneiric”" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /Add pronunciation/ }));
    fireEvent.click(screen.getByRole("button", { name: "Edit “oneiric”" }));
    expect(screen.queryByRole("form")).not.toBeInTheDocument();

    await act(async () => {
      releaseDelete?.(false);
      await Promise.resolve();
      await Promise.resolve();
    });
    rerender(
      <PronunciationLexiconCard
        {...makeProps({
          onDeleteEntry,
          deleteError: PRONUNCIATION_LEXICON_DELETE_ERROR_COPY,
        })}
      />,
    );
    const stillOpen = screen.getByRole("group", { name: "Confirm removal of “Siobhan”" });
    expect(within(stillOpen).getByRole("alert")).toHaveTextContent(
      PRONUNCIATION_LEXICON_DELETE_ERROR_COPY,
    );
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("renders exactly one fallback delete error alert when the confirming row disappears during deletion", async () => {
    let releaseDelete: ((value: boolean) => void) | null = null;
    const onDeleteEntry = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          releaseDelete = resolve;
        }),
    );
    const { rerender } = render(<PronunciationLexiconCard {...makeProps({ onDeleteEntry })} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete “Siobhan”" }));
    fireEvent.click(
      within(screen.getByRole("group", { name: "Confirm removal of “Siobhan”" })).getByRole(
        "button",
        { name: "Remove" },
      ),
    );
    expect(onDeleteEntry).toHaveBeenCalledWith(SAVED[0]?.id);

    rerender(
      <PronunciationLexiconCard
        {...makeProps({
          entries: [SAVED[1] as PronunciationEntry],
          onDeleteEntry,
          deleteError: PRONUNCIATION_LEXICON_DELETE_ERROR_COPY,
        })}
      />,
    );
    expect(screen.queryByRole("group", { name: /Confirm removal/ })).not.toBeInTheDocument();
    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toHaveTextContent(PRONUNCIATION_LEXICON_DELETE_ERROR_COPY);

    await act(async () => {
      releaseDelete?.(false);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.queryByRole("group", { name: /Confirm removal/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent(PRONUNCIATION_LEXICON_DELETE_ERROR_COPY);
  });

  it("renders the fallback delete error when book scope hides the confirmation fieldset but stale book entries remain", async () => {
    let releaseDelete: ((value: boolean) => void) | null = null;
    const onDeleteEntry = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          releaseDelete = resolve;
        }),
    );
    const bookEntry = makeBookEntry("book-1", "Siobhan", "Sho-vawn");
    const { rerender } = render(
      <PronunciationLexiconCard
        {...makeProps({
          scope: "book",
          selectedBookId: "book-1",
          books: BOOKS,
          bookEntries: [bookEntry],
          onDeleteEntry,
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete “Siobhan”" }));
    fireEvent.click(
      within(screen.getByRole("group", { name: "Confirm removal of “Siobhan”" })).getByRole(
        "button",
        { name: "Remove" },
      ),
    );
    expect(onDeleteEntry).toHaveBeenCalledWith(bookEntry.id);

    // Library refresh fails or removes the selected book while stale bookEntries/confirmingId remain.
    rerender(
      <PronunciationLexiconCard
        {...makeProps({
          scope: "book",
          selectedBookId: "book-1",
          books: [],
          bookEntries: [bookEntry],
          onDeleteEntry,
          deleteError: PRONUNCIATION_LEXICON_DELETE_ERROR_COPY,
        })}
      />,
    );
    expect(screen.queryByRole("group", { name: /Confirm removal/ })).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(PRONUNCIATION_LEXICON_DELETE_ERROR_COPY);
    expect(screen.getAllByRole("alert")).toHaveLength(1);

    // Active book missing while books remain is also covered by the same shared condition.
    rerender(
      <PronunciationLexiconCard
        {...makeProps({
          scope: "book",
          selectedBookId: "book-1",
          books: [BOOKS[1] as (typeof BOOKS)[number]],
          bookEntries: [bookEntry],
          onDeleteEntry,
          deleteError: PRONUNCIATION_LEXICON_DELETE_ERROR_COPY,
        })}
      />,
    );
    expect(screen.queryByRole("group", { name: /Confirm removal/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole("alert")).toHaveLength(1);

    await act(async () => {
      releaseDelete?.(false);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });
});
