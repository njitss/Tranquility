// @vitest-environment jsdom
import type { EpubCfi } from "@tranquility/shared";
import { describe, expect, it } from "vitest";
import { Overlayer } from "../src/renderer/src/vendor/foliate-js/overlayer.js";
import { TRANSIENT_READ_ALOUD_KEY } from "../src/renderer/src/views/reading-room/FoliateReaderCanvas.js";
import {
  extractSectionSentences,
  findSentenceIndexForRange,
  normalizeLanguageCode,
} from "../src/renderer/src/views/reading-room/read-aloud-sentences.js";

function createSectionDoc(html: string, lang?: string): Document {
  const doc = document.implementation.createHTMLDocument("Chapter");
  if (lang) {
    doc.documentElement.lang = lang;
  }
  doc.body.innerHTML = html;
  return doc;
}

describe("read-aloud-sentences", () => {
  it("extracts ordered sentences with exact DOM ranges and CFIs across block boundaries and inline markup", () => {
    const doc = createSectionDoc(
      `<h1>Chapter One</h1>
       <p>It was a <em>quiet</em> morning. The light fell softly across the desk!</p>
       <p>She opened the book.</p>`,
      "en-US",
    );

    const sentences = extractSectionSentences({
      doc,
      sectionIndex: 2,
      language: "en-US",
      getCfi: (index, range) =>
        `epubcfi(/6/${(index + 1) * 2}!/4/${range.startOffset}:${range.endOffset})` as EpubCfi,
    });

    expect(sentences.map((s) => s.text)).toEqual([
      "Chapter One",
      "It was a quiet morning.",
      "The light fell softly across the desk!",
      "She opened the book.",
    ]);
    expect(sentences[1]?.range.toString().trim()).toBe("It was a quiet morning.");
    expect(sentences[2]?.range.toString().trim()).toBe("The light fell softly across the desk!");
    expect(sentences[0]?.sectionIndex).toBe(2);
    expect(sentences[0]?.indexInSection).toBe(0);
    expect(sentences[3]?.indexInSection).toBe(3);
    expect(sentences[1]?.cfi).toMatch(/^epubcfi\(/);
  });

  it("returns an empty list for image-only or whitespace-only spine sections", () => {
    const imageDoc = createSectionDoc('<figure><img src="cover.jpg" alt="Cover" /></figure>');
    const emptyDoc = createSectionDoc("   <p>   </p>  <script>var x = 1;</script>");

    expect(
      extractSectionSentences({
        doc: imageDoc,
        sectionIndex: 0,
        getCfi: () => "epubcfi(/6/2!/4/2/1:0)" as EpubCfi,
      }),
    ).toEqual([]);
    expect(
      extractSectionSentences({
        doc: emptyDoc,
        sectionIndex: 1,
        getCfi: () => "epubcfi(/6/4!/4/2/1:0)" as EpubCfi,
      }),
    ).toEqual([]);
  });

  it("finds the sentence containing a Passage Range or closest starting sentence for a spread Range", () => {
    const doc = createSectionDoc(
      "<p>First sentence here. Second sentence with a <strong>bold passage</strong> inside. Third sentence.</p>",
      "en",
    );
    const sentences = extractSectionSentences({
      doc,
      sectionIndex: 0,
      language: "en",
      getCfi: (_index, range) => `epubcfi(/6/2!/4/${range.startOffset})` as EpubCfi,
    });

    const strong = doc.querySelector("strong");
    if (!strong) {
      throw new Error("Expected strong element");
    }
    const passageRange = doc.createRange();
    passageRange.selectNodeContents(strong);

    expect(findSentenceIndexForRange(sentences, passageRange)).toBe(1);
    expect(findSentenceIndexForRange(sentences, null)).toBe(0);
  });

  it("normalizes BCP-47 / OPF language tags to ISO 639-1 codes", () => {
    expect(normalizeLanguageCode("en-US")).toBe("en");
    expect(normalizeLanguageCode("nl_NL")).toBe("nl");
    expect(normalizeLanguageCode("FR")).toBe("fr");
    expect(normalizeLanguageCode(["de-DE", "en"])).toBe("de");
    expect(normalizeLanguageCode("")).toBeUndefined();
    expect(normalizeLanguageCode(null)).toBeUndefined();
    expect(normalizeLanguageCode("und")).toBeUndefined();
  });

  it("keeps transient Read-Aloud overlayer highlights strictly separate from persisted Highlight annotations across redraws", () => {
    const overlayer = new Overlayer();
    const fakeRange = (left: number): Range =>
      ({
        getClientRects: () =>
          [
            { left, top: 10, width: 80, height: 18, right: left + 80, bottom: 28 },
          ] as unknown as DOMRectList,
      }) as unknown as Range;

    const persistedCfi = "epubcfi(/6/2!/4/2/1:0,/4/2/1:12)";
    overlayer.add(persistedCfi, fakeRange(10), Overlayer.highlight, {
      color: "rgba(89, 125, 88, 0.28)",
    });
    overlayer.add(TRANSIENT_READ_ALOUD_KEY, fakeRange(100), Overlayer.highlight, {
      color: "rgba(89, 125, 88, 0.22)",
    });

    expect(overlayer.element.children).toHaveLength(2);
    overlayer.redraw();
    expect(overlayer.element.children).toHaveLength(2);

    // Removing the transient Read-Aloud highlight leaves persisted Highlight intact
    overlayer.remove(TRANSIENT_READ_ALOUD_KEY);
    expect(overlayer.element.children).toHaveLength(1);
    expect(overlayer.hitTest({ x: 20, y: 15 })[0]).toBe(persistedCfi);
    expect(overlayer.hitTest({ x: 110, y: 15 })).toEqual([]);
  });

  it("extracts sentences from mixed-content blocks without dropping inline runs around nested blocks", () => {
    const doc = createSectionDoc(
      "<div>Intro <em>here</em>.<p>Body text.</p>Trailing note.</div><ul><li>Parent item.<ul><li>Nested item.</li></ul></li></ul>",
      "en",
    );

    const sentences = extractSectionSentences({
      doc,
      sectionIndex: 0,
      language: "en",
      getCfi: (_index, range) =>
        `epubcfi(/6/2!/4/${range.startOffset}:${range.endOffset})` as EpubCfi,
    });

    expect(sentences.map((s) => s.text)).toEqual([
      "Intro here.",
      "Body text.",
      "Trailing note.",
      "Parent item.",
      "Nested item.",
    ]);
  });
});
