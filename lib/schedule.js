// SPDX-License-Identifier: GPL-2.0-or-later
//
// DeepSeek API peak/off-peak schedule.
//
// DeepSeek bills model usage at half price outside peak hours. As documented at
// https://api-docs.deepseek.com/quick_start/pricing (retrieved 2026-12-23):
//
//   Peak: 01:00–04:00 and 06:00–10:00 UTC, Monday–Friday, excluding Chinese
//   public holidays. All other hours are off-peak, including weekends and
//   Chinese public holidays in full.
//
// No GNOME Shell imports here: the shell indicator, the preferences dialog and
// the `deepseek-hours` CLI all share this file.

export const DAY_MS = 24 * 60 * 60 * 1000;

export const PEAK_WINDOWS_UTC = [
  {startHour: 1, endHour: 4},
  {startHour: 6, endHour: 10},
];

const pad2 = n => String(n).padStart(2, '0');

export function isoDateUtc(date) {
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

// China Standard Time is UTC+08:00 all year. The Chinese public holiday a
// timestamp belongs to is its calendar day in Beijing, not its UTC day.
export function isoDateChina(date) {
  return isoDateUtc(new Date(date.getTime() + 8 * 60 * 60 * 1000));
}

export function parseIsoDate(text) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text).trim());
  if (!match)
    throw new Error(`invalid date "${text}" (expected YYYY-MM-DD)`);
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day)
    throw new Error(`invalid date "${text}"`);
  return date;
}

// Build a Map of YYYY-MM-DD → holiday name.
// `entries` is the bundled JSON list: [{name, from, to?}, …].
// `extraText` is the user's free-form setting: dates or inclusive
// "from..to" ranges separated by commas, semicolons or whitespace.
export function buildHolidays(entries = [], extraText = '') {
  const days = new Map();

  const addSpan = (name, fromText, toText) => {
    const start = parseIsoDate(fromText);
    const end = toText ? parseIsoDate(toText) : start;
    if (end.getTime() < start.getTime())
      throw new Error(`holiday range ${fromText}..${toText ?? fromText} ends before it starts`);
    for (let t = start.getTime(); t <= end.getTime(); t += DAY_MS)
      days.set(isoDateUtc(new Date(t)), name);
  };

  for (const entry of entries) {
    if (typeof entry === 'string') {
      const [from, to] = entry.split('..');
      addSpan('Chinese public holiday', from, to?.trim());
    } else if (entry && typeof entry === 'object') {
      const name = entry.name ?? 'Chinese public holiday';
      addSpan(name, entry.from, entry.to);
    } else {
      throw new Error(`invalid holiday entry ${JSON.stringify(entry)}`);
    }
  }

  for (const token of String(extraText ?? '').split(/[\s,;]+/)) {
    const trimmed = token.trim();
    if (!trimmed)
      continue;
    const [from, to] = trimmed.split('..');
    addSpan('Custom holiday', from, to?.trim());
  }

  return days;
}

export function holidayYears(holidays) {
  let min = null;
  let max = null;
  for (const key of holidays.keys()) {
    const year = Number(key.slice(0, 4));
    if (min === null || year < min)
      min = year;
    if (max === null || year > max)
      max = year;
  }
  return min === null ? null : {min, max};
}

export function isWeekendUtc(date) {
  const dow = date.getUTCDay();
  return dow === 0 || dow === 6;
}

// Whether a UTC calendar day has DeepSeek's peak windows at all. A peak window
// on UTC day D runs 01:00–10:00 UTC, i.e. 09:00–18:00 in Beijing on the same
// calendar day D, so the UTC date key equals the Beijing date key for any
// window that could be on that day.
export function isPeakDay(utcDate, holidays) {
  if (isWeekendUtc(utcDate))
    return false;
  return !holidays.has(isoDateUtc(utcDate));
}

function collectWindows(now, holidays, backDays = 20, forwardDays = 30) {
  const windows = [];
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  for (let offset = -backDays; offset <= forwardDays; offset++) {
    const day = new Date(todayUtc + offset * DAY_MS);
    if (!isPeakDay(day, holidays))
      continue;
    const year = day.getUTCFullYear();
    const month = day.getUTCMonth();
    const date = day.getUTCDate();
    for (const window of PEAK_WINDOWS_UTC) {
      windows.push({
        start: new Date(Date.UTC(year, month, date, window.startHour)),
        end: new Date(Date.UTC(year, month, date, window.endHour)),
      });
    }
  }
  return windows;
}

function offPeakReason(date, holidays) {
  const holiday = holidays.get(isoDateChina(date));
  if (holiday)
    return {reason: 'holiday', holiday};
  if (isWeekendUtc(date))
    return {reason: 'weekend', holiday: null};
  return {reason: 'between-windows', holiday: null};
}

// Current billing state at `now`.
// Returns:
//   isPeak       whether DeepSeek is currently billing peak rates
//   since        start of the current peak window / current off-peak stretch
//   until        next transition (end of peak window / start of next peak)
//   nextIsPeak   whether the next transition enters peak
//   remainingMs  milliseconds until the next transition
//   reason       'peak-window' while peak; otherwise 'weekend', 'holiday' or
//                'between-windows'
//   holiday      holiday name when reason === 'holiday', else null
export function getStatus(now, holidays) {
  const time = now.getTime();
  const windows = collectWindows(now, holidays);

  const current = windows.find(w => time >= w.start.getTime() && time < w.end.getTime());
  if (current) {
    return {
      isPeak: true,
      since: current.start,
      until: current.end,
      nextIsPeak: false,
      remainingMs: current.end.getTime() - time,
      reason: 'peak-window',
      holiday: null,
    };
  }

  const next = windows.find(w => w.start.getTime() > time);
  if (!next)
    throw new Error('no upcoming peak window found within 30 days');
  let previous = null;
  for (const w of windows) {
    if (w.end.getTime() <= time)
      previous = w;
    else
      break;
  }

  const {reason, holiday} = offPeakReason(now, holidays);
  return {
    isPeak: false,
    since: previous ? previous.end : null,
    until: next.start,
    nextIsPeak: true,
    remainingMs: next.start.getTime() - time,
    reason,
    holiday,
  };
}

// Alternating peak/off-peak runs starting at `now`, up to `horizonHours` (a run
// that begins before the horizon is included with its real end) and at most
// `limit` entries. Each entry: {isPeak, start, end, ongoing, reason, holiday}.
export function getUpcoming(now, holidays, {horizonHours = 24, limit = 5} = {}) {
  const windows = collectWindows(now, holidays);
  const status = getStatus(now, holidays);
  const horizon = now.getTime() + horizonHours * 60 * 60 * 1000;

  const segments = [{
    isPeak: status.isPeak,
    start: new Date(now.getTime()),
    end: new Date(status.until.getTime()),
    ongoing: true,
    reason: status.reason,
    holiday: status.holiday,
  }];

  let cursor = status.until.getTime();
  let isPeak = !status.isPeak;

  while (segments.length < limit && cursor < horizon) {
    let end;
    if (isPeak) {
      const window = windows.find(w => w.start.getTime() === cursor);
      if (!window)
        break;
      end = window.end.getTime();
    } else {
      const nextWindow = windows.find(w => w.start.getTime() >= cursor);
      if (!nextWindow)
        break;
      end = nextWindow.start.getTime();
    }

    const startDate = new Date(cursor);
    let reason = 'peak-window';
    let holiday = null;
    if (!isPeak) {
      ({reason, holiday} = offPeakReason(startDate, holidays));
    }

    segments.push({
      isPeak,
      start: startDate,
      end: new Date(end),
      ongoing: false,
      reason,
      holiday,
    });
    cursor = end;
    isPeak = !isPeak;
  }

  return segments;
}
