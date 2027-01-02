#!/bin/bash
# Opens the built app on a simulated iPhone, one screen at a time, and saves a picture of each.
# Usage: shoot.sh <App.app> <out folder> <simulator name>
set -euo pipefail
APP="$1"; OUT="$2"; PHONE="$3"; ID=com.designordeath.app
HERE="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$OUT"
xcrun simctl boot "$PHONE" || true
xcrun simctl bootstatus "$PHONE" -b
xcrun simctl status_bar "$PHONE" override --time 9:41 --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3
cp "$APP/public/index.html" /tmp/index.clean.html
for scene in home result past movement hang; do
  # The scene goes into a throwaway copy of the page, never into the app itself.
  python3 "$HERE/scene.py" /tmp/index.clean.html "$HERE/scene.js" "$scene" > "$APP/public/index.html"
  codesign --force --sign - "$APP" 2>/dev/null || true
  xcrun simctl uninstall "$PHONE" "$ID" || true
  xcrun simctl install "$PHONE" "$APP"
  xcrun simctl launch "$PHONE" "$ID"
  sleep "$([ "$scene" = home ] && echo 25 || echo 11)"
  xcrun simctl io "$PHONE" screenshot "$OUT/$scene.png"
done
# Last, close the app: the phone goes back to its home screen, where the icon shows.
xcrun simctl terminate "$PHONE" "$ID" || true
sleep 4
xcrun simctl io "$PHONE" screenshot "$OUT/homescreen.png"
cp /tmp/index.clean.html "$APP/public/index.html"
