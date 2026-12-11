# Apple `AVSpeechSynthesizer` Bridge Research (`pyobjc` vs. Swift CLI Helper)

## Summary & Recommendation

**Recommendation: Use a tiny compiled Swift CLI helper (`~56 KB` native binary) spawned by `services/inference` via `asyncio.create_subprocess_exec`, rather than `pyobjc-framework-AVFoundation` in-process.**

Empirical testing on macOS (`arm64`, macOS 27.0, Swift 6.4.2) and Apple's AVFAudio documentation reveal three disqualifying pitfalls for calling `AVSpeechSynthesizer.write(_:toBufferCallback:)` in-process from a Python FastAPI/`uvicorn` worker thread:

1. **Hard `RunLoop.main` dependency:** `AVSpeechSynthesizer.write(_:toBufferCallback:)` dispatches all audio buffer, marker, and delegate callbacks on the process's **main thread** (`Thread.isMainThread == true`). When the main thread is owned by Python's `asyncio` event loop instead of `NSRunLoop.main`—even if a dedicated worker thread pumps its own `RunLoop.current`—zero audio buffers are ever delivered.
2. **Uncancellable `write(_:toBufferCallback:)`:** Calling `stopSpeaking(at: .immediate)` during `write(_:toBufferCallback:)` returns `false` and does **not** halt synthesis; Apple's engine continues generating all remaining chunks. Releasing the `AVSpeechSynthesizer` early while a `write` is still pending triggers a native `SIGSEGV` (exit `139`).
3. **Callback frequency & PyObjC overhead:** Buffers arrive in `~256`-frame chunks (`~11.6 ms` at `22,050 Hz`), producing 250–1,000+ Objective-C-to-Python block invocations per sentence, each requiring GIL acquisition and explicit `NSAutoreleasePool` management on non-main threads.

A single-file Swift helper (~120 LOC, zero external dependencies, `~56 KB` binary) owns `RunLoop.main` cleanly, converts `Float32` buffers to `Int16` PCM in native code, streams word-timing markers, and gives `services/inference` instant, leak-free mid-utterance cancellation by terminating the child process (`proc.terminate()`).

---

## 1. Why `pyobjc-framework-AVFoundation` Fails Inside FastAPI / `asyncio`

### 1.1 Main-Thread `NSRunLoop` Requirement (Empirical Verification)

In `services/inference`, `uvicorn` runs Python's `asyncio` event loop (`kqueue`) on the main thread. We probed `AVSpeechSynthesizer.write(_:toBufferCallback:)` under three threading configurations on macOS (`arm64`):

| Configuration | Main Thread Activity | Buffers Delivered | Delegate Events | Result |
| :--- | :--- | :---: | :--- | :--- |
| Background `DispatchQueue` | Blocked on `DispatchGroup.wait()` (no `RunLoop.main`) | `0` | None | Timed out after 3.7s; releasing `AVSpeechSynthesizer` then pumping `RunLoop.main` caused **`SIGSEGV` (exit 139)** |
| Dedicated worker `Thread` pumping its own `RunLoop.current` | Blocked on `DispatchSemaphore.wait()` (simulating `uvicorn` main thread) | `0` | None | Timed out after 3.0s |
| Main thread pumping `RunLoop.main` | `RunLoop.current.run(mode: .default, before: ...)` | `251–1,047` chunks | `didStart`, `didFinish` (both `main=true`) | Succeeded (`490–1,302 ms` total synthesis) |

Every callback—`bufferCallback`, `markerCallback`, `didStart`, and `didFinish`—executed with `Thread.isMainThread == true`. Making `pyobjc` work in-process would require moving `uvicorn`/`asyncio` onto a secondary thread so Cocoa can own the process main thread with `CFRunLoopRun()`, which breaks `uvicorn`'s default signal handling and couples the entire Python inference server lifecycle to AppKit/Foundation run-loop semantics.

### 1.2 Threading, GIL, Autorelease Pools & Packaging in PyObjC

Even if `RunLoop.main` were hijacked, PyObjC introduces operational hazards documented in the [PyObjC Threading & Blocks documentation](https://pyobjc.readthedocs.io/en/latest/core/intro.html):

- **GIL serialization on native callbacks:** Every Objective-C block invocation from `AVSpeechSynthesizer` must acquire the Python GIL. At `256` frames per buffer (`~86` callbacks/sec of audio, delivered faster than real time—typically 250–1,000+ callbacks in `<1s`), Python spends substantial time crossing the ObjC/Python bridge.
- **Manual `NSAutoreleasePool` management:** PyObjC only creates an automatic autorelease pool on the main thread; secondary threads require explicit `NSAutoreleasePool.alloc().init()` / `del pool` guards to prevent Objective-C object leaks.
- **Transitive wheel footprint:** `pyobjc-framework-AVFoundation` pulls in `pyobjc-core`, `pyobjc-framework-cocoa`, `pyobjc-framework-coreaudio`, `pyobjc-framework-coremedia`, and `pyobjc-framework-quartz` (all macOS-only native wheels, adding platform-conditional dependency complexity to `services/inference/pyproject.toml`).

---

## 2. `AVSpeechSynthesizer` Buffer Format, Markers, Cancellation & Voices

### 2.1 Audio Buffer Format & Completion Signal

Per Apple's [`AVSpeechSynthesizer.write(_:toBufferCallback:)`](https://developer.apple.com/documentation/avfaudio/avspeechsynthesizer/write(_:tobuffercallback:)) documentation and empirical verification across four voices (`en-US` default, `nl-NL` Xander, `en-GB` Daniel Enhanced, `en-GB` Jamie/Malcolm Premium):

- **Buffer type:** `AVAudioBuffer` downcast to `AVAudioPCMBuffer`.
- **Observed format across all 4 tested voices:**
  - `sampleRate`: `22050.0` Hz
  - `channelCount`: `1` (mono)
  - `commonFormat`: `AVAudioCommonFormat.pcmFormatFloat32` (`32-bit` little-endian floating-point, `floatChannelData != nil`, `int16ChannelData == nil`)
  - `isInterleaved`: `false` (`AVLinearPCMIsNonInterleaved = 1`)
  - Typical chunk size: `256` frames per callback (first chunk varies, e.g. `21–220` frames).
- **Dynamic format rule:** Do **not** hardcode `22050` Hz or `Float32`. Apple's API allows different voices (e.g., Siri, Eloquence, or third-party `AVSpeechSynthesisProviderAudioUnit` extensions) to emit different sample rates or `Int16` buffers. Always inspect `pcmBuffer.format.sampleRate` and `pcmBuffer.format.commonFormat` on the first non-empty buffer.
- **Conversion for Tranquility:** `services/inference` (`AudioChunk` in `providers/base.py`) carries signed 16-bit little-endian mono PCM (`int16`) plus `sample_rate: int`. Convert `Float32` samples in `[-1.0, 1.0]` to clamped `Int16` (`Int16(max(-1.0, min(1.0, sample)) * 32767.0)`) and pass `Int(pcmBuffer.format.sampleRate)` through as `AudioChunk.sample_rate`.
- **Completion signal:** `AVSpeechSynthesizer` delivers a terminal `AVAudioPCMBuffer` with `pcmBuffer.frameLength == 0`, immediately followed by `AVSpeechSynthesizerDelegate.speechSynthesizer(_:didFinish:)`.

### 2.2 Word-Boundary Timestamps (`AVSpeechSynthesisMarker`)

Since macOS 13.0, [`AVSpeechSynthesizer.write(_:toBufferCallback:toMarkerCallback:)`](https://developer.apple.com/documentation/avfaudio/avspeechsynthesizer/write(_:tobuffercallback:tomarkercallback:)) delivers `[AVSpeechSynthesisMarker]` callbacks alongside audio buffers:

- Each word marker has `mark == .word` (`rawValue == 1`), `textRange: NSRange` (character offset and length in the utterance string), and `byteSampleOffset: Int`.
- Empirically verified on `en-US`: a 7-word sentence emitted 7 word markers with exact `textRange` spans (`{0, 5}`, `{6, 6}`, `{13, 7}`, etc.) and monotonically increasing `byteSampleOffset` values.
- This maps directly onto Tranquility's `WordTiming(word_index, word, char_start, char_end)` in `AudioChunk`, giving the Apple **Speech Engine** native **Read-Aloud** word highlighting without an external aligner.

### 2.3 Mid-Utterance Cancellation

Empirical test calling `synth.stopSpeaking(at: .immediate)` on chunk #2 of a multi-sentence utterance:

```text
CHUNK #1: frames=220
CHUNK #2: frames=256
CALLED stopSpeaking(.immediate) at chunk 2 -> returned false
ZERO_FRAME_BUFFER at 1031.8ms
DELEGATE: didFinish (main=true)
RESULT: chunks=1047 totalFrames=267996 didFinish=true didCancel=false
```

- `stopSpeaking(at:)` only controls live playback started with `speak(_:)`; it returns `false` and is a no-op for `write(_:toBufferCallback:)`.
- With a Swift CLI helper spawned per utterance (or killed on cancel), `services/inference` implements `TTSProvider.cancel()` by terminating the subprocess (`proc.terminate()`, escalating to `proc.kill()` after a short timeout). Cancellation is immediate, deterministic, and cannot crash the inference server.

### 2.4 Voice Enumeration (Including Dutch, Enhanced, and Premium Voices)

[`AVSpeechSynthesisVoice.speechVoices()`](https://developer.apple.com/documentation/avfaudio/avspeechsynthesisvoice/speechvoices()) returns all installed system **Voices** with:

| Property | Swift Type | Example Values Observed on Host | Notes |
| :--- | :--- | :--- | :--- |
| `identifier` | `String` | `com.apple.voice.super-compact.nl-NL.Xander`<br>`com.apple.voice.super-compact.nl-BE.Ellen`<br>`com.apple.voice.enhanced.en-GB.Daniel`<br>`com.apple.voice.premium.en-GB.Malcolm` | Canonical stable ID to pass to `AVSpeechSynthesisVoice(identifier:)`. Note: display name (`Jamie (Premium)`) can differ from identifier suffix (`Malcolm`). |
| `name` | `String` | `Xander`, `Ellen`, `Daniel (Enhanced)`, `Jamie (Premium)` | User-facing **Voice** name. |
| `language` | `String` | `nl-NL`, `nl-BE`, `en-GB`, `en-US` | BCP 47 locale tag. Filter Dutch **Voices** with `language.lowercased().hasPrefix("nl")`. |
| `quality` | [`AVSpeechSynthesisVoiceQuality`](https://developer.apple.com/documentation/avfaudio/avspeechsynthesisvoicequality) | `.default` (`1`), `.enhanced` (`2`), `.premium` (`3`) | Enhanced and Premium **Voices** are user-downloaded via macOS System Settings → Accessibility → Spoken Content and automatically appear in `speechVoices()` once installed. |
| `gender` | [`AVSpeechSynthesisVoiceGender`](https://developer.apple.com/documentation/avfaudio/avspeechsynthesisvoicegender) | `.female`, `.male`, `.unspecified` | Maps cleanly to `VoiceDescriptor.gender` (`"female" | "male" | None`). |

> **Sandbox note:** Under a restricted macOS sandbox that blocks XPC to `MobileAsset` / `SpeechSynthesisServer`, `speechVoices()` only returns `68` built-in compact voices (`0` Enhanced/Premium) and `write(_:toBufferCallback:)` immediately cancels with `0` buffers. Running unsandboxed (normal local `services/inference` execution) exposes all `182` voices including Enhanced and Premium downloads.

---

## 3. Recommended Swift CLI Helper Shape & Trade-Offs

### 3.1 CLI Interface (`tranquility-avspeech`)

A single-file Swift executable compiled with `swiftc -O` (no Xcode project or SwiftPM dependencies required; `~56 KB` arm64 binary) supporting two subcommands:

1. **Enumerate installed Voices:**
   ```bash
   tranquility-avspeech voices
   ```
   Writes a single JSON array to `stdout` and exits `0`:
   ```json
   [
     {
       "id": "com.apple.voice.premium.en-GB.Malcolm",
       "name": "Jamie (Premium)",
       "language": "en-GB",
       "quality": "premium",
       "gender": "male"
     },
     {
       "id": "com.apple.voice.super-compact.nl-NL.Xander",
       "name": "Xander",
       "language": "nl-NL",
       "quality": "default",
       "gender": "male"
     }
   ]
   ```

2. **Stream synthesized PCM + word markers for one utterance:**
   ```bash
   tranquility-avspeech synthesize --voice <identifier> [--rate <float>] [--pitch <float>]
   ```
   - Reads UTF-8 utterance text from `stdin` (avoids shell escaping and CLI arg length limits).
   - Pumps `RunLoop.main` until `frameLength == 0` (or `didFinish`), then flushes and exits `0`.
   - Emits length-prefixed frames to `stdout` (1-byte tag + 4-byte big-endian uint32 payload length + payload):
     - `0x01` (`meta`): JSON `{"sample_rate": 22050, "channels": 1, "encoding": "pcm_s16le"}` emitted once on first buffer.
     - `0x02` (`pcm`): raw signed 16-bit little-endian mono PCM bytes (coalesced in ~2,048–4,096 frame chunks, ~100–185 ms, to reduce pipe/WebSocket framing overhead).
     - `0x03` (`marker`): JSON `{"char_start": 0, "char_end": 5, "byte_sample_offset": 0}` for each `.word` `AVSpeechSynthesisMarker`.
     - `0x04` (`done`): empty payload signaling clean completion.
   - Any error writes a plain diagnostic line to `stderr` and exits non-zero.

### 3.2 Side-by-Side Trade-Off Matrix

| Dimension | `pyobjc-framework-AVFoundation` (in-process) | Tiny Swift CLI Helper (subprocess) |
| :--- | :--- | :--- |
| **FastAPI / `asyncio` compatibility** | **Broken on worker threads** (`0` buffers without `RunLoop.main`); requires inverting `uvicorn` off the main thread. | **Native fit:** `asyncio.create_subprocess_exec` streams `stdout` directly into `AsyncIterator[AudioChunk]`. |
| **Mid-utterance cancellation** | **Not supported** (`stopSpeaking` returns `false`); premature dealloc `SIGSEGV`s the Python server. | **Instant & safe:** `proc.terminate()` (+ `kill()` fallback) stops synthesis immediately with zero leak or crash risk. |
| **Crash isolation** | Native ObjC crash kills the entire `services/inference` worker (taking down STT and active WebSockets). | Crash is isolated to one short-lived child process; Python surfaces a clean error event. |
| **Word timestamps** | Requires PyObjC block metadata for `writeUtterance:toBufferCallback:toMarkerCallback:` (macOS 13+). | First-class Swift API (`AVSpeechSynthesisMarker`) with compile-time type safety. |
| **Dependencies & size** | 6 PyObjC packages (`pyobjc-core` + 5 framework packages) in `pyproject.toml`, macOS-only wheels. | Zero Python deps; `~56 KB` binary dynamically linked to macOS system frameworks. |
| **Per-utterance overhead** | Zero process spawn; high GIL/bridge overhead (250–1,000+ ObjC→Python block calls/utterance). | `~5–15 ms` process spawn (negligible vs. `~500 ms` synthesis); native `Float32→Int16` conversion. |
| **Build / packaging requirement** | `uv` installs PyObjC wheels on macOS. | Requires compiling the Swift file (`swiftc -O`, universal `arm64`/`x86_64` or host arch) during desktop build/dev setup and bundling the binary alongside `services/inference` (e.g., `extraResources` in `electron-builder.yml`). |

### 3.3 Integration Notes for `services/inference`

- Implement an `AppleSpeechProvider(TTSProvider)` guarded by `sys.platform == "darwin"` and presence of the helper binary (gracefully hidden on non-macOS hosts).
- Cache `voices` output on startup / `load_model` (with an optional refresh endpoint or TTL so newly downloaded Enhanced/Premium **Voices** appear without restarting the app).
- Map `AVSpeechUtterance` rate cleanly around `AVSpeechUtteranceDefaultSpeechRate` (`0.5`), clamped to `[AVSpeechUtteranceMinimumSpeechRate, AVSpeechUtteranceMaximumSpeechRate]` (`[0.0, 1.0]`).
- Emit `ProviderCapabilities(streaming_input=False, streaming_output=True, word_timestamps=True, voice_cloning=False, offline=True)`.

---

## References

- Apple Developer Documentation — [`AVSpeechSynthesizer.write(_:toBufferCallback:)`](https://developer.apple.com/documentation/avfaudio/avspeechsynthesizer/write(_:tobuffercallback:))
- Apple Developer Documentation — [`AVSpeechSynthesizer.write(_:toBufferCallback:toMarkerCallback:)`](https://developer.apple.com/documentation/avfaudio/avspeechsynthesizer/write(_:tobuffercallback:tomarkercallback:))
- Apple Developer Documentation — [`AVSpeechSynthesisMarker`](https://developer.apple.com/documentation/avfaudio/avspeechsynthesismarker)
- Apple Developer Documentation — [`AVSpeechSynthesisVoice`](https://developer.apple.com/documentation/avfaudio/avspeechsynthesisvoice) (`speechVoices()`, `identifier`, `language`, `quality`, `gender`)
- Apple Developer Documentation — [`AVSpeechSynthesisVoiceQuality`](https://developer.apple.com/documentation/avfaudio/avspeechsynthesisvoicequality) (`.default`, `.enhanced`, `.premium`)
- Apple Developer Documentation — [`AVSpeechSynthesisVoiceGender`](https://developer.apple.com/documentation/avfaudio/avspeechsynthesisvoicegender)
- Apple Developer Documentation — [`AVSpeechSynthesizer.stopSpeaking(at:)`](https://developer.apple.com/documentation/avfaudio/avspeechsynthesizer/stopspeaking(at:)) & [`AVSpeechSynthesizerDelegate`](https://developer.apple.com/documentation/avfaudio/avspeechsynthesizerdelegate)
- PyObjC Documentation — [Threading, `NSAutoreleasePool`, and Blocks/GIL](https://pyobjc.readthedocs.io/en/latest/core/intro.html)
- PyObjC Repository — [`ronaldoussoren/pyobjc`](https://github.com/ronaldoussoren/pyobjc) (`pyobjc-framework-AVFoundation` dependencies & `AVFAudio` split)
- Local empirical verification: macOS 27.0 (`arm64`, Build `26A428`), Apple Swift `6.4.2` (`swiftlang-6.4.2.1.9`).
