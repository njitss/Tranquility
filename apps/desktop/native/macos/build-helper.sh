#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUTPUT_DIR="$SCRIPT_DIR/build"
OUTPUT_BINARY="$OUTPUT_DIR/tranquility-macos-helper"

mkdir -p "$OUTPUT_DIR"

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
  "$SCRIPT_DIR/tranquility-macos-helper.swift" \
  -o "$OUTPUT_BINARY"

chmod +x "$OUTPUT_BINARY"
echo "Built $OUTPUT_BINARY"
