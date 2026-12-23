// SPDX-License-Identifier: GPL-2.0-or-later
//
// Human-readable rendering of DeepSeek peak/off-peak times. Uses GLib for
// local-time conversion; no GNOME Shell imports so the CLI and tests can use it.

import GLib from 'gi://GLib';

import {DAY_MS, PEAK_WINDOWS_UTC} from './schedule.js';

const pad2 = n => String(n).padStart(2, '0');

export function localDateTime(date) {
  return GLib.DateTime.new_from_unix_local(Math.floor(date.getTime() / 1000));
}

export function utcDateTime(date) {
  return GLib.DateTime.new_from_unix_utc(Math.floor(date.getTime() / 1000));
}

export function formatDuration(ms, {compact = false} = {}) {
  if (ms < 60 * 1000)
    return '<1m';
  const totalMinutes = Math.floor(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (compact) {
    if (hours === 0)
      return `${minutes}m`;
    if (minutes === 0)
      return `${hours}h`;
    return `${hours}h${pad2(minutes)}m`;
  }
  if (hours === 0)
    return `${minutes}m`;
  if (minutes === 0)
    return `${hours}h`;
  return `${hours}h ${pad2(minutes)}m`;
}

function localDayMs(dt) {
  return Date.UTC(dt.get_year(), dt.get_month() - 1, dt.get_day_of_month());
}

export function localDayDiff(target, reference) {
  return Math.round((localDayMs(localDateTime(target)) - localDayMs(localDateTime(reference))) / DAY_MS);
}

function hhmmLocal(date) {
  return localDateTime(date).format('%H:%M');
}

export function hhmm(date, {utc = false} = {}) {
  return utc ? utcDateTime(date).format('%H:%M') : hhmmLocal(date);
}

// "today 22:00", "tomorrow 01:00", "Thu 22:00", "Thu 31 Dec 22:00" — local time.
export function timeLabel(target, now) {
  const dt = localDateTime(target);
  const hm = dt.format('%H:%M');
  const diff = localDayDiff(target, now);
  if (diff === 0)
    return `today ${hm}`;
  if (diff === 1)
    return `tomorrow ${hm}`;
  if (diff === -1)
    return `yesterday ${hm}`;
  if (diff > 1 && diff <= 6)
    return `${dt.format('%a')} ${hm}`;
  return `${dt.format('%a %d %b')} ${hm}`;
}

// "22:00 UTC", "tomorrow 01:00 UTC", "Mon 01:00 UTC".
export function utcTimeLabel(target, now) {
  const dt = utcDateTime(target);
  const hm = dt.format('%H:%M');
  const dayDiff = Math.round((
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), target.getUTCDate()) -
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  ) / DAY_MS);
  if (dayDiff === 0)
    return `${hm} UTC`;
  if (dayDiff === 1)
    return `tomorrow ${hm} UTC`;
  if (dayDiff > 1 && dayDiff <= 6)
    return `${dt.format('%a')} ${hm} UTC`;
  return `${dt.format('%a %d %b')} ${hm} UTC`;
}

// "now – today 22:00", "today 22:00 – tomorrow 01:00", "tomorrow 01:00 – 03:00".
export function rangeLabel(start, end, now, {ongoing = false} = {}) {
  const startText = ongoing ? 'now' : timeLabel(start, now);
  const sameDay = localDayDiff(start, end) === 0;
  const endText = !ongoing && sameDay ? hhmmLocal(end) : timeLabel(end, now);
  return `${startText} – ${endText}`;
}

// The two UTC peak windows of one UTC day, expressed in local clock time.
// The `utc` and `local` strings are what gets shown in the menu; the Date
// fields use today's UTC date as a carrier for the time-of-day.
export function localPeakWindows(now, windows = PEAK_WINDOWS_UTC) {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const day = now.getUTCDate();
  return windows.map(w => {
    const start = new Date(Date.UTC(year, month, day, w.startHour));
    const end = new Date(Date.UTC(year, month, day, w.endHour));
    return {
      utc: `${pad2(w.startHour)}:00–${pad2(w.endHour)}:00 UTC`,
      local: `${hhmmLocal(start)}–${hhmmLocal(end)} local`,
      start,
      end,
    };
  });
}

// "UTC-03:00" for the current local timezone.
export function localOffsetLabel(now) {
  const match = /^([+-])(\d{2})(\d{2})$/.exec(localDateTime(now).format('%z'));
  return match ? `UTC${match[1]}${match[2]}:${match[3]}` : '';
}

// "America/Sao_Paulo (UTC-03:00)" for the current local timezone.
export function localTimezoneLabel(now) {
  const tz = GLib.TimeZone.new_local();
  return `${tz.get_identifier()} (${localOffsetLabel(now)})`;
}

// "60" -> "$0.60", "0.003" -> "$0.003".
export function priceLabel(value) {
  const number = Number(value);
  return `$${number.toFixed(number < 0.1 ? 3 : 2)}`;
}

// Suffix shown next to "Off-peak" when the reason is notable.
export function reasonLabel(status) {
  if (status.isPeak)
    return null;
  if (status.reason === 'weekend')
    return 'weekend';
  if (status.reason === 'holiday')
    return status.holiday ?? 'Chinese public holiday';
  return null;
}

// Top-bar label; null means no text (dot-only and fire-icon-only modes).
export function panelText(status, mode) {
  if (mode === 'dot' || mode === 'fire')
    return null;
  const countdown = formatDuration(status.remainingMs, {compact: true});
  if (mode === 'fire-countdown')
    return countdown;
  const state = status.isPeak ? 'peak' : 'off-peak';
  if (mode === 'state')
    return `DeepSeek ${state}`;
  if (mode === 'countdown')
    return `DeepSeek ${countdown}`;
  return `DeepSeek ${state} · ${countdown}`;
}
