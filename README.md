# Tranquility

Cross-platform desktop voice and speech assistant built with a decoupled Electron + TypeScript desktop shell, a local Python FastAPI inference worker, a built-in loopback Streamable HTTP MCP server, and a stdio MCP bridge.

## Workspace Layout

- `apps/desktop`: Electron main process (hexagonal core, OS adapter interfaces, `SettingsStore`, `WorkerManager`, built-in MCP server, tray & floating overlay controllers), preload `contextBridge`, and Vite + React UI (`@tranquility/desktop`).
- `packages/shared`: Zod contracts for settings, provider descriptors, worker HTTP/WebSocket APIs, IPC channels, and shared JSON fixtures (`@tranquility/shared`).
- `packages/mcp-bridge`: Thin stdio MCP server and shared MCP tool definitions (`speak`, `speak_streaming`, `control`, `list_voices`) backed by the local worker HTTP/WebSocket API (`@tranquility/mcp-bridge`).
- `services/inference`: Python 3.12 FastAPI + Uvicorn inference worker (`tranquility-inference`) with `ProviderRegistry`, `ModelLifecycleManager`, `StreamingPlaybackQueue`, abstract `STTProvider` / `TTSProvider`, and deterministic mock providers.

## Prerequisites

- Node.js `>= 22`
- `pnpm >= 10`
- Python `>= 3.11` (workspace pinned to `3.12`)
- `uv`

## Setup

```bash
pnpm install
uv sync --directory services/inference --extra mlx
```

## Development & Mock Mode

Start the desktop app and local Python worker together in deterministic mock mode (`TRANQUILITY_MOCK_MODE=1`, requiring zero model weights or OS accessibility permissions):

```bash
pnpm dev
```

To attach the desktop shell to an already running inference worker:

```bash
TRANQUILITY_WORKER_URL=http://127.0.0.1:8765 \
TRANQUILITY_WORKER_TOKEN=your-dev-token \
pnpm dev
```

## macOS Distribution Packaging (Bundled Inference Runtime)

Build distributable ad-hoc signed macOS Apple Silicon `.app`, DMG, and ZIP artifacts on a macOS arm64 host with Xcode Command Line Tools (`swiftc`), `uv`, Node, and pnpm installed. From a fresh clone, build the workspace packages before packaging the desktop app:

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @tranquility/desktop dist:mac
```

`pnpm build` populates the workspace `dist/` exports consumed by the desktop build. `dist:mac` runs `electron-vite build` and `electron-builder --mac --arm64`. The `beforePack` hook (`apps/desktop/scripts/before-pack.cjs`) compiles the Swift macOS helper and runs `apps/desktop/scripts/bundle-inference-runtime.cjs`, which stages a relocatable inference runtime at `apps/desktop/build/inference/` containing:

- a uv-managed standalone CPython (`python/`), validated with `/usr/bin/lipo -archs` to be `arm64`;
- lock-reproducible dependencies from `services/inference/uv.lock` (exported with `uv export --locked --extra mlx --no-dev --no-emit-project` and installed with `--no-deps --require-hashes`) plus the local `tranquility-inference` package in `site-packages/`;
- the compiled Apple System Voices helper at `bin/tranquility-avspeech` (from `services/inference/native/tranquility-avspeech.swift`);
- `runtime.json` launch metadata.

The `mlx` extra includes the embedded `espeakng_loader` library/data used for Kokoro phonemization, so installed apps need neither `uv`, a system Python, nor a separately installed `espeak-ng` binary. Electron-builder ships the staged directory via `mac.extraResources` at `Tranquility.app/Contents/Resources/inference`. `beforePack` fails macOS packaging if the bundler cannot produce a runtime; unsupported macOS targets (non-arm64) are rejected and clear any stale `build/inference` output. Non-macOS targets skip helper compilation and bundling entirely, and their packaging configs do not include `build/inference`.

Packaged macOS builds resolve `Contents/Resources/inference` and launch `python/bin/python3` with an isolated environment (`PYTHONPATH=site-packages`, `PYTHONNOUSERSITE=1`, `PYTHONDONTWRITEBYTECODE=1`, and no inherited `PYTHONHOME`) so Python never writes bytecode into the signed bundle. Development mode continues to use `services/inference` with its `.venv` or `uv` fallback, and `TRANQUILITY_INFERENCE_DIR` / `TRANQUILITY_PYTHON_BIN` still override both modes independently.

### Ad-hoc signing and verification

`apps/desktop/electron-builder.yml` configures ad-hoc signing with `identity: "-"`, `hardenedRuntime: false`, and `notarize: false`. No Apple signing credentials or secrets are required or used. Electron-builder 26 signs through `@electron/osx-sign`, whose recursive `walkAsync` traversal discovers and signs Mach-O binaries under `Contents` (including the bundled Python executable, `libpython`, and the `.so`/`.dylib` libraries in `site-packages`) with an ad-hoc signature. `mac.binaries` additionally lists the top-level executables explicitly: `Contents/Resources/native/macos/tranquility-macos-helper`, `Contents/Resources/inference/python/bin/python3`, and `Contents/Resources/inference/bin/tranquility-avspeech`.

Expected `dist:mac` outputs on an arm64 macOS host are `dist/mac-arm64/Tranquility.app`, `dist/Tranquility-<version>-arm64.dmg`, and `dist/Tranquility-<version>-arm64-mac.zip` under `apps/desktop/`. Blockmaps may also be produced but are not published.

After packaging, verify the ad-hoc signed bundle, architecture, and containers from `apps/desktop`:

```bash
APP=dist/mac-arm64/Tranquility.app

# App signature and nested ad-hoc signatures (expect Signature=adhoc and TeamIdentifier=not set)
codesign --verify --deep --strict --verbose=2 "$APP"
for binary in \
  "$APP/Contents/MacOS/Tranquility" \
  "$APP/Contents/Resources/native/macos/tranquility-macos-helper" \
  "$APP/Contents/Resources/inference/bin/tranquility-avspeech" \
  "$APP/Contents/Resources/inference/python/bin/python3"; do
  codesign -dv --verbose=4 "$binary"
done
lipo -archs "$APP/Contents/MacOS/Tranquility"
lipo -archs "$APP/Contents/Resources/native/macos/tranquility-macos-helper"
lipo -archs "$APP/Contents/Resources/inference/bin/tranquility-avspeech"
lipo -archs "$APP/Contents/Resources/inference/python/bin/python3"
"$APP/Contents/Resources/inference/bin/tranquility-avspeech" voices

# Container integrity
hdiutil verify dist/Tranquility-*-arm64.dmg
unzip -tq dist/Tranquility-*-arm64-mac.zip
```

`spctl --assess` rejection and `xcrun stapler validate` failure are expected for ad-hoc builds and are not verification gates.

## macOS Read-Aloud Shortcut (Option+Fn / Option+S)

Selected-text Read-Aloud on macOS uses a directly spawned Swift helper (`apps/desktop/native/macos/tranquility-macos-helper.swift`) for the primary `Option+Fn` shortcut and keeps `Option+S` (`Alt+S`) registered through Electron `globalShortcut` as the fallback. The helper is compiled with `pnpm --filter @tranquility/desktop build:macos-helper`; see `apps/desktop/native/macos/README.md` for helper modes and manual verification.

Settings → General → **Read-Aloud Shortcut** shows the active shortcut, silent permission status, and explicit onboarding actions. Silent permission checks run at startup and when the Settings window regains focus; native prompts and System Settings deep links are only invoked when you click a permission button.

1. Grant Tranquility **Accessibility** in System Settings → Privacy & Security. Selection capture requires Accessibility, and macOS also exposes the PostEvent privilege used by the pasteboard copy fallback under Accessibility. Option+S capture still requires Accessibility even without Input Monitoring.
2. For `Option+Fn`, also grant **Input Monitoring** so the listen-only helper event tap can detect the chord.
3. Set System Settings → Keyboard → Press 🌐/fn key to → Do Nothing.
4. Restart Tranquility after changing permissions so the helper inherits the updated grants.

If Input Monitoring is not granted, Globe/Fn is remapped under Keyboard Shortcuts → Modifier Keys, the keyboard does not emit Fn, or the helper cannot start, Tranquility keeps working with the Option+S fallback and shows: “Option+Fn is unavailable. Using Option+S. Allow Input Monitoring and set Press 🌐/fn key to Do Nothing to use Option+Fn.”

Packaged builds compile and ad-hoc sign the nested helper as part of electron-builder's app signing pass; spawn it directly as a child process (never via `open`, `NSWorkspace`, or a launch agent) so macOS attributes TCC grants to Tranquility's responsible process. In `electron-vite dev`, grant permissions to the launcher/terminal or unsigned Electron binary rather than a packaged app identity.

## MCP Integration

Tranquility exposes the same four Read-Aloud tools (`speak`, `speak_streaming`, `control`, `list_voices`) over two local transports. Use one or the other in a given MCP client—do not configure both—so the client does not show duplicate tools or create competing callers against the shared Read-Aloud queue.

### Built-in Streamable HTTP server (primary)

For local MCP clients that support Streamable HTTP (Claude Code, Cursor, VS Code/Copilot, Codex, Gemini CLI, and generic SDK clients), the built-in server is the primary option:

1. Open **Settings → General** and turn on **Built-in MCP server**.
2. Tranquility listens only on `127.0.0.1` at `http://127.0.0.1:<port>/mcp` (preferring port `38471`, falling back to an ephemeral port if it is in use) and requires `Authorization: Bearer <token>` on every request. Tranquility must stay running; closing windows to the tray is fine.
3. Copy the current URL and token from the Built-in MCP server card. Keep the token private: “Anyone with this URL and token can trigger Read-Aloud on this device; keep it private.” Use **Reveal**/**Copy** to view or copy the token, and **Regenerate token** (with confirmation) to restart the listener, update the discovery file, and invalidate old client configs immediately.
4. The discovery file `mcp-server.json` is written beside `inference-worker.json` in the app user-data directory (`~/Library/Application Support/Tranquility` on macOS, `%APPDATA%\Tranquility` on Windows, `$XDG_CONFIG_HOME/Tranquility` or `~/.config/Tranquility` on Linux; override with `TRANQUILITY_MCP_DISCOVERY_FILE`). It is written atomically with the running URL, token, pid, and start time, and is removed when the server stops.
5. File permission caveats: on POSIX systems (macOS/Linux) the discovery and token files are created with mode `0600`. On Windows, `chmod` is not meaningful and protection relies on the per-user ACLs of your `%APPDATA%` profile; verify your ACLs if other accounts share the machine. On all platforms, processes running as the same user can read the token, so the token protects against other users, browser/DNS-rebinding, and accidental access—not malware already running as you.

Client configuration examples are shown below (replace `<port>` and `<token>`; Settings → **Connect an AI client** also provides copyable snippets generated from your current URL and token). Do not paste literal tokens into shared or committed configs: prefer environment variables or your client's secret prompt, and regenerate the token if it is exposed.

- Claude Code CLI:

  ```bash
  claude mcp add --transport http tranquility "http://127.0.0.1:<port>/mcp" --header "Authorization: Bearer $TRANQUILITY_MCP_TOKEN"
  ```

- Claude Code `.mcp.json` (keep local or expand `${TRANQUILITY_MCP_TOKEN}` from the environment):

  ```json
  {
    "mcpServers": {
      "tranquility": {
        "type": "http",
        "url": "http://127.0.0.1:<port>/mcp",
        "headers": {
          "Authorization": "Bearer ${TRANQUILITY_MCP_TOKEN}"
        }
      }
    }
  }
  ```

- Cursor (`~/.cursor/mcp.json`) / Copilot (`.mcp.json`) JSON:

  ```json
  {
    "mcpServers": {
      "tranquility": {
        "type": "http",
        "url": "http://127.0.0.1:<port>/mcp",
        "headers": {
          "Authorization": "Bearer ${env:TRANQUILITY_MCP_TOKEN}"
        }
      }
    }
  }
  ```

- VS Code (`.vscode/mcp.json`, prompts for the token via top-level `inputs`):

  ```json
  {
    "inputs": [
      {
        "id": "tranquility-mcp-token",
        "type": "promptString",
        "description": "Tranquility MCP bearer token",
        "password": true
      }
    ],
    "servers": {
      "tranquility": {
        "type": "http",
        "url": "http://127.0.0.1:<port>/mcp",
        "headers": {
          "Authorization": "Bearer ${input:tranquility-mcp-token}"
        }
      }
    }
  }
  ```

- Codex CLI (`~/.codex/config.toml`), environment-token form preferred for shared configs (or use `http_headers = { Authorization = "Bearer <token>" }` locally):

  ```toml
  [mcp_servers.tranquility]
  url = "http://127.0.0.1:<port>/mcp"
  bearer_token_env_var = "TRANQUILITY_MCP_TOKEN"
  ```

- Gemini CLI:

  ```bash
  gemini mcp add --transport http --header "Authorization: Bearer $TRANQUILITY_MCP_TOKEN" tranquility "http://127.0.0.1:<port>/mcp"
  ```

- Generic Streamable HTTP client: use the URL `http://127.0.0.1:<port>/mcp` and send `Authorization: Bearer <token>` on every request. Clients that only implement OAuth without custom headers cannot use this endpoint.

Troubleshooting: connection refused usually means the server is off or Tranquility is not running; HTTP `401` after rotating the token means the client still has the old token; if the port was busy, check the current URL shown in Settings; long `wait: true` calls can hit client tool timeouts (prefer `wait: false` plus `control`, or `speak_streaming` input chunks); if no voices are listed, check the selected Speech Engine/Model in Settings.

### stdio `tranquility-mcp` bridge (alternative for stdio-only clients)

The `tranquility-mcp` binary in `packages/mcp-bridge` remains the alternative for stdio-only clients, such as Claude Desktop's local `claude_desktop_config.json`, and for setups that prefer process-scoped stdio:

```json
{
  "mcpServers": {
    "tranquility": {
      "command": "tranquility-mcp"
    }
  }
}
```

The bridge reads `inference-worker.json`, validates loopback, and talks to the local inference worker. Configure one or the other in a client—not both.

Claude Desktop and claude.ai cloud custom connectors cannot reach `127.0.0.1`: cloud connectors connect from Anthropic's cloud infrastructure and require a publicly reachable HTTPS endpoint on port 443. Use the local stdio `tranquility-mcp` bridge for Claude Desktop, or use a local HTTP-capable client such as Claude Code with the built-in Streamable HTTP server.

## Build & Verification Commands

```bash
# Typecheck all TypeScript packages
pnpm typecheck

# Lint and format checks (Biome for TS/JS/JSON, Ruff for Python)
pnpm lint

# Run all Tier 1 & Tier 2 unit and contract/integration tests with coverage
pnpm test

# Production build (shared, mcp-bridge, Electron main/preload/renderer)
pnpm build

# Tier 3 Playwright Electron smoke test (launches app in mock mode)
pnpm test:e2e
```
