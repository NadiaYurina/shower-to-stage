# Все кеши и модели живут внутри проекта. Использование: source analyzer/env.sh
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")/.." && pwd)"
export UV_CACHE_DIR="$ROOT/.cache/uv" HF_HOME="$ROOT/.cache/hf" TORCH_HOME="$ROOT/.cache/torch"
export MODELS_DIR="$ROOT/.cache/models" npm_config_cache="$ROOT/.cache/npm" NUMBA_CACHE_DIR="$ROOT/.cache/numba"
