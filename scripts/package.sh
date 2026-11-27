#!/usr/bin/env bash
# Build the Chrome Web Store upload: dist/sewe-ai-<version>.zip
# Contains only what the extension needs at runtime (no tests, store assets, plans or git data).
set -euo pipefail

cd "$(dirname "$0")/.."
VERSION=$(python3 -c "import json; print(json.load(open('manifest.json'))['version'])")
OUT="dist/sewe-ai-${VERSION}.zip"

mkdir -p dist
rm -f "$OUT"
zip -qr "$OUT" manifest.json background.js content lib pages icons vendor -x '*.DS_Store'

# Sanity checks: manifest at the zip root, nothing from tests/ or store/ inside.
unzip -Z1 "$OUT" | grep -qx 'manifest.json' || { echo "manifest.json missing at zip root"; exit 1; }
if unzip -Z1 "$OUT" | grep -Eq '^(tests|store|scripts|dist)/'; then echo "dev files leaked into zip"; exit 1; fi

echo "Built $OUT ($(du -h "$OUT" | cut -f1))"
