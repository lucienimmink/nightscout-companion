import { LitElement, css, html, nothing } from 'lit';
import {
  formatDelta,
  formatGlucose,
  type GlucoseSnapshot,
  type GlucoseUnit,
} from '@nsc/contracts/client';
import { classify, formatAge, formatDateTime, isStale, RANGE_LABEL } from '../lib/glucose.ts';
import { canPopOut, openPopOut } from '../lib/pop-out.ts';
import type { Thresholds } from '../state/preferences.ts';
import { shared } from '../styles/shared.ts';
import './glucose-trend.ts';

/**
 * The current value. When data is stale or missing it says so prominently and never shows
 * a reassuring "in range" status.
 */
export class GlucoseReadingCard extends LitElement {
  static override properties = {
    snapshot: { attribute: false },
    unit: {},
    thresholds: { attribute: false },
    now: { type: Number },
  };
  declare snapshot: GlucoseSnapshot | null;
  declare unit: GlucoseUnit;
  declare thresholds: Thresholds;
  declare now: number;

  static override styles = [
    shared,
    css`
      :host {
        display: block;
      }
      .card {
        display: grid;
        gap: 6px;
      }
      .head {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
      }
      .head button {
        min-height: 0;
        padding: 2px 10px;
        font-size: 0.85rem;
      }
      .value-row {
        display: flex;
        align-items: baseline;
        gap: 12px;
        flex-wrap: wrap;
      }
      .value {
        font-size: clamp(3.2rem, 12vw, 5.5rem);
        font-weight: 800;
        line-height: 1;
        color: var(--range-color, var(--view-fg-color));
        font-variant-numeric: tabular-nums;
      }
      .stale .value {
        color: var(--dim-fg-color);
        text-decoration: line-through;
        text-decoration-thickness: 3px;
      }
      .unit {
        font-size: 1.1rem;
        color: var(--dim-fg-color);
        font-weight: 600;
      }
      glucose-trend {
        font-size: clamp(2.4rem, 9vw, 4rem);
        color: var(--range-color, var(--view-fg-color));
      }
      .meta {
        display: flex;
        flex-wrap: wrap;
        gap: 6px 18px;
        align-items: center;
      }
      .badge {
        display: inline-flex;
        gap: 6px;
        align-items: center;
        font-weight: 700;
        padding: 2px 10px;
        border-radius: var(--radius-pill);
        background: color-mix(in srgb, var(--range-color, var(--border-color)) 16%, transparent);
        color: var(--view-fg-color);
      }
      .badge .sym {
        color: var(--range-color);
      }
      .urgent-low {
        --range-color: var(--range-urgent-low);
      }
      .low {
        --range-color: var(--range-low);
      }
      .in-range {
        --range-color: var(--range-in);
      }
      .high {
        --range-color: var(--range-high);
      }
      .urgent-high {
        --range-color: var(--range-urgent-high);
      }
      .stale {
        --range-color: var(--dim-fg-color);
      }
    `,
  ];

  constructor() {
    super();
    this.snapshot = null;
    this.unit = 'mmol/L';
    this.now = Date.now();
  }

  override render() {
    const s = this.snapshot;
    const current = s?.current ?? null;
    if (!s || !current) {
      return html`<section class="card stale" aria-labelledby="h">
        <h2 id="h" class="heading">Current glucose</h2>
        <p class="value" aria-hidden="true">—</p>
        <div class="banner warning" role="status">
          <span class="icon" aria-hidden="true">!</span>
          <span>No glucose readings available. Check the connection to Nightscout.</span>
        </div>
      </section>`;
    }

    const stale = s.stale || isStale(s.latestReadingAt, s.staleAfterSeconds, this.now);
    const range = classify(current.valueMgDl, this.thresholds);
    const label = RANGE_LABEL[range];
    const value = formatGlucose(current.valueMgDl, this.unit);
    const showDelta = !stale && current.deltaMgDl !== undefined;
    const age = formatAge(current.timestamp, this.now);

    return html`<section
      class="card ${stale ? 'stale' : range}"
      aria-labelledby="h"
      aria-describedby="summary"
    >
      <div class="head">
        <h2 id="h" class="heading">Current glucose</h2>
        ${
          canPopOut()
            ? html`<button
                class="flat"
                @click=${() => void openPopOut()}
                title="Open the current value in a small window that stays on top"
              >
                Pop out
              </button>`
            : nothing
        }
      </div>
      <p id="summary" class="visually-hidden" aria-live="polite">
        ${
          stale
            ? `No recent data. Last reading ${value} ${this.unit}, ${age}.`
            : `${value} ${this.unit}, ${label.text}, measured ${age}.`
        }
      </p>
      <div class="value-row" aria-hidden="true">
        <span class="value" data-testid="current-value">${value}</span>
        <span class="unit">${this.unit}</span>
        ${stale ? nothing : html`<glucose-trend .direction=${current.direction}></glucose-trend>`}
      </div>
      <div class="meta">
        ${
          stale
            ? html`<span class="badge" data-testid="status-badge"
                ><span aria-hidden="true">⚠</span> No recent data</span
              >`
            : html`<span class="badge" data-testid="status-badge"
                ><span class="sym" aria-hidden="true">${label.symbol}</span> ${label.text}</span
              >`
        }
        ${
          showDelta
            ? html`<span class="numeric" title="Change over the last 5 minutes"
                >Δ ${formatDelta(current.deltaMgDl!, this.unit)} ${this.unit} / 5 min</span
              >`
            : nothing
        }
        <span class="dim">
          <time datetime=${current.timestamp} title=${formatDateTime(current.timestamp)}
            >${age}</time
          >
        </span>
      </div>
      ${
        stale
          ? html`<div class="banner warning" role="alert">
              <span class="icon" aria-hidden="true">⚠</span>
              <span
                >The latest reading is from ${formatDateTime(current.timestamp)} (${age}). This
                value may no longer be accurate.</span
              >
            </div>`
          : nothing
      }
    </section>`;
  }
}
customElements.define('glucose-reading', GlucoseReadingCard);
