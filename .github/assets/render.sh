#!/bin/sh
# Renders brand.html into banner.png and social-preview.png with headless Google Chrome.
set -e
cd "$(dirname "$0")"
chrome="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
page="file://$PWD/brand.html"
"$chrome" --headless --hide-scrollbars --force-device-scale-factor=2 \
  --window-size=1280,360 --screenshot="$PWD/banner.png" "$page#banner"
"$chrome" --headless --hide-scrollbars --force-device-scale-factor=1 \
  --window-size=1280,640 --screenshot="$PWD/social-preview.png" "$page#social"
