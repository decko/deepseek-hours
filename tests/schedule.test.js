// SPDX-License-Identifier: GPL-2.0-or-later
//
// Schedule tests, runnable without a shell session:
//   deepseek-hours test        (or: gjs -m bin/deepseek-hours test)

import GLib from 'gi://GLib';

import * as Data from '../lib/data.js';
import * as Format from '../lib/format.js';
import * as Schedule from '../lib/schedule.js';

let passed = 0;
const failures = [];

function fail(name, detail) {
  failures.push(`${name}: ${detail}`);
}

function ok(condition, name) {
  if (condition)
    passed++;
  else
    fail(name, 'expected true');
}

function eq(actual, expected, name) {
  if (Object.is(actual, expected)) {
    passed++;
  } else {
    fail(name, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function iso(date) {
  return date instanceof Date ? date.toISOString() : String(date);
}

function eqDate(actual, expectedIso, name) {
  if (actual instanceof Date && actual.toISOString() === expectedIso)
    passed++;
  else
    fail(name, `expected ${expectedIso}, got ${iso(actual)}`);
}

function eqIsoList(actual, expected, name) {
  const got = actual.map(iso).join(', ');
  const want = expected.join(', ');
  if (got === want)
    passed++;
  else
    fail(name, `expected [${want}], got [${got}]`);
}

export function run() {
  const holidayData = Data.loadHolidayData();
  const pricing = Data.loadPricing();
  const holidays = Schedule.buildHolidays(holidayData.holidays);

  // --- Bundled data sanity ------------------------------------------------
  ok(holidays.has('2027-02-05'), 'Spring Festival first day in calendar');
  ok(holidays.has('2027-02-13'), 'Spring Festival last day in calendar');
  ok(!holidays.has('2027-02-14'), 'make-up Sunday 2027-02-14 is not a holiday');
  ok(!holidays.has('2026-12-25'), 'Christmas is not a Chinese public holiday');
  eq(holidays.get('2027-01-01'), "New Year's Day", 'holiday name lookup');
  const years = Schedule.holidayYears(holidays);
  eq(years?.min, 2026, 'holiday data starts 2026');
  eq(years?.max, 2027, 'holiday data ends 2027');
  eq(pricing.models.length, 2, 'two pricing models');
  eq(pricing.models[0].id, 'deepseek-flash', 'first pricing model');

  // --- Status during a normal week ---------------------------------------
  let s = Schedule.getStatus(new Date('2026-12-23T13:36:00Z'), holidays); // Wed
  eq(s.isPeak, false, 'Wed 13:36 UTC off-peak');
  eq(s.reason, 'between-windows', 'Wed off-peak reason');
  eqDate(s.until, '2026-12-24T01:00:00.000Z', 'next peak starts Thu 01:00 UTC');
  eq(s.nextIsPeak, true, 'next transition enters peak');
  eq(s.remainingMs, 41040000, 'countdown 11h24m');

  s = Schedule.getStatus(new Date('2026-12-24T02:30:00Z'), holidays); // Thu inside 01-04
  eq(s.isPeak, true, 'Thu 02:30 UTC peak');
  eq(s.reason, 'peak-window', 'peak reason');
  eqDate(s.since, '2026-12-24T01:00:00.000Z', 'peak window start');
  eqDate(s.until, '2026-12-24T04:00:00.000Z', 'peak window end');
  eq(s.remainingMs, 5400000, 'peak countdown 1h30m');
  eq(s.nextIsPeak, false, 'next transition leaves peak');

  s = Schedule.getStatus(new Date('2026-12-24T04:00:00Z'), holidays); // boundary: end of first window
  eq(s.isPeak, false, 'exactly 04:00 UTC is off-peak');
  eq(s.reason, 'between-windows', 'gap reason');
  eqDate(s.until, '2026-12-24T06:00:00.000Z', 'gap ends at second window start');
  eq(s.remainingMs, 7200000, 'gap countdown 2h');

  s = Schedule.getStatus(new Date('2026-12-24T06:00:00Z'), holidays); // boundary: start of second
  eq(s.isPeak, true, 'exactly 06:00 UTC is peak');
  eqDate(s.until, '2026-12-24T10:00:00.000Z', 'second window ends 10:00 UTC');

  s = Schedule.getStatus(new Date('2026-12-24T10:00:00Z'), holidays); // boundary: end of second
  eq(s.isPeak, false, 'exactly 10:00 UTC is off-peak');
  eqDate(s.until, '2026-12-25T01:00:00.000Z', 'next peak is Friday 01:00 UTC');
  eq(s.remainingMs, 54000000, 'evening countdown 15h');

  s = Schedule.getStatus(new Date('2026-12-25T07:00:00Z'), holidays); // Friday, not a China holiday
  eq(s.isPeak, true, 'Friday peak even on Dec 25');

  s = Schedule.getStatus(new Date('2026-12-26T02:00:00Z'), holidays); // Saturday
  eq(s.isPeak, false, 'Saturday off-peak');
  eq(s.reason, 'weekend', 'Saturday reason weekend');
  eqDate(s.until, '2026-12-28T01:00:00.000Z', 'next peak is Monday 01:00 UTC');
  eq(s.remainingMs, 169200000, 'weekend countdown 47h');
  eqDate(s.since, '2026-12-25T10:00:00.000Z', 'off-peak stretch started Friday 10:00 UTC');

  // --- Chinese public holidays -------------------------------------------
  s = Schedule.getStatus(new Date('2027-01-01T08:00:00Z'), holidays); // Friday holiday
  eq(s.isPeak, false, 'Chinese New Year Day off-peak during peak hours');
  eq(s.reason, 'holiday', 'holiday reason');
  eq(s.holiday, "New Year's Day", 'holiday name');
  eqDate(s.until, '2027-01-04T01:00:00.000Z', 'next peak is Monday after holiday weekend');
  eq(s.remainingMs, 234000000, 'holiday countdown 65h');
  eqDate(s.since, '2026-12-31T10:00:00.000Z', 'stretch started Dec 31 10:00 UTC');

  s = Schedule.getStatus(new Date('2027-01-31T02:00:00Z'), holidays); // Sunday make-up workday in China
  eq(s.isPeak, false, 'make-up working Sunday stays off-peak');
  eq(s.reason, 'weekend', 'make-up Sunday reason weekend');

  s = Schedule.getStatus(new Date('2027-01-04T01:00:00Z'), holidays);
  eq(s.isPeak, true, 'Monday 01:00 UTC peak after holiday');
  s = Schedule.getStatus(new Date('2027-01-04T03:59:59Z'), holidays);
  eq(s.isPeak, true, 'still peak at 03:59:59');
  s = Schedule.getStatus(new Date('2027-01-04T04:00:00Z'), holidays);
  eq(s.isPeak, false, 'off-peak at 04:00:00');

  s = Schedule.getStatus(new Date('2027-02-04T09:00:00Z'), holidays);
  eq(s.isPeak, true, 'Thursday before Spring Festival is peak');
  s = Schedule.getStatus(new Date('2027-02-05T02:00:00Z'), holidays);
  eq(s.isPeak, false, 'Spring Festival Friday is off-peak');
  eq(s.reason, 'holiday', 'Spring Festival reason');
  eq(s.holiday, 'Spring Festival', 'Spring Festival name');
  eqDate(s.until, '2027-02-15T01:00:00.000Z', 'next peak after 9-day Spring Festival');
  eq(s.remainingMs, 860400000, 'Spring Festival countdown 239h');
  eqDate(s.since, '2027-02-04T10:00:00.000Z', 'Spring Festival stretch start');

  // --- Upcoming timeline --------------------------------------------------
  let segs = Schedule.getUpcoming(new Date('2026-12-23T13:36:00Z'), holidays, {horizonHours: 24, limit: 5});
  eq(segs.length, 5, 'five segments in next 24h');
  eq(segs.map(x => x.isPeak).join(','), 'false,true,false,true,false', 'alternating state pattern');
  eqIsoList(segs.map(x => x.start), [
    '2026-12-23T13:36:00.000Z',
    '2026-12-24T01:00:00.000Z',
    '2026-12-24T04:00:00.000Z',
    '2026-12-24T06:00:00.000Z',
    '2026-12-24T10:00:00.000Z',
  ], 'segment starts');
  eqIsoList(segs.map(x => x.end), [
    '2026-12-24T01:00:00.000Z',
    '2026-12-24T04:00:00.000Z',
    '2026-12-24T06:00:00.000Z',
    '2026-12-24T10:00:00.000Z',
    '2026-12-25T01:00:00.000Z',
  ], 'segment ends');
  eq(segs[0].ongoing, true, 'first segment ongoing');
  eq(segs[4].ongoing, false, 'later segments not ongoing');

  segs = Schedule.getUpcoming(new Date('2027-01-01T08:00:00Z'), holidays, {horizonHours: 24, limit: 5});
  eq(segs.length, 1, 'holiday produces one long off-peak segment');
  eqDate(segs[0].end, '2027-01-04T01:00:00.000Z', 'long segment reaches Monday peak');
  eq(segs[0].reason, 'holiday', 'initial holiday reason');

  segs = Schedule.getUpcoming(new Date('2026-12-24T02:30:00Z'), holidays, {horizonHours: 6, limit: 5});
  eq(segs.map(x => x.isPeak).join(','), 'true,false,true', 'timeline from inside peak');
  eqIsoList(segs.map(x => x.end), [
    '2026-12-24T04:00:00.000Z',
    '2026-12-24T06:00:00.000Z',
    '2026-12-24T10:00:00.000Z',
  ], 'timeline from peak ends');

  // --- Extra holiday dates ------------------------------------------------
  const extra = Schedule.buildHolidays([], '2028-03-01, 2028-03-02..2028-03-03;2028-04-05');
  ok(extra.has('2028-03-01') && extra.has('2028-03-03'), 'extra dates and ranges expand');
  ok(extra.has('2028-04-05'), 'extra semicolon separated date');
  eq(extra.get('2028-03-02'), 'Custom holiday', 'extra date name');
  let threw = false;
  try { Schedule.buildHolidays([], 'not-a-date'); } catch { threw = true; }
  ok(threw, 'invalid extra date throws');
  threw = false;
  try { Schedule.parseIsoDate('2026-02-30'); } catch { threw = true; }
  ok(threw, 'impossible calendar date throws');
  threw = false;
  try { Schedule.buildHolidays([], '2028-03-03..2028-03-01'); } catch { threw = true; }
  ok(threw, 'backwards extra range throws');

  // --- Formatting ---------------------------------------------------------
  eq(Format.formatDuration(0), '<1m', 'duration 0');
  eq(Format.formatDuration(59000), '<1m', 'duration 59s');
  eq(Format.formatDuration(60000), '1m', 'duration 60s');
  eq(Format.formatDuration(3600000), '1h', 'duration 1h');
  eq(Format.formatDuration(5400000), '1h 30m', 'duration 1h30m');
  eq(Format.formatDuration(41040000), '11h 24m', 'duration 11h24m');
  eq(Format.formatDuration(41040000, {compact: true}), '11h24m', 'compact duration 11h24m');
  eq(Format.formatDuration(5400000, {compact: true}), '1h30m', 'compact duration 1h30m');
  eq(Format.formatDuration(120000, {compact: true}), '2m', 'compact duration 2m');

  eq(Format.priceLabel(0.003), '$0.003', 'price 0.003');
  eq(Format.priceLabel(0.15), '$0.15', 'price 0.15');
  eq(Format.priceLabel(0.3), '$0.30', 'price 0.30');
  eq(Format.priceLabel(1.2), '$1.20', 'price 1.20');
  eq(Format.priceLabel(1.98), '$1.98', 'price 1.98');

  const offStatus = {isPeak: false, remainingMs: 41040000, reason: 'between-windows', holiday: null};
  eq(Format.panelText(offStatus, 'state-countdown'), 'DeepSeek off-peak · 11h24m', 'panel state+countdown');
  eq(Format.panelText(offStatus, 'state'), 'DeepSeek off-peak', 'panel state');
  eq(Format.panelText(offStatus, 'countdown'), 'DeepSeek 11h24m', 'panel countdown');
  eq(Format.panelText(offStatus, 'dot'), null, 'panel dot only');
  eq(Format.panelText(offStatus, 'fire'), null, 'panel fire only has no text');
  eq(Format.panelText(offStatus, 'fire-countdown'), '11h24m', 'panel fire with countdown');
  eq(Format.panelText({isPeak: true, remainingMs: 5400000}, 'state-countdown'), 'DeepSeek peak · 1h30m', 'panel peak');
  eq(Format.panelText({isPeak: true, remainingMs: 5400000}, 'fire-countdown'), '1h30m', 'panel peak fire with countdown');
  eq(Format.reasonLabel({isPeak: false, reason: 'weekend'}), 'weekend', 'reason weekend label');
  eq(Format.reasonLabel({isPeak: false, reason: 'holiday', holiday: 'Spring Festival'}), 'Spring Festival', 'reason holiday label');
  eq(Format.reasonLabel(offStatus), null, 'no reason label between windows');

  const now = new Date('2026-12-23T13:36:00Z');
  eq(Format.utcTimeLabel(new Date('2026-12-24T01:00:00Z'), now), 'tomorrow 01:00 UTC', 'UTC label tomorrow');

  // Local-time assertions depend on the machine timezone; exercise them for
  // the desktop this was built for (America/Sao_Paulo, UTC-03).
  if (GLib.TimeZone.new_local().get_identifier() === 'America/Sao_Paulo') {
    eq(Format.timeLabel(new Date('2026-12-24T01:00:00Z'), now), 'today 22:00', 'local: peak starts today 22:00');
    eq(Format.rangeLabel(now, new Date('2026-12-24T01:00:00Z'), now, {ongoing: true}), 'now – today 22:00', 'local: ongoing range');
    eq(Format.rangeLabel(new Date('2026-12-24T01:00:00Z'), new Date('2026-12-24T04:00:00Z'), now), 'today 22:00 – tomorrow 01:00', 'local: peak range across midnight');
    eq(Format.rangeLabel(new Date('2026-12-24T04:00:00Z'), new Date('2026-12-24T06:00:00Z'), now), 'tomorrow 01:00 – 03:00', 'local: same-day range');
    const windows = Format.localPeakWindows(now);
    eq(windows.map(w => w.local).join(' / '), '22:00–01:00 local / 03:00–07:00 local', 'local peak windows');
    ok(Format.localTimezoneLabel(now).includes('America/Sao_Paulo'), 'local timezone id');
    ok(Format.localTimezoneLabel(now).includes('UTC-03:00'), 'local timezone offset');
  }

  if (failures.length)
    throw new Error(`${failures.length} failed of ${passed + failures.length}:\n  - ${failures.join('\n  - ')}`);
  return {passed};
}
