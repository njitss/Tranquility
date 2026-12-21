// @vitest-environment jsdom
import { createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import { MAX_BOOK_COVER_BYTES } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { LibraryView } from "../src/renderer/src/views/LibraryView.js";
import { createFakeRepository } from "./helpers/library-view-fixtures.js";

describe("LibraryView — book options", () => {
  it("edits Book details from the book options menu, falls back to defaults for blank fields, and refreshes the Library", async () => {
    const { repository, spies } = createFakeRepository();
    const onLibraryMutated = vi.fn();

    render(
      <LibraryView
        repository={repository}
        activeCollectionId={null}
        onOpenBook={vi.fn()}
        onLibraryMutated={onLibraryMutated}
      />,
    );

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    fireEvent.click(within(card).getByRole("button", { name: "Book options" }));
    const menu = await screen.findByRole("dialog", { name: "Book options" });
    fireEvent.click(within(menu).getByRole("button", { name: /Edit Book Details/i }));

    const dialog = await screen.findByRole("dialog", { name: "Edit Book Details" });
    expect(within(dialog).getByLabelText("Title")).toHaveValue("Lanterns at Dusk");
    expect(within(dialog).getByLabelText("Author")).toHaveValue("Clara Vance");
    expect(within(dialog).getByLabelText("Category")).toHaveValue("Essays");

    fireEvent.change(within(dialog).getByLabelText("Title"), {
      target: { value: "  Lanterns at Dawn  " },
    });
    fireEvent.change(within(dialog).getByLabelText("Author"), {
      target: { value: "Clara V." },
    });
    fireEvent.change(within(dialog).getByLabelText("Category"), {
      target: { value: "  Memoir  " },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /Save Changes/i }));

    await vi.waitFor(() => {
      expect(spies.updateBook).toHaveBeenCalledWith("book-sample-1", {
        title: "Lanterns at Dawn",
        author: "Clara V.",
        category: "Memoir",
      });
    });
    await vi.waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Edit Book Details" })).not.toBeInTheDocument();
    });
    expect(await screen.findByRole("article", { name: "Lanterns at Dawn" })).toBeInTheDocument();
    expect(onLibraryMutated).toHaveBeenCalled();
    expect((await repository.getBook("book-sample-1"))?.title).toBe("Lanterns at Dawn");

    // Blank fields save to the existing defaults.
    const updatedCard = await screen.findByRole("article", { name: "Lanterns at Dawn" });
    fireEvent.click(within(updatedCard).getByRole("button", { name: "Book options" }));
    const updatedMenu = await screen.findByRole("dialog", { name: "Book options" });
    fireEvent.click(within(updatedMenu).getByRole("button", { name: /Edit Book Details/i }));
    const blankDialog = await screen.findByRole("dialog", { name: "Edit Book Details" });
    fireEvent.change(within(blankDialog).getByLabelText("Title"), { target: { value: "   " } });
    fireEvent.change(within(blankDialog).getByLabelText("Author"), { target: { value: "" } });
    fireEvent.change(within(blankDialog).getByLabelText("Category"), { target: { value: "" } });
    fireEvent.click(within(blankDialog).getByRole("button", { name: /Save Changes/i }));

    await vi.waitFor(() => {
      expect(spies.updateBook).toHaveBeenLastCalledWith("book-sample-1", {
        title: "Untitled Book",
        author: "Unknown Author",
        category: "General",
      });
    });
    expect(await screen.findByRole("article", { name: "Untitled Book" })).toBeInTheDocument();
  });

  it("replaces and removes Book covers from the edit dialog and keeps the dialog open on save failure", async () => {
    const { repository, spies } = createFakeRepository();

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    fireEvent.click(within(card).getByRole("button", { name: "Book options" }));
    const menu = await screen.findByRole("dialog", { name: "Book options" });
    fireEvent.click(within(menu).getByRole("button", { name: /Edit Book Details/i }));
    const dialog = await screen.findByRole("dialog", { name: "Edit Book Details" });

    const file = new File([new Uint8Array([1, 2, 3])], "cover.png", { type: "image/png" });
    fireEvent.change(within(dialog).getByLabelText("Choose cover image"), {
      target: { files: [file] },
    });
    const preview = await within(dialog).findByTestId("book-details-cover-preview");
    expect(preview).toHaveAttribute("src", "data:image/png;base64,AQID");

    fireEvent.click(within(dialog).getByRole("button", { name: /Save Changes/i }));
    await vi.waitFor(() => {
      expect(spies.updateBook).toHaveBeenCalledWith(
        "book-sample-1",
        expect.objectContaining({
          cover: { bytesBase64: "AQID", ext: "png" },
        }),
      );
    });
    await vi.waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Edit Book Details" })).not.toBeInTheDocument();
    });

    const saved = await repository.getBook("book-sample-1");
    expect(saved?.coverSha256).toMatch(/^[a-f0-9]{64}$/);
    const updatedCard = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    expect(updatedCard.querySelector("button")?.style.backgroundColor).toBe(
      "var(--tq-palette-greens-forest-green)",
    );

    // Reopen and remove the saved cover.
    fireEvent.click(within(updatedCard).getByRole("button", { name: "Book options" }));
    const removeMenu = await screen.findByRole("dialog", { name: "Book options" });
    fireEvent.click(within(removeMenu).getByRole("button", { name: /Edit Book Details/i }));
    const removeDialog = await screen.findByRole("dialog", { name: "Edit Book Details" });
    fireEvent.click(within(removeDialog).getByRole("button", { name: /Remove cover/i }));
    fireEvent.click(within(removeDialog).getByRole("button", { name: /Save Changes/i }));
    await vi.waitFor(() => {
      expect(spies.updateBook).toHaveBeenLastCalledWith("book-sample-1", {
        title: "Lanterns at Dusk",
        author: "Clara Vance",
        category: "Essays",
        cover: null,
      });
    });
    await vi.waitFor(async () => {
      expect((await repository.getBook("book-sample-1"))?.coverSha256).toBeNull();
    });

    // Save failure keeps the dialog and user edits visible with inline error feedback.
    spies.updateBook.mockRejectedValueOnce(new Error("Disk write failed"));
    const failureCard = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    fireEvent.click(within(failureCard).getByRole("button", { name: "Book options" }));
    const failureMenu = await screen.findByRole("dialog", { name: "Book options" });
    fireEvent.click(within(failureMenu).getByRole("button", { name: /Edit Book Details/i }));
    const failureDialog = await screen.findByRole("dialog", { name: "Edit Book Details" });
    fireEvent.change(within(failureDialog).getByLabelText("Title"), {
      target: { value: "Keep My Edit" },
    });
    const failedCover = new File([new Uint8Array([4, 5, 6])], "retry.png", {
      type: "image/png",
    });
    fireEvent.change(within(failureDialog).getByLabelText("Choose cover image"), {
      target: { files: [failedCover] },
    });
    const failurePreview = await within(failureDialog).findByTestId("book-details-cover-preview");
    expect(failurePreview).toHaveAttribute("src", "data:image/png;base64,BAUG");
    fireEvent.click(within(failureDialog).getByRole("button", { name: /Save Changes/i }));
    expect(await within(failureDialog).findByRole("alert")).toHaveTextContent(
      /Unable to update Book details/i,
    );
    expect(within(failureDialog).getByLabelText("Title")).toHaveValue("Keep My Edit");
    expect(within(failureDialog).getByTestId("book-details-cover-preview")).toHaveAttribute(
      "src",
      "data:image/png;base64,BAUG",
    );
    expect(screen.getByRole("dialog", { name: "Edit Book Details" })).toBeInTheDocument();
  });

  it("cancels pending cover edits and rejects unsupported or oversized cover files", async () => {
    const { repository } = createFakeRepository();
    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    fireEvent.click(within(card).getByRole("button", { name: "Book options" }));
    const menu = await screen.findByRole("dialog", { name: "Book options" });
    fireEvent.click(within(menu).getByRole("button", { name: /Edit Book Details/i }));
    const dialog = await screen.findByRole("dialog", { name: "Edit Book Details" });

    const validFile = new File([new Uint8Array([7, 8, 9])], "cover.png", { type: "image/png" });
    fireEvent.change(within(dialog).getByLabelText("Choose cover image"), {
      target: { files: [validFile] },
    });
    expect(await within(dialog).findByTestId("book-details-cover-preview")).toHaveAttribute(
      "src",
      "data:image/png;base64,BwgJ",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: /^Cancel$/i }));
    await vi.waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Edit Book Details" })).not.toBeInTheDocument();
    });
    expect((await repository.getBook("book-sample-1"))?.coverSha256).toBeNull();

    // Reopening mounts a fresh draft without the discarded cover.
    fireEvent.click(within(card).getByRole("button", { name: "Book options" }));
    const reopenMenu = await screen.findByRole("dialog", { name: "Book options" });
    fireEvent.click(within(reopenMenu).getByRole("button", { name: /Edit Book Details/i }));
    const reopenedDialog = await screen.findByRole("dialog", { name: "Edit Book Details" });
    expect(
      within(reopenedDialog).queryByTestId("book-details-cover-preview"),
    ).not.toBeInTheDocument();

    const unsupported = new File([new Uint8Array([1])], "cover.bmp", { type: "image/bmp" });
    fireEvent.change(within(reopenedDialog).getByLabelText("Choose cover image"), {
      target: { files: [unsupported] },
    });
    expect(await within(reopenedDialog).findByRole("alert")).toHaveTextContent(
      /Choose a JPEG, PNG, WebP, GIF, SVG, or AVIF image/i,
    );
    expect(
      within(reopenedDialog).queryByTestId("book-details-cover-preview"),
    ).not.toBeInTheDocument();

    const oversized = new File([new Uint8Array([1])], "huge.png", { type: "image/png" });
    Object.defineProperty(oversized, "size", {
      configurable: true,
      value: MAX_BOOK_COVER_BYTES + 1,
    });
    fireEvent.change(within(reopenedDialog).getByLabelText("Choose cover image"), {
      target: { files: [oversized] },
    });
    expect(await within(reopenedDialog).findByRole("alert")).toHaveTextContent(
      /Cover image must be 20 MB or smaller/i,
    );
    expect(
      within(reopenedDialog).queryByTestId("book-details-cover-preview"),
    ).not.toBeInTheDocument();
  });

  it("serializes a large-ish JPEG cover draft in Book Details and preserves metadata edits", async () => {
    const { repository, spies } = createFakeRepository();
    const book = await repository.getBook("book-sample-1");
    if (!book) {
      throw new Error("Expected fixture book-sample-1");
    }
    spies.updateBook.mockResolvedValueOnce({
      ...book,
      title: "Large Cover Title",
      coverSha256: "b".repeat(64),
      coverExt: "jpg",
    });
    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    fireEvent.click(within(card).getByRole("button", { name: "Book options" }));
    const menu = await screen.findByRole("dialog", { name: "Book options" });
    fireEvent.click(within(menu).getByRole("button", { name: /Edit Book Details/i }));
    const dialog = await screen.findByRole("dialog", { name: "Edit Book Details" });

    const bytes = new Uint8Array(3_500_000);
    bytes.set([0xff, 0xd8, 0xff, 0xe0]);
    for (let index = 4; index < bytes.length; index += 1) {
      bytes[index] = (index * 17 + 3) & 0xff;
    }
    const bytesBase64 = Buffer.from(bytes).toString("base64");
    const largeJpeg = new File([bytes], "holy-bible.jpg", { type: "image/jpeg" });
    fireEvent.change(within(dialog).getByLabelText("Choose cover image"), {
      target: { files: [largeJpeg] },
    });
    expect(await within(dialog).findByTestId("book-details-cover-preview")).toHaveAttribute(
      "src",
      `data:image/jpeg;base64,${bytesBase64}`,
    );
    fireEvent.change(within(dialog).getByLabelText("Title"), {
      target: { value: "Large Cover Title" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /Save Changes/i }));
    await vi.waitFor(() => {
      expect(spies.updateBook).toHaveBeenCalledWith("book-sample-1", {
        title: "Large Cover Title",
        author: "Clara Vance",
        category: "Essays",
        cover: { bytesBase64, ext: "jpg" },
      });
    });
    await vi.waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Edit Book Details" })).not.toBeInTheDocument();
    });
  });

  it("deletes immediately from BookOptionsMenu with Delete Book wording, undo, and non-blocking errors", async () => {
    const { repository, spies } = createFakeRepository();
    const onOpenBook = vi.fn();

    render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );

    const card = await screen.findByRole("article", { name: "Harbor Sketches" });
    fireEvent.click(within(card).getByRole("button", { name: "Book options" }));
    const menu = await screen.findByRole("dialog", { name: "Book options" });
    expect(within(menu).queryByRole("button", { name: /Remove Book/i })).not.toBeInTheDocument();
    const deleteMenuButton = within(menu).getByRole("button", { name: "Delete Book" });
    fireEvent.click(deleteMenuButton);

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await vi.waitFor(() => {
      expect(spies.removeBooks).toHaveBeenCalledWith(["book-sample-2"]);
    });
    expect(spies.removeBook).not.toHaveBeenCalled();
    await vi.waitFor(() => {
      expect(screen.queryByRole("article", { name: "Harbor Sketches" })).not.toBeInTheDocument();
    });
    const undoBanner = await screen.findByRole("status");
    expect(undoBanner).toHaveTextContent("Deleted 1 book.");
    fireEvent.click(within(undoBanner).getByRole("button", { name: "Undo" }));
    expect(await screen.findByRole("article", { name: "Harbor Sketches" })).toBeInTheDocument();
    await vi.waitFor(() => {
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    // Failed batch delete -> closes menu and shows non-blocking error banner
    spies.removeBooks.mockRejectedValueOnce(new Error("Disk write failed"));
    const secondCard = screen.getByRole("article", { name: "Paper and Ink" });
    fireEvent.click(within(secondCard).getByRole("button", { name: "Book options" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete Book" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Unable to delete book/i);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Paper and Ink" })).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("opens Book options at the pointer on right-click, clears prior selection for an unselected book, and targets just that book", async () => {
    const { repository } = createFakeRepository();
    const onOpenBook = vi.fn();

    render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );

    const lanternsCard = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const paperCard = screen.getByRole("article", { name: "Paper and Ink" });
    const harborCard = screen.getByRole("article", { name: "Harbor Sketches" });
    fireEvent.click(within(lanternsCard).getByRole("button", { name: /Lanterns at Dusk by / }), {
      metaKey: true,
    });
    fireEvent.click(within(paperCard).getByRole("button", { name: /Paper and Ink by / }), {
      metaKey: true,
    });
    expect(screen.getByRole("toolbar", { name: "Book selection actions" })).toHaveTextContent(
      "2 selected",
    );

    const contextEvent = createEvent.contextMenu(harborCard, { clientX: 140, clientY: 90 });
    fireEvent(harborCard, contextEvent);
    expect(contextEvent.defaultPrevented).toBe(true);

    const menu = await screen.findByRole("dialog", { name: "Book options" });
    expect(menu).toHaveStyle({ left: "140px", top: "90px" });
    expect(
      screen.queryByRole("toolbar", { name: "Book selection actions" }),
    ).not.toBeInTheDocument();
    expect(within(menu).getByRole("button", { name: "Open in Reading Room" })).not.toBeDisabled();
    expect(within(menu).getByRole("button", { name: "Edit Book Details" })).not.toBeDisabled();
    expect(within(menu).getByRole("button", { name: "Delete Book" })).toBeInTheDocument();
    expect(within(menu).queryByRole("button", { name: "Delete Books" })).not.toBeInTheDocument();

    fireEvent.click(within(menu).getByRole("button", { name: "Open in Reading Room" }));
    expect(onOpenBook).toHaveBeenCalledWith("book-sample-2");
    expect(screen.queryByRole("dialog", { name: "Book options" })).not.toBeInTheDocument();
  });

  it("opens Edit Book Details from the right-click menu for a single book", async () => {
    const { repository } = createFakeRepository();
    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Harbor Sketches" });
    fireEvent.contextMenu(card, { clientX: 40, clientY: 50 });
    const menu = await screen.findByRole("dialog", { name: "Book options" });
    fireEvent.click(within(menu).getByRole("button", { name: "Edit Book Details" }));

    const dialog = await screen.findByRole("dialog", { name: "Edit Book Details" });
    expect(within(dialog).getByLabelText("Title")).toHaveValue("Harbor Sketches");
    expect(screen.queryByRole("dialog", { name: "Book options" })).not.toBeInTheDocument();
  });

  it("right-clicks a selected multi-selection, disables single-book actions, and deletes all selected books immediately with undo", async () => {
    const { repository, spies } = createFakeRepository();
    const onOpenBook = vi.fn();

    render(
      <LibraryView repository={repository} activeCollectionId={null} onOpenBook={onOpenBook} />,
    );

    const lanternsCard = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const paperCard = screen.getByRole("article", { name: "Paper and Ink" });
    fireEvent.click(within(lanternsCard).getByRole("button", { name: /Lanterns at Dusk by / }), {
      metaKey: true,
    });
    fireEvent.click(within(paperCard).getByRole("button", { name: /Paper and Ink by / }), {
      metaKey: true,
    });

    const contextEvent = createEvent.contextMenu(lanternsCard, { clientX: 52, clientY: 64 });
    fireEvent(lanternsCard, contextEvent);
    expect(contextEvent.defaultPrevented).toBe(true);
    const menu = await screen.findByRole("dialog", { name: "Book options" });
    expect(menu).toHaveStyle({ left: "52px", top: "64px" });
    expect(screen.getByRole("toolbar", { name: "Book selection actions" })).toHaveTextContent(
      "2 selected",
    );

    const openButton = within(menu).getByRole("button", { name: "Open in Reading Room" });
    const editButton = within(menu).getByRole("button", { name: "Edit Book Details" });
    expect(openButton).toBeDisabled();
    expect(editButton).toBeDisabled();
    fireEvent.click(openButton);
    fireEvent.click(editButton);
    expect(onOpenBook).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "Edit Book Details" })).not.toBeInTheDocument();
    expect(within(menu).queryByRole("button", { name: "Delete Book" })).not.toBeInTheDocument();
    const deleteBooksButton = within(menu).getByRole("button", { name: "Delete Books" });
    expect(deleteBooksButton).not.toBeDisabled();
    fireEvent.click(deleteBooksButton);

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await vi.waitFor(() => {
      expect(spies.removeBooks).toHaveBeenCalledWith(["book-sample-1", "book-sample-4"]);
    });
    await vi.waitFor(() => {
      expect(screen.queryByRole("article", { name: "Lanterns at Dusk" })).not.toBeInTheDocument();
      expect(screen.queryByRole("article", { name: "Paper and Ink" })).not.toBeInTheDocument();
    });
    expect(
      screen.queryByRole("toolbar", { name: "Book selection actions" }),
    ).not.toBeInTheDocument();
    expect(await screen.findByRole("status")).toHaveTextContent("Deleted 2 books.");

    fireEvent.keyDown(document, { key: "z", metaKey: true });
    await vi.waitFor(() => {
      expect(spies.undoLastBookRemoval).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByRole("article", { name: "Lanterns at Dusk" })).toBeInTheDocument();
    expect(await screen.findByRole("article", { name: "Paper and Ink" })).toBeInTheDocument();
    await vi.waitFor(() => {
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });
  });

  it("uses tri-state Collection membership in the right-click multi-selection menu, keeps it open, and recovers from errors", async () => {
    const { repository, spies } = createFakeRepository();
    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const lanternsCard = await screen.findByRole("article", { name: "Lanterns at Dusk" });
    const paperCard = screen.getByRole("article", { name: "Paper and Ink" });
    const harborCard = screen.getByRole("article", { name: "Harbor Sketches" });
    fireEvent.click(within(lanternsCard).getByRole("button", { name: /Lanterns at Dusk by / }), {
      metaKey: true,
    });
    fireEvent.click(within(paperCard).getByRole("button", { name: /Paper and Ink by / }), {
      metaKey: true,
    });
    fireEvent.click(within(harborCard).getByRole("button", { name: /Harbor Sketches by / }), {
      metaKey: true,
    });

    fireEvent.contextMenu(lanternsCard, { clientX: 40, clientY: 50 });
    const menu = await screen.findByRole("dialog", { name: "Book options" });
    fireEvent.click(within(menu).getByRole("button", { name: "Add to Collection" }));
    const collectionMenu = await screen.findByRole("dialog", { name: "Add to Collection" });

    const mixedFieldNotes = within(collectionMenu).getByRole("checkbox", {
      name: "Add missing selected books to Field Notes",
    });
    expect(mixedFieldNotes).toHaveAttribute("aria-checked", "mixed");
    const mixedCraft = within(collectionMenu).getByRole("checkbox", {
      name: "Add missing selected books to Craft & Design",
    });
    expect(mixedCraft).toHaveAttribute("aria-checked", "mixed");

    fireEvent.click(mixedFieldNotes);
    await vi.waitFor(() => {
      expect(spies.assignBooksToCollection).toHaveBeenCalledWith(["book-sample-2"], "col-alpha");
    });
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("checkbox", {
          name: "Remove all selected books from Field Notes",
        }),
      ).toHaveAttribute("aria-checked", "true");
    });
    expect(menu).toBeInTheDocument();

    spies.unassignBooksFromCollection.mockRejectedValueOnce(new Error("Disk write failed"));
    fireEvent.click(
      within(collectionMenu).getByRole("checkbox", {
        name: "Remove all selected books from Field Notes",
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Unable to remove book from Collection/i,
    );
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("checkbox", {
          name: "Remove all selected books from Field Notes",
        }),
      ).toHaveAttribute("aria-disabled", "false");
    });
    expect(menu).toBeInTheDocument();
    expect(collectionMenu).toBeInTheDocument();
    expect(screen.getByRole("toolbar", { name: "Book selection actions" })).toHaveTextContent(
      "3 selected",
    );

    fireEvent.click(
      within(collectionMenu).getByRole("checkbox", {
        name: "Remove all selected books from Field Notes",
      }),
    );
    await vi.waitFor(() => {
      expect(spies.unassignBooksFromCollection).toHaveBeenCalledTimes(2);
    });
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("checkbox", {
          name: "Add all selected books to Field Notes",
        }),
      ).toHaveAttribute("aria-checked", "false");
    });
    expect(menu).toBeInTheDocument();
  });

  it("opens Book options on right-click for a list row and keeps single-book Add to Collection open and retryable on failure", async () => {
    const { repository, spies } = createFakeRepository();
    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    await screen.findByRole("article", { name: "Lanterns at Dusk" });
    fireEvent.click(screen.getByRole("radio", { name: "Editorial list view" }));
    const row = await screen.findByRole("listitem", { name: "Lanterns at Dusk" });
    const contextEvent = createEvent.contextMenu(row, { clientX: 33, clientY: 77 });
    fireEvent(row, contextEvent);
    expect(contextEvent.defaultPrevented).toBe(true);
    const menu = await screen.findByRole("dialog", { name: "Book options" });
    expect(menu).toHaveStyle({ left: "33px", top: "77px" });
    expect(within(menu).getByRole("button", { name: "Delete Book" })).toBeInTheDocument();

    fireEvent.click(within(menu).getByRole("button", { name: "Add to Collection" }));
    const collectionMenu = await screen.findByRole("dialog", { name: "Add to Collection" });
    const removeFieldNotes = within(collectionMenu).getByRole("button", {
      name: "Remove from Field Notes",
    });
    spies.unassignBookFromCollection.mockRejectedValueOnce(new Error("Disk write failed"));
    fireEvent.click(removeFieldNotes);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Unable to remove book from Collection/i,
    );
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("button", { name: "Remove from Field Notes" }),
      ).toHaveAttribute("aria-disabled", "false");
    });
    expect(menu).toBeInTheDocument();
    expect(collectionMenu).toBeInTheDocument();

    fireEvent.click(
      within(collectionMenu).getByRole("button", { name: "Remove from Field Notes" }),
    );
    await vi.waitFor(() => {
      expect(spies.unassignBookFromCollection).toHaveBeenCalledTimes(2);
    });
    await vi.waitFor(() => {
      expect(
        within(collectionMenu).getByRole("button", { name: "Add to Field Notes" }),
      ).toBeInTheDocument();
    });
    expect(menu).toBeInTheDocument();
  });
});
