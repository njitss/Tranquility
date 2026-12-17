// @vitest-environment jsdom
import type { EpubCfi } from "@tranquility/shared";
import { describe, expect, it } from "vitest";
import { Overlayer } from "../src/renderer/src/vendor/foliate-js/overlayer.js";
import {
  TRANSIENT_READ_ALOUD_KEY,
  getTransientReadAloudColor,
} from "../src/renderer/src/views/reading-room/FoliateReaderCanvas.js";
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
      color: "#597D58",
    });
    overlayer.add(TRANSIENT_READ_ALOUD_KEY, fakeRange(100), Overlayer.highlight, {
      color: getTransientReadAloudColor("light"),
    });

    expect(getTransientReadAloudColor("light")).toBe("#597D58");
    expect(getTransientReadAloudColor("dark")).toBe("#A9D1A6");
    expect(overlayer.element.children).toHaveLength(2);
    expect(overlayer.element.children[1]?.getAttribute("fill")).toBe("#597D58");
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

  it("skips EPUB noteref/footnote/endnote/rearnote/pagebreak elements and inline verse/footnote superscripts while keeping spoken DOM ranges", () => {
    const doc = createSectionDoc(
      `<nav epub:type="page-list"><ol><li><a href="#p1">1</a></li></ol></nav>
       <p>The treaty<sup>1</sup> was signed in the 19<sup>th</sup> century.<a epub:type="noteref" href="#fn1"><sup>[2]</sup></a> Another verse<sup>†</sup> followed.<span epub:type="pagebreak" title="42">42</span> Then peace held.</p>
       <p><sup>3</sup>In the beginning was the word.<sup>a</sup></p>
       <aside epub:type="footnote"><p>1. Historical footnote text.</p></aside>
       <section role="doc-endnote"><p>Endnote text.</p></section>
       <div role="rearnote"><p>Rearnote text.</p></div>
       <div role="doc-pagebreak">Page 43</div>`,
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
      "The treaty was signed in the 19th century.",
      "Another verse followed.",
      "Then peace held.",
      "In the beginning was the word.",
    ]);

    // Verify Range covers the spoken DOM text (starts at "The treaty" and ends at "century.")
    expect(sentences[0]?.range.startContainer.textContent).toBe("The treaty");
    expect(sentences[0]?.range.endContainer.textContent).toContain("century.");
    expect(sentences[3]?.range.startContainer.textContent).toBe("In the beginning was the word.");
    expect(sentences[3]?.range.endContainer.textContent).toBe("In the beginning was the word.");
  });

  it("skips namespaced epub:type attributes in XHTML documents and inline superscripts inside mixed-content blocks", () => {
    const parser = new DOMParser();
    const xhtmlDoc = parser.parseFromString(
      `<?xml version="1.0" encoding="utf-8"?>
       <html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en">
         <body>
           <div>Spoken lead<sup>(12)</sup> continues here.<span epub:type="pagebreak">99</span><p>Next block.</p></div>
           <aside epub:type="rearnote"><p>Skip rearnote.</p></aside>
         </body>
       </html>`,
      "application/xhtml+xml",
    );

    const sentences = extractSectionSentences({
      doc: xhtmlDoc,
      sectionIndex: 0,
      language: "en",
      getCfi: (_index, range) =>
        `epubcfi(/6/2!/4/${range.startOffset}:${range.endOffset})` as EpubCfi,
    });

    expect(sentences.map((s) => s.text)).toEqual(["Spoken lead continues here.", "Next block."]);
  });

  it("keeps abbreviated citations in parentheses or brackets inside one sentence with accurate DOM Range", () => {
    const doc = createSectionDoc(
      "<p>Love is patient (1 <em>Cor.</em> 13:4–7). See note (p. 42). Hold fast [cf. Gen. 1:1; Rom. 8:28].</p>",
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
      "Love is patient (1 Cor. 13:4–7).",
      "See note (p. 42).",
      "Hold fast [cf. Gen. 1:1; Rom. 8:28].",
    ]);
    expect(sentences[0]?.range.toString().trim()).toBe("Love is patient (1 Cor. 13:4–7).");
    expect(sentences[1]?.range.toString().trim()).toBe("See note (p. 42).");
    expect(sentences[2]?.range.toString().trim()).toBe("Hold fast [cf. Gen. 1:1; Rom. 8:28].");
  });

  it("skips plural EPUB 3 note containers (footnotes, endnotes, rearnotes, doc-footnotes, doc-endnotes)", () => {
    const doc = createSectionDoc(
      `<p>Main narrative sentence.</p>
       <section epub:type="footnotes"><p>Plural footnotes.</p></section>
       <section epub:type="endnotes"><p>Plural endnotes.</p></section>
       <section epub:type="rearnotes"><p>Plural rearnotes.</p></section>
       <section role="doc-footnotes"><p>ARIA footnotes.</p></section>
       <section role="doc-endnotes"><p>ARIA endnotes.</p></section>`,
      "en",
    );

    const sentences = extractSectionSentences({
      doc,
      sectionIndex: 0,
      language: "en",
      getCfi: (_index, range) =>
        `epubcfi(/6/2!/4/${range.startOffset}:${range.endOffset})` as EpubCfi,
    });

    expect(sentences.map((s) => s.text)).toEqual(["Main narrative sentence."]);
  });
});
