import { LitElement, css, html, nothing } from 'lit';
import { repeat } from 'lit/directives/repeat.js';
import { formatGlucose } from '@nsc/contracts/client';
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
import '../components/glucose-tir.ts';
import '../components/glucose-stats.ts';
import '../components/glucose-pattern.ts';
import '../components/glucose-slots.ts';
import { dateTimeFormat } from '../lib/locale.ts';
import { withViewTransition } from '../app/view-transition.ts';
import { GMI_MIN_DAYS } from '../lib/stats.ts';
import { periodMean } from '../lib/slots.ts';
import { t, serverText } from '../i18n/index.ts';

const SPANS = [1, 3, 7, 14, 30, 90] as const;
type Span = (typeof SPANS)[number];
/** Up to this many days the readings are charted one by one (with treatments). */
const MAX_CHART_DAYS = 3;
/**
 * Up to this many days the period comes from /glucose/history (Nightscout when not stored yet);
 * longer periods only from the stored readings (/glucose/series).
 */
const MAX_HISTORY_DAYS = 14;
/** Up to this width the cards are separate views with a switcher, not one long column. */
const NARROW_QUERY = '(max-width: 640px)';
type ViewId = 'readings' | 'pattern' | 'lows' | 'average' | 'stats';
/**
 * The view chosen on a narrow screen; null: the first one. Module state, so it survives leaving
 * the page and coming back in the same session, like the selected tab of a GNOME app.
 */
let chosenView: ViewId | null = null;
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

const DATE_FORMAT = dateTimeFormat({ dateStyle: 'medium' });

/**
 * The user's preferred locale (see locales()): a medium date with the weekday, e.g. "Fri, Dec 4,
 * 12:00 AM – Sat, Dec 5, 12:00 AM" in en-US or "vr 4 dec, 00:00 – za 5 dec, 00:00" in nl-NL.
 * (`dateStyle: 'medium'` itself has no weekday, so the parts are spelled out.)
 */
const RANGE_FORMAT = dateTimeFormat({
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

type Cards = Record<'readings' | 'pattern' | 'lows' | 'average' | 'tir' | 'stats', () => unknown>;

/** Readings for a chosen period ending on a chosen day (local time). */
export class HistoryView extends LitElement {
  private prefs = new PreferencesController(this);
  static override properties = {
    day: { state: true },
    span: { state: true },
    loading: { state: true },
    error: { state: true },
    data: { state: true },
    narrow: { state: true },
    view: { state: true },
  };
  declare day: string;
  declare span: Span;
  declare loading: boolean;
  declare error: string | null;
  declare data: PeriodData | null;
  /** Narrow screen: one card at a time, chosen with the view switcher. */
  declare narrow: boolean;
  declare view: ViewId | null;
  private requestId = 0;
  private narrowQuery = matchMedia(NARROW_QUERY);
  private onNarrow = () => (this.narrow = this.narrowQuery.matches);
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
      /* Two cards side by side when both fit, else one below the other. */
      .summary,
      .slots {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr));
        gap: 16px;
        align-items: start;
      }
      /*
       * Narrow screens: AdwInlineViewSwitcher, a toggle group of the views. It scrolls sideways
       * when the labels do not fit, rather than wrapping.
       */
      .view-switcher {
        display: flex;
        gap: 3px;
        padding: 3px;
        border-radius: calc(var(--radius-button) + 3px);
        background: var(--hover-color);
        overflow-x: auto;
        scrollbar-width: none;
      }
      .view-switcher > button {
        flex: 1 0 auto;
        min-height: 32px;
        padding: 5px 10px;
        border-radius: var(--radius-button);
        background: transparent;
        font-size: 0.9rem;
      }
      .view-switcher > button:hover {
        background: var(--hover-color);
      }
      .view-switcher > button[aria-selected='true'] {
        background: var(--popover-bg-color);
        box-shadow:
          0 1px 3px var(--card-shade-color),
          0 0 0 1px var(--card-shade-color);
      }
      /* Narrow screens: one toolbar for the day and the period, and a caption. */
      .compact-controls {
        display: grid;
        gap: 4px;
      }
      .compact-controls .bar {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
      }
      .compact-controls .linked > input {
        width: auto;
        height: 36px;
        min-height: 0;
        padding: 0 8px;
        border-radius: 0;
        margin: 0 1px;
        font-variant-numeric: tabular-nums;
      }
      .compact-controls select {
        width: auto;
        min-height: 0;
        height: 36px;
        padding: 0 8px;
        margin-inline-start: auto;
        font-weight: 700;
      }
      .compact-controls .caption {
        margin: 0;
      }
      .icon-button {
        min-width: 36px;
        padding: 7px 10px;
        font-size: 1.1rem;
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
    this.narrow = this.narrowQuery.matches;
    this.view = chosenView;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.narrowQuery.addEventListener('change', this.onNarrow);
    this.onNarrow();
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
    this.narrowQuery.removeEventListener('change', this.onNarrow);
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
      this.error = t('history.future');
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
        this.error = err instanceof ApiError ? err.message : t('history.loadFailed');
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

  private setSpan(span: Span) {
    this.span = span;
    void this.load();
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
    const mean = periodMean(data.readings, fromMs, toMs);
    const cards = {
      readings: () =>
        html`<section
          class="card"
          part="history-readings"
          aria-labelledby="hist-h"
          aria-busy=${this.loading}
        >
          <h2 id="hist-h" class="visually-hidden">${t('history.readings')}</h2>
          ${
            p.showTreatments && data.treatmentsError
              ? html`<div class="banner" role="status">
                  <span class="icon" aria-hidden="true">i</span>
                  <span
                    >${t('history.treatmentsHidden', {
                      reason: serverText(data.treatmentsError).replace(/[.。।]\s*$/u, ''),
                    })}</span
                  >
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
            label=${t('history.chartLabel')}
          ></glucose-chart>
        </section>`,
      pattern: () =>
        html`<section
          class="card"
          part="history-pattern"
          aria-labelledby="pattern-h"
          aria-busy=${this.loading}
        >
          <h2 id="pattern-h" class="heading">${t('history.pattern')}</h2>
          <p class="caption dim">${t('history.patternIntro')}</p>
          <glucose-pattern
            .readings=${data.readings}
            .unit=${p.unit}
            .thresholds=${p.thresholds}
            .fromMs=${fromMs}
            .toMs=${toMs}
          ></glucose-pattern>
        </section>`,
      lows: () =>
        html`<section
          class="card"
          part="history-lows"
          aria-labelledby="lows-h"
          aria-busy=${this.loading}
        >
          <h2 id="lows-h" class="heading">${t('history.lows')}</h2>
          <p class="caption dim">
            ${t('history.lowsIntro', { value: formatGlucose(p.thresholds.low, p.unit), unit: p.unit })}
          </p>
          <glucose-lows
            .readings=${data.readings}
            .unit=${p.unit}
            .thresholds=${p.thresholds}
            .fromMs=${fromMs}
            .toMs=${toMs}
            .days=${span}
          ></glucose-lows>
        </section>`,
      average: () =>
        html`<section
          class="card"
          part="history-average"
          aria-labelledby="average-h"
          aria-busy=${this.loading}
        >
          <h2 id="average-h" class="heading">
            ${
              mean === null
                ? t('history.average')
                : t('history.averageWith', { value: formatGlucose(mean, p.unit), unit: p.unit })
            }
          </h2>
          <p class="caption dim">${t('history.averageIntro')}</p>
          <glucose-slot-average
            .readings=${data.readings}
            .unit=${p.unit}
            .thresholds=${p.thresholds}
            .fromMs=${fromMs}
            .toMs=${toMs}
            .days=${span}
          ></glucose-slot-average>
        </section>`,
      tir: () =>
        html`<section
          class="card"
          part="history-tir"
          aria-labelledby="tir-h"
          aria-busy=${this.loading}
        >
          <h2 id="tir-h" class="heading">${t('stats.timeInRange')}</h2>
          <glucose-tir
            .readings=${data.readings}
            .unit=${p.unit}
            .thresholds=${p.thresholds}
            .fromMs=${fromMs}
            .toMs=${toMs}
          ></glucose-tir>
        </section>`,
      stats: () =>
        html`<section
          part="history-stats"
          aria-label=${t('history.stats')}
          aria-busy=${this.loading}
        >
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
        </section>`,
    };
    return html`
      ${
        data.truncated
          ? html`<div class="banner warning" role="status">
              <span class="icon" aria-hidden="true">!</span>${t('history.truncated')}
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
                    ? t('history.nothingStored')
                    : t('history.storedFrom', { date: DATE_FORMAT.format(data.storedFrom) })
                }
                ${data.importing ? t('history.importing') : nothing}</span
              >
            </div>`
          : nothing
      }
      ${this.narrow ? this.renderNarrow(cards, charted) : this.renderWide(cards, charted)}
    `;
  }

  /** Wide screens: every card, the smaller ones side by side. */
  private renderWide(cards: Cards, charted: boolean) {
    return html`
      ${charted ? cards.readings() : nothing} ${cards.pattern()}
      <div class="slots">${cards.lows()} ${cards.average()}</div>
      <div class="summary">${cards.tir()} ${cards.stats()}</div>
    `;
  }

  /** The views of a narrow screen; the chart of every reading only where it is shown. */
  private views(charted: boolean): { id: ViewId; label: string }[] {
    return [
      ...(charted ? [{ id: 'readings' as const, label: t('history.viewReadings') }] : []),
      { id: 'pattern', label: t('history.viewPattern') },
      { id: 'lows', label: t('history.viewLows') },
      { id: 'average', label: t('history.viewAverage') },
      { id: 'stats', label: t('history.viewStats') },
    ];
  }

  private selectView(id: ViewId, focus = false) {
    this.view = chosenView = id;
    if (focus) {
      void this.updateComplete.then(() => {
        const tab = this.renderRoot.querySelector<HTMLElement>(`#tab-${id}`);
        tab?.focus();
        tab?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      });
    }
  }

  /** Tabs pattern: arrow keys move between the views (mirrored right to left), Home and End. */
  private onTabKey(e: KeyboardEvent, views: { id: ViewId }[], current: number) {
    const rtl = getComputedStyle(this).direction === 'rtl';
    const step =
      e.key === 'ArrowRight' ? (rtl ? -1 : 1) : e.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
    let next: number | null = null;
    if (step) next = (current + step + views.length) % views.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = views.length - 1;
    if (next === null) return;
    e.preventDefault();
    this.selectView(views[next]!.id, true);
  }

  /**
   * Narrow screens: one view at a time, like AdwViewStack with an inline view switcher, instead
   * of a long column of charts. Time in range and the statistics share a view.
   */
  private renderNarrow(cards: Cards, charted: boolean) {
    const views = this.views(charted);
    // Nothing chosen yet: the first view. The chart of every reading is not there for long
    // periods: the pattern instead.
    let index = this.view === null ? 0 : views.findIndex((v) => v.id === this.view);
    if (index < 0) index = views.findIndex((v) => v.id === 'pattern');
    const view = views[index]!.id;
    const content =
      view === 'stats'
        ? html`<div class="summary">${cards.tir()} ${cards.stats()}</div>`
        : cards[view]();
    return html`
      <div class="view-switcher" role="tablist" aria-label=${t('history.views')}>
        ${repeat(
          views,
          (v) => v.id,
          (v, i) =>
            html`<button
              id="tab-${v.id}"
              role="tab"
              aria-selected=${i === index}
              aria-controls="view-panel"
              tabindex=${i === index ? 0 : -1}
              @click=${() => this.selectView(v.id)}
              @keydown=${(e: KeyboardEvent) => this.onTabKey(e, views, index)}
            >
              ${v.label}
            </button>`,
        )}
      </div>
      <div id="view-panel" role="tabpanel" aria-labelledby="tab-${view}">${content}</div>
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
          'glucose-chart, glucose-pattern, glucose-lows, glucose-slot-average, glucose-tir, glucose-stats, slot-bars',
        );
        await Promise.all([...children].map((c) => c.updateComplete));
        resolve();
      }, 'period');
    });
  }

  /**
   * Previous period, the last day, next period: linked, like GNOME Calendar's date switcher.
   * Labelled by the visible "Day" title on wide screens, by an accessible name on narrow ones.
   */
  private dateSwitcher(today: string) {
    const label = this.narrow ? { name: t('history.day') } : { by: 'day-l' };
    return html`<div
      class="linked"
      role="group"
      aria-label=${label.name ?? nothing}
      aria-labelledby=${label.by ?? nothing}
    >
      <button
        class="icon-button"
        @click=${() => this.shift(-this.span)}
        aria-label=${t('history.earlier')}
        title=${t('history.earlier')}
      >
        <span class="flip-rtl" aria-hidden="true">‹</span>
      </button>
      <input
        id="day"
        type="date"
        aria-label=${label.name ?? nothing}
        aria-labelledby=${label.by ?? nothing}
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
        aria-label=${t('history.later')}
        title=${t('history.later')}
      >
        <span class="flip-rtl" aria-hidden="true">›</span>
      </button>
    </div>`;
  }

  private spinner() {
    return this.loading
      ? html`<span class="spinner" role="status" aria-label=${t('common.loading')}></span>`
      : nothing;
  }

  /**
   * Wide screens: a boxed list with a row for the day and one for the period (six linked
   * buttons). Narrow screens: one toolbar, the date switcher and the period as a drop-down, with
   * the period it covers as a caption below, so the charts start right under it.
   */
  private renderControls() {
    const { from, to } = this.range();
    const today = toDateInput(new Date());
    if (this.narrow) {
      return html`<div class="compact-controls" role="group" aria-label=${t('history.selection')}>
        <div class="bar">
          ${this.dateSwitcher(today)} ${this.spinner()}
          <select
            aria-label=${t('history.period')}
            @change=${(e: Event) =>
              this.setSpan(Number((e.target as HTMLSelectElement).value) as Span)}
          >
            ${SPANS.map(
              (s) =>
                html`<option value=${s} ?selected=${s === this.span}>
                  ${t('history.days', { count: s })}
                </option>`,
            )}
          </select>
        </div>
        <p class="caption dim">${formatRange(from, to)}</p>
      </div>`;
    }
    return html`<ul class="boxed-list controls" aria-label=${t('history.selection')}>
      <li>
        <span class="row-title">
          <span id="day-l">${t('history.day')}</span>
          <span class="subtitle">${formatRange(from, to)}</span>
        </span>
        ${this.spinner()} ${this.dateSwitcher(today)}
      </li>
      <li>
        <span class="row-title" id="span-l">${t('history.period')}</span>
        <div class="linked spans" role="group" aria-labelledby="span-l">
          ${SPANS.map(
            (s) =>
              html`<button aria-pressed=${s === this.span} @click=${() => this.setSpan(s)}>
                ${t('history.days', { count: s })}
              </button>`,
          )}
        </div>
      </li>
    </ul>`;
  }

  override render() {
    return html`
      <h1 class="title-2">${t('history.title')}</h1>
      ${this.renderControls()}
      ${
        this.error
          ? html`<div class="banner error" role="alert">
              <span class="icon" aria-hidden="true">!</span><span>${this.error}</span>
              <button @click=${() => this.load()}>${t('common.retry')}</button>
            </div>`
          : nothing
      }
      ${this.data ? this.renderData(this.data) : nothing}
    `;
  }
}
customElements.define('history-view', HistoryView);
