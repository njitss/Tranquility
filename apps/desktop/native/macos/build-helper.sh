#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUTPUT_DIR="$SCRIPT_DIR/build"
OUTPUT_BINARY="$OUTPUT_DIR/tranquility-macos-helper"
MODERN_TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/tranquility-modern.XXXXXX")"
MODERN_DYLIB="$MODERN_TMP_DIR/libTranquilityModernDictation.dylib"
trap 'rm -rf "$MODERN_TMP_DIR"' EXIT

mkdir -p "$OUTPUT_DIR"

# The modern SpeechAnalyzer/SpeechTranscriber path uses Swift concurrency and
# is compiled into a small embedded library loaded only on macOS 26+. Keeping
# it out of the main helper keeps the shipped single binary free of weak
# libswift_Concurrency dependencies so it runs on macOS 11 fallback systems.
swiftc \
  -O \
  -swift-version 5 \
  -target arm64-apple-macos11.0 \
  -emit-library \
  -framework Speech \
  -framework AVFAudio \
  -framework AVFoundation \
  "$SCRIPT_DIR/tranquility-modern-dictation.swift" \
  -o "$MODERN_DYLIB"

swiftc \
  -O \
  -swift-version 5 \
  -target arm64-apple-macos11.0 \
  -framework AppKit \
  -framework ApplicationServices \
  -framework CoreGraphics \
  -framework Speech \
  -framework AVFAudio \
  -framework AVFoundation \
  -framework MediaPlayer \
  "$SCRIPT_DIR/tranquility-macos-helper.swift" \
  -Xlinker -sectcreate \
  -Xlinker __DATA \
  -Xlinker __modern_dict \
  -Xlinker "$MODERN_DYLIB" \
  -o "$OUTPUT_BINARY"

if ! lipo -archs "$OUTPUT_BINARY" | grep -w "arm64" >/dev/null; then
  echo "Helper build verification failed: expected arm64 binary" >&2
  exit 1
fi
if ! otool -l "$OUTPUT_BINARY" | grep -A3 "LC_BUILD_VERSION" | grep "minos 11.0" >/dev/null; then
  echo "Helper build verification failed: expected minos 11.0" >&2
  exit 1
fi
if otool -L "$OUTPUT_BINARY" | grep "libswift_Concurrency" >/dev/null; then
  echo "Helper build verification failed: main helper must not link libswift_Concurrency" >&2
  exit 1
fi
if nm -u "$OUTPUT_BINARY" | grep -E 'swift_task_|swift_async_|\$sSc|\$sSci' >/dev/null; then
  echo "Helper build verification failed: main helper must not reference Swift concurrency symbols" >&2
  exit 1
fi
if ! otool -l "$OUTPUT_BINARY" | grep "__modern_dict" >/dev/null; then
  echo "Helper build verification failed: embedded modern dictation module missing" >&2
  exit 1
fi

chmod +x "$OUTPUT_BINARY"
echo "Built $OUTPUT_BINARY"
