# DeepSeek Hours

GNOME Shell top-bar indicator for the DeepSeek API platform's peak and
off-peak billing hours, so you can tell at a glance whether to run work now.

- **Panel:** coloured dot + `DeepSeek off-peak · 11h24m` (state and countdown to
  the next switch). Configurable in Preferences. Two compact modes replace the
  text with a flame icon — coloured while peak, monochrome while off-peak —
  either icon-only or icon + countdown (`10h48m`).
- **Menu:**
  - current state and next transition in local time **and** UTC;
  - the two daily peak windows in both UTC and local clock time;
  - the next 24 hours as alternating off-peak / peak runs in local time;
  - current per-model list prices (off-peak vs peak, active column bold);
  - Chinese holiday calendar coverage and a link to DeepSeek's pricing docs.
- **CLI:** `deepseek-hours status|next|schedule|holidays|test` shares the same
  schedule code, so you can query it without the shell UI.

## Billing rule

DeepSeek's [Models & Pricing](https://api-docs.deepseek.com/quick_start/pricing)
page (retrieved 2026-12-23) defines:

- **Peak:** 01:00–04:00 and 06:00–10:00 UTC, Monday–Friday, excluding Chinese
  public holidays. Full list price.
- **Off-peak:** everything else, including weekends and Chinese public holidays
  in full. Half price on every rate.

For America/Sao_Paulo (UTC-03) that is **22:00–01:00 and 03:00–07:00 local** on
UTC weekdays; e.g. the 01:00–04:00 UTC window spans 22:00 on the previous local
evening to 01:00 local. The menu's "Next 24 hours" list shows the concrete local
timeline, including holidays.

Chinese public holidays follow China Standard Time (UTC+08:00) and the State
Council holiday schedules. Make-up working weekends (调休) are still UTC
weekends, so they remain off-peak. Brazilian or other local holidays do not
affect DeepSeek pricing.

## Files

- `lib/schedule.js` — pure schedule logic (no GNOME Shell imports): peak
  windows, Chinese holidays, status, upcoming transitions.
- `lib/format.js` — local/UTC labels, durations, price formatting.
- `lib/data.js` — loads `data/holidays.json` and `data/pricing.json`.
- `extension.js` — top-bar indicator and menu.
- `prefs.js` — preferences (panel label mode incl. compact fire icon modes,
  dot/fire colour, prices, extra holiday dates).
- `icons/deepseek-fire-on.svg` — coloured flame for peak.
- `icons/deepseek-fire-off-symbolic.svg` — monochrome flame for off-peak.
- `data/holidays.json` — Chinese public holidays from State Council notices
  (2026: 国办发明电〔2025〕7号; 2027: 国办发明电〔2026〕10号).
- `data/pricing.json` — list prices from the DeepSeek pricing page, with the
  retrieval date.
- `bin/deepseek-hours` — CLI entry point.
- `tests/schedule.test.js` — assertions run by `deepseek-hours test`.

## Install

```sh
./install.sh
```

A newly installed extension is invisible to the running Wayland session, so
log out and back in (or reboot), then confirm it is enabled:

```sh
gnome-extensions enable deepseek-hours@birosca.cc
```

Uninstall with `./install.sh --uninstall`.

## CLI

```sh
deepseek-hours status                    # human-readable current state
deepseek-hours status --json             # machine-readable
deepseek-hours status --at 2027-01-01T08:00Z
deepseek-hours next                      # one line: next transition
deepseek-hours schedule --days 7         # upcoming off-peak/peak runs (local + UTC)
deepseek-hours holidays                  # bundled holiday dates
deepseek-hours test                      # 103 schedule/format assertions
```

`--at` accepts ISO timestamps (`2026-12-24T01:00Z`) or plain dates (midnight
UTC); times without a zone are treated as UTC.

## Updating data

- **Prices:** edit `data/pricing.json`, bump `retrieved`.
- **Holidays:** the State Council publishes the next year's schedule in
  November (usually early November). Add entries to `data/holidays.json` and
  bump `updated`, or add ad-hoc dates in Preferences → *Extra off-peak dates*
  (`YYYY-MM-DD` or `YYYY-MM-DD..YYYY-MM-DD`). After 2027 the menu warns that
  the bundled calendar has run out.

## Development / testing without logging out

```sh
gjs -m bin/deepseek-hours test           # logic tests
TZ=America/Sao_Paulo gjs -m bin/deepseek-hours status --at 2026-12-23T13:36:00Z
```

The extension was also exercised in a headless `gnome-shell --headless
--virtual-monitor` sandbox: panel indicator, open menu, and preferences UI.
