#!/bin/bash
# Prepares a song on this computer: ./prepare.sh "Artist - Title.mp3" [--upload https://my-site]
# The first run downloads the models, several gigabytes; everything is kept in the project's .cache folder.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
for tool in uv ffmpeg; do command -v "$tool" >/dev/null || { echo "$tool is required, see docs/songs.md for how to install it"; exit 1; }; done
source "$ROOT/analyzer/env.sh"
exec uv run --project "$ROOT/analyzer" python -W ignore "$ROOT/analyzer/add.py" "$@"
