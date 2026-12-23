// SPDX-License-Identifier: GPL-2.0-or-later
//
// Preferences for DeepSeek Hours. Implements both the window (older GNOME) and
// dialog (GNOME 51 / libadwaita 1.10+) entry points, sharing one builder.

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import * as Data from './lib/data.js';
import * as Schedule from './lib/schedule.js';

const PANEL_MODES = [
  {id: 'state-countdown', label: 'State and countdown'},
  {id: 'state', label: 'State only'},
  {id: 'countdown', label: 'Countdown only'},
  {id: 'dot', label: 'Coloured dot only'},
  {id: 'fire-countdown', label: 'Compact: fire icon and countdown'},
  {id: 'fire', label: 'Compact: fire icon only'},
];

export default class DeepSeekHoursPreferences extends ExtensionPreferences {
  fillPreferencesWindow(window) {
    this._fill(window);
  }

  fillPreferencesDialog(dialog) {
    this._fill(dialog);
  }

  _fill(container) {
    if (this._built)
      return;
    this._built = true;

    const settings = this.getSettings();
    const page = new Adw.PreferencesPage({
      title: 'DeepSeek Hours',
      icon_name: 'preferences-system-time-symbolic',
    });

    try {
      page.add(this._panelGroup(settings));
      page.add(this._menuGroup(settings));
      page.add(this._holidayGroup(settings, container));
      page.add(this._aboutGroup());
    } catch (e) {
      // Never leave the user with an empty window: one broken row must not
      // hide the rest of the preferences.
      console.error(`DeepSeek Hours preferences: ${e.message ?? e}`);
      const fallback = new Adw.PreferencesGroup({title: 'DeepSeek Hours'});
      fallback.add(new Adw.ActionRow({
        title: 'Preferences failed to load',
        subtitle: String(e.message ?? e),
      }));
      page.add(fallback);
    }

    container.add(page);
  }

  _panelGroup(settings) {
    const group = new Adw.PreferencesGroup({
      title: 'Panel',
      description: 'Top-bar indicator.',
    });

    const combo = new Adw.ComboRow({
      title: 'Label',
      model: Gtk.StringList.new(PANEL_MODES.map(mode => mode.label)),
    });
    const current = PANEL_MODES.findIndex(mode => mode.id === settings.get_string('panel-mode'));
    combo.selected = current >= 0 ? current : 0;
    combo.connect('notify::selected', () => {
      const mode = PANEL_MODES[combo.selected];
      if (mode)
        settings.set_string('panel-mode', mode.id);
    });
    group.add(combo);

    const colour = new Adw.SwitchRow({
      title: 'Colour the status indicator',
      subtitle: 'Green dot or coloured fire at peak; monochrome otherwise.',
    });
    settings.bind('colorize-panel', colour, 'active', Gio.SettingsBindFlags.DEFAULT);
    group.add(colour);
    return group;
  }

  _menuGroup(settings) {
    const group = new Adw.PreferencesGroup({title: 'Menu'});
    const prices = new Adw.SwitchRow({
      title: 'Show per-model prices',
      subtitle: 'Off-peak and peak list prices in USD per 1M tokens.',
    });
    settings.bind('show-prices', prices, 'active', Gio.SettingsBindFlags.DEFAULT);
    group.add(prices);
    return group;
  }

  _holidayGroup(settings, container) {
    const group = new Adw.PreferencesGroup({
      title: 'Holiday calendar',
      description: 'DeepSeek treats Chinese public holidays as off-peak all day. ' +
        'The bundled calendar covers the years shipped with this version; add ' +
        'dates here for a newly announced year before the extension is updated.',
    });

    const entry = new Adw.EntryRow({title: 'Extra off-peak dates'});
    entry.text = settings.get_string('extra-holidays');

    const errorRow = new Adw.ActionRow({
      title: 'Invalid dates',
      subtitle: 'Use YYYY-MM-DD or YYYY-MM-DD..YYYY-MM-DD, separated by commas or spaces.',
    });
    errorRow.add_prefix(new Gtk.Image({icon_name: 'dialog-warning-symbolic'}));
    errorRow.visible = false;

    const refreshError = () => {
      try {
        Schedule.buildHolidays([], entry.text);
        errorRow.visible = false;
      } catch (e) {
        errorRow.subtitle = `${e.message}. These dates are ignored until fixed.`;
        errorRow.visible = true;
      }
    };

    const settingsChangedId = settings.connect('changed::extra-holidays', () => {
      const value = settings.get_string('extra-holidays');
      if (entry.text !== value)
        entry.text = value;
    });
    const entryChangedId = entry.connect('notify::text', () => {
      if (settings.get_string('extra-holidays') !== entry.text)
        settings.set_string('extra-holidays', entry.text);
      refreshError();
    });
    container.connect('close-request', () => {
      settings.disconnect(settingsChangedId);
      entry.disconnect(entryChangedId);
    });

    let bundled = 'Bundled holiday data not found.';
    try {
      const data = Data.loadHolidayData();
      const years = Schedule.holidayYears(Schedule.buildHolidays(data.holidays));
      const source = data.source ?? 'State Council of the PRC';
      const updated = data.updated ? `, updated ${data.updated}` : '';
      bundled = years
        ? `Bundled: ${years.min}–${years.max} · ${source}${updated}`
        : 'Bundled calendar is empty.';
    } catch (e) {
      bundled = `Bundled calendar error: ${e.message ?? e}`;
    }
    const infoRow = new Adw.ActionRow({title: 'Bundled calendar', subtitle: bundled});
    infoRow.subtitle_selectable = true;

    group.add(entry);
    group.add(errorRow);
    group.add(infoRow);
    refreshError();
    return group;
  }

  _aboutGroup() {
    const group = new Adw.PreferencesGroup({title: 'Peak hours'});
    const row = new Adw.ActionRow({
      title: 'Mon–Fri UTC: 01:00–04:00 and 06:00–10:00',
      subtitle: 'Peak = full list price. All other hours are off-peak = 50% off, ' +
        'including weekends and Chinese public holidays in full.',
    });
    row.subtitle_selectable = true;
    group.add(row);
    return group;
  }
}
