import { LitElement, css, html, nothing } from 'lit';
import type { HistoryResponse } from '@nsc/contracts/client';
import { api, ApiError } from '../services/api.ts';
import { PreferencesController } from '../state/controllers.ts';
import { shared } from '../styles/shared.ts';
import '../components/glucose-chart.ts';
import '../components/glucose-stats.ts';
import { LOCALES } from '../lib/locale.ts';

const SPANS = [1, 3, 7, 14] as const;
type Span = (typeof SPANS)[number];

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
  declare data: HistoryResponse | null;
  private requestId = 0;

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

  private async load() {
    const id = ++this.requestId;
    const { from, to } = this.range();
    if (from >= to) {
      this.data = null;
      this.error = 'This period is in the future.';
      return;
    }
    this.loading = true;
    this.error = null;
    try {
      const data = await api.history(from, to);
      if (id === this.requestId) this.data = data;
    } catch (err) {
      if (id === this.requestId) {
        this.data = null;
        this.error = err instanceof ApiError ? err.message : 'Could not load history';
      }
    } finally {
      if (id === this.requestId) this.loading = false;
    }
  }

  private shift(days: number) {
    const [y, m, d] = this.day.split('-').map(Number) as [number, number, number];
    const next = new Date(y, m - 1, d + days);
    if (next > new Date()) return;
    this.day = toDateInput(next);
    void this.load();
  }

  override render() {
    const p = this.prefs.value;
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
          <div class="linked" role="group" aria-labelledby="span-l">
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
      ${
        this.data
          ? html`<section class="card" aria-labelledby="hist-h" aria-busy=${this.loading}>
                <h2 id="hist-h" class="visually-hidden">Readings</h2>
                ${
                  this.data.truncated
                    ? html`<div class="banner warning" role="status">
                        <span class="icon" aria-hidden="true">!</span>Too many readings: only part
                        of this period is shown. Choose a shorter period.
                      </div>`
                    : nothing
                }
                ${
                  p.showTreatments && this.data.treatmentsError
                    ? html`<div class="banner" role="status">
                        <span class="icon" aria-hidden="true">i</span>
                        <span>Treatments are not shown: ${this.data.treatmentsError}.</span>
                      </div>`
                    : nothing
                }
                <glucose-chart
                  .readings=${this.data.readings}
                  .treatments=${p.showTreatments ? this.data.treatments : []}
                  .unit=${p.unit}
                  .thresholds=${p.thresholds}
                  .fromMs=${from.getTime()}
                  .toMs=${to.getTime()}
                  label="Glucose history"
                ></glucose-chart>
              </section>
              <section class="card" aria-labelledby="stats-h" aria-busy=${this.loading}>
                <h2 id="stats-h" class="heading">Time in range and statistics</h2>
                <glucose-stats
                  .readings=${this.data.readings}
                  .unit=${p.unit}
                  .thresholds=${p.thresholds}
                  .fromMs=${from.getTime()}
                  .toMs=${to.getTime()}
                ></glucose-stats>
              </section>`
          : nothing
      }
    `;
  }
}
customElements.define('history-view', HistoryView);
