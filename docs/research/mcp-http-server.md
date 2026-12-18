# Hosting an Opt-In Loopback Streamable HTTP MCP Server from Electron Main

## Summary

Tranquility can host an opt-in, loopback-only **Streamable HTTP** MCP endpoint from the Electron main process using the already-installed `@modelcontextprotocol/sdk` (`1.32.2`, resolved by the `^1.6.1` range in `packages/mcp-bridge/package.json`). The endpoint should:

- bind only to `127.0.0.1` on a preferred port with an ephemeral-port fallback;
- require a per-install bearer token on every request, reject unexpected `Origin` and `Host` headers, and send no CORS headers;
- use **stateless** Streamable HTTP (`sessionIdGenerator: undefined`, `enableJsonResponse: true`) with a fresh `McpServer` + `StreamableHTTPServerTransport` per `POST /mcp`; return `405` for `GET`/`DELETE`;
- reuse the existing four-tool server factory (`speak`, `speak_streaming`, `control`, `list_voices`) through a `SpeechServicePort` adapter, preferring a desktop-main adapter over `AppController`/`TTSQueueCoordinator` so current **Settings** defaults and selected **Speech Engine**/**Model** are honored;
- expose the **General Settings** toggle (default off), live start/stop, running URL/token/help copy, and clean shutdown via the existing `before-quit` cleanup stack;
- write a separate `mcp-server.json` discovery file (mode `0600`, atomic rename, removed on stop) beside—not over—`inference-worker.json`;
- document **Streamable HTTP** client config for Claude Code, Cursor, VS Code/Copilot, Codex, and Gemini CLI, while explaining that Claude Desktop's cloud custom connectors cannot reach `127.0.0.1` and that the existing stdio `tranquility-mcp` bridge remains for stdio-only clients.

Two gaps need explicit implementation tickets:

1. `@tranquility/mcp-bridge` currently exposes only a side-effecting CLI entry (`dist/index.js` runs `main()` and attaches stdio) and has no subpath exports for `createMcpBridgeServer`/`TranquilityWorkerSpeechClient`; desktop also does not depend on it yet.
2. `speak_streaming` is **chunk input** into Read-Aloud, not chunk/audio output to the MCP client; whole-chunk reading uses `speak` (optionally `wait: true`), while sentence/audio progress out to the client would require new tools/resources/notifications not in the settled four-tool set.

---

## 1. Supported Server Transports and Exact API

### SDK version and transport support

- `packages/mcp-bridge/package.json:17` declares `"@modelcontextprotocol/sdk": "^1.6.1"`; `pnpm-lock.yaml:623,2860` resolves **`@modelcontextprotocol/sdk@1.32.2`** (`zod@3.25.76`).
- The installed SDK README states this is the **v1.x maintenance line** implementing MCP up to **`2025-11-25`**; v2 ships as `@modelcontextprotocol/server` and `@modelcontextprotocol/client`, and v1.x receives bug fixes/security updates for at least six months after v2's 2026-07-27 release ([installed README](https://github.com/modelcontextprotocol/typescript-sdk/blob/v1.x/README.md)).
- Installed `dist/esm/server/` confirms these server transports:
  - **Streamable HTTP (recommended)**: `StreamableHTTPServerTransport` in `@modelcontextprotocol/sdk/server/streamableHttp.js`, a Node `IncomingMessage`/`ServerResponse` wrapper around `WebStandardStreamableHTTPServerTransport` (`dist/esm/server/streamableHttp.d.ts`, `webStandardStreamableHttp.d.ts`). It supports POST requests, optional GET SSE streams, DELETE session termination, stateful or stateless sessions, JSON response mode, and optional resumability.
  - **stdio**: `StdioServerTransport` (`server/stdio.js`), already used by `packages/mcp-bridge/src/index.ts:1-10`.
  - **HTTP + SSE (legacy/deprecated)**: `SSEServerTransport` (`server/sse.d.ts`) is explicitly marked deprecated in favor of Streamable HTTP. Do not add it for a new server.
- The MCP `2025-11-25` transport spec defines only **stdio** and **Streamable HTTP** as standard transports; legacy HTTP+SSE is backwards compatibility only ([MCP Transports spec](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)).
- Installed SDK examples/SDK docs recommend Streamable HTTP, stateful or stateless, with one transport per session and idle/max limits for stateful servers ([v1.x docs/server.md](https://raw.githubusercontent.com/modelcontextprotocol/typescript-sdk/v1.x/docs/server.md)).

### Exact in-process TypeScript setup (stateless, recommended)

For this feature the endpoint only needs synchronous tool request/response (`speak`, `speak_streaming`, `control`, `list_voices`), never server-initiated notifications. **Stateless mode** avoids a session map, idle eviction, GET SSE streams, and session-hijack concerns. The SDK's client supports HTTP `405` on GET and ignores it (`dist/esm/client/streamableHttp.js` `_startOrAuthSse`).

The following shape was smoke-tested against the installed `1.32.2` SDK with a raw `node:http` server and `StreamableHTTPClientTransport`: raw `handleRequest(req, res)` parses the request body itself (no Express/body-parser required), `POST` returns JSON when `enableJsonResponse: true`, and the SDK client lists/calls tools successfully.

```ts
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createMcpBridgeServer } from "@tranquility/mcp-bridge/server"; // needs subpath export

const httpServer = createServer(async (req, res) => {
  // 1. Auth / Host / Origin checks here before touching the transport.
  // 2. Route only `/mcp`.
  if (req.method !== "POST") {
    res.writeHead(405, { "Content-Type": "application/json", Allow: "POST" });
    res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }));
    return;
  }

  const server = createMcpBridgeServer(speechPort); // fresh MCP server per request
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // stateless
    enableJsonResponse: true, // return application/json; omit for SSE-by-default
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res);
  } catch (err) {
    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null }));
    }
  } finally {
    if (!res.writableEnded) {
      // For JSON responses this is a no-op; still ensure cleanup on client aborts.
    }
    transport.close().catch(() => {});
    server.close().catch(() => {});
  }
});

httpServer.listen(preferredPort, "127.0.0.1");
```

Notes from the installed source:

- A stateless transport **cannot be reused across requests**; `WebStandardStreamableHTTPServerTransport` throws if `handleRequest` is called twice with `sessionIdGenerator === undefined` (`webStandardStreamableHttp.js`). Create a fresh `McpServer` + transport per POST.
- `StreamableHTTPServerTransport` requires a `McpServer` connected before `handleRequest`; `McpServer.connect` assumes ownership of the transport (`server/mcp.d.ts`).
- The transport rejects missing `Accept` headers (must include both `application/json` and `text/event-stream` for POST; `text/event-stream` for GET), rejects non-JSON `Content-Type`, defaults to SSE responses, and defaults `maxRequestBodySize` to `4 MiB` (`webStandardStreamableHttp.js`).
- `McpServer.registerTool` is the current API; existing `server.tool` calls in `packages/mcp-bridge/src/server.ts` work but are marked deprecated in `1.32.2`'s `server/mcp.d.ts`. Not a blocker for reusing the server.
- `McpServer` is created by `createMcpBridgeServer(speechPort)` in `packages/mcp-bridge/src/server.ts:61-149` and registers all four tools.

### Stateful alternative (if notifications/GET SSE are added later)

The installed SDK's `simpleStreamableHttp.ts` pattern ([v1.x example](https://raw.githubusercontent.com/modelcontextprotocol/typescript-sdk/v1.x/src/examples/server/simpleStreamableHttp.ts)):

1. On an initialization POST with no `mcp-session-id`, create `new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID(), onsessioninitialized, onsessionclosed })`, connect a fresh `McpServer`, and store the transport in a `Map<sessionId, Session>` inside `onsessioninitialized` (before handling).
2. Route later POST/GET/DELETE by `mcp-session-id`; unknown/expired IDs return `404`; non-initialization requests without an ID return `400`.
3. Track open responses/SSE streams so long-running calls are not evicted; enforce max sessions and idle timeout; on `transport.onclose`, remove from the map; close all transports on shutdown.
4. DELETE terminates a session and the transport; `getServer()` is per session because one `McpServer` owns one transport.

For a single-user loopback server with no server-initiated messages, stateless mode is smaller and less failure-prone; stateful is a later change if tool progress notifications or server-to-client requests become requirements.

---

## 2. Authentication and Security Boundary

### Loopback-only binding

- Bind explicitly to **`127.0.0.1`**: `httpServer.listen(port, "127.0.0.1")`. Do not bind `0.0.0.0`/`::`. The MCP transport spec's Security Warning says local servers **SHOULD** bind only to localhost (`127.0.0.1`) rather than all interfaces ([MCP Transports spec](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)).
- Use `http://127.0.0.1:<port>/mcp` in the discovery file and help copy. Avoid `localhost` in generated configs so clients do not resolve to IPv6 `::1` while the server listens only on IPv4.

### Origin, Host, CORS, and DNS rebinding

Primary guidance:

- MCP `2025-11-25` transport spec **MUST** validate `Origin` on all incoming connections; if `Origin` is present and invalid, respond **`403 Forbidden`**. It also recommends binding localhost and implementing authentication for all connections ([MCP Transports spec](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)).
- MCP Security Best Practices says local HTTP MCP servers should prevent unauthorized local usage by requiring an authorization token (or restricted IPC like Unix sockets), and specifically calls out localhost DNS rebinding ([MCP Security Best Practices](https://modelcontextprotocol.io/specification/2025-11-25/basic/security_best_practices)).
- The installed SDK documents DNS rebinding protection for localhost MCP servers via `createMcpExpressApp()`/`hostHeaderValidation()` (`dist/esm/server/express.d.ts`, `middleware/hostHeaderValidation.d.ts`, [v1.x server docs](https://raw.githubusercontent.com/modelcontextprotocol/typescript-sdk/v1.x/docs/server.md)).

Recommended request checks, in order, before routing to the transport:

1. **Host allowlist**: require `Host` to be `127.0.0.1:<port>` (optionally also `localhost:<port>` if manual configs use it; reject anything else with `403`). This blocks DNS rebinding even if a browser resolves an attacker domain to `127.0.0.1`.
2. **Origin**: reject **any** request carrying an `Origin` header (or allow only an explicit local origin if a browser UI is later added) with `403`. Non-browser MCP clients omit `Origin`; browsers/DNS-rebinding pages send one. Do not emit `Access-Control-Allow-Origin`; respond `405`/`403` to `OPTIONS` preflight. This is stricter than "only reject invalid Origin" and appropriate because no browser client is supported.
3. **Bearer auth**: require `Authorization: Bearer <token>` on every request; compare with `timingSafeEqual` after length check; return `401` with `WWW-Authenticate: Bearer` on missing/wrong token. Do not accept a token in the URL query string (MCP Authorization spec: access tokens **MUST NOT** be in URI query strings, [MCP Authorization spec](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)).
4. **Path/method**: only `/mcp`; only POST for the stateless endpoint; `405` for GET/DELETE; body size bounded (`maxRequestBodySize` default 4 MiB).

Important SDK caveats in `1.32.2`:

- `WebStandardStreamableHTTPServerTransportOptions.allowedHosts`, `allowedOrigins`, and `enableDnsRebindingProtection` are **deprecated** ("Use external middleware for host validation instead") in `dist/esm/server/webStandardStreamableHttp.d.ts`; defaults disable protection.
- If those options are used anyway: `allowedHosts` compares the full `Host` header (including port), `allowedOrigins` is only checked when the list is non-empty, and an absent `Origin` is allowed (`webStandardStreamableHttp.js:143-165`). So `allowedOrigins: []` does **not** reject origins. Explicit middleware in the main process is simpler and avoids Express for a single raw `node:http` server; `createMcpExpressApp()` is available through the SDK but adds an Express app just for host validation.
- `hostHeaderValidation`/`localhostHostValidation` validate hostname (port-agnostic) against `localhost`, `127.0.0.1`, `[::1]` (`middleware/hostHeaderValidation.js`); they do not check `Origin` or auth. The SDK does not provide built-in bearer token verification middleware for a static token — `requireBearerAuth` expects an OAuth token verifier (`server/auth/middleware`); a direct constant-time comparison is sufficient for this loopback static token and avoids implementing OAuth 2.1/DCR.
- MCP's Authorization spec is **optional** for implementations and describes OAuth 2.1 for HTTP; a local single-user static bearer token is not a full OAuth resource server. Document that clients which only implement OAuth (without custom headers) cannot use this endpoint; do not implement a local OAuth authorization server just for this feature.

### Secret/token lifecycle and storage

- Generate at least 32 random bytes (`randomBytes(32).toString("hex")` or base64url) — existing `WorkerManager` uses the same pattern for the inference worker (`apps/desktop/src/main/core/worker-manager.ts:119`).
- Prefer a **persistent token per installation** so users configure their MCP client once, with a "Regenerate token" action that invalidates existing client configs. Generate when the feature is first enabled, not on every launch. If a per-launch token is chosen instead, Settings must make copying the current URL + token obvious because saved client configs break after every restart.
- Storage options:
  - **Mode-`0600` file in `userData`** (consistent with `WorkerManager.writeDiscoveryFile`, `worker-manager.ts:206-229`): simple, works on all platforms, and is the same protection level as `inference-worker.json`. Good default.
  - **Electron `safeStorage`**: native OS encryption (macOS Keychain, Windows DPAPI, Linux secret store; Linux can fall back to `basic_text`). Installed Electron `34.5.8` only exposes synchronous `isEncryptionAvailable()/encryptString()/decryptString()` (`apps/desktop/node_modules/electron/electron.d.ts:10784`); latest Electron docs mark the sync API deprecated for removal in Electron 46 and recommend async `isAsyncEncryptionAvailable()/encryptStringAsync()/decryptStringAsync()` ([Electron safeStorage docs](https://www.electronjs.org/docs/latest/api/safe-storage)). On macOS safeStorage needs Keychain access/code signing consistency; don't use it as the only path on Linux without handling `basic_text`. Either way, the discovery file or Settings must still present the plaintext token to the user/client config, so OS encryption protects at-rest files, not other processes running as the same user.
- Never log the token; never embed it in the URL; remove secrets from copied error messages. Regenerating or disabling the endpoint should stop/restart the listener so old tokens are rejected immediately.

### Extension of `inference-worker.json` discovery pattern

Do **not** overwrite or add MCP fields to `inference-worker.json`; it has a different lifecycle (Python worker) and existing readers validate its schema (`packages/mcp-bridge/src/discovery.ts:10-15,102-172`). Reuse its mechanics in a separate MCP discovery file:

- Same directory resolution pattern as `resolveDiscoveryPath` (`discovery.ts:42-61`): macOS `~/Library/Application Support/Tranquility/...`, Windows `%APPDATA%\Tranquility/...`, Linux `$XDG_CONFIG_HOME/Tranquility/...` (or `~/.config/Tranquility/...`), with an env override. In desktop main, `runtime.userDataDir` (`app.getPath("userData")`, or `TRANQUILITY_USER_DATA_DIR` override, `bootstrap.ts:121-124`) is the authoritative directory; note `resolveDiscoveryPath` hardcodes `Tranquility` while dev/userData can differ, so the MCP file should be written under `runtime.userDataDir` and documented/overridable for tests (e.g. `TRANQUILITY_MCP_DISCOVERY_FILE`).
- Suggested path: `userData/mcp-server.json` (separate from `userData/inference-worker.json`).
- Atomic write + mode: create parent `recursive`, write temp `${path}.${pid}.${random}.tmp` with `mode: 0o600`, `chmodSync(0o600)` on non-Windows, `renameSync` into place; remove on stop; stale file from a crash is overwritten on next start (`worker-manager.ts:206-242`). Consider ensuring the userData directory itself is not group/world-readable where supported.
- Schema suggestion (versioned for future compatibility while staying compatible with existing field names):
  ```json
  {
    "version": 1,
    "url": "http://127.0.0.1:38471/mcp",
    "token": "…optional; omit if token is only shown in Settings…",
    "pid": 12345,
    "started_at": "2026-12-18T12:00:00.000Z"
  }
  ```
  If including `token`, consumers must validate loopback URL and non-blank token just like `discovery.ts:63-100`; if omitting `token`, only write the file as a local endpoint hint and get the token from Settings (or a helper). Existing `DiscoveryFileSchema` uses `z.object` (strips unknown keys), so adding `version` is safe for old readers if ever shared. Document that same-user processes can read mode-0600 files and therefore the token protects against other users/browser/DNS-rebinding and accidental access—not against malware already running as the user.

---

## 3. Port Selection, Conflict Handling, and Discovery File

### Port selection and conflicts

- Existing `defaultAllocateLoopbackPort()` (`worker-manager.ts:31-53`) binds port `0` on `127.0.0.1`, closes the probe server, then returns the port for a child process to bind later — a TOCTOU race that is hard to avoid for a spawned Python process. For an in-process Node MCP server, avoid that race: call `httpServer.listen(preferredPort, "127.0.0.1")` directly and read `httpServer.address().port` after `"listening"`.
- Prefer a **stable default high loopback port** (e.g. one chosen constant or optional setting) so saved MCP client configs survive normal restarts. Handle `EADDRINUSE` by retrying `listen(0, "127.0.0.1")` (or a small fallback port list) and publishing the actual URL in Settings/discovery file. If a conflict falls back to an ephemeral port, Settings should clearly show the new URL and copyable config so the user can update the client; do not silently fail.
- Also handle other listen errors (`EACCES`, `EADDRNOTAVAIL`) without crashing the app: mark MCP status as error, log without secrets, leave the toggle state accurate, and do not write a discovery file.
- One port per app instance; Tranquility currently does not call `app.requestSingleInstanceLock()` and allows multiple instances. With a fixed preferred port, a second instance will hit `EADDRINUSE` and fall back to ephemeral; with separate `mcp-server.json` files in the same `userData`, instances would overwrite each other's discovery file. Either make the MCP file instance-specific/dynamic or add single-instance handling in a separate ticket; at minimum document the limitation.
- On stop: call `httpServer.close()`, close all active transports (for stateful SSE streams), and use `httpServer.closeAllConnections()`/tracked-socket destruction if clients hold keep-alive connections; wait with a short timeout. Remove `mcp-server.json` before/after closing. `httpServer.unref()` is not needed in Electron main and would not stop the app quitting.

### Coexistence with stdio `tranquility-mcp`

- The stdio bridge is a separate process spawned by the MCP client; it reads `inference-worker.json`, validates loopback, checks `/health`, and caches a `TranquilityWorkerSpeechClient` (`packages/mcp-bridge/src/index.ts`, `src/client.ts:445-489`, `src/discovery.ts:102-172`). It remains the option for stdio-only clients (including Claude Desktop local config) and for users who prefer process-scoped stdio over a local HTTP endpoint.
- The built-in HTTP endpoint runs inside the Electron main process, shares the same `WorkerManager`/worker and speech playback queue, and does not need the stdio bridge binary. Its discovery file is separate; both discovery files can exist simultaneously (`inference-worker.json` for stdio bridge/worker, `mcp-server.json` for HTTP server).
- Both expose the same four tools and share `policy: interrupt`/append semantics and desktop audio playback. Configuring both in the same MCP client produces duplicate tools and competing callers; help copy should say "use one or the other" and explain the difference (stdio bridge needs the `tranquility-mcp` command installed; HTTP server is built into running Tranquility and needs URL + header).
- Only one worker/player active at a time per app; `speak` and the first `speak_streaming` interrupt active playback (including Reading Room playback), while `speak_streaming` with `session_id` appends. This is existing behavior (`packages/mcp-bridge/src/server.ts`, `client.ts:201-370`, `apps/desktop/src/main/core/tts-coordinator.ts:283-...`).

---

## 4. Lifecycle in Electron Main

### Settings shape and toggle

- Add a General setting default off in `packages/shared/src/settings.ts:22-27`, e.g. `mcpServerEnabled: z.boolean().default(false)`. Existing `SettingsStore.update` merges/validates, writes atomically, and notifies subscribers (`settings-store.ts:67-97`); `AppController.updateSettings` is where live side effects for other General toggles run (`app-controller.ts:210-227`), and `registerIpcHandlers` broadcasts settings changes to renderer windows (`ipc-handlers.ts:47-50,185-186`). Wire start/stop either in `AppController.updateSettings` via a callback (matching overlay/dock/theme) or by subscribing to `settingsStore` in bootstrap.
- Add the switch in `GeneralSection.tsx` (nested **Settings** card pattern and search keywords in `settings/search.ts`), plus status/details. If status/error/URL/token are needed in the renderer, add a small IPC/state surface rather than hiding them in main logs.

### Startup, live toggle, and shutdown

- In `bootstrapApplication()` (`apps/desktop/src/main/index.ts:64-252`), after `workerManager.start()` and `SettingsStore` load:
  1. Build the speech adapter and `McpHttpServerController` (or similar) with `initialSettings.general.mcpServerEnabled`.
  2. If enabled, `await start()` (handle failure without aborting app bootstrap) else leave stopped; publish status.
  3. Subscribe to settings changes so toggling starts/stops live; serialize start/stop operations (a toggle while starting/stopping must not leave two listeners or a stale discovery file).
  4. Register cleanup with `cleanupSteps` **late enough that LIFO order stops MCP before `appController.dispose()` and `workerManager.stop()`** (`index.ts:85,148,265-274`). The existing stack pops latest-pushed first; push MCP stop after `appController`/`workerClient` setup so in-flight requests can finish/close before the worker and HTTP client are torn down. Stop sequence: stop accepting connections/remove discovery file → close transports/SSE streams → close HTTP server with timeout → clear in-memory token references if desired.
- **Quit behavior**: `before-quit` prevents default, sets `isQuitting`, runs all cleanup steps, then `app.exit(0)` (`index.ts:265-274`). Adding MCP stop to `cleanupSteps` ensures clean shutdown and discovery-file removal on Cmd+Q/tray Quit. Cleanup errors are caught and logged by `runCleanupSteps`.
- **Tray-resident / windows closed**: `app.on("window-all-closed", () => {})` deliberately keeps the app alive (`index.ts:261-263`; Electron docs: subscribing lets you control quit behavior, [Electron app docs](https://www.electronjs.org/docs/latest/api/app)). `SettingsWindowController` intercepts close and hides rather than destroys the window (`settings-window.ts:77-84`), so the hidden main renderer stays alive; `AppShell`'s `WebAudioPlaybackHost` remains subscribed to `TTS_AUDIO_FRAME` (`AppShell.tsx:82-150`) and audio continues while tray-resident. The MCP server therefore should remain running while the app process is alive, independent of visible windows; closing all windows must **not** stop it. If a renderer is reloaded/crashed, `audioHostConnected` becomes false (`tts-coordinator.ts`/`ipc-handlers.ts:89-122`): worker stream events still update state, but no renderer audio host plays synthesized frames; the server should not crash and can continue returning tool results. Reopening via tray/macOS `activate` restores UI (`index.ts:254-259`).
- **Multiple windows**: Reader windows closing call `appController.handleReaderWindowClosed(bookId)` -> cancels speech owned by that book (`index.ts:186-201`, `tts-coordinator.ts:...`). MCP-started sessions have `ownerBookId = null` (same as existing stdio MCP sessions, see tests/comments in `apps/desktop/tests`), so closing a book does not cancel MCP speech; the settings/main window hide remains alive. Turning the MCP toggle off should stop accepting new calls and close sessions; whether it also cancels currently playing MCP speech is a product decision—if desired, track session IDs created via the MCP adapter and cancel them, but do not cancel unrelated Reading Room playback.
- **Start failure and retry**: surface bind errors in Settings (e.g. "Could not start MCP server: port in use/other error"); allow toggle off/on to retry; never write a discovery file or leave half-started listeners. On startup, if `isQuitting` becomes true while awaiting start, abort/stop immediately (same pattern as worker start checks at `index.ts:87,239,248`).

---

## 5. Common MCP Clients and Help/UX Copy

### Local clients that can connect to a loopback Streamable HTTP endpoint

All of these support Streamable HTTP with static request headers:

| Client | Configuration | Source |
| --- | --- | --- |
| **Claude Code** (CLI and Desktop Code tab share MCP config) | `claude mcp add --transport http tranquility http://127.0.0.1:<port>/mcp --header "Authorization: Bearer <token>"`; JSON entry uses `"type": "http"` (or alias `streamable-http`), `"url"`, `"headers"`. | [Claude Code MCP docs](https://docs.claude.com/en/docs/claude-code/mcp), [Desktop shared config](https://code.claude.com/docs/en/desktop) |
| **Cursor** | `mcp.json` (`~/.cursor/mcp.json` or `.cursor/mcp.json`): `mcpServers.<name>` with `"url"` and `"headers": { "Authorization": "Bearer ..." }`; env interpolation like `${env:VAR}` supported. | [Cursor MCP docs](https://cursor.com/docs/context/mcp) |
| **VS Code / Copilot** | Editor-managed `.vscode/mcp.json` uses top-level `"servers"` with `"type": "http"`, `"url"`, `"headers"` (supports `${input:...}` secret prompt). Native Copilot portable config uses `"mcpServers"` in `.mcp.json` or `~/.copilot/mcp-config.json`, `"type": "http"`, `"url"`, `"headers"` with `${NAME}` env references (don't commit literal tokens). | [VS Code MCP docs](https://code.visualstudio.com/docs/agent-customization/mcp-servers), [MCP configuration reference](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) |
| **Codex CLI / ChatGPT desktop** | `~/.codex/config.toml`: `[mcp_servers.tranquility]` `url = "http://127.0.0.1:<port>/mcp"`, `bearer_token_env_var = "TRANQUILITY_MCP_TOKEN"` (sends `Authorization: Bearer`) or `http_headers = { ... }`; also supports OAuth if present. | [Codex MCP docs](https://developers.openai.com/codex/mcp/) |
| **Gemini CLI** | `~/.gemini/settings.json`: `mcpServers.<name>` with `"httpUrl": "http://127.0.0.1:<port>/mcp"` and `"headers": { "Authorization": "Bearer ..." }`; or `gemini mcp add --transport http --header "Authorization: Bearer ..." tranquility <url>`. (`url` is legacy SSE; use `httpUrl` for Streamable HTTP.) | [Gemini CLI MCP docs](https://github.com/google-gemini/gemini-cli/blob/main/docs/tools/mcp-server.md) |
| **Generic SDK client** | `StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: "Bearer ..." } } })`; installed SDK headers logic is in `client/streamableHttp.js`. | [v1.x client docs](https://raw.githubusercontent.com/modelcontextprotocol/typescript-sdk/v1.x/docs/client.md) |

**Claude Desktop / claude.ai custom connectors cannot reach loopback**: custom connectors connect from Anthropic's cloud infrastructure, require a publicly reachable server on HTTPS port 443 (no non-443 ports), and are a separate mechanism from local `claude_desktop_config.json` stdio servers ([Claude Help Center custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)). Use Claude Code/Desktop Code tab shared HTTP config, another local client, or the existing stdio `tranquility-mcp` bridge for Claude Desktop local config. Do not claim HTTP server works with Claude Desktop custom connectors.

### General Settings + help UX

Recommended **General Settings** controls (below the existing General card or a new nested card, following `GeneralSection.tsx`/design-system `Switch`/`Card`/`Copy` patterns):

- **Switch**: `Built-in MCP server` — default off; label/subtext: "Let local AI apps like Claude Code, Cursor, VS Code, Codex, and Gemini CLI send text to Read-Aloud. Listens only on 127.0.0.1 and requires a bearer token. Tranquility must stay running." Add search terms `MCP`, `server`, `Claude Code`, `Cursor`, `Codex`, `Gemini`.
- **When enabled**: status row (`Running at http://127.0.0.1:<port>/mcp`, or error text with Retry/off); **token** field masked by default with Reveal/Copy; **Regenerate token** action with confirmation; warning "Anyone with this URL and token can trigger Read-Aloud on this Mac; keep it private." Optional "Open discovery file location"/"Copy discovery path" for advanced users.
- **Connection help / snippets**: copyable tabs or expandable sections generated from current URL + token:
  - Claude Code command (`claude mcp add ... --header ...`), and Claude Code JSON `.mcp.json` snippet.
  - Cursor/VS Code/Copilot JSON snippet with `Authorization` header (show env-var placeholder variant for shared configs, avoiding literal token).
  - Codex TOML snippet using `bearer_token_env_var` (or `http_headers`).
  - Gemini CLI command (`gemini mcp add --transport http --header ...`).
  - Generic note: "Use Streamable HTTP; send `Authorization: Bearer <token>` on every request. Don't paste the token into shared/committed config; prefer environment variables or your client's secret prompt."
- **Explanation/caveat**: mention existing stdio `tranquility-mcp` bridge remains for stdio-only clients (e.g. Claude Desktop local config) and both use the same Read-Aloud queue; don't configure both in one client. Note local-only: Tranquility must be running and windows can be closed to tray.
- Update `README.md` MCP section (currently only mentions stdio bridge) or add a help doc linked from Settings; include troubleshooting (server off → connection refused; token rotated → 401, update client header; port conflict fallback → check Settings URL; `wait: true` tool timeout; Read-Aloud model not ready → `list_voices`/Settings).

---

## 6. Reusing Tools, Speech Clients, and Gaps

### Existing tools (already implemented and reusable)

`packages/mcp-bridge/src/server.ts:61-149` creates the server with:

- **`speak`**: `text`, optional `voice_id`, `speed`, `language`, `instruct`, `wait`; forwards to `SpeechServicePort.speak` with `policy: "interrupt"` and `wait: args.wait ?? false`. Returns JSON text content with `SpeechResult` (`sessionId`, `status`, `sentenceCount`, optional `errorMessage`), `isError` when `status === "error"`. With `wait: false` returns as soon as the worker queues/starts; with `wait: true` the client (`TranquilityWorkerSpeechClient.speakAndWait`, `client.ts:226-360`) opens a separate WS `/v1/tts/stream?audio=false` and waits for a terminal event (completed/cancelled/error; 30s inactivity timeout). This is the **whole-chunk read** tool.
- **`speak_streaming`**: `text`, optional `session_id`, `voice_id`, `speed`, `language`, `instruct`; calls `speakStreaming`, which sets `policy: "append"` when `session_id` is supplied and `"interrupt"` otherwise (`client.ts:362-370`, tested in `packages/mcp-bridge/test/mcp-bridge.test.ts`). Returns immediately with session metadata. This is **input streaming**: an external model sends text chunks one call at a time, appending them to the active Read-Aloud session. Omitting `session_id` starts a new session (interrupts active playback); appending to a cancelled/unknown session returns an MCP error (worker 404/unknown session). It does **not** stream text/audio chunks back to the MCP client.
- **`control`**: `action` enum `pause | resume | cancel | skip_next`, optional `session_id`; returns `TTSControlResponse` (`session_id`, `status`, `sentence_index`). Note desktop/domain supports `seek_sentence` (`packages/shared/src/api.ts:159-185`) but the MCP tool schema only exposes the four actions; keep parity with existing tool set unless product wants more.
- **`list_voices`**: optional `engine_id`; returns active engine/model, engines, voices, supported languages; unknown engine returns `isError`.

All tool outputs are single JSON text content blocks; errors are returned as `isError: true` and thrown errors become text errors (`server.ts:37-59,67-147`). The four tools share no state except worker playback.

### Gaps: whole chunk vs streaming output

- **Whole chunk**: `speak` with a long text works; the worker splits text into sentences and plays them; `wait: false` returns quickly, `wait: true` holds the tool call open until speech finishes. Long `wait: true` calls are subject to MCP client tool timeouts (e.g. Codex default 60s per docs) and reader model load time; docs should recommend `wait: false` + `control` or `speak_streaming` for large text, and use `wait: true` for short chunks where completion acknowledgement is useful.
- **Streaming input**: repeated `speak_streaming` calls with `session_id` keep appending sentences; useful for an AI model generating text incrementally. It cannot report progress/sentence events or return synthesized audio; `control` can at best poll/act on playback.
- **Streaming output/audio**: existing tools return JSON only, not audio content blocks, resources, or SSE notifications/progress. MCP Streamable HTTP's SSE transport could carry notifications, and MCP tools can return `audio` content, but neither is exposed by the current four-tool set. If the requirement is external clients receiving audio or sentence-by-sentence output, that is a new tool/resource/notification design, not reuse of `speak_streaming`. The settled Sprint 3 scope is reading/streaming chunks **into** Read-Aloud, so document the wording explicitly in UI/README to avoid misleading users.

### Reusing `TranquilityWorkerSpeechClient` / `DiscoveringSpeechClient` — gaps and recommendation

`SpeechServicePort` (`packages/mcp-bridge/src/client.ts:69-74`) is the seam; `createMcpBridgeServer` depends only on it, and existing tests cover it through `InMemoryTransport`.

Options in Electron main (where `WorkerManager` already knows `baseUrl` and worker `token`):

1. **Direct `TranquilityWorkerSpeechClient` reuse**: construct with `{ baseUrl: workerInfo.baseUrl, token: workerInfo.token, defaultProviderId, defaultModelId }`, pass to `createMcpBridgeServer`. Pros: same behavior as stdio bridge, minimal new code. Gaps:
   - Constructor defaults `defaultProviderId`/`defaultModelId` to `mock-tts`/`mock-tts-qwen-warm` (`client.ts:122-123`). `ensureTtsReady()` only checks `health.active_tts.state === "ready"` (`client.ts:150-199`); it does not verify the active provider/model matches Settings. If the model is unloaded, it loads the constructor defaults, which can load the mock model instead of the user's selected **Speech Engine**/**Model**.
   - It does not apply desktop Settings defaults (`tts.voiceId`, `speed`, `pitch`, `volume`, `sentencePauseMs`, `providerConfig`, `instruct`, `expressiveness`) the way `TTSQueueCoordinator` does (`tts-coordinator.ts:268-...`); omitted tool args go directly to the worker.
   - A cached client's default provider/model does not update when Settings change; you would need to recreate the client or add a settings-aware wrapper.
   - It duplicates HTTP/WS client logic already in `apps/desktop/src/main/core/worker-client.ts` (`InferenceWorkerClient` has `/v1/tts/speak`, `/v1/tts/control`, providers/health, and persistent metadata/audio WS streams).
   - Despite this, direct worker calls are visible to desktop: `InferenceWorkerClient` subscribes to worker streams (`worker-client.ts:338-365`) and `TTSQueueCoordinator` handles external sessions with `ownerBookId = null` (see existing tests), so overlay and renderer audio playback work.
2. **Desktop-main `SpeechServicePort` adapter over `AppController`/`TTSQueueCoordinator`** (recommended): wrap `appController.speak`/`controlSpeech` (or `tts.speakText`/`tts.control`) and `workerClient`/`providers` for `listVoices`; implement `speak` mapping to `SpeechResult` and `wait: true` via existing worker stream/coordinator terminal events or the worker client's speak/stream helper `speakStreaming` mapping to `speakText({ ...request, policy: session_id ? "append" : "interrupt", session_id })`. Pros: reuses `ensureTtsModelReady()` with current Settings provider/model/config (`tts-coordinator.ts:268-279`), honors chosen Voice/speed/pitch/volume/pause/instruct defaults, keeps overlay/owner/stale-request behavior consistent with Reading Room and shortcut, and avoids a second worker client dependency. Cons: small adapter code; `TTSQueueCoordinator` currently has no public `wait`/terminal-event promise and no settings-agnostic result mapping, so adding a narrow wait helper or using `TranquilityWorkerSpeechClient` only for wait is needed. Note `TTSQueueCoordinator.speakText` returns `TTSSpeakResponse` (`status: queued|started`), while `SpeechResult` in mcp-bridge includes terminal statuses; mapping/extension is required. Keep `speak` tool behavior/result shape identical between stdio and HTTP.
3. **Module/package gaps blocking reuse**:
   - `packages/mcp-bridge/src/index.ts` has a shebang and calls `main()` at import time; `packages/mcp-bridge/package.json` has `"main": "./dist/index.js"` and no `"exports"` map. Importing `@tranquility/mcp-bridge` from desktop main would execute the stdio CLI! Add subpath exports (e.g. `"./server": { "types": "./dist/server.d.ts", "import": "./dist/server.js" }`, `"./client"`, `"./discovery"`) and keep root `index.js` as the CLI bin; or split CLI entry from library entry.
   - `apps/desktop/package.json` currently depends on neither `@tranquility/mcp-bridge` nor `@modelcontextprotocol/sdk`. Add `@tranquility/mcp-bridge` (workspace) as a runtime dependency; it will bring the SDK transitively, but desktop's `electron-vite` `externalizeDepsPlugin` (`apps/desktop/electron.vite.config.ts`) treats dependencies as external, so packaging must include `packages/mcp-bridge/dist` and SDK runtime deps (or build/bundle them appropriately). Rebuild `@tranquility/mcp-bridge` after source edits (`pnpm --filter @tranquility/mcp-bridge build`) similar to `@tranquility/shared` note in AGENTS.md; check TS project references/build order.
   - `packages/mcp-bridge/src/server.ts` uses `server.tool` (deprecated in installed `1.32.2`) and `zod` v3 shapes; it works today but migrating to `registerTool` can be done later if needed.
   - If using `@tranquility/mcp-bridge/server` with `createMcpBridgeServer`, no changes to tool schemas or names are needed; both stdio and HTTP share the same implementation and tests.

---

## Recommended implementation checklist (for follow-up tickets)

1. Add `general.mcpServerEnabled` (default `false`) to shared settings + General Settings UI/help/copy.
2. Add `@tranquility/mcp-bridge` subpath exports (`./server`, `./client`, optionally `./discovery`) and desktop runtime dependency.
3. Implement `McpHttpServer` in desktop main:
   - choose/prefer port + `127.0.0.1` bind + `EADDRINUSE` fallback;
   - bearer token auth (persistent secret, regenerate), Host/Origin rejection, no CORS;
   - stateless Streamable HTTP (`sessionIdGenerator: undefined`, `enableJsonResponse: true`), fresh `McpServer` + transport per POST; 405 GET/DELETE; body-size limit;
   - `SpeechServicePort` adapter over `AppController`/`TTSQueueCoordinator` (or settings-aware worker client);
   - separate `mcp-server.json` discovery file mode 0600 atomic write/remove;
   - status/error/URL/token surface for Settings.
4. Wire startup when enabled, live toggle start/stop, cleanup stack ordering, tray-resident behavior, and quit cleanup.
5. Document client configs (Claude Code, Cursor, VS Code/Copilot, Codex, Gemini CLI), existing stdio bridge coexistence, Claude Desktop loopback caveat, and tool semantics (`speak` whole chunk vs `speak_streaming` input chunks; no audio output).

---

## Primary Sources

- Repo code/config (inspected at `origin/ready-for-release` commit `29333ef`):
  - `packages/mcp-bridge/package.json`, `pnpm-lock.yaml`
  - `packages/mcp-bridge/src/{server,client,discovery,index}.ts`, tests
  - `packages/shared/src/{settings,api}.ts`
  - `apps/desktop/src/main/{index,bootstrap,ipc-handlers}.ts`, `core/{worker-manager,worker-client,tts-coordinator,app-controller,settings-store}.ts`, `windows/{settings-window,tray-controller}.ts`
  - `apps/desktop/src/renderer/src/{AppShell.tsx,views/settings/GeneralSection.tsx}`
- Installed package types/source:
  - `@modelcontextprotocol/sdk@1.32.2`: `README.md`, `dist/esm/server/{streamableHttp,webStandardStreamableHttp,express,sse,stdio,mcp}.d.ts/js`, `dist/esm/server/middleware/hostHeaderValidation.*`, `dist/esm/client/{streamableHttp,index}.*`
  - Electron `34.5.8`: `electron.d.ts` (`SafeStorage`)
- Official MCP specification:
  - [Transports (2025-11-25)](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)
  - [Authorization (2025-11-25)](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)
  - [Security Best Practices (2025-11-25)](https://modelcontextprotocol.io/specification/2025-11-25/basic/security_best_practices)
  - [Connect to local MCP servers](https://modelcontextprotocol.io/docs/develop/connect-local-servers)
  - [Connect to remote MCP servers](https://modelcontextprotocol.io/docs/develop/connect-remote-servers)
- TypeScript SDK v1.x docs/examples:
  - [README](https://github.com/modelcontextprotocol/typescript-sdk/blob/v1.x/README.md)
  - [docs/server.md](https://raw.githubusercontent.com/modelcontextprotocol/typescript-sdk/v1.x/docs/server.md)
  - [docs/client.md](https://raw.githubusercontent.com/modelcontextprotocol/typescript-sdk/v1.x/docs/client.md)
  - [simpleStreamableHttp.ts](https://raw.githubusercontent.com/modelcontextprotocol/typescript-sdk/v1.x/src/examples/server/simpleStreamableHttp.ts)
  - [simpleStatelessStreamableHttp.ts](https://raw.githubusercontent.com/modelcontextprotocol/typescript-sdk/v1.x/src/examples/server/simpleStatelessStreamableHttp.ts)
- Electron docs:
  - [app lifecycle/events](https://www.electronjs.org/docs/latest/api/app)
  - [safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage)
  - [Security checklist](https://www.electronjs.org/docs/latest/tutorial/security)
- Client configuration docs:
  - [Claude Code MCP](https://docs.claude.com/en/docs/claude-code/mcp)
  - [Claude Desktop shared config](https://code.claude.com/docs/en/desktop)
  - [Claude custom connectors (remote/cloud caveat)](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
  - [Cursor MCP](https://cursor.com/docs/context/mcp)
  - [VS Code MCP servers](https://code.visualstudio.com/docs/agent-customization/mcp-servers) and [MCP configuration reference](https://code.visualstudio.com/docs/agents/reference/mcp-configuration)
  - [Codex MCP](https://developers.openai.com/codex/mcp/)
  - [Gemini CLI MCP servers](https://github.com/google-gemini/gemini-cli/blob/main/docs/tools/mcp-server.md)
