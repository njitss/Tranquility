// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LibraryView } from "../src/renderer/src/views/LibraryView.js";
import { createFakeRepository } from "./helpers/library-view-fixtures.js";

describe("LibraryView — import feedback", () => {
  it("triggers Import EPUB stub via + button and shows non-blocking dismissible feedback", async () => {
    const { repository, spies } = createFakeRepository();
    const onOpenBook = vi.fn();

    render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );

    const importBtn = await screen.findByRole("button", { name: /Import EPUB/i });
    fireEvent.click(importBtn);

    expect(spies.importEpubs).toHaveBeenCalledTimes(1);

    const statusBanner = await screen.findByRole("status");
    expect(statusBanner).toHaveTextContent(/Sprint 2/i);

    // Library remains usable and non-blocked while feedback is visible
    expect(screen.getByRole("article", { name: "Harbor Sketches" })).toBeInTheDocument();

    fireEvent.click(within(statusBanner).getByRole("button", { name: /Dismiss/i }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("renders tranquility-blob://covers/... when coverSha256 is set and handles import error/duplicate/cancelled", async () => {
    const { repository, spies } = createFakeRepository();
    const baseBooks = await repository.listBooks();
    const first = baseBooks[0];
    if (!first) {
      throw new Error("Expected at least one book");
    }
    const withCover = {
      ...first,
      coverSha256: "a".repeat(64),
      coverExt: "png",
    };
    spies.listBooks.mockResolvedValue([withCover, ...baseBooks.slice(1)]);
    const onOpenBook = vi.fn();

    render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );

    const card = await screen.findByRole("article", { name: withCover.title });
    const img = within(card).getByRole("img", { name: new RegExp(withCover.title, "i") });
    expect(img).toHaveAttribute("src", `tranquility-blob://covers/${"a".repeat(64)}.png`);

    const hero = screen.getByRole("region", { name: /Continue Reading/i });
    const heroImg = within(hero).getByRole("img", { name: new RegExp(withCover.title, "i") });
    expect(heroImg).toHaveAttribute("src", `tranquility-blob://covers/${"a".repeat(64)}.png`);

    // Error -> alert banner
    spies.importEpubs.mockResolvedValueOnce({
      status: "completed",
      results: [
        {
          status: "error",
          filePath: "/tmp/corrupt.epub",
          message: "Corrupt EPUB archive",
        },
      ],
      message: "Processed 1 file.",
    });
    fireEvent.click(screen.getByRole("button", { name: /Import EPUB/i }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Corrupt EPUB archive");

    // Duplicate -> opens existing book
    spies.importEpubs.mockResolvedValueOnce({
      status: "completed",
      results: [
        {
          status: "duplicate",
          book: withCover,
          message: `"${withCover.title}" is already in your Library.`,
        },
      ],
      message: "Processed 1 file.",
    });
    fireEvent.click(screen.getByRole("button", { name: /Import EPUB/i }));
    await vi.waitFor(() => {
      expect(onOpenBook).toHaveBeenCalledWith(withCover.id);
    });

    // Cancelled -> no alert/status banner
    spies.importEpubs.mockResolvedValueOnce({
      status: "cancelled",
      message: "EPUB import cancelled.",
    });
    fireEvent.click(screen.getByRole("button", { name: /Import EPUB/i }));
    await vi.waitFor(() => {
      expect(spies.importEpubs).toHaveBeenCalledTimes(3);
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows an aggregate non-blocking notice, refreshes once, and keeps the Library usable for a mixed batch import", async () => {
    const { repository, spies } = createFakeRepository();
    const baseBooks = await repository.listBooks();
    const first = baseBooks[0];
    const duplicateBook = baseBooks[1];
    if (!first || !duplicateBook) {
      throw new Error("Expected at least two seeded books");
    }
    const importedOne = { ...first, id: "book-batch-imported-1", title: "Batch Imported One" };
    const importedTwo = { ...first, id: "book-batch-imported-2", title: "Batch Imported Two" };
    const restoredBook = { ...first, id: "book-batch-restored", title: "Batch Restored" };
    const onOpenBook = vi.fn();

    render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );
    await screen.findByRole("article", { name: first.title });

    spies.listBooks.mockClear();
    spies.listBooks.mockResolvedValueOnce([...baseBooks, importedOne, importedTwo, restoredBook]);
    spies.importEpubs.mockResolvedValueOnce({
      status: "completed",
      results: [
        {
          status: "imported",
          book: importedOne,
          filePath: "/tmp/one.epub",
          message: 'Imported "Batch Imported One".',
        },
        {
          status: "imported",
          book: importedTwo,
          filePath: "/tmp/two.epub",
          message: 'Imported "Batch Imported Two".',
        },
        {
          status: "restored",
          book: restoredBook,
          filePath: "/tmp/restored.epub",
          message: 'Restored "Batch Restored" to your Library.',
        },
        {
          status: "duplicate",
          book: duplicateBook,
          filePath: "/tmp/duplicate.epub",
          message: `"${duplicateBook.title}" is already in your Library.`,
        },
        {
          status: "error",
          filePath: "/tmp/corrupt.epub",
          message: "Corrupt EPUB archive",
        },
      ],
      message: "Processed 5 files.",
    });

    fireEvent.click(screen.getByRole("button", { name: /Import EPUB/i }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Error");
    expect(alert).toHaveTextContent(
      "Imported 2 books, restored 1 book, 1 duplicate skipped, 1 file failed: Corrupt EPUB archive.",
    );
    expect(await screen.findByRole("article", { name: "Batch Imported One" })).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Batch Imported Two" })).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Batch Restored" })).toBeInTheDocument();
    expect(screen.getByRole("article", { name: first.title })).toBeInTheDocument();
    expect(onOpenBook).not.toHaveBeenCalled();
    expect(spies.listBooks).toHaveBeenCalledTimes(1);
  });

  it("shows a success summary for a batch without errors and refreshes once", async () => {
    const { repository, spies } = createFakeRepository();
    const baseBooks = await repository.listBooks();
    const first = baseBooks[0];
    if (!first) {
      throw new Error("Expected a seeded book");
    }
    const importedBook = { ...first, id: "book-batch-only-imported", title: "Only Imported" };
    const restoredBook = { ...first, id: "book-batch-only-restored", title: "Only Restored" };

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);
    await screen.findByRole("article", { name: first.title });

    spies.listBooks.mockClear();
    spies.listBooks.mockResolvedValueOnce([...baseBooks, importedBook, restoredBook]);
    spies.importEpubs.mockResolvedValueOnce({
      status: "completed",
      results: [
        {
          status: "imported",
          book: importedBook,
          filePath: "/tmp/imported.epub",
          message: 'Imported "Only Imported".',
        },
        {
          status: "restored",
          book: restoredBook,
          filePath: "/tmp/restored.epub",
          message: 'Restored "Only Restored" to your Library.',
        },
      ],
      message: "Processed 2 files.",
    });

    fireEvent.click(screen.getByRole("button", { name: /Import EPUB/i }));

    const statusBanner = await screen.findByRole("status");
    expect(statusBanner).toHaveTextContent("Imported");
    expect(statusBanner).toHaveTextContent("Imported 1 book, restored 1 book.");
    expect(await screen.findByRole("article", { name: "Only Imported" })).toBeInTheDocument();
    expect(spies.listBooks).toHaveBeenCalledTimes(1);
  });

  it("capitalizes a batch summary that starts with restored outcomes", async () => {
    const { repository, spies } = createFakeRepository();
    const baseBooks = await repository.listBooks();
    const first = baseBooks[0];
    if (!first) {
      throw new Error("Expected a seeded book");
    }
    const restoredOne = { ...first, id: "book-restored-one", title: "Restored One" };
    const restoredTwo = { ...first, id: "book-restored-two", title: "Restored Two" };

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);
    await screen.findByRole("article", { name: first.title });

    spies.listBooks.mockClear();
    spies.listBooks.mockResolvedValueOnce([...baseBooks, restoredOne, restoredTwo]);
    spies.importEpubs.mockResolvedValueOnce({
      status: "completed",
      results: [
        {
          status: "restored",
          book: restoredOne,
          filePath: "/tmp/restored-one.epub",
          message: 'Restored "Restored One" to your Library.',
        },
        {
          status: "restored",
          book: restoredTwo,
          filePath: "/tmp/restored-two.epub",
          message: 'Restored "Restored Two" to your Library.',
        },
      ],
      message: "Processed 2 files.",
    });

    fireEvent.click(screen.getByRole("button", { name: /Import EPUB/i }));

    const statusBanner = await screen.findByRole("status");
    expect(statusBanner).toHaveTextContent("Restored");
    expect(statusBanner).toHaveTextContent("Restored 2 books.");
    expect(spies.listBooks).toHaveBeenCalledTimes(1);
  });

  it("preserves single-EPUB imported and restored feedback and refresh behavior", async () => {
    const { repository, spies } = createFakeRepository();
    const baseBooks = await repository.listBooks();
    const first = baseBooks[0];
    if (!first) {
      throw new Error("Expected a seeded book");
    }
    const importedBook = { ...first, id: "book-single-imported", title: "Single Imported" };
    const restoredBook = { ...first, id: "book-single-restored", title: "Single Restored" };
    const onOpenBook = vi.fn();

    render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );
    await screen.findByRole("article", { name: first.title });
    spies.listBooks.mockClear();

    spies.importEpubs.mockResolvedValueOnce({
      status: "completed",
      results: [
        {
          status: "imported",
          book: importedBook,
          filePath: "/tmp/single.epub",
          message: 'Imported "Single Imported".',
        },
      ],
      message: "Processed 1 file.",
    });
    fireEvent.click(screen.getByRole("button", { name: /Import EPUB/i }));

    const importedBanner = await screen.findByRole("status");
    expect(importedBanner).toHaveTextContent("Imported");
    expect(importedBanner).toHaveTextContent('Imported "Single Imported".');
    await vi.waitFor(() => {
      expect(spies.listBooks).toHaveBeenCalledTimes(1);
    });
    expect(onOpenBook).not.toHaveBeenCalled();

    spies.importEpubs.mockResolvedValueOnce({
      status: "completed",
      results: [
        {
          status: "restored",
          book: restoredBook,
          filePath: "/tmp/restored.epub",
          message: 'Restored "Single Restored" to your Library.',
        },
      ],
      message: "Processed 1 file.",
    });
    fireEvent.click(screen.getByRole("button", { name: /Import EPUB/i }));

    await vi.waitFor(() => {
      const restoredBanner = screen.getByRole("status");
      expect(restoredBanner).toHaveTextContent("Restored");
      expect(restoredBanner).toHaveTextContent('Restored "Single Restored" to your Library.');
    });
    expect(spies.listBooks).toHaveBeenCalledTimes(2);
    expect(onOpenBook).not.toHaveBeenCalled();
  });
});
