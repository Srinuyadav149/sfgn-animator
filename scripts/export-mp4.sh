#!/usr/bin/env bash
set -euo pipefail

# Encodes a deterministic PNG frame sequence (frame_000000.png ...) exported from
# SFGN Animator Studio into a YouTube-ready H.264 MP4 using ffmpeg.
#
# Usage:
#   ./scripts/export-mp4.sh <frames_dir> <output.mp4> [fps] [audio_file]
#
# Example:
#   unzip 03_chinna64_core_frames.zip -d /tmp/frames
#   ./scripts/export-mp4.sh /tmp/frames out.mp4 60 narration.wav

if [[ $# -lt 2 ]]; then
  echo "Usage: $0 <frames_dir> <output.mp4> [fps=60] [audio_file]"
  exit 1
fi

FRAMES_DIR="$1"
OUT_MP4="$2"
FPS="${3:-60}"
AUDIO="${4:-}"

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "Error: ffmpeg is not installed."
  echo "Install it first, e.g.:"
  echo "  Ubuntu/Debian: sudo apt-get install -y ffmpeg"
  echo "  macOS:         brew install ffmpeg"
  exit 1
fi

if [[ ! -d "$FRAMES_DIR" ]]; then
  echo "Error: frames directory '$FRAMES_DIR' not found."
  exit 1
fi

if [[ -n "$AUDIO" ]]; then
  ffmpeg -y \
    -framerate "$FPS" \
    -i "$FRAMES_DIR/frame_%06d.png" \
    -i "$AUDIO" \
    -c:v libx264 \
    -pix_fmt yuv420p \
    -crf 16 \
    -preset slow \
    -c:a aac -b:a 192k \
    -shortest \
    -movflags +faststart \
    "$OUT_MP4"
else
  ffmpeg -y \
    -framerate "$FPS" \
    -i "$FRAMES_DIR/frame_%06d.png" \
    -c:v libx264 \
    -pix_fmt yuv420p \
    -crf 16 \
    -preset slow \
    -movflags +faststart \
    "$OUT_MP4"
fi

echo "Exported YouTube MP4 -> $OUT_MP4"
