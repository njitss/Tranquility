// @vitest-environment jsdom
import type { EpubCfi } from "@tranquility/shared";
import { describe, expect, it } from "vitest";
import { Overlayer } from "../src/renderer/src/vendor/foliate-js/overlayer.js";
import {
  TRANSIENT_READ_ALOUD_KEY,
  getTransientReadAloudColor,
  getTransientReadAloudOpacity,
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

  it("exposes Paragraph grouping metadata across headings, paragraphs, nested lists, blockquotes, table cells, pre, and div inline runs while ignoring empty and skipped blocks", () => {
    const doc = createSectionDoc(
      `<h1>Chapter <em>One</em></h1>
       <p>First para sentence one. First para sentence two.</p>
       <p>   </p>
       <blockquote><p>Quote one. Quote two.</p><p>Quote three.</p></blockquote>
       <ul><li>Parent item.<ul><li>Nested item.</li></ul></li><li>Sibling item.</li></ul>
       <table><tr><td>Cell one.</td><th>Cell two.</th></tr></table>
       <pre>Pre line one.
Pre line two.</pre>
       <div>Lead run one. Lead run two.<p>Nested body.</p>Tail run.</div>
       <nav epub:type="page-list"><ol><li><a href="#p1">1</a></li></ol></nav>
       <aside epub:type="footnote"><p>Footnote text.</p></aside>
       <section role="doc-endnote"><p>Endnote text.</p></section>
       <div role="doc-pagebreak">Page 43</div>`,
      "en",
    );

    const sentences = extractSectionSentences({
      doc,
      sectionIndex: 0,
      language: "en",
      getCfi: (index, range) =>
        `epubcfi(/6/${(index + 1) * 2}!/4/${range.startOffset}:${range.endOffset})` as EpubCfi,
    });

    expect(
      sentences.map((sentence) => ({
        paragraphIndex: sentence.paragraphIndex,
        isParagraphStart: sentence.isParagraphStart,
        text: sentence.text,
      })),
    ).toEqual([
      { paragraphIndex: 0, isParagraphStart: true, text: "Chapter One" },
      { paragraphIndex: 1, isParagraphStart: true, text: "First para sentence one." },
      { paragraphIndex: 1, isParagraphStart: false, text: "First para sentence two." },
      { paragraphIndex: 2, isParagraphStart: true, text: "Quote one." },
      { paragraphIndex: 2, isParagraphStart: false, text: "Quote two." },
      { paragraphIndex: 3, isParagraphStart: true, text: "Quote three." },
      { paragraphIndex: 4, isParagraphStart: true, text: "Parent item." },
      { paragraphIndex: 5, isParagraphStart: true, text: "Nested item." },
      { paragraphIndex: 6, isParagraphStart: true, text: "Sibling item." },
      { paragraphIndex: 7, isParagraphStart: true, text: "Cell one." },
      { paragraphIndex: 8, isParagraphStart: true, text: "Cell two." },
      { paragraphIndex: 9, isParagraphStart: true, text: "Pre line one." },
      { paragraphIndex: 9, isParagraphStart: false, text: "Pre line two." },
      { paragraphIndex: 10, isParagraphStart: true, text: "Lead run one." },
      { paragraphIndex: 10, isParagraphStart: false, text: "Lead run two." },
      { paragraphIndex: 11, isParagraphStart: true, text: "Nested body." },
      { paragraphIndex: 12, isParagraphStart: true, text: "Tail run." },
    ]);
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

  it("renders transient Read-Aloud highlights with rounded padded corners and filled multi-line gaps", () => {
    const overlayer = new Overlayer();
    const multiLineRange = {
      getClientRects: () =>
        [
          { left: 10, top: 10, width: 80, height: 18, right: 90, bottom: 28 },
          { left: 10, top: 42, width: 60, height: 18, right: 70, bottom: 60 },
        ] as unknown as DOMRectList,
    } as unknown as Range;

    overlayer.add(TRANSIENT_READ_ALOUD_KEY, multiLineRange, Overlayer.highlight, {
      color: getTransientReadAloudColor("light"),
      opacity: getTransientReadAloudOpacity("light"),
      radius: 4,
      paddingX: 4,
      paddingY: 3,
      fillLineGaps: true,
    });

    const rects = Array.from(overlayer.element.querySelectorAll("rect")).map((rect) => ({
      x: Number(rect.getAttribute("x")),
      y: Number(rect.getAttribute("y")),
      width: Number(rect.getAttribute("width")),
      height: Number(rect.getAttribute("height")),
      rx: Number(rect.getAttribute("rx")),
    }));
    expect(rects).toEqual([
      { x: 6, y: 7, width: 88, height: 30, rx: 4 },
      { x: 6, y: 33, width: 68, height: 30, rx: 4 },
    ]);
  });

  it("bridges every same-row fragment into the next line of a multi-line highlight", () => {
    const overlayer = new Overlayer();
    const fragmentedRange = {
      getClientRects: () =>
        [
          { left: 10, top: 10, width: 20, height: 18, right: 30, bottom: 28 },
          { left: 50, top: 10, width: 20, height: 18, right: 70, bottom: 28 },
          { left: 10, top: 42, width: 60, height: 18, right: 70, bottom: 60 },
        ] as unknown as DOMRectList,
    } as unknown as Range;

    overlayer.add(TRANSIENT_READ_ALOUD_KEY, fragmentedRange, Overlayer.highlight, {
      color: getTransientReadAloudColor("light"),
      opacity: getTransientReadAloudOpacity("light"),
      radius: 4,
      paddingX: 4,
      paddingY: 3,
      fillLineGaps: true,
    });

    const rects = Array.from(overlayer.element.querySelectorAll("rect")).map((rect) => ({
      x: Number(rect.getAttribute("x")),
      y: Number(rect.getAttribute("y")),
      width: Number(rect.getAttribute("width")),
      height: Number(rect.getAttribute("height")),
    }));
    expect(rects).toEqual([
      { x: 6, y: 7, width: 28, height: 30 },
      { x: 46, y: 7, width: 28, height: 30 },
      { x: 6, y: 33, width: 68, height: 30 },
    ]);
  });

  it("does not bridge highlight rows across page or column boundaries", () => {
    const overlayer = new Overlayer();
    const crossColumnRange = {
      getClientRects: () =>
        [
          // Trailing lines at the bottom of the previous column
          { left: 10, top: 90, width: 80, height: 18, right: 90, bottom: 108 },
          { left: 10, top: 122, width: 70, height: 18, right: 80, bottom: 140 },
          // Leading lines at the top of the next column/page
          { left: 200, top: 10, width: 80, height: 18, right: 280, bottom: 28 },
          { left: 200, top: 42, width: 60, height: 18, right: 260, bottom: 60 },
        ] as unknown as DOMRectList,
    } as unknown as Range;

    overlayer.add(TRANSIENT_READ_ALOUD_KEY, crossColumnRange, Overlayer.highlight, {
      color: getTransientReadAloudColor("dark"),
      opacity: getTransientReadAloudOpacity("dark"),
      radius: 4,
      paddingX: 4,
      paddingY: 3,
      fillLineGaps: true,
    });

    const rects = Array.from(overlayer.element.querySelectorAll("rect")).map((rect) => ({
      x: Number(rect.getAttribute("x")),
      y: Number(rect.getAttribute("y")),
      width: Number(rect.getAttribute("width")),
      height: Number(rect.getAttribute("height")),
    }));
    expect(rects).toEqual([
      { x: 196, y: 7, width: 88, height: 30 },
      { x: 196, y: 33, width: 68, height: 30 },
      { x: 6, y: 87, width: 88, height: 30 },
      { x: 6, y: 113, width: 78, height: 30 },
    ]);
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
      opacity: getTransientReadAloudOpacity("light"),
    });

    expect(getTransientReadAloudColor("light")).toBe("#597D58");
    expect(getTransientReadAloudColor("dark")).toBe("#A9D1A6");
    expect(getTransientReadAloudColor("light", "#123456")).toBe("#123456");
    expect(getTransientReadAloudColor("dark", "#abcdef")).toBe("#abcdef");
    expect(getTransientReadAloudOpacity("light")).toBe("0.32");
    expect(getTransientReadAloudOpacity("dark")).toBe("0.3");
    expect(overlayer.element.children).toHaveLength(2);
    expect(overlayer.element.children[0]?.getAttribute("fill")).toBe("#597D58");
    const persistedRect = overlayer.element.children[0]?.querySelector("rect");
    expect(persistedRect?.getAttribute("x")).toBe("10");
    expect(persistedRect?.getAttribute("y")).toBe("10");
    expect(persistedRect?.getAttribute("width")).toBe("80");
    expect(persistedRect?.getAttribute("height")).toBe("18");
    expect(persistedRect?.getAttribute("rx")).toBeNull();
    expect(overlayer.element.children[1]?.getAttribute("fill")).toBe("#597D58");
    expect((overlayer.element.children[1] as SVGElement).style.getPropertyValue("opacity")).toBe(
      "0.32",
    );
    overlayer.redraw();
    expect(overlayer.element.children).toHaveLength(2);
    expect(overlayer.element.children[0]?.getAttribute("fill")).toBe("#597D58");
    expect(overlayer.element.children[1]?.getAttribute("fill")).toBe("#597D58");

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

  it("skips Bible chapter-navigation blocks and inline verse numbers while keeping headings, prose numbers, ordinals, and citations", () => {
    const doc = createSectionDoc(
      `<h1>Proverbs 1</h1>
       <p>(Ch. 2 3 4 5 ... 31)</p>
       <p>(Home)</p>
       <nav class="chapter-nav"><a href="#ch2">2</a> <a href="#ch3">3</a></nav>
       <p><span class="verse">1</span>The fear of the Lord is the beginning of knowledge. <span class="verse">2</span>For understanding<sup>3</sup> and wisdom.</p>
       <p><a id="v4" href="#v4">4</a>Hear the instruction of your father. <b class="verse-num">5</b>A wise son hears.</p>
       <p><small style="vertical-align: super">6</small>My son, if sinners entice you, do not consent. Proverbs 1 has 19<sup>th</sup> century notes (1 Cor. 13:4–7).</p>
       <p><em class="verse">8</em>Better is a little with righteousness. <i style="font-size: smaller">9</i>Better is a poor man.</p>
       <p><span style="font-size: 80%">A</span> small label stays in prose.</p>
       <h2>Psalm <span class="verse">23</span></h2>
       <p>He makes me lie down in green pastures<sup>7</sup>.</p>`,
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
      "Proverbs 1",
      "The fear of the Lord is the beginning of knowledge.",
      "For understanding and wisdom.",
      "Hear the instruction of your father.",
      "A wise son hears.",
      "My son, if sinners entice you, do not consent.",
      "Proverbs 1 has 19th century notes (1 Cor. 13:4–7).",
      "Better is a little with righteousness.",
      "Better is a poor man.",
      "A small label stays in prose.",
      "Psalm 23",
      "He makes me lie down in green pastures.",
    ]);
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
