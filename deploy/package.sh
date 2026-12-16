#!/usr/bin/env bash
# Package deploy/srdemo/dist for vibed-infra. The repo is private, so the VPS
# installs from a copied dist folder (local paths) instead of raw GitHub URLs.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
PACKAGER="${PACKAGER:-$HOME/nk/onchain-invoice/node_modules/vibed-infra}"
VPS_DIR="${VPS_DIR:-/home/cloud_agent/srdemo/dist}"
bash "$PACKAGER/package.sh" \
  --product "$ROOT/srdemo" \
  --out "$ROOT/srdemo/dist" \
  --raw-base "$VPS_DIR" \
  --packager-raw "https://raw.githubusercontent.com/naiemk/vibed-infra/main"
echo "OK: $ROOT/srdemo/dist (copy to $VPS_DIR on the VPS)"
