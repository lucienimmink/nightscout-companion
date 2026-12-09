/*
 * Nightscout Companion desklet for Cinnamon: shows the current glucose value and trend.
 * It reads GET /api/v1/widget with a device token (Settings → Widgets and devices).
 * Read-only, no alarms: it is not a medical device.
 */
const Desklet = imports.ui.desklet;
const Settings = imports.ui.settings;
const St = imports.gi.St;
const GLib = imports.gi.GLib;
const Soup = imports.gi.Soup;

const UUID = 'nightscout-companion@pretty-nightscout';
const RANGE_CLASSES = ['urgent-low', 'low', 'in-range', 'high', 'urgent-high', 'stale'];
const MGDL_PER_MMOL = 18; // the factor Nightscout itself uses

/** GET with a bearer token, for libsoup 3 (Mint 21.2+) and libsoup 2. Calls back (status, text). */
function httpGet(session, url, token, callback) {
  let msg;
  try {
    msg = Soup.Message.new('GET', url);
  } catch {
    msg = null;
  }
  if (!msg) {
    callback(-1, null);
    return;
  }
  msg.request_headers.append('Authorization', `Bearer ${token}`);
  msg.request_headers.append('Accept', 'application/json');
  if (Soup.MAJOR_VERSION === 2) {
    session.queue_message(msg, (_s, m) => callback(m.status_code, m.response_body.data));
    return;
  }
  session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, null, (s, res) => {
    try {
      const bytes = s.send_and_read_finish(res);
      callback(msg.get_status(), new TextDecoder().decode(bytes.get_data()));
    } catch {
      callback(0, null);
    }
  });
}

function formatAge(iso) {
  if (!iso) return '';
  const minutes = Math.floor((Date.now() - Date.parse(iso)) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h ${minutes % 60} min ago` : `${Math.floor(hours / 24)} days ago`;
}

function CompanionDesklet(metadata, deskletId) {
  this._init(metadata, deskletId);
}

CompanionDesklet.prototype = {
  __proto__: Desklet.Desklet.prototype,

  _init(metadata, deskletId) {
    Desklet.Desklet.prototype._init.call(this, metadata, deskletId);
    this.setHeader('Glucose');

    this.settings = new Settings.DeskletSettings(this, UUID, deskletId);
    for (const [key, prop] of [
      ['server-url', 'serverUrl'],
      ['token', 'token'],
      ['interval', 'interval'],
      ['unit', 'unit'],
    ]) {
      this.settings.bind(key, prop, () => this._restart());
    }
    for (const [key, prop] of [
      ['font-size', 'fontSize'],
      ['urgent-low', 'urgentLow'],
      ['low', 'low'],
      ['high', 'high'],
      ['urgent-high', 'urgentHigh'],
      ['urgent-low-mmol', 'urgentLowMmol'],
      ['low-mmol', 'lowMmol'],
      ['high-mmol', 'highMmol'],
      ['urgent-high-mmol', 'urgentHighMmol'],
    ]) {
      this.settings.bind(key, prop, () => this._draw());
    }

    this.session = new Soup.Session();
    this.session.timeout = 15;
    this.data = null;
    this.error = null;
    this.timer = 0;
    this.ageTimer = 0;

    this.box = new St.BoxLayout({ vertical: true, style_class: 'nsc-box' });
    this.valueLabel = new St.Label({ style_class: 'nsc-value', text: '—' });
    this.metaLabel = new St.Label({ style_class: 'nsc-meta', text: 'Loading…' });
    this.box.add_child(this.valueLabel);
    this.box.add_child(this.metaLabel);
    this.setContent(this.box);

    // Keep the age current between fetches.
    this.ageTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 30, () => {
      this._draw();
      return GLib.SOURCE_CONTINUE;
    });
    this._restart();
  },

  _restart() {
    if (this.timer) GLib.source_remove(this.timer);
    this.timer = 0;
    this._fetch();
  },

  _schedule() {
    if (this.timer) GLib.source_remove(this.timer);
    const seconds = Math.max(30, Number(this.interval) || 60);
    this.timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
      this.timer = 0;
      this._fetch();
      return GLib.SOURCE_REMOVE;
    });
  },

  _fetch() {
    const base = String(this.serverUrl || '')
      .trim()
      .replace(/\/+$/, '');
    if (!/^https?:\/\/[^/]+/.test(base) || !this.token) {
      this.error = 'Set the address and device token in the desklet settings';
      this._draw();
      return;
    }
    const url = `${base}/api/v1/widget?unit=${encodeURIComponent(this.unit || 'mmol/L')}`;
    httpGet(this.session, url, String(this.token).trim(), (status, text) => {
      if (status === 200) {
        try {
          this.data = JSON.parse(text);
          this.error = null;
        } catch {
          this.error = 'Unexpected answer from the server';
        }
      } else if (status === 401) {
        this.data = null;
        this.error = 'Token not accepted: create a new one in Companion';
      } else if (status === 429) {
        this.error = 'Too many requests: raise the refresh interval';
      } else {
        this.error = 'Cannot reach the Companion server';
      }
      this._draw();
      this._schedule();
    });
  },

  /** The range limits in mg/dL, from the set that belongs to the chosen unit. */
  _limits() {
    if (this.unit === 'mg/dL') {
      return {
        urgentLow: this.urgentLow,
        low: this.low,
        high: this.high,
        urgentHigh: this.urgentHigh,
      };
    }
    const mgdl = (mmol) => Math.round(Number(mmol) * MGDL_PER_MMOL);
    return {
      urgentLow: mgdl(this.urgentLowMmol),
      low: mgdl(this.lowMmol),
      high: mgdl(this.highMmol),
      urgentHigh: mgdl(this.urgentHighMmol),
    };
  },

  _range(mgdl) {
    const l = this._limits();
    if (mgdl < l.urgentLow) return 'urgent-low';
    if (mgdl < l.low) return 'low';
    if (mgdl > l.urgentHigh) return 'urgent-high';
    if (mgdl > l.high) return 'high';
    return 'in-range';
  },

  _setRange(range) {
    for (const r of RANGE_CLASSES) this.valueLabel.remove_style_class_name(`nsc-${r}`);
    if (range) this.valueLabel.add_style_class_name(`nsc-${range}`);
  },

  _draw() {
    const d = this.data;
    const size = `font-size: ${Number(this.fontSize) || 40}px;`;
    if (!d || d.status === 'no_data') {
      this._setRange('stale');
      this.valueLabel.set_style(size);
      this.valueLabel.set_text('—');
      this.metaLabel.set_text(this.error || 'No glucose readings available');
      return;
    }
    // An error with older data: show the last value, struck through, never as current.
    const stale = d.status === 'stale' || !!this.error;
    this._setRange(stale ? 'stale' : this._range(d.valueMgDl));
    this.valueLabel.set_style(size + (stale ? ' text-decoration: line-through;' : ''));
    this.valueLabel.set_text(stale ? `⚠ ${d.value}` : d.text);
    const age = formatAge(d.timestamp);
    if (this.error) this.metaLabel.set_text(`${this.error} · last ${age}`);
    else if (stale) this.metaLabel.set_text(`No recent data · ${age}`);
    else
      this.metaLabel.set_text(
        [d.delta ? `Δ ${d.delta}` : null, age, d.unit].filter(Boolean).join(' · '),
      );
  },

  on_desklet_removed() {
    if (this.timer) GLib.source_remove(this.timer);
    if (this.ageTimer) GLib.source_remove(this.ageTimer);
    this.timer = 0;
    this.ageTimer = 0;
    this.session.abort();
    this.settings.finalize();
  },
};

function main(metadata, deskletId) {
  return new CompanionDesklet(metadata, deskletId);
}
