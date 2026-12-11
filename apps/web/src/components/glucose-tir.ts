import { LitElement, css, html, nothing } from 'lit';
import { ref } from 'lit/directives/ref.js';
import { formatGlucose, type GlucoseReading, type GlucoseUnit } from '@nsc/contracts/client';
import { RANGE_LABEL, type RangeClass } from '../lib/glucose.ts';
import {
  computeStats,
  MIN_COVERAGE,
  RANGE_ORDER,
  roundedPercentages,
  type GlucoseStats,
} from '../lib/stats.ts';
import { DEFAULT_THRESHOLDS, type Thresholds } from '../state/preferences.ts';
import { shared } from '../styles/shared.ts';
import { numberFormat } from '../lib/locale.ts';
import { t } from '../i18n/index.ts';

const PCT = numberFormat({ maximumFractionDigits: 0 });

/**
 * Time in range for a period: a stacked bar and the share of each range. Warns when too few of
 * the expected readings are there for the numbers to be representative.
 */
export class GlucoseTir extends LitElement {
  static override properties = {
    readings: { attribute: false },
    unit: {},
    thresholds: { attribute: false },
    fromMs: { type: Number },
    toMs: { type: Number },
  };
  declare readings: GlucoseReading[];
  declare unit: GlucoseUnit;
  declare thresholds: Thresholds;
  declare fromMs: number;
  declare toMs: number;

  static override styles = [
    shared,
    css`
      :host {
        display: block;
      }
      .bar {
        display: flex;
        height: 14px;
        border-radius: 7px;
        overflow: hidden;
        margin: 10px 0 14px;
        background: var(--hover-color);
      }
      .bar span {
        height: 100%;
        background: var(--c);
      }
      @media (prefers-reduced-motion: no-preference) {
        .bar span {
          transition: width 0.5s ease;
        }
      }
      .r-urgent-low {
        --c: var(--range-urgent-low);
      }
      .r-low {
        --c: var(--range-low);
      }
      .r-in-range {
        --c: var(--range-in);
      }
      .r-high {
        --c: var(--range-high);
      }
      .r-urgent-high {
        --c: var(--range-urgent-high);
      }
      .swatch {
        display: inline-block;
        width: 10px;
        height: 10px;
        border-radius: 50%;
        background: var(--c);
        margin-inline-end: 8px;
        flex: none;
      }
      /* Plain rows inside the card, not a card of its own. */
      .boxed-list {
        background: none;
        box-shadow: none;
        border-radius: 0;
      }
      .boxed-list > li {
        padding-inline: 0;
        border-radius: 0;
      }
      .boxed-list .value {
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }
    `,
  ];

  constructor() {
    super();
    this.readings = [];
    this.unit = 'mmol/L';
    this.thresholds = DEFAULT_THRESHOLDS;
    this.fromMs = 0;
    this.toMs = 0;
  }

  private g(mg: number): string {
    return formatGlucose(mg, this.unit);
  }

  private rangeBounds(c: RangeClass): string {
    const th = this.thresholds;
    switch (c) {
      case 'urgent-low':
        return t('stats.below', { value: this.g(th.urgentLow) });
      case 'low':
        return `${this.g(th.urgentLow)}–${this.g(th.low)}`;
      case 'in-range':
        return `${this.g(th.low)}–${this.g(th.high)}`;
      case 'high':
        return `${this.g(th.high)}–${this.g(th.urgentHigh)}`;
      case 'urgent-high':
        return t('stats.above', { value: this.g(th.urgentHigh) });
    }
  }

  private renderBar(stats: GlucoseStats) {
    return html`<div class="bar" aria-hidden="true">
      ${RANGE_ORDER.map(
        (c) =>
          html`<span
            class="r-${c}"
            ${ref((el) => {
              // CSSOM writes are allowed by the strict CSP; style attributes are not.
              if (el instanceof HTMLElement) el.style.width = `${stats.ranges[c] * 100}%`;
            })}
          ></span>`,
      )}
    </div>`;
  }

  override render() {
    const stats = computeStats(this.readings, this.thresholds, this.fromMs, this.toMs);
    if (!stats) {
      return html`<p class="dim">${t('stats.notEnough')}</p>`;
    }
    const pct = roundedPercentages(stats.ranges);
    return html`
      ${
        stats.sufficient
          ? nothing
          : html`<div class="banner warning" role="status">
              <span class="icon" aria-hidden="true">!</span>
              <span
                >${t('stats.lowCoverage', {
                  coverage: PCT.format(stats.coverage * 100),
                  minimum: MIN_COVERAGE * 100,
                })}</span
              >
            </div>`
      }
      ${this.renderBar(stats)}
      <ul class="boxed-list" aria-label=${t('stats.timeInRange')}>
        ${RANGE_ORDER.map(
          (c) =>
            html`<li class="r-${c}">
              <span class="swatch" aria-hidden="true"></span>
              <span class="row-title"
                >${RANGE_LABEL[c].text}
                <span class="subtitle">${this.rangeBounds(c)} ${this.unit}</span></span
              >
              <span class="value">${t('common.percent', { value: PCT.format(pct[c]) })}</span>
            </li>`,
        )}
      </ul>
    `;
  }
}
customElements.define('glucose-tir', GlucoseTir);
