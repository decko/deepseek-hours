#!/usr/bin/env bash
# Headless smoke test for DeepSeek Hours: boots a throwaway gnome-shell on a
# virtual monitor with its own XDG dirs / GSettings / D-Bus session, verifies
# the indicator and menu, and writes screenshots + logs to the sandbox.
#
#   tests/headless-smoke.sh [sandbox-dir]
set -euo pipefail

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SANDBOX="${1:-$HOME/.cache/deepseek-hours-sandbox}"
UUID="deepseek-hours@birosca.cc"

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

dbus-run-session -- bash -s "$SANDBOX" "$UUID" <<'INNER'
set -euo pipefail
SANDBOX="$1"
UUID="$2"

gnome-shell --headless --virtual-monitor 1920x1080 --unsafe-mode >"$SANDBOX/shell.log" 2>&1 &
SHELL_PID=$!
cleanup() { kill "$SHELL_PID" 2>/dev/null || true; wait "$SHELL_PID" 2>/dev/null || true; }
trap cleanup EXIT

eval_expr() {
  gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell \
    --method org.gnome.Shell.Eval "$1" 2>&1
}

ready=0
for _ in $(seq 1 45); do
  if eval_expr "true" | grep -q "(true"; then ready=1; break; fi
  sleep 1
done
if [[ "$ready" != 1 ]]; then
  echo "FAIL: gnome-shell did not become ready"
  cat "$SANDBOX/shell.log"
  exit 1
fi
sleep 3

echo "== indicator present"
eval_expr "Main.panel.statusArea['$UUID'] ? 'yes' : 'no'"
echo "== panel label"
eval_expr "Main.panel.statusArea['$UUID']._label.text"
echo "== panel label visible"
eval_expr "Main.panel.statusArea['$UUID']._label.visible"
echo "== dot classes"
eval_expr "Main.panel.statusArea['$UUID']._dot.style_class"

gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell/Screenshot \
  --method org.gnome.Shell.Screenshot.Screenshot false false "$SANDBOX/panel.png" >/dev/null

eval_expr "Main.panel.statusArea['$UUID'].menu.open(true); 'opened'" >/dev/null
sleep 1
echo "== menu open"
eval_expr "Main.panel.statusArea['$UUID'].menu.isOpen"
echo "== menu item count"
eval_expr "Main.panel.statusArea['$UUID'].menu._getMenuItems().length"
echo "== menu text"
eval_expr "(() => { const items = Main.panel.statusArea['$UUID'].menu._getMenuItems(); const out = []; for (const it of items) { if (it.label) { out.push(it.label.text); } else { const parts = []; const walk = a => { if (a.text) parts.push(a.text); const kids = a.get_children ? a.get_children() : []; for (const k of kids) walk(k); }; walk(it); if (parts.length) out.push('[' + parts.join(' | ') + ']'); } } return JSON.stringify(out, null, 1); })()"

gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell/Screenshot \
  --method org.gnome.Shell.Screenshot.Screenshot false false "$SANDBOX/menu.png" >/dev/null
echo "== screenshots"
ls -l "$SANDBOX/panel.png" "$SANDBOX/menu.png"

echo "== show-prices toggle"
eval_expr "(() => { const i = Main.panel.statusArea['$UUID']; const hasPrices = () => i.menu._getMenuItems().some(it => it.label && it.label.text.includes('Prices')); i._settings.set_boolean('show-prices', false); const off = {open: i.menu.isOpen, count: i.menu._getMenuItems().length, hasPrices: hasPrices()}; i._settings.set_boolean('show-prices', true); const on = {count: i.menu._getMenuItems().length, hasPrices: hasPrices()}; return JSON.stringify({off, on}); })()"

echo "== panel modes and colour toggle"
eval_expr "(() => { const i = Main.panel.statusArea['$UUID']; const out = {}; for (const m of ['dot', 'state', 'countdown', 'state-countdown']) { i._settings.set_string('panel-mode', m); out[m] = [i._label.visible, i._label.text]; } i._settings.set_boolean('colorize-panel', false); out.plainDot = i._dot.style_class; i._settings.set_boolean('colorize-panel', true); out.colouredDot = i._dot.style_class; return JSON.stringify(out); })()"

echo "== extra-holidays handling"
eval_expr "(() => { const i = Main.panel.statusArea['$UUID']; i._settings.set_string('extra-holidays', 'bad-date'); const warnShown = i.menu._getMenuItems().some(it => it.label && it.label.text.includes('Extra holiday dates ignored')); i._settings.set_string('extra-holidays', '2028-01-01..2028-01-03'); const added = i._holidays.has('2028-01-02'); i._settings.set_string('extra-holidays', ''); return JSON.stringify({warnShown, added, restored: !i._holidays.has('2028-01-02')}); })()"

echo "== fire icon modes"
eval_expr "(() => { const i = Main.panel.statusArea['$UUID']; const snap = () => ({dot: i._dot.visible, fire: i._fireIcon.visible, labelVisible: i._label.visible, label: i._label.text, gicon: i._fireIcon.gicon.get_file().get_basename(), fireClass: i._fireIcon.style_class}); i._settings.set_string('panel-mode', 'fire'); const off = snap(); i._settings.set_string('panel-mode', 'fire-countdown'); const offCountdown = snap(); i._settings.set_boolean('colorize-panel', false); i._settings.set_string('panel-mode', 'fire'); const plain = snap(); i._settings.set_boolean('colorize-panel', true); i._fireIcon.gicon = i._fireOnIcon; i._fireIcon.remove_style_class_name('dsh-fire-offpeak'); const peakSimulated = {gicon: i._fireIcon.gicon.get_file().get_basename(), fireClass: i._fireIcon.style_class}; i._settings.set_string('panel-mode', 'state-countdown'); const restored = snap(); return JSON.stringify({off, offCountdown, plain, peakSimulated, restored}); })()"

echo "== fire screenshots"
eval_expr "Main.panel.statusArea['$UUID'].menu.close(); Main.panel.statusArea['$UUID']._settings.set_string('panel-mode', 'fire'); 'set'" >/dev/null
sleep 1
gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell/Screenshot \
  --method org.gnome.Shell.Screenshot.Screenshot false false "$SANDBOX/fire-off.png" >/dev/null
eval_expr "(() => { const i = Main.panel.statusArea['$UUID']; i._fireIcon.gicon = i._fireOnIcon; i._fireIcon.remove_style_class_name('dsh-fire-offpeak'); return 'peak-sim'; })()" >/dev/null
sleep 1
gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell/Screenshot \
  --method org.gnome.Shell.Screenshot.Screenshot false false "$SANDBOX/fire-peak.png" >/dev/null
eval_expr "Main.panel.statusArea['$UUID']._settings.set_string('panel-mode', 'fire-countdown'); 'set'" >/dev/null
sleep 1
gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell/Screenshot \
  --method org.gnome.Shell.Screenshot.Screenshot false false "$SANDBOX/fire-countdown.png" >/dev/null
eval_expr "Main.panel.statusArea['$UUID']._settings.set_string('panel-mode', 'state-countdown'); 'restored'" >/dev/null
ls -l "$SANDBOX/fire-off.png" "$SANDBOX/fire-peak.png" "$SANDBOX/fire-countdown.png"

echo "== holiday rendering (simulated)"
eval_expr "(() => { const i = Main.panel.statusArea['$UUID']; const key = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10); i._holidays.set(key, 'Test Holiday'); i._update(); i._buildMenu(); const state = i._status.reason + '/' + (i._status.holiday ?? ''); const texts = []; const walk = a => { if (a.text) texts.push(a.text); for (const c of (a.get_children ? a.get_children() : [])) walk(c); }; walk(i.menu.actor); const row = texts.find(t => t.includes('Test Holiday')) ?? null; i._reloadHolidays(); i._update(); i._buildMenu(); return JSON.stringify({state, row, restored: i._status.reason}); })()"

echo "== shell log warnings/errors"
grep -iE "deepseek|error|warning|critical|exception" "$SANDBOX/shell.log" | grep -v "Failed to create backend" | head -40 || true
INNER
