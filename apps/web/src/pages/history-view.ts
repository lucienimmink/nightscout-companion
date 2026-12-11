import { LitElement, css, html, nothing } from 'lit';
import type {
  GlucoseReading,
  HistoryResponse,
  SeriesResponse,
  Treatment,
} from '@nsc/contracts/client';
import { api, ApiError } from '../services/api.ts';
import { PreferencesController } from '../state/controllers.ts';
import { shared } from '../styles/shared.ts';
import '../components/glucose-chart.ts';
import '../components/glucose-stats.ts';
import '../components/glucose-pattern.ts';
import { LOCALES } from '../lib/locale.ts';
import { withViewTransition } from '../app/view-transition.ts';
import { GMI_MIN_DAYS } from '../lib/stats.ts';

const SPANS = [1, 3, 7, 14, 30, 90] as const;
type Span = (typeof SPANS)[number];
/** Up to this many days the readings are charted one by one (with treatments). */
const MAX_CHART_DAYS = 3;
/**
 * Up to this many days the period comes from /glucose/history (Nightscout when not stored yet);
 * longer periods only from the stored readings (/glucose/series).
 */
const MAX_HISTORY_DAYS = 14;
/** From this many days on, the daily pattern is shown. */
const MIN_PATTERN_DAYS = 7;
/** While older history is being imported, the period is reloaded this often. */
const IMPORT_REFRESH_MS = 3000;

/** What the page shows, from either endpoint, with the period it was loaded for. */
interface PeriodData {
  /**
   * The period these readings belong to. The cards follow it, not the current selection, so
   * they change only when the new data is there (in one view transition), not at the click.
   */
  span: Span;
  fromMs: number;
  toMs: number;
  readings: GlucoseReading[];
  treatments: Treatment[];
  treatmentsError: string | null;
  basalUnits: number | null;
  basalError: string | null;
  truncated: boolean;
  /** Long periods only: where the stored history starts, and whether it is still importing. */
  storedFrom: number | null;
  importing: boolean;
}

function fromHistory(h: HistoryResponse): Omit<PeriodData, 'span' | 'fromMs' | 'toMs'> {
  return {
    readings: h.readings,
    treatments: h.treatments,
    treatmentsError: h.treatmentsError,
    basalUnits: h.basalUnits,
    basalError: h.basalError,
    truncated: h.truncated,
    storedFrom: null,
    importing: false,
  };
}

function fromSeries(s: SeriesResponse): Omit<PeriodData, 'span' | 'fromMs' | 'toMs'> {
  return {
    readings: s.times.map((t, i) => ({
      id: String(t),
      timestamp: new Date(t * 1000).toISOString(),
      valueMgDl: s.values[i]!,
    })),
    treatments: s.treatments,
    treatmentsError: s.treatmentsError,
    basalUnits: s.basalUnits,
    basalError: s.basalError,
    truncated: false,
    storedFrom: s.storedFrom === null ? null : Date.parse(s.storedFrom),
    importing: s.importing,
  };
}

const DATE_FORMAT = new Intl.DateTimeFormat(LOCALES, { dateStyle: 'medium' });

/**
 * The user's preferred locale (see LOCALES): a medium date with the weekday, e.g. "Fri, Dec 4,
 * 12:00 AM – Sat, Dec 5, 12:00 AM" in en-US or "vr 4 dec, 00:00 – za 5 dec, 00:00" in nl-NL.
 * (`dateStyle: 'medium'` itself has no weekday, so the parts are spelled out.)
 */
const RANGE_FORMAT = new Intl.DateTimeFormat(LOCALES, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});

function formatRange(from: Date, to: Date): string {
  return RANGE_FORMAT.formatRange(from, to);
}

function toDateInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Readings for a chosen period ending on a chosen day (local time). */
export class HistoryView extends LitElement {
  private prefs = new PreferencesController(this);
  static override properties = {
    day: { state: true },
    span: { state: true },
    loading: { state: true },
    error: { state: true },
    data: { state: true },
  };
  declare day: string;
  declare span: Span;
  declare loading: boolean;
  declare error: string | null;
  declare data: PeriodData | null;
  private requestId = 0;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;

  static override styles = [
    shared,
    css`
      :host {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: 16px;
      }
      .controls .linked {
        flex: none;
      }
      /* Entry linked between the navigation buttons, like GNOME Calendar's date switcher. */
      .controls .linked > input {
        width: auto;
        height: 36px;
        min-height: 0;
        padding: 0 10px;
        border-radius: 0;
        margin: 0 1px;
        font-variant-numeric: tabular-nums;
      }
      .icon-button {
        min-width: 36px;
        padding: 7px 10px;
        font-size: 1.1rem;
      }
      @media (max-width: 560px) {
        .controls > li {
          flex-wrap: wrap;
        }
        .controls .row-title {
          flex-basis: 100%;
        }
        /* Six periods do not fit in one row on a phone: two rows of three. */
        .controls .linked.spans {
          flex: 1 1 100%;
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 1px;
        }
        .linked.spans > button {
          margin: 0;
          border-radius: 0;
        }
        .linked.spans > button:nth-child(1) {
          border-top-left-radius: var(--radius-button);
        }
        .linked.spans > button:nth-child(3) {
          border-top-right-radius: var(--radius-button);
        }
        .linked.spans > button:nth-child(4) {
          border-bottom-left-radius: var(--radius-button);
        }
        .linked.spans > button:nth-child(6) {
          border-bottom-right-radius: var(--radius-button);
        }
      }
    `,
  ];

  constructor() {
    super();
    this.day = toDateInput(new Date());
    this.span = 1;
    this.loading = false;
    this.error = null;
    this.data = null;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    void this.load();
  }

  private range(): { from: Date; to: Date } {
    const [y, m, d] = this.day.split('-').map(Number) as [number, number, number];
    const to = new Date(y, m - 1, d + 1, 0, 0, 0, 0);
    const from = new Date(y, m - 1, d + 1 - this.span, 0, 0, 0, 0);
    const now = new Date();
    return { from, to: to > now ? now : to };
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    clearTimeout(this.refreshTimer);
    this.requestId++;
  }

  /**
   * Loads the selected period. `quiet` is the automatic reload while history is imported: no
   * spinner, and a failed attempt keeps what is shown and simply tries again.
   */
  private async load(quiet = false) {
    clearTimeout(this.refreshTimer);
    const id = ++this.requestId;
    const { from, to } = this.range();
    if (from >= to) {
      this.data = null;
      this.error = 'This period is in the future.';
      return;
    }
    if (!quiet) {
      this.loading = true;
      this.error = null;
    }
    try {
      const span = this.span;
      const data: PeriodData = {
        span,
        fromMs: from.getTime(),
        toMs: to.getTime(),
        ...(span <= MAX_HISTORY_DAYS
          ? fromHistory(await api.history(from, to))
          : fromSeries(await api.series(from, to))),
      };
      if (id === this.requestId) {
        if (quiet || this.data === null) this.data = data;
        else await this.showWithTransition(data);
      }
    } catch (err) {
      if (id === this.requestId && !quiet) {
        this.data = null;
        this.error = err instanceof ApiError ? err.message : 'Could not load history';
      }
    } finally {
      if (id === this.requestId) {
        if (!quiet) this.loading = false;
        if (this.data?.importing && this.isConnected) {
          this.refreshTimer = setTimeout(() => void this.load(true), IMPORT_REFRESH_MS);
        }
      }
    }
  }

  private shift(days: number) {
    const [y, m, d] = this.day.split('-').map(Number) as [number, number, number];
    const next = new Date(y, m - 1, d + days);
    if (next > new Date()) return;
    this.day = toDateInput(next);
    void this.load();
  }

  private renderData(data: PeriodData) {
    const p = this.prefs.value;
    const { span, fromMs, toMs } = data;
    const charted = span <= MAX_CHART_DAYS;
    const storedOnly = span > MAX_HISTORY_DAYS;
    const missingStart = data.storedFrom === null || data.storedFrom > fromMs;
    return html`
      ${
        data.truncated
          ? html`<div class="banner warning" role="status">
              <span class="icon" aria-hidden="true">!</span>Too many readings: only part of this
              period is shown. Choose a shorter period.
            </div>`
          : nothing
      }
      ${
        storedOnly && missingStart
          ? html`<div class="banner" role="status">
              <span class="icon" aria-hidden="true">i</span>
              <span
                >${
                  data.storedFrom === null
                    ? 'No readings are stored yet.'
                    : `Readings are stored from ${DATE_FORMAT.format(data.storedFrom)}; earlier days of this period are not included.`
                }
                ${
                  data.importing
                    ? 'Older readings are still being imported from Nightscout; this page updates by itself.'
                    : nothing
                }</span
              >
            </div>`
          : nothing
      }
      ${
        charted
          ? html`<section
              class="card"
              part="history-readings"
              aria-labelledby="hist-h"
              aria-busy=${this.loading}
            >
              <h2 id="hist-h" class="visually-hidden">Readings</h2>
              ${
                p.showTreatments && data.treatmentsError
                  ? html`<div class="banner" role="status">
                      <span class="icon" aria-hidden="true">i</span>
                      <span>Treatments are not shown: ${data.treatmentsError}.</span>
                    </div>`
                  : nothing
              }
              <glucose-chart
                .readings=${data.readings}
                .treatments=${p.showTreatments ? data.treatments : []}
                .unit=${p.unit}
                .thresholds=${p.thresholds}
                .fromMs=${fromMs}
                .toMs=${toMs}
                label="Glucose history"
              ></glucose-chart>
            </section>`
          : nothing
      }
      ${
        span >= MIN_PATTERN_DAYS
          ? html`<section
              class="card"
              part="history-pattern"
              aria-labelledby="pattern-h"
              aria-busy=${this.loading}
            >
              <h2 id="pattern-h" class="heading">Daily pattern</h2>
              <p class="caption dim">
                All days of the period laid over one another, by time of day.
              </p>
              <glucose-pattern
                .readings=${data.readings}
                .unit=${p.unit}
                .thresholds=${p.thresholds}
                .fromMs=${fromMs}
                .toMs=${toMs}
              ></glucose-pattern>
            </section>`
          : nothing
      }
      <section
        class="card"
        part="history-stats"
        aria-labelledby="stats-h"
        aria-busy=${this.loading}
      >
        <h2 id="stats-h" class="heading">Time in range and statistics</h2>
        <glucose-stats
          .readings=${data.readings}
          .unit=${p.unit}
          .thresholds=${p.thresholds}
          .fromMs=${fromMs}
          .toMs=${toMs}
          ?showGmi=${span >= GMI_MIN_DAYS}
          .treatments=${p.showTreatments ? data.treatments : null}
          .treatmentsError=${data.treatmentsError}
          .basalUnits=${data.basalUnits}
          .basalError=${data.basalError}
        ></glucose-stats>
      </section>
    `;
  }

  /**
   * A new period morphs from the old one: the cards move and resize to their new place, a card
   * that is no longer shown fades out and a new one fades in. Not for the automatic reload during
   * an import, and none with reduced motion (withViewTransition).
   */
  private showWithTransition(data: PeriodData): Promise<void> {
    return new Promise((resolve) => {
      withViewTransition(async () => {
        this.data = data;
        this.loading = false;
        await this.updateComplete;
        const children = this.renderRoot.querySelectorAll<LitElement>(
          'glucose-chart, glucose-pattern, glucose-stats',
        );
        await Promise.all([...children].map((c) => c.updateComplete));
        resolve();
      }, 'period');
    });
  }

  override render() {
    const { from, to } = this.range();
    const today = toDateInput(new Date());

    return html`
      <h1 class="title-2">History</h1>
      <ul class="boxed-list controls" aria-label="Period selection">
        <li>
          <span class="row-title">
            <span id="day-l">Day</span>
            <span class="subtitle">${formatRange(from, to)}</span>
          </span>
          ${this.loading ? html`<span class="spinner" role="status" aria-label="Loading"></span>` : nothing}
          <div class="linked" role="group" aria-labelledby="day-l">
            <button
              class="icon-button"
              @click=${() => this.shift(-this.span)}
              aria-label="Earlier"
              title="Earlier"
            >
              ‹
            </button>
            <input
              id="day"
              type="date"
              aria-labelledby="day-l"
              max=${today}
              .value=${this.day}
              @change=${(e: Event) => {
                const v = (e.target as HTMLInputElement).value;
                if (v) {
                  this.day = v;
                  void this.load();
                }
              }}
            />
            <button
              class="icon-button"
              @click=${() => this.shift(this.span)}
              ?disabled=${this.day >= today}
              aria-label="Later"
              title="Later"
            >
              ›
            </button>
          </div>
        </li>
        <li>
          <span class="row-title" id="span-l">Period</span>
          <div class="linked spans" role="group" aria-labelledby="span-l">
            ${SPANS.map(
              (s) =>
                html`<button
                  aria-pressed=${s === this.span}
                  @click=${() => {
                    this.span = s;
                    void this.load();
                  }}
                >
                  ${s === 1 ? '1 day' : `${s} days`}
                </button>`,
            )}
          </div>
        </li>
      </ul>
      ${
        this.error
          ? html`<div class="banner error" role="alert">
              <span class="icon" aria-hidden="true">!</span><span>${this.error}</span>
              <button @click=${() => this.load()}>Retry</button>
            </div>`
          : nothing
      }
      ${this.data ? this.renderData(this.data) : nothing}
    `;
  }
}
customElements.define('history-view', HistoryView);
