import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const __dirname = dirname(fileURLToPath(import.meta.url));
const readme = readFileSync(join(__dirname, "../../../README.md"), "utf-8");

describe("Pronunciation Lexicon documentation and exclusions", () => {
  it("documents covered desktop speech paths, original-text contract, and preview behavior", () => {
    expect(readme).toMatch(/## Pronunciation Lexicon/);
    expect(readme).toMatch(/Reading Room continuous playback/i);
    expect(readme).toMatch(/selection speech/i);
    expect(readme).toMatch(/Test Playback/i);
    expect(readme).toMatch(/built-in desktop MCP server/i);
    expect(readme).toMatch(/EPUB text.*unchanged/i);
    expect(readme).toMatch(/temporary in-memory overlay/i);
    expect(readme).toMatch(/Mock TTS previews show a quiet note/i);
  });

  it("documents Voice Design audition preview and the standalone stdio MCP bridge as out of lexicon scope", () => {
    expect(readme).toMatch(/Voice Design audition preview/i);
    expect(readme).toMatch(/standalone stdio `tranquility-mcp` bridge/i);
    expect(readme).toMatch(/do not apply the Pronunciation Lexicon/i);
    expect(readme).toMatch(/WAV preview endpoint/i);
    expect(readme).toMatch(/bypasses the desktop main-process speech seam/i);
  });
});
