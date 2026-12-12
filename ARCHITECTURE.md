# Tranquility Architecture

## System Overview

Tranquility separates OS integration and UI rendering from ML inference using a two-layer architecture communicating strictly over loopback (`127.0.0.1`) HTTP + WebSocket authenticated with a per-session bearer token (`TRANQUILITY_WORKER_TOKEN`).

```mermaid
flowchart LR
  subgraph Desktop["apps/desktop (Electron + TypeScript)"]
    UI["Renderer UI (Settings & Overlay Pill)"]
    Preload["Preload contextBridge"]
    Core["Hexagonal Core (AppController, SettingsStore, Coordinators)"]
    Adapters["OS Adapters (Mock / Darwin / Win32 / Linux)"]
    UI <--> Preload <--> Core
    Core <--> Adapters
  end

  subgraph Worker["services/inference (Python FastAPI + Uvicorn)"]
    API["HTTP + WS API (127.0.0.1 + Bearer Token)"]
    Registry["ProviderRegistry & ModelLifecycleManager"]
    Queue["StreamingPlaybackQueue"]
    Providers["STTProvider / TTSProvider Plugins"]
    API --> Registry
    API --> Queue
    Queue --> Providers
    Registry --> Providers
  end

  subgraph MCP["packages/mcp-bridge (Node stdio MCP)"]
    Bridge["speak / speak_streaming"]
  end

  Core <-->|"Typed HTTP & WS"| API
  Bridge <-->|"Typed HTTP & WS"| API
```

## Core Design Principles

1. **Single Source of Truth (`SettingsStore`)**: All configuration lives in one Zod-validated JSON file managed exclusively by `SettingsStore` in the Electron main process, with atomic temp-file writes and reactive IPC sync to renderers.
2. **Hexagonal Isolation**: Business logic (`AppController`, `DictationCoordinator`, `TTSQueueCoordinator`, `SettingsStore`, `ProviderRegistry`, `ModelLifecycleManager`, `StreamingPlaybackQueue`) has zero direct imports of Electron APIs, native OS addons, or ML libraries.
3. **Single Unified TTS Playback Pipeline**: All speech (Read-Aloud of selected text, the Settings test bar, and MCP `speak` / `speak_streaming`) flows through `StreamingPlaybackQueue`, which splits text into sentences, prefetches upcoming sentences within a two-sentence acknowledgement window, and emits tracked lifecycle events (`started`, `sentence`, `paused`, `resumed`, `completed`, `cancelled`, `error`) over `/v1/tts/stream`.
4. **Lazy Loading & Clean Hot-Swapping**: The worker boots without loading heavy weights. `ModelLifecycleManager` acquires a per-kind lock (`stt` or `tts`) and unloads any active model before loading a replacement to prevent RAM/VRAM leaks.

## Modular Provider Guide: Adding a New STT or TTS Engine

Adding a new engine requires **zero changes** to HTTP/WebSocket routes, IPC channels, or React UI components:

1. **Create a provider module** under `services/inference/src/tranquility_inference/providers/`:
   - Subclass `STTProvider` or `TTSProvider` from `tranquility_inference.providers.base`.
   - Implement `descriptor()`, `list_models()`, `load_model(model_id, config)`, `unload()`, `status()`, `cancel()`, plus `transcribe_audio(...)` (STT) or `synthesize_stream(...)` (TTS).
   - Declare engine-specific options in `settings_schema` (`ConfigJsonSchema`), exposed over `/v1/providers`.
2. **Register it in `create_default_registry`** inside `services/inference/src/tranquility_inference/app.py`:
   ```python
   registry.register_stt(FasterWhisperSTTProvider())
   registry.register_tts(QwenTTSProvider())
   ```
3. **Verify**: The new provider appears automatically in `/v1/providers`, Electron Settings selectors, and `ModelLifecycleManager` hot-swaps.

## Linux X11 vs Wayland OS Automation Constraints

Native automation adapters (Phase 1) must respect display-server boundaries on Linux:

- **X11**: Global hold/toggle hotkeys (`XInput2` / `uiohook-napi`), synthetic text injection (`XTest`), primary/clipboard selection capture, and non-activating always-on-top overlay windows work directly.
- **Wayland**: Compositors isolate input and windows by security design:
  - Global hotkeys rely on `org.freedesktop.portal.GlobalShortcuts` (which has limited key-release semantics for hold-to-talk across compositors).
  - Synthetic keystroke injection requires `org.freedesktop.portal.RemoteDesktop` / `libei` after explicit user consent.
  - Background reading of another app's selection without focus is restricted, requiring portal permissions or clipboard-assisted workflows.

## Three-Tier Testing Strategy

- **Tier 1 (Unit Tests: Vitest + pytest)**: Fast headless tests using constructor-injected fakes, per-test temp directories, and `asyncio.Event` gates (no arbitrary `sleep()` polling, no `NODE_ENV === "test"` branches). Covers `SettingsStore`, coordinators, `WorkerManager`, `AppShell`, `TrayController`, `ProviderRegistry`, `ModelLifecycleManager`, `StreamingPlaybackQueue`, and MCP tool handlers.
- **Tier 2 (Contract & Integration Tests)**: In-process FastAPI `httpx.AsyncClient` and WebSocket tests covering bearer auth enforcement, model hot-swapping, and streaming TTS events, plus shared JSON fixture parity validated by both Zod (`packages/shared`) and Pydantic (`services/inference`).
- **Tier 3 (Playwright Electron E2E)**: `_electron.launch` smoke test in `TRANQUILITY_MOCK_MODE=1` verifying Settings + non-focusable Overlay windows, live `/v1/providers` rendering, real IPC state transitions, and clean Python worker shutdown (`ESRCH` check on worker PID).

## Phased Roadmap

- **Phase 0 (Current Scaffold)**: Decoupled monorepo, typed contracts, mock providers & adapters, live Settings + Overlay shell, MCP stub, and 3-tier test suite.
- **Phase 1 (Global STT & Native OS Adapters)**: Implement `faster-whisper` / `whisper.cpp` `STTProvider`, `uiohook-napi` hotkeys, native text injection, audio capture, and OS permissions.
- **Phase 2 (Qwen TTS & Selection Read-Aloud)**: Implement warm-memory Qwen TTS (plus lightweight CPU engines like Piper/Kokoro), real audio output device playback synchronized with `StreamingPlaybackQueue`, and cross-platform selection capture.
- **Phase 3 (Production MCP Bridge)**: Package `tranquility-mcp` with lifecycle auto-discovery and end-to-end streaming speech control for AI assistants.
