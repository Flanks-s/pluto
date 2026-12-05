#!/bin/sh
# Organic Codex WebUI with the real Codex Core, for everyday use. Double-click to open.
# It starts the WebUI's own Core on 127.0.0.1:18795 with your ~/.codex login (or CODEX_HOME if you set one).
# Your own conversations and settings; nothing here is mock or demo. Quitting the window (Cmd+Q) stops that Core.
# The mock launcher, Start-OC-WebUI.command, is unchanged.
#   ./Start-OC-WebUI-Live.command          warm up offscreen, then open the window
#   ./Start-OC-WebUI-Live.command --fast   skip the warm-up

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
if pgrep -f "$DIR --live-core" >/dev/null 2>&1; then
  echo "[Organic Codex] The live WebUI is already open; bringing it to the front."
  nohup "$ELECTRON" "$DIR" --live-core </dev/null >/dev/null 2>&1 &
  exit 0
fi

if [ "$1" != "--fast" ]; then
  echo "[Organic Codex] Warming up offscreen (about 20 s) ..."
  "$ELECTRON" "$DIR" --warmup-only --autoplay=0 >/dev/null 2>&1 || exit 1
fi

echo "[Organic Codex] Opening the window with the real Core ..."
nohup "$ELECTRON" "$DIR" --live-core </dev/null >/dev/null 2>&1 &
