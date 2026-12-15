#!/usr/bin/env bash
# Lanzador opcional para macOS:
# Lee el usuario del sistema ($USER) y abre comparador.html con #user=...

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET_HTML="${SCRIPT_DIR}/comparador.html"

if [[ ! -f "$TARGET_HTML" ]]; then
  echo "No se encontró comparador.html en \"$SCRIPT_DIR\"" >&2
  exit 1
fi

RAW_USER="${USER:-$(id -un 2>/dev/null || echo "")}"
ENCODED_USER="$(python3 -c 'import sys, urllib.parse; print(urllib.parse.quote(sys.argv[1]))' "$RAW_USER" 2>/dev/null || printf '%s' "$RAW_USER")"
FILE_URI="$(python3 -c 'import pathlib, sys; print(pathlib.Path(sys.argv[1]).resolve().as_uri())' "$TARGET_HTML" 2>/dev/null || printf 'file://%s' "$TARGET_HTML")"

open "${FILE_URI}#user=${ENCODED_USER}"
