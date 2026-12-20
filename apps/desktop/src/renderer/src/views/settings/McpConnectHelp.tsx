import {
  AlertCircle,
  Button,
  CollapsibleSection,
  Globe,
  Icon,
  Select,
  Text,
} from "@tranquility/design-system";
import type { McpServerStatus } from "@tranquility/shared";
import { useState } from "react";
import { copyTextToClipboard } from "../../components/TextSelectionPopover.js";

export const MCP_TRANSPORT_GUIDANCE =
  "Built-in Streamable HTTP is the primary option for local HTTP-capable clients. For stdio-only clients such as Claude Desktop local config, use the stdio tranquility-mcp bridge instead. Configure one or the other in a client, not both. Claude Desktop and claude.ai cloud custom connectors cannot reach 127.0.0.1. The discovery file is written with mode 0600 on macOS and Linux; on Windows, protection relies on per-user ACLs for your AppData folder.";

export const MCP_CONNECT_SECURITY_NOTE =
  "These snippets include your current URL and token for local setup. Do not paste the token into shared or committed configuration files; prefer environment variables or your client's secret prompt, and regenerate the token if it is exposed.";

export interface McpSnippetBlock {
  label?: string;
  code: string;
}

export interface McpClientSnippet {
  id: string;
  title: string;
  description?: string;
  blocks: McpSnippetBlock[];
}

export function buildMcpClientSnippets(url: string, token: string): McpClientSnippet[] {
  const authorization = `Bearer ${token}`;
  const jsonConfig = (rootKey: "mcpServers" | "servers"): string =>
    JSON.stringify(
      {
        [rootKey]: {
          tranquility: {
            type: "http",
            url,
            headers: {
              Authorization: authorization,
            },
          },
        },
      },
      null,
      2,
    );

  return [
    {
      id: "claude-code-cli",
      title: "Claude Code CLI",
      description: "Add the built-in Streamable HTTP server to Claude Code.",
      blocks: [
        {
          code: `claude mcp add --transport http tranquility ${url} --header "Authorization: ${authorization}"`,
        },
      ],
    },
    {
      id: "claude-code-json",
      title: "Claude Code .mcp.json",
      description:
        "Project or user .mcp.json configuration. Keep tokens out of version control; use ${TRANQUILITY_MCP_TOKEN} or keep this file local.",
      blocks: [{ code: jsonConfig("mcpServers") }],
    },
    {
      id: "cursor-vscode-copilot-json",
      title: "Cursor / VS Code / Copilot JSON",
      description:
        "Cursor (~/.cursor/mcp.json) and Copilot (.mcp.json) use mcpServers; VS Code (.vscode/mcp.json) uses top-level servers.",
      blocks: [
        { label: "Cursor / Copilot", code: jsonConfig("mcpServers") },
        { label: "VS Code", code: jsonConfig("servers") },
      ],
    },
    {
      id: "codex-toml",
      title: "Codex TOML",
      description:
        "Add to ~/.codex/config.toml. For shared or committed configs, prefer the environment-token form (bearer_token_env_var) instead of a literal token.",
      blocks: [
        {
          label: "Header form",
          code: `[mcp_servers.tranquility]\nurl = "${url}"\nhttp_headers = { Authorization = "${authorization}" }`,
        },
        {
          label: "Environment-token form",
          code: `[mcp_servers.tranquility]\nurl = "${url}"\nbearer_token_env_var = "TRANQUILITY_MCP_TOKEN"\n# export TRANQUILITY_MCP_TOKEN="<current token>"`,
        },
      ],
    },
    {
      id: "gemini-cli",
      title: "Gemini CLI",
      description: "Add the built-in Streamable HTTP server with the Gemini CLI.",
      blocks: [
        {
          code: `gemini mcp add --transport http --header "Authorization: ${authorization}" tranquility ${url}`,
        },
      ],
    },
    {
      id: "generic-http",
      title: "Generic Streamable HTTP",
      description:
        "Use Streamable HTTP and send Authorization: Bearer <token> on every request (replace <token> with the current token above).",
      blocks: [
        {
          code: `URL: ${url}\nTransport: Streamable HTTP\nHeader: Authorization: ${authorization}`,
        },
      ],
    },
    {
      id: "claude-desktop-stdio",
      title: "Claude Desktop (stdio bridge)",
      description:
        "Claude Desktop and claude.ai cloud connectors cannot reach 127.0.0.1. Use the local stdio tranquility-mcp bridge in claude_desktop_config.json instead of the HTTP server; configure one or the other, not both.",
      blocks: [
        {
          label: "claude_desktop_config.json",
          code: JSON.stringify(
            {
              mcpServers: {
                tranquility: {
                  command: "tranquility-mcp",
                },
              },
            },
            null,
            2,
          ),
        },
      ],
    },
  ];
}

export interface McpConnectHelpProps {
  url: string | null;
  token: string | null;
  status: McpServerStatus["status"];
  searchActive?: boolean;
}

function connectHelpMessage(status: McpServerStatus["status"]): string {
  switch (status) {
    case "starting":
      return "Starting Built-in MCP server… Client snippets will appear once it is running.";
    case "error":
      return "Built-in MCP server failed to start. Retry it above to generate copyable client snippets using the current URL and token.";
    case "running":
      return "Waiting for the Built-in MCP server URL and token before generating client snippets.";
    default:
      return "Turn on Built-in MCP server to generate copyable client snippets using the current URL and token.";
  }
}

export function McpConnectHelp({ url, token, status, searchActive = false }: McpConnectHelpProps) {
  const [open, setOpen] = useState(false);
  const [selectedClientId, setSelectedClientId] = useState("claude-code-cli");
  const [copied, setCopied] = useState<{
    key: string;
    url: string | null;
    token: string | null;
  } | null>(null);
  const copiedKey = copied && copied.url === url && copied.token === token ? copied.key : null;

  const expanded = open || searchActive;
  const canShowSnippets = status === "running" && Boolean(url) && Boolean(token);
  const snippets = canShowSnippets && url && token ? buildMcpClientSnippets(url, token) : [];
  const selectedSnippet =
    snippets.find((snippet) => snippet.id === selectedClientId) ?? snippets[0] ?? null;

  const handleCopy = async (key: string, text: string): Promise<void> => {
    const didCopy = await copyTextToClipboard(text);
    setCopied({
      key: didCopy ? key : `${key}:error`,
      url,
      token,
    });
  };

  return (
    <div data-testid="mcp-connect-help" className="border-t border-outline-variant/60 pt-2.5">
      <CollapsibleSection
        title="Connect an AI client"
        icon={Globe}
        open={expanded}
        onOpenChange={setOpen}
      >
        {expanded ? (
          <div className="flex flex-col gap-2.5">
            {canShowSnippets && selectedSnippet ? (
              <>
                <div
                  data-testid="mcp-connect-security-note"
                  role="note"
                  className="flex items-start gap-1.5 rounded-control border border-status-warn/40 bg-status-warn/10 px-2.5 py-2 font-ui text-label-md text-on-surface"
                >
                  <Icon icon={AlertCircle} size="xs" className="mt-0.5 shrink-0 text-status-warn" />
                  <span>{MCP_CONNECT_SECURITY_NOTE}</span>
                </div>
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="mcp-client-select"
                    className="font-label text-label-md text-on-surface"
                  >
                    AI client
                  </label>
                  <Select
                    id="mcp-client-select"
                    data-testid="mcp-client-select"
                    value={selectedSnippet.id}
                    onChange={(event) => setSelectedClientId(event.target.value)}
                  >
                    {snippets.map((snippet) => (
                      <option key={snippet.id} value={snippet.id}>
                        {snippet.title}
                      </option>
                    ))}
                  </Select>
                </div>
                <div
                  key={selectedSnippet.id}
                  data-testid={`mcp-snippet-${selectedSnippet.id}`}
                  className="flex flex-col gap-1.5"
                >
                  <Text variant="label-md" className="font-semibold">
                    {selectedSnippet.title}
                  </Text>
                  {selectedSnippet.description ? (
                    <Text variant="ui-md" tone="muted" className="text-label-md">
                      {selectedSnippet.description}
                    </Text>
                  ) : null}
                  {selectedSnippet.blocks.map((block, blockIndex) => {
                    const copyKey = `${selectedSnippet.id}-${blockIndex}`;
                    const copyLabel = block.label ?? selectedSnippet.title;
                    const feedback =
                      copiedKey === copyKey
                        ? "Copied"
                        : copiedKey === `${copyKey}:error`
                          ? "Clipboard unavailable."
                          : null;
                    return (
                      <div key={copyKey} className="flex flex-col gap-1">
                        {block.label ? (
                          <span className="font-ui text-label-md text-on-surface-variant">
                            {block.label}
                          </span>
                        ) : null}
                        <div className="relative">
                          <pre
                            data-testid={`mcp-snippet-code-${selectedSnippet.id}-${blockIndex}`}
                            className="m-0 overflow-x-auto rounded-control border border-outline-variant bg-surface-container-low p-2.5 pr-20 font-mono text-mono-sm text-on-surface"
                          >
                            <code>{block.code}</code>
                          </pre>
                          <Button
                            variant="utility"
                            size="sm"
                            data-testid={`mcp-snippet-copy-${selectedSnippet.id}-${blockIndex}`}
                            aria-label={`Copy ${copyLabel}`}
                            className="absolute right-1 top-1"
                            onClick={() => void handleCopy(copyKey, block.code)}
                          >
                            {feedback === "Copied" ? "Copied" : "Copy"}
                          </Button>
                        </div>
                        {feedback === "Clipboard unavailable." ? (
                          <output className="font-ui text-label-md text-status-warn">
                            Clipboard unavailable.
                          </output>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <Text variant="ui-md" tone="muted">
                {connectHelpMessage(status)}
              </Text>
            )}
          </div>
        ) : null}
      </CollapsibleSection>
    </div>
  );
}
