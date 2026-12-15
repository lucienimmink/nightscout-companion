import { LitElement, css, html, nothing } from 'lit';
import type { StorageStatsResponse } from '@nsc/contracts/client';
import { api, ApiError } from '../services/api.ts';
import { dateTimeFormat, numberFormat } from '../lib/locale.ts';
import { shared } from '../styles/shared.ts';
import { t } from '../i18n/index.ts';

const DATE_TIME = dateTimeFormat({ dateStyle: 'medium', timeStyle: 'short' });
const DATE = dateTimeFormat({ dateStyle: 'medium' });
const INTEGER = numberFormat({ maximumFractionDigits: 0 });
const RATIO = numberFormat({ maximumFractionDigits: 1 });

const UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte'] as const;
/** Bytes in words ("8 bytes"); the larger units short ("412 kB"). */
const byteFormats = UNITS.map((unit) =>
  numberFormat({
    style: 'unit',
    unit,
    unitDisplay: unit === 'byte' ? 'long' : 'short',
    maximumFractionDigits: unit === 'byte' ? 0 : 1,
  }),
);
/** A size in bytes, e.g. "412 kB" (decimal units, as GNOME shows file sizes). */
export function formatBytes(bytes: number): string {
  let i = 0;
  let v = bytes;
  while (v >= 1000 && i < UNITS.length - 1) {
    v /= 1000;
    i++;
  }
  return byteFormats[i]!.format(v);
}

/**
 * Settings → Stored data: the server's copy of the active connection's readings, in counts and
 * sizes, as one preference group.
 */
export class StorageSettings extends LitElement {
  static override properties = {
    stats: { state: true },
    error: { state: true },
  };
  declare stats: StorageStatsResponse | null;
  declare error: string | null;

  static override styles = [
    shared,
    css`
      :host {
        display: grid;
        gap: 28px;
      }
      .value {
        color: var(--dim-fg-color);
        font-variant-numeric: tabular-nums;
        text-align: end;
      }
    `,
  ];

  constructor() {
    super();
    this.stats = null;
    this.error = null;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    void this.load();
  }

  private async load() {
    this.error = null;
    try {
      this.stats = await api.storage();
    } catch (err) {
      this.error = err instanceof ApiError ? err.message : t('storage.loadFailed');
    }
  }

  private row(label: string, value: unknown, subtitle?: string) {
    return html`<li>
      <span class="row-title"
        >${label}${subtitle ? html`<span class="subtitle">${subtitle}</span>` : nothing}</span
      >
      <span class="value">${value}</span>
    </li>`;
  }

  private interval(seconds: number | null): string {
    if (seconds === null) return '–';
    return seconds < 120
      ? t('storage.seconds', { value: INTEGER.format(seconds) })
      : t('storage.minutes', { value: RATIO.format(seconds / 60) });
  }

  private renderReadings(r: NonNullable<StorageStatsResponse['readings']>) {
    const date = (iso: string | null) => (iso ? DATE_TIME.format(Date.parse(iso)) : '–');
    const complete =
      r.completeFrom && r.completeTo
        ? DATE.formatRange(Date.parse(r.completeFrom), Date.parse(r.completeTo))
        : '–';
    return html`<section class="stack" aria-labelledby="stored-h">
      <div class="group-header">
        <h2 id="stored-h" class="title-4">${t('storage.readingsTitle')}</h2>
        <p class="caption dim">${t('storage.readingsIntro', { name: r.connectionName })}</p>
      </div>
      ${
        r.importing
          ? html`<div class="banner" role="status">
              <span class="icon" aria-hidden="true">i</span><span>${t('storage.importing')}</span>
            </div>`
          : nothing
      }
      <ul class="boxed-list" aria-label=${t('storage.readingsTitle')}>
        ${this.row(t('storage.count'), INTEGER.format(r.count))}
        ${this.row(t('storage.days'), INTEGER.format(r.days), t('storage.daysHint'))}
        ${this.row(t('storage.oldest'), date(r.oldest))}
        ${this.row(t('storage.newest'), date(r.newest))}
        ${this.row(t('storage.complete'), complete, t('storage.completeHint'))}
        ${this.row(t('storage.retention'), t('history.days', { count: r.retentionDays }))}
        ${this.row(t('storage.interval'), this.interval(r.intervalSeconds))}
        ${this.row(t('storage.rawSize'), formatBytes(r.rawBytes), t('storage.rawSizeHint'))}
        ${this.row(
          t('storage.storedSize'),
          formatBytes(r.storedBytes),
          r.storedBytes > 0
            ? t('storage.ratio', { ratio: RATIO.format(r.rawBytes / r.storedBytes) })
            : undefined,
        )}
        ${this.row(
          t('storage.perReading'),
          r.count > 0 ? formatBytes(Math.round(r.storedBytes / r.count)) : '–',
        )}
      </ul>
    </section>`;
  }

  override render() {
    if (this.error) {
      return html`<div class="banner error" role="alert">
        <span class="icon" aria-hidden="true">!</span><span>${this.error}</span>
        <button @click=${() => this.load()}>${t('common.retry')}</button>
      </div>`;
    }
    const s = this.stats;
    if (!s)
      return html`<span class="spinner" role="status" aria-label=${t('common.loading')}></span>`;
    return html`
      ${
        s.readings
          ? this.renderReadings(s.readings)
          : html`<section class="stack" aria-labelledby="stored-h">
              <h2 id="stored-h" class="title-4">${t('storage.readingsTitle')}</h2>
              <p class="dim">${t('storage.noConnection')}</p>
            </section>`
      }
    `;
  }
}
customElements.define('storage-settings', StorageSettings);
