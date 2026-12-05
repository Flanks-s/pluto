#!/bin/sh
# Organic Codex WebUI from this checkout. Build dist/ with npm run build first.
#   ./Start-OC-WebUI.command            open the window centred on the main display
#   ./Start-OC-WebUI.command --warmup   warm up offscreen first, then open the window
# The app stays open after the launcher exits. See docs/LAUNCH.md.

DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || exit 1
ELECTRON="$DIR/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
if [ ! -x "$ELECTRON" ]; then
  echo "[Organic Codex] Electron is missing. From this checkout, run node node_modules/electron/install.js."
  exit 1
fi
if [ ! -f "$DIR/dist/index.html" ]; then
  echo "[Organic Codex] Build this checkout with npm run build first."
  exit 1
fi

if [ "$1" = "--warmup" ]; then
  echo "[Organic Codex] Warming up offscreen (about 15 s) ..."
  "$ELECTRON" "$DIR" --warmup-only --autoplay=0 >/dev/null 2>&1 || exit 1
fi

echo "[Organic Codex] Opening the window ..."
nohup "$ELECTRON" "$DIR" --autoplay=8 </dev/null >/dev/null 2>&1 &
