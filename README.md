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
