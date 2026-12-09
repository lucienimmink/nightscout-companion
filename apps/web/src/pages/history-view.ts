import { LitElement, css, html, nothing } from 'lit';
import { formatGlucose, type HistoryResponse } from '@nsc/contracts/client';
import { api, ApiError } from '../services/api.ts';
import { PreferencesController } from '../state/controllers.ts';
import { shared } from '../styles/shared.ts';
import '../components/glucose-chart.ts';

const SPANS = [1, 3, 7] as const;
type Span = (typeof SPANS)[number];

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
        gap: 16px;
      }
      .controls {
        display: flex;
        flex-wrap: wrap;
        gap: 12px;
        align-items: end;
      }
      .controls .field {
        min-width: 160px;
      }
      .stats {
        display: flex;
        flex-wrap: wrap;
        gap: 6px 24px;
        margin: 0 0 10px;
      }
      .stats div {
        display: grid;
      }
      .stats dt {
        font-size: 0.8rem;
        color: var(--dim-fg-color);
      }
      .stats dd {
        margin: 0;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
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
    const values = this.data?.readings.map((r) => r.valueMgDl) ?? [];

    return html`
      <h1 class="title-2">History</h1>
      <div class="controls card">
        <div class="field">
          <label for="day">Day</label>
          <input
            id="day"
            type="date"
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
        </div>
        <div class="field">
          <label for="span">Period</label>
          <select
            id="span"
            @change=${(e: Event) => {
              this.span = Number((e.target as HTMLSelectElement).value) as Span;
              void this.load();
            }}
          >
            ${SPANS.map((s) => html`<option value=${s} ?selected=${s === this.span}>${s === 1 ? '1 day' : `${s} days`}</option>`)}
          </select>
        </div>
        <div class="linked" role="group" aria-label="Move period">
          <button @click=${() => this.shift(-this.span)} aria-label="Earlier">‹ Earlier</button>
          <button
            @click=${() => this.shift(this.span)}
            ?disabled=${this.day >= today}
            aria-label="Later"
          >
            Later ›
          </button>
        </div>
        ${this.loading ? html`<span class="spinner" role="status" aria-label="Loading"></span>` : nothing}
      </div>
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
                      <span class="icon" aria-hidden="true">!</span>Too many readings: only part of
                      this period is shown. Choose a shorter period.
                    </div>`
                  : nothing
              }
              ${
                values.length
                  ? html`<dl class="stats">
                      <div>
                        <dt>Readings</dt>
                        <dd>${values.length}</dd>
                      </div>
                      <div>
                        <dt>Lowest</dt>
                        <dd>${formatGlucose(Math.min(...values), p.unit)} ${p.unit}</dd>
                      </div>
                      <div>
                        <dt>Highest</dt>
                        <dd>${formatGlucose(Math.max(...values), p.unit)} ${p.unit}</dd>
                      </div>
                    </dl>`
                  : nothing
              }
              <glucose-chart
                .readings=${this.data.readings}
                .unit=${p.unit}
                .thresholds=${p.thresholds}
                .fromMs=${from.getTime()}
                .toMs=${to.getTime()}
                label="Glucose history"
              ></glucose-chart>
            </section>`
          : nothing
      }
    `;
  }
}
customElements.define('history-view', HistoryView);
