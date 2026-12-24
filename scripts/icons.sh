#!/usr/bin/env bash
# Exports the app icon in every size, format and variant for every platform,
# from the layered SVG in design/icons/app. Needs Chrome or Chromium, and Python with Pillow.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
have python3 || die "Python 3 is needed"
python3 -c 'import PIL' 2>/dev/null || die "Pillow is needed: pip install pillow"
python3 scripts/icons.py
