// SPDX-License-Identifier: GPL-2.0-or-later
//
// Bundled data files (holiday calendar, price table) loaded relative to the
// extension directory. Shared by the indicator, preferences dialog and CLI.

import GLib from 'gi://GLib';

const HERE = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
export const ROOT = GLib.path_get_dirname(HERE);
export const DATA_DIR = GLib.build_filenamev([ROOT, 'data']);

function readJson(name) {
  const path = GLib.build_filenamev([DATA_DIR, name]);
  const [ok, bytes] = GLib.file_get_contents(path);
  if (!ok)
    throw new Error(`cannot read ${path}`);
  const text = new TextDecoder().decode(bytes);
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`${path} is not valid JSON (${e.message})`);
  }
}

export function loadHolidayData() {
  return readJson('holidays.json');
}

export function loadPricing() {
  return readJson('pricing.json');
}
