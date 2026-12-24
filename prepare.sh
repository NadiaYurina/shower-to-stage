#!/bin/bash
# Готовит песню на этом компьютере: ./prepare.sh "Артист - Название.mp3" [--upload https://мой-сайт]
# Первый запуск скачивает модели, это несколько гигабайт; всё лежит в папке .cache проекта.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
for tool in uv ffmpeg; do command -v "$tool" >/dev/null || { echo "Нужна программа $tool, как поставить: docs/songs.md"; exit 1; }; done
source "$ROOT/analyzer/env.sh"
exec uv run --project "$ROOT/analyzer" python -W ignore "$ROOT/analyzer/add.py" "$@"
