#!/usr/bin/env bash
# Headless preferences-UI smoke test: boots a throwaway gnome-shell with a
# Wayland socket, opens `gnome-extensions prefs`, screenshots the window and
# reports whether the prefs process survived.
#
#   tests/headless-prefs.sh [sandbox-dir]
set -euo pipefail

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SANDBOX="${1:-$HOME/.cache/deepseek-hours-prefs-sandbox}"
UUID="deepseek-hours@birosca.cc"
WL_DISPLAY="wayland-dsh-test"

rm -rf "$SANDBOX"
mkdir -p "$SANDBOX/data/gnome-shell/extensions" "$SANDBOX/config" "$SANDBOX/cache" "$SANDBOX/run"
chmod 700 "$SANDBOX/run"

EXT="$SANDBOX/data/gnome-shell/extensions/$UUID"
mkdir -p "$EXT"
cp -r "$SRC/metadata.json" "$SRC/extension.js" "$SRC/prefs.js" "$SRC/stylesheet.css" \
      "$SRC/lib" "$SRC/data" "$SRC/icons" "$SRC/bin" "$SRC/schemas" "$EXT/"
glib-compile-schemas "$EXT/schemas"

export XDG_DATA_HOME="$SANDBOX/data"
export XDG_CONFIG_HOME="$SANDBOX/config"
export XDG_CACHE_HOME="$SANDBOX/cache"
export XDG_RUNTIME_DIR="$SANDBOX/run"
export GSETTINGS_BACKEND=keyfile
export TZ=America/Sao_Paulo

gsettings set org.gnome.shell enabled-extensions "['$UUID']"
gsettings set org.gnome.shell disabled-extensions "@as []"
gsettings set org.gnome.shell welcome-dialog-last-shown-version 999

dbus-run-session -- bash -s "$SANDBOX" "$UUID" "$WL_DISPLAY" <<'INNER'
set -euo pipefail
SANDBOX="$1"
UUID="$2"
WL_DISPLAY="$3"

gnome-shell --headless --wayland-display "$WL_DISPLAY" --virtual-monitor 1920x1080 --unsafe-mode \
  >"$SANDBOX/shell.log" 2>&1 &
SHELL_PID=$!
cleanup() {
  kill "${PREFS_PID:-0}" 2>/dev/null || true
  kill "$SHELL_PID" 2>/dev/null || true
  wait "$SHELL_PID" 2>/dev/null || true
}
trap cleanup EXIT

ready=0
for _ in $(seq 1 45); do
  if gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell \
       --method org.gnome.Shell.Eval "true" 2>/dev/null | grep -q "(true"; then
    ready=1
    break
  fi
  sleep 1
done
if [[ "$ready" != 1 ]]; then
  echo "FAIL: gnome-shell did not become ready"
  cat "$SANDBOX/shell.log"
  exit 1
fi
sleep 2

export WAYLAND_DISPLAY="$WL_DISPLAY"
gnome-extensions prefs "$UUID" >"$SANDBOX/prefs.log" 2>&1 &
PREFS_PID=$!
sleep 5

if kill -0 "$PREFS_PID" 2>/dev/null; then
  echo "prefs launcher still running (pid $PREFS_PID)"
else
  echo "prefs launcher exited (the GTK app is D-Bus activated and stays open)"
fi

gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell/Screenshot \
  --method org.gnome.Shell.Screenshot.Screenshot false false "$SANDBOX/prefs.png" >/dev/null
ls -l "$SANDBOX/prefs.png"

echo "== prefs log"
cat "$SANDBOX/prefs.log"
if grep -q "JS ERROR" "$SANDBOX/prefs.log" "$SANDBOX/shell.log"; then
  echo "FAIL: JavaScript error while opening preferences"
  grep -n "JS ERROR" "$SANDBOX/prefs.log" "$SANDBOX/shell.log"
  exit 1
fi
INNER
