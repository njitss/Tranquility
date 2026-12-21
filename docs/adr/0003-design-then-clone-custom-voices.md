# Design-then-Clone Custom Voices, Local WAV Storage, and Separate Base Speech Engine

Both prompt-designed and audio-cloned **Custom Voices** normalize into a single local 24 kHz mono WAV reference plus JSON metadata under `userData/voices/<id>/` and play back through a dedicated `qwen3-tts-base` **Speech Engine** rather than running `VoiceDesign` on every **Read-Aloud** sentence.

## Considered Options

- **Running `Qwen3-TTS VoiceDesign` on every Read-Aloud sentence**: Rejected because speaker timbre drifts between independently synthesized sentences and the model cannot clone user-recorded reference audio.
- **Folding Base cloning into the existing `qwen3-tts` (`CustomVoice`) Speech Engine**: Rejected because `mlx-audio`'s `Qwen3-TTS Base` model raises `ValueError` if preset `voice` or `instruct` arguments are passed and exposes no built-in speakers.
- **Converting uploaded or recorded clips via `ffmpeg` in Python**: Rejected to avoid bundling or requiring an external `ffmpeg` binary; Web Audio `decodeAudioData` and `AudioWorklet` in the Electron renderer produce 24 kHz mono RIFF WAV directly.
- **Requiring a spoken transcript for all cloned voices**: Rejected because `mlx-audio`'s `Qwen3-TTS Base` supports optional `ref_text` (full in-context learning cloning when provided, ECAPA-TDNN speaker-embedding fallback when omitted).

## Consequences

- **Local voice bundle**: Each **Custom Voice** lives in `<userData>/voices/<id>/{voice.json, reference.wav}` (24 kHz mono PCM WAV), exposed to the Python inference worker via `TRANQUILITY_VOICES_DIR`. `voice.json` persists `id`, `name`, `language`, `source` (`designed` | `cloned`), optional `description`, optional `refText`, `orbPalette` (`sage` | `slate` | `terra` | `plum` | `eucalyptus`), `orbSeed`, `durationSec`, `createdAt`, `updatedAt`, `createdWith`, and `playbackEngine`.
- **Model provenance and playback compatibility**: `createdWith` records `{ providerId, modelId }` for the **Model** that created the **Custom Voice** (`qwen3-tts-voice-design` / `Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit` for designed voices, the active `qwen3-tts-base` **Base Model** or `null` for cloned voices), and `playbackEngine` records the `qwen3-tts-base` **Speech Engine** required for playback. Both fields are immutable after creation. Legacy bundles without these fields normalize on read (designed voices infer Voice Design provenance, cloned voices infer `null`, and all default to `qwen3-tts-base`) without rewriting their files. The worker reports Voice Design **Model** installation availability through `/health` so **Saved Voices** can show passive missing-**Model** status without exposing Voice Design as a loadable **Speech Engine**.
- **Playback and vocal consistency**: `qwen3-tts-base` supports `Qwen3-TTS-12Hz-1.7B-Base-8bit` (default for timbre fidelity) and `Qwen3-TTS-12Hz-0.6B-Base-8bit`. Both `qwen3-tts` and `qwen3-tts-base` map the `Expressiveness` control (`0%–100%`, default `35%`) to `temperature` (`0.15–0.95`) and pin a deterministic per-voice `mx.random.seed` so streaming sentences keep one steady narrator voice.
- **Transcript and clip bounds**: `Design from Prompt` automatically saves the audition `Preview Sentence` as `refText` for full ICL cloning; `Clone from Audio` leaves `Spoken Transcript` optional and enforces `10 MB` and `3–30 s` clip bounds.
