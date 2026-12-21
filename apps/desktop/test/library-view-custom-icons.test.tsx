// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { Book, Collection } from "@tranquility/shared";
import { describe, expect, it, vi } from "vitest";
import { LibraryView } from "../src/renderer/src/views/LibraryView.js";
import {
  createFakeRepository,
  makeTestBook,
  openBookCollectionMenu,
  testCollection,
} from "./helpers/library-view-fixtures.js";

describe("LibraryView — custom icons", () => {
  it("renders custom Collection icons on the parent heading, breadcrumbs, and child section pills with display-only interactions", async () => {
    const collections: Collection[] = [
      {
        ...testCollection("col-field", "Field Notes", null, "2026-11-01T10:00:00.000Z"),
        icon: { kind: "lucide", name: "book-open", color: null },
      },
      testCollection("col-plain-parent", "Plain Parent", null, "2026-11-01T11:00:00.000Z"),
      {
        ...testCollection("col-arch", "Architecture", "col-field", "2026-11-02T10:00:00.000Z"),
        icon: { kind: "lucide", name: "book-open", color: null },
      },
      {
        ...testCollection("col-colored", "Colored", "col-field", "2026-11-03T10:00:00.000Z"),
        icon: { kind: "lucide", name: "star", color: "#3a7d44" },
      },
      {
        ...testCollection("col-emoji", "Emoji", "col-field", "2026-11-04T10:00:00.000Z"),
        icon: { kind: "emoji", emoji: "📚" },
      },
      testCollection("col-plain", "Plain", "col-field", "2026-11-05T10:00:00.000Z"),
    ];
    const { repository } = createFakeRepository({ collections, books: [] });
    const onSelectCollection = vi.fn();
    const { rerender } = render(
      <LibraryView
        repository={repository}
        activeCollectionId="col-field"
        collections={collections}
        onOpenBook={vi.fn()}
        onSelectCollection={onSelectCollection}
      />,
    );

    const heading = await screen.findByRole("heading", { name: "Field Notes" });
    await vi.waitFor(() => {
      const icon = heading.querySelector("svg.lucide-book-open");
      expect(icon).not.toBeNull();
    });

    const architecturePill = screen.getByRole("button", { name: "Architecture" });
    await vi.waitFor(() => {
      const icon = architecturePill.querySelector("svg.lucide-book-open");
      expect(icon).not.toBeNull();
    });
    const coloredPill = screen.getByRole("button", { name: "Colored" });
    await vi.waitFor(() => {
      const icon = coloredPill.querySelector("svg.lucide-star");
      expect(icon).not.toBeNull();
      expect(icon).toHaveAttribute("stroke", "#3a7d44");
    });
    const emojiPill = screen.getByRole("button", { name: "Emoji" });
    const emojiIcon = emojiPill.querySelector('[data-collection-icon="emoji"]');
    expect(emojiIcon).toHaveTextContent("📚");
    const plainPill = screen.getByRole("button", { name: "Plain" });
    expect(plainPill.querySelector("svg")).toBeNull();
    expect(plainPill.querySelector("[data-collection-icon]")).toBeNull();

    fireEvent.click(coloredPill);
    expect(onSelectCollection).toHaveBeenCalledWith("col-colored");
    expect(
      screen.queryByRole("dialog", { name: /Change Collection icon/ }),
    ).not.toBeInTheDocument();

    rerender(
      <LibraryView
        repository={repository}
        activeCollectionId="col-arch"
        collections={collections}
        onOpenBook={vi.fn()}
        onSelectCollection={onSelectCollection}
      />,
    );
    const architectureHeading = await screen.findByRole("heading", { name: "Architecture" });
    await vi.waitFor(() => {
      const icon = architectureHeading.querySelector("svg.lucide-book-open");
      expect(icon).not.toBeNull();
    });
    const breadcrumb = await screen.findByRole("navigation", { name: "Breadcrumb" });
    expect(
      within(breadcrumb)
        .getAllByRole("listitem")
        .map((item) => item.textContent?.trim()),
    ).toEqual(["Field Notes", "Architecture"]);
    const ancestorButton = within(breadcrumb).getByRole("button", { name: "Field Notes" });
    await vi.waitFor(() => {
      const icon = ancestorButton.querySelector("svg.lucide-book-open");
      expect(icon).not.toBeNull();
    });
    const currentCrumb = within(breadcrumb).getByText("Architecture");
    expect(currentCrumb.querySelector("svg.lucide-book-open")).not.toBeNull();
    fireEvent.click(ancestorButton);
    expect(onSelectCollection).toHaveBeenLastCalledWith("col-field");
    expect(
      screen.queryByRole("dialog", { name: /Change Collection icon/ }),
    ).not.toBeInTheDocument();

    rerender(
      <LibraryView
        repository={repository}
        activeCollectionId="col-emoji"
        collections={collections}
        onOpenBook={vi.fn()}
        onSelectCollection={onSelectCollection}
      />,
    );
    const emojiHeading = await screen.findByRole("heading", { name: "Emoji" });
    const headingEmoji = emojiHeading.querySelector('[data-collection-icon="emoji"]');
    expect(headingEmoji).toHaveTextContent("📚");
    const emojiBreadcrumb = await screen.findByRole("navigation", { name: "Breadcrumb" });
    const emojiCrumb = within(emojiBreadcrumb).getByText("Emoji");
    const crumbEmoji = emojiCrumb.querySelector('[data-collection-icon="emoji"]');
    expect(crumbEmoji).toHaveTextContent("📚");

    rerender(
      <LibraryView
        repository={repository}
        activeCollectionId="col-plain-parent"
        collections={collections}
        onOpenBook={vi.fn()}
        onSelectCollection={onSelectCollection}
      />,
    );
    const plainHeading = await screen.findByRole("heading", { name: "Plain Parent" });
    expect(plainHeading.querySelector("svg")).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).not.toBeInTheDocument();
  });

  it("renders custom Collection icons in the Add to Collection submenu while preserving hierarchy and assignment interactions", async () => {
    const collections: Collection[] = [
      {
        ...testCollection("col-field", "Field Notes", null, "2026-11-01T10:00:00.000Z"),
        icon: { kind: "lucide", name: "star", color: "#3a7d44" },
      },
      {
        ...testCollection("col-ceramics", "Ceramics", "col-field", "2026-11-02T10:00:00.000Z"),
        icon: { kind: "emoji", emoji: "🏺" },
      },
      {
        ...testCollection("col-glaze", "Glaze", "col-ceramics", "2026-11-03T10:00:00.000Z"),
        icon: { kind: "lucide", name: "flame", color: null },
      },
      testCollection("col-unset-child", "Unset Child", "col-field", "2026-11-04T10:00:00.000Z"),
    ];
    const books = [makeTestBook("book-add-icon", "Icon Book", ["col-field"])];
    const { repository, spies } = createFakeRepository({ collections, books });

    render(<LibraryView repository={repository} activeCollectionId={null} onOpenBook={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Icon Book" });
    const { collectionMenu } = await openBookCollectionMenu(card);

    const fieldButton = within(collectionMenu).getByRole("button", {
      name: "Remove from Field Notes",
    });
    await vi.waitFor(() => {
      const icon = fieldButton.querySelector("svg.lucide-star");
      expect(icon).not.toBeNull();
      expect(icon).toHaveAttribute("stroke", "#3a7d44");
    });

    const ceramicsButton = within(collectionMenu).getByRole("button", {
      name: "Add to Ceramics",
    });
    const ceramicsIcon = ceramicsButton.querySelector('[data-collection-icon="emoji"]');
    expect(ceramicsIcon).toHaveTextContent("🏺");
    expect(ceramicsButton.querySelector("svg.lucide-arrow-right")).toBeNull();

    const glazeButton = within(collectionMenu).getByRole("button", { name: "Add to Glaze" });
    await vi.waitFor(() => {
      const icon = glazeButton.querySelector("svg.lucide-flame");
      expect(icon).not.toBeNull();
    });
    expect(glazeButton.querySelector("svg.lucide-arrow-right")).toBeNull();

    expect(
      within(collectionMenu).getByRole("button", { name: "Add to Unset Child" }),
    ).toBeInTheDocument();

    fireEvent.click(ceramicsIcon as HTMLElement);
    expect(spies.assignBookToCollection).toHaveBeenCalledWith("book-add-icon", "col-ceramics");
    expect(
      screen.queryByRole("dialog", { name: /Change Collection icon/ }),
    ).not.toBeInTheDocument();
  });
});
