import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const __dirname = dirname(fileURLToPath(import.meta.url));
const readme = readFileSync(join(__dirname, "../../../README.md"), "utf-8");

describe("MCP documentation", () => {
  it("positions built-in Streamable HTTP as primary and stdio bridge as the alternative", () => {
    expect(readme).toMatch(/Built-in Streamable HTTP server \(primary\)/i);
    expect(readme).toMatch(/primary option/i);
    expect(readme).toMatch(/stdio-only clients/i);
    expect(readme).toMatch(/tranquility-mcp/i);
    expect(readme).toMatch(/stdio.*bridge.*alternative/i);
    expect(readme).toMatch(/one or the other/i);
    expect(readme).toMatch(/not both/i);
  });

  it("documents the client dropdown, single-snippet view, and security banner", () => {
    expect(readme).toMatch(/pick your AI client from a dropdown/i);
    expect(readme).toMatch(/shows only that client's copyable setup snippet/i);
    expect(readme).toMatch(/current URL and token/i);
    expect(readme).toMatch(/Do not paste the token into shared or committed configuration files/i);
    expect(readme).toMatch(/regenerate the token if it is exposed/i);
  });

  it("documents client snippets without encouraging literal tokens in committed configs", () => {
    expect(readme).toMatch(/claude mcp add --transport http/);
    expect(readme).toMatch(/\.mcp\.json/);
    expect(readme).toMatch(/"mcpServers"/);
    expect(readme).toMatch(/"servers"/);
    expect(readme).toMatch(/"id": "tranquility-mcp-token"/);
    expect(readme).toMatch(/"type": "promptString"/);
    expect(readme).toMatch(/"password": true/);
    expect(readme).toMatch(/Cursor/i);
    expect(readme).toMatch(/VS Code/i);
    expect(readme).toMatch(/Copilot/i);
    expect(readme).toMatch(/\[mcp_servers\.tranquility\]/);
    expect(readme).toMatch(/bearer_token_env_var/);
    expect(readme).toMatch(/gemini mcp add --transport http/);
    expect(readme).toMatch(/Authorization: Bearer <token>/);
    expect(readme).toMatch(/Do not paste the token into shared or committed configuration files/i);
  });

  it("documents the cloud connector loopback limitation and platform file permission caveats", () => {
    expect(readme).toMatch(/Claude Desktop/i);
    expect(readme).toMatch(/claude\.ai cloud custom connectors cannot reach `127\.0\.0\.1`/i);
    expect(readme).toMatch(/0600/);
    expect(readme).toMatch(/Windows/i);
    expect(readme).toMatch(/ACL/i);
    expect(readme).toMatch(/same user/i);
  });
});
