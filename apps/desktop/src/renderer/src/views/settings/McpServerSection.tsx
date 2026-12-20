import {
  AlertCircle,
  Button,
  Card,
  Icon,
  Modal,
  Network,
  Switch,
  Text,
} from "@tranquility/design-system";
import {
  type AppSettings,
  type McpServerStatus,
  type PartialAppSettings,
  STOPPED_MCP_SERVER_STATUS,
} from "@tranquility/shared";
import { useState } from "react";
import { InfoTooltip } from "../../components/InfoTooltip.js";
import { copyTextToClipboard } from "../../components/TextSelectionPopover.js";
import { MCP_TRANSPORT_GUIDANCE, McpConnectHelp } from "./McpConnectHelp.js";
import { shouldShowRow } from "./search.js";

export const MCP_SERVER_DESCRIPTION =
  "Let local AI apps like Claude Code, Cursor, VS Code, Codex, and Gemini CLI send text to Read-Aloud. Listens only on 127.0.0.1 and requires a bearer token. Tranquility must stay running.";
export const MCP_SERVER_SECURITY_WARNING =
  "Anyone with this URL and token can trigger Read-Aloud on this device; keep it private.";

export interface McpServerSectionProps {
  settings: AppSettings;
  mcpServerStatus?: McpServerStatus;
  mcpServerRetrying?: boolean;
  onRetryMcpServer?: () => void;
  mcpServerRegenerating?: boolean;
  onRegenerateMcpServerToken?: () => Promise<void> | void;
  onUpdateSettings: (patch: PartialAppSettings) => Promise<void> | void;
  searchQuery: string;
  sectionMatches: boolean;
}

function formatMcpServerStatus(status: McpServerStatus): string {
  switch (status.status) {
    case "starting":
      return "Starting…";
    case "running":
      return `Running at ${status.url ?? ""}`;
    case "error":
      return `Error: ${status.error ?? "Unknown error"}`;
    default:
      return "Stopped";
  }
}

/**
 * Built-in MCP server Settings section with switch, status, token controls, and client snippets.
 */
export function McpServerSection({
  settings,
  mcpServerStatus = STOPPED_MCP_SERVER_STATUS,
  mcpServerRetrying = false,
  onRetryMcpServer,
  mcpServerRegenerating = false,
  onRegenerateMcpServerToken,
  onUpdateSettings,
  searchQuery,
  sectionMatches,
}: McpServerSectionProps) {
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [tokenCopyFeedback, setTokenCopyFeedback] = useState<{
    token: string;
    message: string;
  } | null>(null);
  const [confirmingRegenerate, setConfirmingRegenerate] = useState(false);

  const mcpToken = mcpServerStatus.token ?? null;
  const mcpRunning = mcpServerStatus.status === "running";
  const tokenRevealed = Boolean(mcpToken && revealedToken === mcpToken);
  const copyFeedback =
    tokenCopyFeedback && tokenCopyFeedback.token === mcpToken ? tokenCopyFeedback.message : null;

  const handleCopyToken = async (): Promise<void> => {
    if (!mcpToken) {
      return;
    }
    const copied = await copyTextToClipboard(mcpToken);
    setTokenCopyFeedback({
      token: mcpToken,
      message: copied ? "Token copied." : "Clipboard unavailable.",
    });
  };

  const handleConfirmRegenerate = async (): Promise<void> => {
    if (!onRegenerateMcpServerToken || mcpServerRegenerating) {
      return;
    }
    await onRegenerateMcpServerToken();
    setConfirmingRegenerate(false);
  };

  const showStatus = shouldShowRow(
    searchQuery,
    sectionMatches,
    "Built-in MCP server",
    "MCP",
    "server",
    "Stopped",
    "Starting",
    "Running at",
    "Error",
    "Retry",
  );
  const showToken = shouldShowRow(
    searchQuery,
    sectionMatches,
    "Access token",
    "token",
    "Reveal",
    "Copy",
    "Regenerate token",
  );
  const showConnectHelp = shouldShowRow(
    searchQuery,
    sectionMatches,
    "Connect an AI client",
    "AI client",
    "Claude Code",
    "Claude Desktop",
    "Cursor",
    "VS Code",
    "Copilot",
    "Codex",
    "Gemini",
    "Streamable HTTP",
    "stdio",
    "tranquility-mcp",
    "client snippets",
  );

  return (
    <Card variant="shell" data-testid="mcp-server-section">
      <div data-testid="mcp-server-card" className="flex flex-col gap-gutter-sm">
        <div className="flex items-center justify-between gap-2 px-1.5 py-1">
          <div className="inline-flex min-w-0 items-center gap-2">
            <Icon icon={Network} size="sm" className="shrink-0 text-on-surface-variant" />
            <h2 className="m-0 truncate font-label text-[13px] font-semibold leading-snug text-on-surface">
              Built-in MCP server
            </h2>
            <InfoTooltip label="About Built-in MCP server">
              <span>{MCP_SERVER_DESCRIPTION}</span>
              <span data-testid="mcp-server-guidance">{MCP_TRANSPORT_GUIDANCE}</span>
            </InfoTooltip>
          </div>
          <Switch
            id="general-mcp-server"
            data-testid="general-mcp-server"
            aria-label="Built-in MCP server"
            checked={settings.general.mcpServerEnabled}
            onCheckedChange={(checked) =>
              void onUpdateSettings({ general: { mcpServerEnabled: checked } })
            }
          />
        </div>

        <div className="flex flex-col gap-2.5 px-2 py-1.5">
          {showStatus ? (
            <div className="flex items-center justify-between gap-2 font-ui text-label-md text-on-surface-variant">
              <output data-testid="mcp-server-status" className="font-ui text-label-md">
                {formatMcpServerStatus(mcpServerStatus)}
              </output>
              {mcpServerStatus.status === "error" ? (
                <Button
                  variant="utility"
                  size="sm"
                  disabled={mcpServerRetrying}
                  onClick={onRetryMcpServer}
                >
                  {mcpServerRetrying ? "Retrying…" : "Retry"}
                </Button>
              ) : null}
            </div>
          ) : null}

          {mcpRunning ? (
            <div
              data-testid="mcp-server-security-warning"
              role="note"
              className="flex items-start gap-1.5 rounded-control border border-status-warn/40 bg-status-warn/10 px-2.5 py-2 font-ui text-label-md text-on-surface"
            >
              <Icon icon={AlertCircle} size="xs" className="mt-0.5 shrink-0 text-status-warn" />
              <span>{MCP_SERVER_SECURITY_WARNING}</span>
            </div>
          ) : null}

          {mcpRunning && mcpToken && showToken ? (
            <div className="flex flex-col gap-1.5 border-t border-outline-variant/60 pt-2.5">
              <span className="font-label text-label-md text-on-surface">Access token</span>
              <div className="flex flex-wrap items-center gap-2">
                <code
                  data-testid="mcp-server-token"
                  className="min-w-0 flex-1 truncate rounded-control border border-outline-variant bg-surface-container-low px-2.5 py-1.5 font-mono text-mono-sm text-on-surface"
                >
                  {tokenRevealed ? mcpToken : "•".repeat(24)}
                </code>
                <Button
                  variant="utility"
                  size="sm"
                  data-testid="mcp-token-reveal"
                  aria-pressed={tokenRevealed}
                  onClick={() => setRevealedToken(tokenRevealed ? null : mcpToken)}
                >
                  {tokenRevealed ? "Hide" : "Reveal"}
                </Button>
                <Button
                  variant="utility"
                  size="sm"
                  data-testid="mcp-token-copy"
                  onClick={() => void handleCopyToken()}
                >
                  Copy
                </Button>
              </div>
              {copyFeedback ? (
                <output className="font-ui text-label-md text-on-surface-variant">
                  {copyFeedback}
                </output>
              ) : null}
              <div className="flex items-center gap-2">
                <Button
                  variant="utility"
                  size="sm"
                  data-testid="mcp-token-regenerate"
                  disabled={mcpServerRegenerating}
                  onClick={() => setConfirmingRegenerate(true)}
                >
                  Regenerate token
                </Button>
              </div>
            </div>
          ) : null}

          {showConnectHelp ? (
            <McpConnectHelp
              url={mcpServerStatus.url}
              token={mcpToken}
              status={mcpServerStatus.status}
              searchActive={searchQuery.trim().length > 0}
            />
          ) : null}
        </div>
      </div>

      <Modal
        open={confirmingRegenerate}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !mcpServerRegenerating) {
            setConfirmingRegenerate(false);
          }
        }}
        role="alertdialog"
        aria-labelledby="mcp-regenerate-title"
        closeOnEscape={!mcpServerRegenerating}
        closeOnBackdropClick={!mcpServerRegenerating}
        className="max-w-md"
      >
        <div className="flex flex-col gap-gutter-xs">
          <Text as="h2" id="mcp-regenerate-title" variant="title-md">
            Regenerate token?
          </Text>
          <Text variant="ui-md" tone="muted">
            This restarts the Built-in MCP server and immediately invalidates existing client
            tokens. Update your AI clients with the new token.
          </Text>
        </div>
        <div className="flex items-center justify-end gap-gutter-sm">
          <Button
            variant="tertiary"
            disabled={mcpServerRegenerating}
            onClick={() => setConfirmingRegenerate(false)}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            data-testid="mcp-token-regenerate-confirm"
            disabled={mcpServerRegenerating}
            onClick={() => void handleConfirmRegenerate()}
          >
            {mcpServerRegenerating ? "Regenerating…" : "Confirm regenerate"}
          </Button>
        </div>
      </Modal>
    </Card>
  );
}
