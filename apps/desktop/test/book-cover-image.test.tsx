// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  BookCoverImage,
  TINY_COVER_MAX_EDGE_PX,
} from "../src/renderer/src/views/library/BookCoverImage.js";

describe("BookCoverImage", () => {
  afterEach(() => {
    cleanup();
  });

  it("crops normal covers and only contains images whose short edge is below the tiny threshold", () => {
    render(<BookCoverImage src="tranquility-blob://covers/test.png" alt="Book cover" />);
    const image = screen.getByRole("img", { name: "Book cover" });

    Object.defineProperty(image, "naturalWidth", { configurable: true, value: 300 });
    Object.defineProperty(image, "naturalHeight", { configurable: true, value: 450 });
    fireEvent.load(image);
    expect(image).toHaveClass("object-cover");

    Object.defineProperty(image, "naturalWidth", {
      configurable: true,
      value: TINY_COVER_MAX_EDGE_PX,
    });
    Object.defineProperty(image, "naturalHeight", { configurable: true, value: 200 });
    fireEvent.load(image);
    expect(image).toHaveClass("object-cover");

    Object.defineProperty(image, "naturalWidth", {
      configurable: true,
      value: TINY_COVER_MAX_EDGE_PX - 1,
    });
    Object.defineProperty(image, "naturalHeight", { configurable: true, value: 200 });
    fireEvent.load(image);
    expect(image).toHaveClass("object-contain");
  });
});
