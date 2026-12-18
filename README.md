# Tranquility

Cross-platform desktop voice and speech assistant built with a decoupled Electron + TypeScript desktop shell, a local Python FastAPI inference worker, and a stdio MCP bridge.

## Workspace Layout

- `apps/desktop`: Electron main process (hexagonal core, OS adapter interfaces, `SettingsStore`, `WorkerManager`, tray & floating overlay controllers), preload `contextBridge`, and Vite + React UI (`@tranquility/desktop`).
- `packages/shared`: Zod contracts for settings, provider descriptors, worker HTTP/WebSocket APIs, IPC channels, and shared JSON fixtures (`@tranquility/shared`).
- `packages/mcp-bridge`: Thin stdio MCP server exposing `speak` and `speak_streaming` backed by the local worker HTTP/WebSocket API (`@tranquility/mcp-bridge`).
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

## macOS Read-Aloud Shortcut (Option+Fn / Option+S)

Selected-text Read-Aloud on macOS uses a directly spawned Swift helper (`apps/desktop/native/macos/tranquility-macos-helper.swift`) for the primary `Option+Fn` shortcut and keeps `Option+S` (`Alt+S`) registered through Electron `globalShortcut` as the fallback. The helper is compiled with `pnpm --filter @tranquility/desktop build:macos-helper`; see `apps/desktop/native/macos/README.md` for helper modes and manual verification.

Settings → General → **Read-Aloud Shortcut** shows the active shortcut, silent permission status, and explicit onboarding actions. Silent permission checks run at startup and when the Settings window regains focus; native prompts and System Settings deep links are only invoked when you click a permission button.

1. Grant Tranquility **Accessibility** in System Settings → Privacy & Security. Selection capture requires Accessibility, and macOS also exposes the PostEvent privilege used by the pasteboard copy fallback under Accessibility. Option+S capture still requires Accessibility even without Input Monitoring.
2. For `Option+Fn`, also grant **Input Monitoring** so the listen-only helper event tap can detect the chord.
3. Set System Settings → Keyboard → Press 🌐/fn key to → Do Nothing.
4. Restart Tranquility after changing permissions so the helper inherits the updated grants.

If Input Monitoring is not granted, Globe/Fn is remapped under Keyboard Shortcuts → Modifier Keys, the keyboard does not emit Fn, or the helper cannot start, Tranquility keeps working with the Option+S fallback and shows: “Option+Fn is unavailable. Using Option+S. Allow Input Monitoring and set Press 🌐/fn key to Do Nothing to use Option+Fn.”

Packaged builds must compile and sign the nested helper with the same Developer ID Application identity, hardened runtime options, and notarization pass as Tranquility; spawn it directly as a child process (never via `open`, `NSWorkspace`, or a launch agent) so macOS attributes TCC grants to Tranquility's responsible process. In `electron-vite dev`, grant permissions to the launcher/terminal or unsigned Electron binary rather than a packaged app identity.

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
