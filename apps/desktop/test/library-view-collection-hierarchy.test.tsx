// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { Book, Collection } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { LibraryView } from "../src/renderer/src/views/LibraryView.js";
import {
  createFakeRepository,
  makeTestBook,
  testCollection,
} from "./helpers/library-view-fixtures.js";

describe("LibraryView — collection hierarchy", () => {
  it("renders direct books first and immediate child Collection sections in creation order with counts and all direct-book previews", async () => {
    const collections: Collection[] = [
      testCollection("col-philosophy", "Philosophy", null, "2026-11-01T10:00:00.000Z"),
      testCollection(
        "col-phenomenology",
        "Phenomenology",
        "col-philosophy",
        "2026-11-03T10:00:00.000Z",
      ),
      testCollection("col-aesthetics", "Aesthetics", "col-philosophy", "2026-11-02T10:00:00.000Z"),
      testCollection("col-criticism", "Criticism", "col-philosophy", "2026-11-04T10:00:00.000Z"),
      testCollection(
        "col-spatiality",
        "Spatiality",
        "col-phenomenology",
        "2026-11-05T10:00:00.000Z",
      ),
      testCollection("col-poetry", "Poetry", null, "2026-11-06T10:00:00.000Z"),
    ];
    const books: Book[] = [
      makeTestBook("book-direct-1", "Direct Essays", ["col-philosophy"], {
        lastOpenedAt: "2026-12-05T10:00:00.000Z",
      }),
      makeTestBook("book-direct-2", "Direct Letters", ["col-philosophy"], {
        lastOpenedAt: "2026-12-06T10:00:00.000Z",
      }),
      makeTestBook("book-phen-1", "Middle Ground", ["col-phenomenology"], {
        lastOpenedAt: "2026-12-01T10:00:00.000Z",
      }),
      makeTestBook("book-phen-2", "Zeno's Paradox", ["col-phenomenology"], {
        lastOpenedAt: "2026-12-03T10:00:00.000Z",
      }),
      makeTestBook("book-phen-3", "Aesthetics of Space", ["col-phenomenology"], {
        lastOpenedAt: "2026-12-02T10:00:00.000Z",
      }),
      makeTestBook("book-aes-1", "Aesthetic Theory", ["col-aesthetics"], {
        lastOpenedAt: "2026-12-04T10:00:00.000Z",
      }),
      makeTestBook("book-grand-1", "Grandchild Only", ["col-spatiality"], {
        lastOpenedAt: "2026-12-07T10:00:00.000Z",
      }),
      makeTestBook("book-poetry-1", "Unrelated Poetry", ["col-poetry"], {
        lastOpenedAt: "2026-12-08T10:00:00.000Z",
      }),
    ];
    const { repository } = createFakeRepository({ collections, books });
    const onOpenBook = vi.fn();
    const onSelectCollection = vi.fn();

    render(
      <LibraryView
        repository={repository}
        activeCollectionId="col-philosophy"
        onOpenBook={onOpenBook}
        onSelectCollection={onSelectCollection}
      />,
    );

    expect(await screen.findByRole("heading", { name: "Philosophy" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Continue Reading" })).not.toBeInTheDocument();
    expect(screen.queryByText("No books in this Collection yet.")).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Sort books/i)).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "Library view mode" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Import EPUB/i })).toBeInTheDocument();

    const directGrid = (
      await screen.findAllByRole("region", { name: "Book covers" })
    )[0] as HTMLElement;
    expect(
      within(directGrid)
        .getAllByRole("article")
        .map((article) => article.getAttribute("aria-label")),
    ).toEqual(["Direct Letters", "Direct Essays"]);

    const aestheticsHeading = screen.getByRole("heading", { name: /^Aesthetics\s+1 book$/ });
    const phenomenologyHeading = screen.getByRole("heading", {
      name: /^Phenomenology\s+3 books$/,
    });
    const criticismHeading = screen.getByRole("heading", { name: /^Criticism\s+0 books$/ });
    expect(aestheticsHeading).toHaveTextContent("Aesthetics 1 book");
    expect(phenomenologyHeading).toHaveTextContent("Phenomenology 3 books");
    expect(criticismHeading).toHaveTextContent("Criticism 0 books");
    expect(
      directGrid.compareDocumentPosition(aestheticsHeading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      aestheticsHeading.compareDocumentPosition(phenomenologyHeading) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      phenomenologyHeading.compareDocumentPosition(criticismHeading) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const criticismSection = screen.getByRole("region", { name: /^Criticism/ });
    expect(
      within(criticismSection).getByText("No books added directly to this Collection yet."),
    ).toBeInTheDocument();
    expect(screen.getAllByText("No books added directly to this Collection yet.")).toHaveLength(1);
    expect(screen.queryByRole("heading", { name: /^Spatiality/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Grandchild Only")).not.toBeInTheDocument();
    expect(screen.queryByText("Unrelated Poetry")).not.toBeInTheDocument();

    const phenomenologySection = screen.getByRole("region", { name: /^Phenomenology/ });
    const previewGrid = within(phenomenologySection).getByRole("region", { name: "Book covers" });
    expect(
      within(previewGrid)
        .getAllByRole("article")
        .map((article) => article.getAttribute("aria-label")),
    ).toEqual(["Zeno's Paradox", "Aesthetics of Space", "Middle Ground"]);

    const aestheticsSection = screen.getByRole("region", { name: /^Aesthetics/ });
    expect(
      within(within(aestheticsSection).getByRole("region", { name: "Book covers" })).getByRole(
        "article",
        { name: "Aesthetic Theory" },
      ),
    ).toBeInTheDocument();

    fireEvent.click(within(phenomenologyHeading).getByRole("button", { name: "Phenomenology" }));
    expect(onSelectCollection).toHaveBeenCalledWith("col-phenomenology");

    fireEvent.click(within(previewGrid).getByRole("button", { name: /^Zeno's Paradox by / }));
    expect(onOpenBook).toHaveBeenCalledWith("book-phen-2");

    fireEvent.change(screen.getByLabelText(/Sort books/i), { target: { value: "title" } });
    await vi.waitFor(() => {
      const sortedDirect = screen.getAllByRole("region", { name: "Book covers" })[0];
      expect(
        within(sortedDirect as HTMLElement)
          .getAllByRole("article")
          .map((article) => article.getAttribute("aria-label")),
      ).toEqual(["Direct Essays", "Direct Letters"]);
      const sortedSection = screen.getByRole("region", { name: /^Phenomenology/ });
      expect(
        within(within(sortedSection).getByRole("region", { name: "Book covers" }))
          .getAllByRole("article")
          .map((article) => article.getAttribute("aria-label")),
      ).toEqual(["Aesthetics of Space", "Middle Ground", "Zeno's Paradox"]);
    });

    fireEvent.click(screen.getByRole("radio", { name: "Editorial list view" }));
    const listSection = screen.getByRole("region", { name: /^Phenomenology/ });
    const previewList = within(listSection).getByRole("list", { name: "Editorial list" });
    expect(
      within(previewList)
        .getAllByRole("listitem")
        .map((row) => row.getAttribute("aria-label")),
    ).toEqual(["Aesthetics of Space", "Middle Ground", "Zeno's Paradox"]);
    const directList = within(
      screen.getAllByRole("region", { name: "Book list" })[0] as HTMLElement,
    ).getByRole("list", { name: "Editorial list" });
    expect(
      within(directList)
        .getAllByRole("listitem")
        .map((row) => row.getAttribute("aria-label")),
    ).toEqual(["Direct Essays", "Direct Letters"]);
  });

  it("suppresses the parent Collection empty banner when a child Collection has books and preserves child sections", async () => {
    const collections: Collection[] = [
      testCollection("col-parent", "Parent Shelf", null, "2026-11-01T10:00:00.000Z"),
      testCollection("col-filled", "Filled Child", "col-parent", "2026-11-02T10:00:00.000Z"),
      testCollection("col-child-empty", "Empty Child", "col-parent", "2026-11-03T10:00:00.000Z"),
    ];
    const books: Book[] = [
      makeTestBook("book-filled", "Child Book", ["col-filled"], {
        lastOpenedAt: "2026-12-01T10:00:00.000Z",
      }),
    ];
    const { repository } = createFakeRepository({ collections, books });
    render(
      <LibraryView repository={repository} activeCollectionId="col-parent" onOpenBook={vi.fn()} />,
    );

    expect(await screen.findByRole("heading", { name: "Parent Shelf" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Continue Reading" })).not.toBeInTheDocument();

    const filledSection = await screen.findByRole("region", { name: /^Filled Child/ });
    expect(within(filledSection).getByText("Child Book")).toBeInTheDocument();
    expect(
      within(filledSection).queryByText("No books added directly to this Collection yet."),
    ).not.toBeInTheDocument();

    const emptySection = screen.getByRole("region", { name: /^Empty Child/ });
    expect(
      within(emptySection).getByText("No books added directly to this Collection yet."),
    ).toBeInTheDocument();
    const directEmptyMessages = screen.getAllByText(
      "No books added directly to this Collection yet.",
    );
    expect(directEmptyMessages).toHaveLength(1);
    expect(directEmptyMessages[0]).toBe(
      within(emptySection).getByText("No books added directly to this Collection yet."),
    );
    expect(screen.queryByText("No books in this Collection yet.")).not.toBeInTheDocument();
  });

  it("shows the parent Collection empty banner when all child Collections are empty", async () => {
    const collections: Collection[] = [
      testCollection("col-parent", "Parent Shelf", null, "2026-11-01T10:00:00.000Z"),
      testCollection(
        "col-empty-child",
        "Only Empty Child",
        "col-parent",
        "2026-11-02T10:00:00.000Z",
      ),
    ];
    const { repository } = createFakeRepository({ collections, books: [] });
    render(
      <LibraryView repository={repository} activeCollectionId="col-parent" onOpenBook={vi.fn()} />,
    );

    expect(await screen.findByRole("heading", { name: "Parent Shelf" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Continue Reading" })).not.toBeInTheDocument();
    const emptyChildSection = await screen.findByRole("region", { name: /^Only Empty Child/ });
    expect(
      within(emptyChildSection).getByText("No books added directly to this Collection yet."),
    ).toBeInTheDocument();
    const directEmptyMessages = screen.getAllByText(
      "No books added directly to this Collection yet.",
    );
    expect(directEmptyMessages).toHaveLength(2);
    expect(
      directEmptyMessages[0]?.compareDocumentPosition(emptyChildSection) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(emptyChildSection.contains(directEmptyMessages[0] ?? null)).toBe(false);
    expect(screen.queryByText("No books in this Collection yet.")).not.toBeInTheDocument();
  });

  it("renders the truly empty Collection copy for a Collection with no direct books or child Collections", async () => {
    const collections: Collection[] = [
      testCollection("col-empty", "Empty Shelf", null, "2026-11-04T10:00:00.000Z"),
    ];
    const { repository } = createFakeRepository({ collections, books: [] });
    render(
      <LibraryView repository={repository} activeCollectionId="col-empty" onOpenBook={vi.fn()} />,
    );

    expect(await screen.findByRole("heading", { name: "Empty Shelf" })).toBeInTheDocument();
    expect(await screen.findByText("No books in this Collection yet.")).toBeInTheDocument();
    expect(
      screen.queryByText("No books added directly to this Collection yet."),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Continue Reading" })).not.toBeInTheDocument();
  });

  it("renders a semantic breadcrumb only for nested Collections with ancestor navigation and current page marker", async () => {
    const collections: Collection[] = [
      testCollection("col-philosophy", "Philosophy", null, "2026-11-01T10:00:00.000Z"),
      testCollection(
        "col-phenomenology",
        "Phenomenology",
        "col-philosophy",
        "2026-11-02T10:00:00.000Z",
      ),
      testCollection(
        "col-spatiality",
        "Spatiality",
        "col-phenomenology",
        "2026-11-03T10:00:00.000Z",
      ),
    ];
    const { repository } = createFakeRepository({ collections, books: [] });
    const onSelectCollection = vi.fn();
    const { rerender } = render(
      <LibraryView
        repository={repository}
        activeCollectionId={null}
        onOpenBook={vi.fn()}
        onSelectCollection={onSelectCollection}
      />,
    );

    expect(await screen.findByRole("heading", { name: "All Books" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).not.toBeInTheDocument();

    rerender(
      <LibraryView
        repository={repository}
        activeCollectionId="col-philosophy"
        onOpenBook={vi.fn()}
        onSelectCollection={onSelectCollection}
      />,
    );
    expect(await screen.findByRole("heading", { name: "Philosophy" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).not.toBeInTheDocument();

    rerender(
      <LibraryView
        repository={repository}
        activeCollectionId="col-phenomenology"
        onOpenBook={vi.fn()}
        onSelectCollection={onSelectCollection}
      />,
    );
    const philosophyHeading = await screen.findByRole("heading", { name: "Phenomenology" });
    const nestedBreadcrumb = await screen.findByRole("navigation", { name: "Breadcrumb" });
    expect(
      nestedBreadcrumb.compareDocumentPosition(philosophyHeading) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const orderedList = within(nestedBreadcrumb).getByRole("list");
    expect(orderedList.tagName).toBe("OL");
    expect(
      within(orderedList)
        .getAllByRole("listitem")
        .map((item) => item.textContent?.trim()),
    ).toEqual(["Philosophy", "Phenomenology"]);
    expect(within(nestedBreadcrumb).queryByText("All Books")).not.toBeInTheDocument();
    const ancestorButton = within(nestedBreadcrumb).getByRole("button", { name: "Philosophy" });
    expect(ancestorButton.tagName).toBe("BUTTON");
    expect(ancestorButton).toHaveAttribute("type", "button");
    ancestorButton.focus();
    expect(ancestorButton).toHaveFocus();
    const currentSegment = within(nestedBreadcrumb).getByText("Phenomenology");
    expect(currentSegment).toHaveAttribute("aria-current", "page");
    expect(currentSegment.closest("button")).toBeNull();
    fireEvent.click(ancestorButton);
    expect(onSelectCollection).toHaveBeenCalledWith("col-philosophy");

    rerender(
      <LibraryView
        repository={repository}
        activeCollectionId="col-spatiality"
        onOpenBook={vi.fn()}
        onSelectCollection={onSelectCollection}
      />,
    );
    expect(await screen.findByRole("heading", { name: "Spatiality" })).toBeInTheDocument();
    const deepBreadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(
      within(deepBreadcrumb)
        .getAllByRole("listitem")
        .map((item) => item.textContent?.trim()),
    ).toEqual(["Philosophy", "Phenomenology", "Spatiality"]);
    expect(
      within(deepBreadcrumb)
        .getAllByRole("button")
        .map((button) => button.textContent?.trim()),
    ).toEqual(["Philosophy", "Phenomenology"]);
    expect(within(deepBreadcrumb).getByText("Spatiality")).toHaveAttribute("aria-current", "page");
    fireEvent.click(within(deepBreadcrumb).getByRole("button", { name: "Phenomenology" }));
    expect(onSelectCollection).toHaveBeenCalledWith("col-phenomenology");
  });

  it("keeps the All Books empty-state copy unchanged", async () => {
    const { repository } = createFakeRepository({ books: [] });

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    expect(await screen.findByRole("heading", { name: "All Books" })).toBeInTheDocument();
    expect(await screen.findByText("No books in this collection yet.")).toBeInTheDocument();
    expect(screen.queryByText("No books in this Collection yet.")).not.toBeInTheDocument();
  });

  it("resolves breadcrumbs cycle-safely through effective Collection parents", async () => {
    const collections: Collection[] = [
      testCollection("col-a", "Cycle A", "col-b", "2026-11-01T10:00:00.000Z"),
      testCollection("col-b", "Cycle B", "col-a", "2026-11-02T10:00:00.000Z"),
      testCollection("col-orphan", "Orphan", "missing-parent", "2026-11-03T10:00:00.000Z"),
    ];
    const { repository } = createFakeRepository({ books: [] });
    const { rerender } = render(
      <LibraryView
        repository={repository}
        activeCollectionId="col-b"
        onOpenBook={vi.fn()}
        collections={collections}
      />,
    );

    expect(await screen.findByRole("heading", { name: "Cycle B" })).toBeInTheDocument();
    const breadcrumb = await screen.findByRole("navigation", { name: "Breadcrumb" });
    expect(
      within(breadcrumb)
        .getAllByRole("listitem")
        .map((item) => item.textContent?.trim()),
    ).toEqual(["Cycle A", "Cycle B"]);
    expect(within(breadcrumb).getByRole("button", { name: "Cycle A" })).toBeInTheDocument();

    rerender(
      <LibraryView
        repository={repository}
        activeCollectionId="col-a"
        onOpenBook={vi.fn()}
        collections={collections}
      />,
    );
    expect(await screen.findByRole("heading", { name: "Cycle A" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).not.toBeInTheDocument();

    rerender(
      <LibraryView
        repository={repository}
        activeCollectionId="col-orphan"
        onOpenBook={vi.fn()}
        collections={collections}
      />,
    );
    expect(await screen.findByRole("heading", { name: "Orphan" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).not.toBeInTheDocument();
  });
});
