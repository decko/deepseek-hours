// SPDX-License-Identifier: GPL-2.0-or-later
//
// DeepSeek Hours — top-bar indicator showing whether DeepSeek's API platform is
// billing peak or off-peak rates, with a countdown to the next switch, the
// local-time peak windows, the next 24 h timeline and current model prices.
//
// Schedule and price data live in data/ and are dated there; the billing rule
// itself is implemented in lib/schedule.js.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import * as Data from './lib/data.js';
import * as Format from './lib/format.js';
import * as Schedule from './lib/schedule.js';

const TITLE = 'DeepSeek Hours';
const REFRESH_SECONDS = 15;
const DOCS_URL = 'https://api-docs.deepseek.com/quick_start/pricing';

const Indicator = GObject.registerClass(
class Indicator extends PanelMenu.Button {
  _init(extension) {
    super._init(0.5, TITLE, false);

    this._extension = extension;
    this._settings = extension.getSettings();
    this._holidays = new Map();
    this._holidayData = null;
    this._holidayError = null;
    this._pricing = null;
    this._dataError = null;
    this._status = null;
    this._builtKey = null;
    this._liveLabels = [];
    this._timerId = 0;

    const box = new St.BoxLayout({style_class: 'panel-status-menu-box'});
    this._dot = new St.Label({
      text: '●',
      y_align: Clutter.ActorAlign.CENTER,
      style_class: 'dsh-dot',
    });
    this._fireOnIcon = new Gio.FileIcon({
      file: Gio.File.new_for_path(GLib.build_filenamev([Data.ROOT, 'icons', 'deepseek-fire-on.svg'])),
    });
    this._fireOffIcon = new Gio.FileIcon({
      file: Gio.File.new_for_path(GLib.build_filenamev([Data.ROOT, 'icons', 'deepseek-fire-off-symbolic.svg'])),
    });
    this._fireIcon = new St.Icon({
      gicon: this._fireOffIcon,
      icon_size: 16,
      y_align: Clutter.ActorAlign.CENTER,
      style_class: 'dsh-fire-icon',
      visible: false,
    });
    this._label = new St.Label({
      text: '',
      y_align: Clutter.ActorAlign.CENTER,
      style_class: 'dsh-panel-label',
    });
    box.add_child(this._dot);
    box.add_child(this._fireIcon);
    box.add_child(this._label);
    this.add_child(box);

    this._settings.connectObject('changed', (_settings, key) => this._onSettingChanged(key), this);
    this._menuOpenId = this.menu.connect('open-state-changed', (_menu, open) => {
      if (open)
        this._buildMenu();
    });

    this._reloadData();
    this._update();
    // GNOME 51's PopupMenu.open() refuses to open an empty menu, so the menu
    // must be populated before the first click; it is rebuilt on each open.
    this._buildMenu();

    this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, REFRESH_SECONDS, () => {
      this._tick();
      return GLib.SOURCE_CONTINUE;
    });
  }

  _reloadData() {
    try {
      this._holidayData = Data.loadHolidayData();
      this._pricing = Data.loadPricing();
      this._dataError = null;
    } catch (e) {
      this._holidayData = {holidays: [], source: '', updated: null};
      this._pricing = null;
      this._dataError = e.message ?? String(e);
      console.error(`${TITLE}: ${this._dataError}`);
    }
    this._reloadHolidays();
  }

  _reloadHolidays() {
    this._holidayError = null;
    try {
      this._holidays = Schedule.buildHolidays(
        this._holidayData?.holidays ?? [],
        this._settings.get_string('extra-holidays'));
    } catch (e) {
      this._holidayError = e.message ?? String(e);
      console.warn(`${TITLE}: ignoring extra-holidays: ${this._holidayError}`);
      try {
        this._holidays = Schedule.buildHolidays(this._holidayData?.holidays ?? [], '');
      } catch (inner) {
        this._holidays = new Map();
        this._dataError = inner.message ?? String(inner);
        console.error(`${TITLE}: ${this._dataError}`);
      }
    }
  }

  _onSettingChanged(key) {
    if (key === 'extra-holidays')
      this._reloadHolidays();
    this._update();
    if (this.menu.isOpen)
      this._buildMenu();
  }

  _statusKey(status) {
    return [
      status.isPeak,
      status.until.getTime(),
      status.reason,
      status.holiday ?? '',
      this._settings.get_boolean('show-prices'),
      this._holidayError ?? '',
      this._dataError ?? '',
    ].join('|');
  }

  _tick() {
    if (!this.menu)
      return;
    this._update();
    if (!this._status)
      return;
    if (this.menu.isOpen) {
      if (this._statusKey(this._status) !== this._builtKey)
        this._buildMenu();
      else
        this._refreshLiveLabels(this._status);
    }
  }

  _update() {
    const now = new Date();
    let status = null;
    try {
      status = Schedule.getStatus(now, this._holidays);
    } catch (e) {
      console.error(`${TITLE}: ${e.message ?? e}`);
    }
    this._status = status;

    this._dot.remove_style_class_name('dsh-colour-peak');
    this._dot.remove_style_class_name('dsh-colour-offpeak');
    this._fireIcon.remove_style_class_name('dsh-fire-offpeak');
    this._fireIcon.remove_style_class_name('dsh-fire-spaced');
    this._fireIcon.visible = false;

    const mode = this._settings.get_string('panel-mode');
    const fireMode = mode === 'fire' || mode === 'fire-countdown';
    this._dot.visible = !fireMode;

    if (!status) {
      this._label.text = 'DeepSeek ?';
      this._label.visible = true;
      return;
    }

    const text = Format.panelText(status, mode) ?? '';
    this._label.text = text;
    this._label.visible = Boolean(text);

    const colorize = this._settings.get_boolean('colorize-panel');
    if (fireMode) {
      const coloured = status.isPeak && colorize;
      const icon = coloured ? this._fireOnIcon : this._fireOffIcon;
      if (this._fireIcon.gicon !== icon)
        this._fireIcon.gicon = icon;
      if (!coloured)
        this._fireIcon.add_style_class_name('dsh-fire-offpeak');
      if (text)
        this._fireIcon.add_style_class_name('dsh-fire-spaced');
      this._fireIcon.visible = true;
    } else if (colorize) {
      this._dot.add_style_class_name(status.isPeak ? 'dsh-colour-peak' : 'dsh-colour-offpeak');
    }
  }

  _refreshLiveLabels(status) {
    const now = new Date();
    for (const {label, render} of this._liveLabels) {
      try {
        label.text = render(now, status);
      } catch (e) {
        console.warn(`${TITLE}: live label update failed: ${e.message ?? e}`);
      }
    }
  }

  _buildMenu() {
    const now = new Date();
    let status;
    try {
      status = Schedule.getStatus(now, this._holidays);
    } catch (e) {
      this.menu.removeAll();
      this._liveLabels = [];
      this._builtKey = null;
      this._addInfo(`Cannot compute the DeepSeek schedule: ${e.message ?? e}`, 'dsh-warn dsh-small');
      return;
    }

    this._status = status;
    this._builtKey = this._statusKey(status);
    this.menu.removeAll();
    this._liveLabels = [];

    this._addStatusRow(status);

    const nextLabel = this._addInfo(this._nextText(status, now));
    this._liveLabels.push({label: nextLabel, render: (n, st) => this._nextText(st, n)});

    if (this._dataError)
      this._addInfo(`Data error: ${this._dataError}`, 'dsh-warn dsh-small');

    this._buildScheduleSection(now);
    this._buildUpcomingSection(now);
    if (this._settings.get_boolean('show-prices'))
      this._buildPriceSection(status);
    this._buildHolidayNote(now);

    this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
    const docs = new PopupMenu.PopupMenuItem('Open DeepSeek pricing docs');
    docs.connect('activate', () => this._openDocs());
    this.menu.addMenuItem(docs);

    const prefs = new PopupMenu.PopupMenuItem('Preferences…');
    prefs.connect('activate', () => {
      try {
        this._extension.openPreferences();
      } catch (e) {
        console.warn(`${TITLE}: could not open preferences: ${e.message ?? e}`);
      }
    });
    this.menu.addMenuItem(prefs);
  }

  _addInfo(text, styleClass = null) {
    const item = new PopupMenu.PopupMenuItem(text, {reactive: false, can_focus: false});
    if (styleClass) {
      for (const name of styleClass.split(' ').filter(Boolean))
        item.label.add_style_class_name(name);
    }
    this.menu.addMenuItem(item);
    return item.label;
  }

  _addStatusRow(status) {
    const item = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
    const box = new St.BoxLayout({x_expand: true});
    const dot = new St.Label({
      text: '●',
      y_align: Clutter.ActorAlign.CENTER,
      style_class: `dsh-dot ${status.isPeak ? 'dsh-colour-peak' : 'dsh-colour-offpeak'}`,
    });

    let text;
    if (status.isPeak) {
      text = 'Peak — full list price';
    } else {
      const reason = Format.reasonLabel(status);
      text = reason ? `Off-peak (${reason}) — 50% off` : 'Off-peak — 50% off';
    }

    const label = new St.Label({
      text,
      y_align: Clutter.ActorAlign.CENTER,
      style_class: 'dsh-status-text',
    });
    box.add_child(dot);
    box.add_child(label);
    item.add_child(box);
    this.menu.addMenuItem(item);
  }

  _nextText(status, now) {
    const verb = status.isPeak ? 'Off-peak starts' : 'Peak starts';
    const duration = Format.formatDuration(status.remainingMs);
    const utc = Format.utcTimeLabel(status.until, now);
    return `${verb} ${Format.timeLabel(status.until, now)} (in ${duration} · ${utc})`;
  }

  _buildScheduleSection(now) {
    this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem(
      `Peak windows (Mon–Fri UTC) · local ${Format.localOffsetLabel(now)}`));
    for (const window of Format.localPeakWindows(now))
      this._addInfo(`${window.utc}  ·  ${window.local}`);
    this._addInfo('Weekends and Chinese public holidays are off-peak all day.', 'dim-label dsh-small');
  }

  _buildUpcomingSection(now) {
    this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem('Next 24 hours (local time)'));
    let segments;
    try {
      segments = Schedule.getUpcoming(now, this._holidays, {horizonHours: 24, limit: 5});
    } catch (e) {
      this._addInfo(`Upcoming schedule unavailable: ${e.message ?? e}`, 'dim-label dsh-small');
      return;
    }
    for (const segment of segments) {
      const state = segment.isPeak ? 'Peak' : 'Off-peak';
      const range = Format.rangeLabel(segment.start, segment.end, now, {ongoing: segment.ongoing});
      const item = new PopupMenu.PopupMenuItem(`${state} · ${range}`, {reactive: false, can_focus: false});
      item.label.add_style_class_name('dsh-small');
      if (segment.isPeak)
        item.label.add_style_class_name('dsh-row-peak');
      this.menu.addMenuItem(item);
    }
  }

  _buildPriceSection(status) {
    if (!this._pricing?.models?.length)
      return;
    const retrieved = this._pricing.retrieved
      ? `retrieved ${this._pricing.retrieved}`
      : 'DeepSeek list prices';
    this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem(
      `Prices (USD per 1M tokens, ${retrieved})`));

    const item = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
    const grid = new Clutter.GridLayout({column_spacing: 14, row_spacing: 3});
    const gridWidget = new St.Widget();
    gridWidget.layout_manager = grid;
    gridWidget.x_expand = true;

    const addCell = (text, column, row, {align = Clutter.ActorAlign.START, style = 'dsh-price'} = {}) => {
      const label = new St.Label({
        text,
        x_expand: true,
        x_align: align,
        style_class: style,
      });
      grid.attach(label, column, row, 1, 1);
      return label;
    };

    const offPeakStyle = status.isPeak ? 'dsh-price' : 'dsh-price dsh-price-active';
    const peakStyle = status.isPeak ? 'dsh-price dsh-price-active' : 'dsh-price';

    addCell('Model', 0, 0, {style: 'dsh-price dsh-price-head'});
    addCell('Off-peak · in / out', 1, 0, {align: Clutter.ActorAlign.END, style: `dsh-price-head ${offPeakStyle}`});
    addCell('Peak · in / out', 2, 0, {align: Clutter.ActorAlign.END, style: `dsh-price-head ${peakStyle}`});

    this._pricing.models.forEach((model, index) => {
      const row = index + 1;
      const rates = model.rates;
      addCell(model.id, 0, row);
      addCell(
        `${Format.priceLabel(rates.cacheMiss.offPeak)} / ${Format.priceLabel(rates.output.offPeak)}`,
        1, row, {align: Clutter.ActorAlign.END, style: offPeakStyle});
      addCell(
        `${Format.priceLabel(rates.cacheMiss.peak)} / ${Format.priceLabel(rates.output.peak)}`,
        2, row, {align: Clutter.ActorAlign.END, style: peakStyle});
    });

    item.add_child(gridWidget);
    this.menu.addMenuItem(item);

    this._addInfo('Cache-miss input / output; off-peak is half of peak.', 'dim-label dsh-small');
  }

  _buildHolidayNote(now) {
    const years = Schedule.holidayYears(this._holidays);
    const chinaYear = Number(Schedule.isoDateChina(now).slice(0, 4));
    if (!years)
      this._addInfo('No Chinese holiday calendar loaded.', 'dsh-warn dsh-small');
    else if (chinaYear > years.max)
      this._addInfo(`Holiday calendar ends ${years.max} — add later dates in Preferences.`, 'dsh-warn dsh-small');
    if (this._holidayError)
      this._addInfo(`Extra holiday dates ignored: ${this._holidayError}`, 'dsh-warn dsh-small');
  }

  _openDocs() {
    try {
      Gio.AppInfo.launch_default_for_uri(this._pricing?.source ?? DOCS_URL, null);
    } catch (e) {
      Main.notifyError(TITLE, `Could not open pricing docs: ${e.message ?? e}`);
    }
  }

  destroy() {
    if (this._timerId) {
      GLib.source_remove(this._timerId);
      this._timerId = 0;
    }
    if (this._menuOpenId) {
      this.menu.disconnect(this._menuOpenId);
      this._menuOpenId = 0;
    }
    this._settings?.disconnectObject(this);
    this._liveLabels = [];
    super.destroy();
  }
});

export default class DeepSeekHoursExtension extends Extension {
  enable() {
    this._indicator = new Indicator(this);
    Main.panel.addToStatusArea(this.uuid, this._indicator, 1, 'right');
  }

  disable() {
    this._indicator?.destroy();
    this._indicator = null;
  }
}
