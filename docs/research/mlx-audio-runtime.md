# `mlx-audio` Runtime Research for Kokoro-82M and Qwen3-TTS on Apple Silicon

## Summary

`mlx-audio` ([Blaizzy/mlx-audio](https://github.com/Blaizzy/mlx-audio), MIT license) runs both **Kokoro-82M** and **Qwen3-TTS CustomVoice** (`0.6B` and `1.7B`) natively on Apple Silicon via Apple's `mlx` framework and installs cleanly alongside `services/inference`'s existing Python 3.12 / FastAPI / Uvicorn / `uv` environment. Both **Speech Engines** emit 24,000 Hz mono float32 waveforms wrapped in `GenerationResult` objects, making them drop-in compatible with `TTSSentenceEvent` in `services/inference/src/tranquility_inference/schemas.py`.

Key architectural findings:
- **Recommended default Models:** `mlx-community/Kokoro-82M-bf16` (~389 MB download; quantization saves very little at 82M parameters), `mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit` (~1.97 GB, fast multi-language default), and `mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit` (~3.08 GB, required for reliable `instruct` style control; `-4bit` at ~1.8–2.76 GB is available for 8–16 GB Macs).
- **Kokoro G2P dependency:** Kokoro requires `misaki` (Python) and `espeak-ng` (`brew install espeak-ng` on macOS) for phonemization/fallback; Qwen3-TTS is end-to-end tokenized and does not need `espeak-ng`.
- **Relocated lazy downloads with progress:** Set `HF_HOME` / `HF_HUB_CACHE` before importing `huggingface_hub`, pre-download via `snapshot_download(repo_id, cache_dir=..., tqdm_class=CustomTqdm)`, and pass the returned local snapshot directory directly to `mlx_audio.tts.utils.load_model(local_path)`.
- **Language-mismatch detection:** Kokoro supports 9 languages (mapped via single-letter `lang_code` flags), Qwen3-TTS supports 10 languages (plus `"Auto"`). Neither supports Dutch (`nl`); German (`de`), Korean (`ko`), and Russian (`ru`) require Qwen3-TTS; Hindi (`hi`) requires Kokoro.

---

## 1. Package Installation, Dependencies, License & Venv Compatibility

### Package Metadata (`Blaizzy/mlx-audio`)

From `pyproject.toml` in [Blaizzy/mlx-audio](https://github.com/Blaizzy/mlx-audio/blob/main/pyproject.toml):

- **License:** MIT License.
- **Python requirement:** `requires-python = ">=3.11"`. Matches `services/inference` (`requires-python = ">=3.11"`, `.python-version = 3.12`).
- **Core dependencies:**
  - `mlx>=0.32.4` (Apple Silicon Metal runtime)
  - `huggingface_hub>=1.0`, `transformers[chat-template]>=5.14.0`, `sentencepiece>=0.2.0`
  - `numpy>=1.26.4`, `scipy>=1.10.0`, `miniaudio>=1.71`, `sounddevice>=0.5.3`
  - `anyio>=4.14.2`, `filelock>=4.2.1`, `fsspec>=2026.6.0`, `jinja2>=3.1.6`, `requests>=2.33.0`, `tqdm>=4.67.1`, `urllib3>=2.8.0`, `certifi>=2026.10.18`
- **Optional extras:**
  - `[tts]`: `mistral-common[audio]`, `pillow>=13.0.0`
  - `[server]`: `fastapi>=0.95.0`, `uvicorn[standard]>=0.22.0`, `python-multipart>=0.0.31`, `webrtcvad-wheels>=2.0.14.post1`
  - `[stt]`: `zstandard>=0.23.0`
  - `[sts]`: `mlx-lm>=0.31.1`, `webrtcvad-wheels>=2.0.14.post1`

### Compatibility with `services/inference` (`uv` + FastAPI / Uvicorn)

`services/inference/pyproject.toml` currently pins:
`fastapi>=0.115.0`, `pydantic>=2.10.0`, `uvicorn>=0.32.0`, `websockets>=14.0`.

- **No version conflicts:** `mlx-audio` core does not pin `fastapi`, `uvicorn`, `pydantic`, or `websockets`. Even its `[server]` extra (`fastapi>=0.95.0`, `uvicorn[standard]>=0.22.0`) is strictly looser than `services/inference`'s floors.
- **Recommended `uv` setup:** Put `mlx-audio` in an optional dependency group or extra (e.g., `mlx`) with an Apple Silicon platform marker (`sys_platform == 'darwin' and platform_machine == 'arm64'`) so CI on Linux/x86 and mock-mode tests remain fast and portable:

```toml
[project.optional-dependencies]
mlx = [
    "mlx-audio; sys_platform == 'darwin' and platform_machine == 'arm64'",
    "misaki[en]; sys_platform == 'darwin' and platform_machine == 'arm64'",
]
```

### Kokoro System Dependency Gotcha (`misaki` + `espeak-ng`)

- Kokoro-82M uses the `misaki` grapheme-to-phoneme (G2P) library, which falls back to `espeak-ng` for out-of-vocabulary English words and non-English languages ([Blaizzy/mlx-audio](https://github.com/Blaizzy/mlx-audio), [hexgrad/Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M)).
- On macOS, `espeak-ng` is a native C library installed via `brew install espeak-ng` (not a pure Python wheel). `services/inference` should probe `espeak-ng` availability at **Speech Engine** registration time and report a clear `HardwareCompatibility.reason` if missing, rather than failing mid-**Read-Aloud**.
- Qwen3-TTS does **not** require `misaki` or `espeak-ng`.

---

## 2. Exact `mlx-community` Model IDs, Download Sizes & RAM Footprints

All pre-converted MLX **Models** are hosted under [`mlx-community`](https://huggingface.co/mlx-community) on Hugging Face:

| Speech Engine | Model ID (Hugging Face) | Precision | Approx. Download Size | Approx. Active RAM (Unified Memory) | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Kokoro-82M** | `mlx-community/Kokoro-82M-bf16` | BF16 | ~389 MB (`kokoro-v1_0.safetensors` ~327 MB + ~54 voice `.safetensors` at ~522 KB each) | ~0.5–0.8 GB | **Recommended default** for Kokoro: full fidelity, tiny footprint. |
| **Kokoro-82M** | `mlx-community/Kokoro-82M-8bit` | 8-bit | ~100–140 MB (weights) + voices | ~0.3–0.5 GB | Optional smaller disk footprint. |
| **Kokoro-82M** | `mlx-community/Kokoro-82M-6bit` | 6-bit | ~80–110 MB (weights) + voices | ~0.3–0.4 GB | Available on `mlx-community`. |
| **Kokoro-82M** | `mlx-community/Kokoro-82M-4bit` | 4-bit | ~60–80 MB (weights) + voices | ~0.25–0.4 GB | Minimal savings over BF16 at 82M params; minor quality trade-off. |
| **Qwen3-TTS 0.6B CustomVoice** | `mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit` | 8-bit | ~1.97 GB (~0.9B total params incl. codec/tokenizer) | ~2.5–3.5 GB | **Recommended 0.6B default** for fast multi-language **Read-Aloud**. |
| **Qwen3-TTS 0.6B CustomVoice** | `mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-4bit` | 4-bit | ~0.96–1.2 GB (talker ~486–550 MB + speech tokenizer) | ~1.5–2.5 GB | Low-memory option for 8 GB Macs. |
| **Qwen3-TTS 1.7B CustomVoice** | `mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit` | 8-bit | ~3.08 GB (~2B total params incl. codec/tokenizer) | ~4.5–6.0 GB | **Recommended 1.7B default** when `instruct` style control is enabled. |
| **Qwen3-TTS 1.7B CustomVoice** | `mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-4bit` | 4-bit | ~1.8–2.76 GB (talker ~1.51 GiB + speech tokenizer) | ~3.5–5.0 GB | Fits 16 GB Macs comfortably alongside Electron + STT. |
| **Qwen3-TTS 1.7B CustomVoice** | `mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-bf16` | BF16 | ~3.9–4.5 GB (talker ~3.57 GiB + codec) | ~6.0–8.0 GB | Reference precision; only needed on 24 GB+ Macs. |

*Note on `HardwareCompatibility.estimated_ram_mb` (`schemas.py`):* Map Kokoro BF16 to `800`, Qwen3-TTS 0.6B 8-bit to `3200`, Qwen3-TTS 1.7B 4-bit to `4500`, and Qwen3-TTS 1.7B 8-bit to `5500` so the UI can warn before loading a **Model** that would pressure unified memory.

---

## 3. Python API, Streaming, PCM Format, Voices & `instruct`

### Loading and Common `GenerationResult` Contract

`mlx_audio.tts.utils.load_model(model_path_or_repo)` loads any supported **Model** from either a Hugging Face repo ID or a local directory path ([Blaizzy/mlx-audio](https://github.com/Blaizzy/mlx-audio)).

Both Kokoro and Qwen3-TTS generation methods return Python generators yielding `GenerationResult` instances:
- `result.audio`: 1-D mono `mx.array` (`float32`, range `[-1.0, 1.0]`). Convert to NumPy with `np.asarray(result.audio, dtype=np.float32)` (after `mx.eval(result.audio)` if needed) and quantize to 16-bit signed PCM (`(np.clip(wav, -1.0, 1.0) * 32767.0).astype("<i2").tobytes()`) or keep float32 for `TTSSentenceEvent.audio_base64`.
- `result.sample_rate`: `24000` Hz for both **Kokoro-82M** and **Qwen3-TTS** (12 Hz codec decoded to 24 kHz waveform).
- Additional metadata fields on `GenerationResult` include audio duration / sample counts and token timing stats.

### Kokoro-82M Python API (Sentence-by-Sentence)

```python
import numpy as np
from mlx_audio.tts.utils import load_model

model = load_model("/path/to/local/Kokoro-82M-bf16")

# Tranquility splits text into sentences upstream; pass one sentence at a time
# (or pass split_pattern=r"\n+" for multi-segment iteration).
for result in model.generate(
    text=sentence_text,
    voice="af_heart",
    speed=1.0,        # 0.5 .. 2.0
    lang_code="a",    # single-letter Kokoro language flag (see Section 5)
):
    pcm_f32 = np.asarray(result.audio, dtype=np.float32)
    sample_rate = result.sample_rate  # 24000
```

- Because Tranquility's worker already segments passages into sentences for `TTSSentenceEvent` (`sentence_index`, `total_sentences`, seek/pause/cancel between sentences), calling `model.generate(...)` per sentence with `prefetch_sentences` yields natural sentence-level streaming without needing intra-sentence splitting.

### Qwen3-TTS CustomVoice Python API (Streaming & `instruct`)

```python
import numpy as np
from mlx_audio.tts.utils import load_model

model = load_model("/path/to/local/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit")

# Option A: CustomVoice with explicit style instruction (`instruct`)
for result in model.generate_custom_voice(
    text=sentence_text,
    speaker="Ryan",           # one of the 9 preset CustomVoice Voices
    language="English",       # named language or "Auto" (see Section 5)
    instruct="Calm, warm literary reading pace.",  # optional style instruction
):
    pcm_f32 = np.asarray(result.audio, dtype=np.float32)
    sample_rate = result.sample_rate  # 24000

# Option B: Sub-sentence chunked streaming via model.generate(...)
for result in model.generate(
    text=sentence_text,
    voice="Serena",
    lang_code="English",
    instruct="Calm, warm literary reading pace.",
    stream=True,
    streaming_interval=0.32,  # seconds per yielded chunk
):
    chunk_f32 = np.asarray(result.audio, dtype=np.float32)
```

**Important `instruct` caveat (`0.6B` vs `1.7B`):**
- On **`Qwen3-TTS-12Hz-1.7B-CustomVoice`**, natural-language `instruct` (tone, pacing, emotion) is a native, first-class capability ([Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice)).
- On **`Qwen3-TTS-12Hz-0.6B-CustomVoice`**, the Python API accepts the `instruct` parameter, but instruction adherence is significantly weaker or ignored in quantized builds compared to `1.7B`. Tranquility should expose `instruct` in `settings_schema` for `1.7B-CustomVoice` and either hide it or mark it experimental on `0.6B-CustomVoice`.
- **Event-loop safety:** MLX inference is synchronous and GPU-bound. Run `model.generate*` inside `asyncio.to_thread(...)` (or a dedicated single-worker `ThreadPoolExecutor` so Metal command buffers do not contend across concurrent requests) and push yielded chunks onto an `asyncio.Queue` consumed by the FastAPI WebSocket stream.

### Available Preset **Voices**

#### Kokoro-82M (54 preset Voices)

Voice IDs follow `<lang_prefix><gender>_<name>` ([hexgrad/Kokoro-82M `VOICES.md`](https://huggingface.co/hexgrad/Kokoro-82M/blob/main/VOICES.md)):
- **American English (`a`):** 11 female (`af_*`), 9 male (`am_*`) — flagship picks: `af_heart` (Grade A, default), `af_bella` (Grade A-), `af_alloy`, `am_adam`.
- **British English (`b`):** 4 female (`bf_*`), 4 male (`bm_*`) — notable picks: `bf_emma` (Grade B-), `bf_alice`, `bm_daniel`.
- **Japanese (`j`):** 4 female (`jf_*`, e.g., `jf_alpha`), 1 male (`jm_kumo`).
- **Mandarin Chinese (`z`):** 4 female (`zf_*`, e.g., `zf_xiaobei`), 4 male (`zm_*`, e.g., `zm_yunxi`).
- **Spanish (`e`):** 1 female (`ef_dora`), 2 male (`em_alex`, `em_santa`).
- **French (`f`):** 1 female (`ff_siwis`).
- **Hindi (`h`):** 2 female (`hf_alpha`, `hf_beta`), 2 male (`hm_omega`, `hm_psi`).
- **Italian (`i`):** 1 female (`if_sara`), 1 male (`im_nicola`).
- **Brazilian Portuguese (`p`):** 1 female (`pf_dora`), 2 male (`pm_alex`, `pm_santa`).

#### Qwen3-TTS CustomVoice (9 preset Voices)

All 9 **Voices** are cross-lingual across all 10 supported languages, each with a native timbre ([Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice)):

| Voice ID | Gender | Native Language / Dialect | Timbre Character |
| :--- | :--- | :--- | :--- |
| `Ryan` | Male | English | Clear English male |
| `Aiden` | Male | English | Natural English male |
| `Vivian` | Female | Chinese | Bright young female with slight edge |
| `Serena` | Female | Chinese | Warm female |
| `Uncle_Fu` | Male | Chinese | Mature male |
| `Dylan` | Male | Chinese (Beijing) | Beijing dialect male |
| `Eric` | Male | Chinese (Sichuan) | Sichuan dialect male |
| `Ono_Anna` | Female | Japanese | Japanese female |
| `Sohee` | Female | Korean | Korean female |

---

## 4. `huggingface_hub` Cache Relocation & Download-Progress Callbacks

### Relocating the Cache into Tranquility's App Data Directory

`huggingface_hub` reads cache environment variables **at import time** ([Hugging Face Hub Environment Variables](https://huggingface.co/docs/huggingface_hub/package_reference/environment_variables)).

1. **Process-level default (set before importing `huggingface_hub` or `mlx_audio`):**
   - Electron passes Tranquility's app data subdirectory (e.g. `~/Library/Application Support/Tranquility/models/hf`) into the worker environment as `HF_HOME` (and/or `HF_HUB_CACHE=<appData>/models/hf/hub`).
   - `services/inference` sets `os.environ.setdefault("HF_HUB_CACHE", ...)` in `__main__.py` before any `mlx_audio` import.
2. **Explicit per-download relocation (recommended for deterministic control):**
   - Call `huggingface_hub.snapshot_download(repo_id=..., cache_dir=models_cache_dir, tqdm_class=...)` directly during `ModelLifecycleState = "downloading"`, then pass the returned local snapshot path into `mlx_audio.tts.utils.load_model(local_path)` during `ModelLifecycleState = "loading"`.
   - `snapshot_download` preserves Hugging Face's content-addressable `blobs/` + `snapshots/` layout, supports resumable downloads automatically, and avoids duplicating files across revisions.
   - To check `ModelDescriptor.installed` without network access, call `snapshot_download(repo_id=..., cache_dir=models_cache_dir, local_files_only=True)` (catches `LocalEntryNotFoundError` when not yet downloaded).

### Download-Progress Callbacks (`tqdm_class`)

`snapshot_download` accepts a `tqdm_class` parameter (subclassing `tqdm.auto.tqdm` or `tqdm.std.tqdm`) rather than a raw function callback ([`huggingface_hub` `snapshot_download` reference](https://huggingface.co/docs/huggingface_hub/package_reference/file_download#huggingface_hub.snapshot_download)).

```python
from collections.abc import Callable
from tqdm.auto import tqdm
from huggingface_hub import snapshot_download

def make_progress_tqdm(on_progress: Callable[[int, int | None, str], None]) -> type[tqdm]:
    class ProgressTqdm(tqdm):
        def update(self, n: int = 1) -> bool | None:
            res = super().update(n)
            on_progress(int(self.n), int(self.total) if self.total else None, str(self.desc or ""))
            return res
    return ProgressTqdm

local_path = snapshot_download(
    repo_id="mlx-community/Kokoro-82M-bf16",
    cache_dir="/Users/<user>/Library/Application Support/Tranquility/models/hf",
    tqdm_class=make_progress_tqdm(emit_download_progress),
)
```

Implementation notes for `services/inference`:
- `snapshot_download` spawns multiple `tqdm` instances (an outer file-count bar and inner per-file byte bars). Distinguish byte progress by checking `unit == "B"` (or `unit_scale=True`) in `__init__`, and throttle emissions (e.g., every 100–250 ms) before pushing to the FastAPI event loop via `loop.call_soon_threadsafe(...)`.
- Because `services/inference` runs without a TTY, explicitly pass `tqdm_class` (and do **not** set `HF_HUB_DISABLE_PROGRESS_BARS=1`) so progress updates still fire in headless background workers.
- Cancellation: raising a custom `DownloadCancelledError` inside `ProgressTqdm.update()` aborts the in-flight `snapshot_download` cleanly; partial files remain resumable in the `blobs/` directory.

---

## 5. Supported Languages per **Speech Engine** (Language-Mismatch Matrix)

Normalized to ISO 639-1 / BCP-47 tags (as found in EPUB `dc:language` metadata) so Tranquility can accurately detect when a book's language is unsupported by the active **Speech Engine** or **Voice**:

| Language | ISO 639-1 / BCP-47 | Kokoro-82M (`lang_code`) | Qwen3-TTS CustomVoice (`language`) | Notes for Mismatch Detection |
| :--- | :--- | :--- | :--- | :--- |
| English (US) | `en`, `en-US` | Supported (`"a"`) | Supported (`"English"`) | Kokoro requires `"a"` (not `"en"`). |
| English (UK) | `en-GB` | Supported (`"b"`) | Supported (`"English"`) | Kokoro distinguishes `"b"` vs `"a"`. |
| Spanish | `es` | Supported (`"e"`) | Supported (`"Spanish"`) | Both engines. |
| French | `fr` | Supported (`"f"`) | Supported (`"French"`) | Both engines. |
| Italian | `it` | Supported (`"i"`) | Supported (`"Italian"`) | Both engines. |
| Portuguese | `pt`, `pt-BR` | Supported (`"p"`, Brazilian) | Supported (`"Portuguese"`) | Both engines. |
| Japanese | `ja` | Supported (`"j"`) | Supported (`"Japanese"`) | Both engines. |
| Chinese (Mandarin) | `zh`, `zh-CN` | Supported (`"z"`) | Supported (`"Chinese"`) | Both engines. |
| Hindi | `hi` | Supported (`"h"`) | **Unsupported** | Kokoro only. |
| German | `de` | **Unsupported** | Supported (`"German"`) | Qwen3-TTS only. |
| Korean | `ko` | **Unsupported** | Supported (`"Korean"`) | Qwen3-TTS only. |
| Russian | `ru` | **Unsupported** | Supported (`"Russian"`) | Qwen3-TTS only. |
| Dutch | `nl` | **Unsupported** | **Unsupported** | Neither local engine; fall back to Apple system voices. |
| Auto-detect | `auto` | **Unsupported** (explicit `lang_code` required) | Supported (`"Auto"`) | Always resolve EPUB `dc:language` before invoking Kokoro. |

**Mismatch rules for Tranquility:**
1. **Engine-level mismatch:** If the book's normalized ISO 639-1 language is not in the active **Speech Engine**'s `supported_languages` (e.g., `de` book with Kokoro selected, or `nl` book with either MLX engine), surface a non-blocking mismatch banner offering to switch to a compatible **Speech Engine** (Qwen3-TTS for `de`/`ko`/`ru`, or Apple system voices for `nl` and other languages).
2. **Kokoro Voice-prefix mismatch:** Kokoro **Voices** are trained per language prefix (`af_*`/`am_*` for `a`, `bf_*`/`bm_*` for `b`, `ff_*` for `f`, etc.). Passing a mismatched `voice` and `lang_code` degrades pronunciation; match `lang_code` to the selected **Voice** prefix (or auto-select the language's default **Voice**).
3. **Qwen3-TTS cross-lingual freedom:** Any of the 9 Qwen3-TTS CustomVoice **Voices** can speak all 10 supported languages without a **Voice**-language mismatch error, though matching native timbre yields the cleanest accent.

---

## Primary Sources

1. **`Blaizzy/mlx-audio` (`pyproject.toml`, `mlx_audio/tts/utils.py`, `mlx_audio/tts/generate.py`, `mlx_audio/tts/models/kokoro`, `mlx_audio/tts/models/qwen3_tts`):** `https://github.com/Blaizzy/mlx-audio`
2. **`hexgrad/Kokoro-82M` (`README.md`, `VOICES.md`):** `https://huggingface.co/hexgrad/Kokoro-82M`
3. **`mlx-community` Kokoro-82M MLX conversions:** `https://huggingface.co/mlx-community/Kokoro-82M-bf16`, `https://huggingface.co/mlx-community/Kokoro-82M-8bit`, `https://huggingface.co/mlx-community/Kokoro-82M-6bit`, `https://huggingface.co/mlx-community/Kokoro-82M-4bit`
4. **`Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice` & `0.6B-CustomVoice` model cards:** `https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice`, `https://huggingface.co/Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice`
5. **`mlx-community` Qwen3-TTS CustomVoice MLX conversions:** `https://huggingface.co/mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit`, `https://huggingface.co/mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-4bit`, `https://huggingface.co/mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit`, `https://huggingface.co/mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-4bit`, `https://huggingface.co/mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-bf16`
6. **`huggingface_hub` Environment Variables & `snapshot_download` Reference:** `https://huggingface.co/docs/huggingface_hub/package_reference/environment_variables`, `https://huggingface.co/docs/huggingface_hub/package_reference/file_download`
