import { LitElement, css, html, nothing, svg } from 'lit';
import { formatGlucose, type GlucoseReading, type GlucoseUnit } from '@nsc/contracts/client';
import { RANGE_LABEL, type RangeClass } from '../lib/glucose.ts';
import { computeStats, MIN_COVERAGE, RANGE_ORDER, roundedPercentages } from '../lib/stats.ts';
import { DEFAULT_THRESHOLDS, type Thresholds } from '../state/preferences.ts';
import { shared } from '../styles/shared.ts';
import { locales, numberFormat } from '../lib/locale.ts';
import { t } from '../i18n/index.ts';

const R = 40;
const STROKE = 14;
const CIRCUMFERENCE = 2 * Math.PI * R;
/** Gap between segments, in the same units as the circumference. */
const GAP = 2;
const PCT = numberFormat({ maximumFractionDigits: 0 });

/**
 * Time in range for the selected dashboard period as a donut, with the same formulas as the
 * history statistics (share of readings per range). The list next to it carries the numbers
 * as text, so the chart is never the only source.
 */
export class TirDonut extends LitElement {
  static override properties = {
    readings: { attribute: false },
    unit: {},
    thresholds: { attribute: false },
    fromMs: { type: Number },
    toMs: { type: Number },
    periodHours: { type: Number },
  };
  declare readings: GlucoseReading[];
  declare unit: GlucoseUnit;
  declare thresholds: Thresholds;
  declare fromMs: number;
  declare toMs: number;
  declare periodHours: number;

  static override styles = [
    shared,
    css`
      :host {
        display: block;
      }
      .body {
        display: flex;
        align-items: center;
        gap: 20px;
        margin-top: 10px;
      }
      .donut {
        position: relative;
        flex: none;
        width: 132px;
        height: 132px;
      }
      svg {
        display: block;
        width: 100%;
        height: 100%;
        transform: rotate(-90deg);
      }
      .track {
        fill: none;
        stroke: var(--hover-color);
        stroke-width: ${STROKE};
      }
      .seg {
        fill: none;
        stroke-width: ${STROKE};
      }
      @media (prefers-reduced-motion: no-preference) {
        .seg {
          transition:
            stroke-dasharray 0.5s ease,
            stroke-dashoffset 0.5s ease;
        }
      }
      .urgent-low {
        stroke: var(--range-urgent-low);
        --c: var(--range-urgent-low);
      }
      .low {
        stroke: var(--range-low);
        --c: var(--range-low);
      }
      .in-range {
        stroke: var(--range-in);
        --c: var(--range-in);
      }
      .high {
        stroke: var(--range-high);
        --c: var(--range-high);
      }
      .urgent-high {
        stroke: var(--range-urgent-high);
        --c: var(--range-urgent-high);
      }
      .center {
        position: absolute;
        inset: 0;
        display: grid;
        place-content: center;
        text-align: center;
        line-height: 1.1;
      }
      .center strong {
        font-size: 1.6rem;
        font-variant-numeric: tabular-nums;
      }
      ul {
        list-style: none;
        margin: 0;
        padding: 0;
        display: grid;
        gap: 4px;
        flex: 1;
        min-width: 0;
      }
      li {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 0.9rem;
      }
      li .name {
        flex: 1;
        min-width: 0;
      }
      li .value {
        font-weight: 700;
        font-variant-numeric: tabular-nums;
      }
      .dot {
        width: 10px;
        height: 10px;
        border-radius: 50%;
        background: var(--c);
        flex: none;
      }
      .note {
        margin: 12px 0 0;
      }
      .head {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        justify-content: space-between;
        gap: 4px 12px;
      }
      .average {
        margin: 0;
        font-size: 0.9rem;
      }
      .average strong {
        font-variant-numeric: tabular-nums;
      }
      @media (max-width: 360px) {
        .body {
          flex-direction: column;
          align-items: stretch;
        }
        .donut {
          align-self: center;
        }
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
    this.periodHours = 6;
  }

  private rangeHint(c: RangeClass): string {
    const t = this.thresholds;
    const g = (v: number) => formatGlucose(v, this.unit);
    switch (c) {
      case 'urgent-low':
        return `< ${g(t.urgentLow)}`;
      case 'low':
        return `${g(t.urgentLow)}–${g(t.low)}`;
      case 'in-range':
        return `${g(t.low)}–${g(t.high)}`;
      case 'high':
        return `${g(t.high)}–${g(t.urgentHigh)}`;
      case 'urgent-high':
        return `> ${g(t.urgentHigh)}`;
    }
  }

  override render() {
    const heading = html`<h2 class="heading">${t('tir.heading', { hours: this.periodHours })}</h2>`;
    const stats = computeStats(this.readings, this.thresholds, this.fromMs, this.toMs);
    if (!stats) {
      return html`${heading}
        <p class="dim note">${t('tir.notEnough')}</p>`;
    }
    const pct = roundedPercentages(stats.ranges);
    const present = RANGE_ORDER.filter((c) => stats.ranges[c] > 0);
    const gap = present.length > 1 ? GAP : 0;
    let offset = 0;
    // All five segments always exist (empty ones have zero length), so a change of period
    // animates each range from its old size to its new one.
    const segments = RANGE_ORDER.map((c) => {
      const len = stats.ranges[c] * CIRCUMFERENCE;
      const seg = svg`<circle class="seg ${c}" cx="50" cy="50" r=${R}
        stroke-dasharray="${Math.max(0, len - gap)} ${CIRCUMFERENCE}"
        stroke-dashoffset=${-offset}></circle>`;
      offset += len;
      return seg;
    });
    const percent = (v: number) => t('common.percent', { value: v });
    const label = t('tir.label', {
      hours: this.periodHours,
      ranges: new Intl.ListFormat(locales(), { type: 'unit', style: 'short' }).format(
        RANGE_ORDER.map((c) =>
          t('tir.rangeItem', { range: RANGE_LABEL[c].text, percent: percent(pct[c]) }),
        ),
      ),
    });
    const average = formatGlucose(stats.meanMgDl, this.unit);

    return html`
      <div class="head">
        ${heading}
        <p class="average" data-testid="tir-average">
          <span class="dim">${t('tir.average')}</span> <strong>${average}</strong>
          <span class="caption dim">${this.unit}</span>
        </p>
      </div>
      <div class="body">
        <div class="donut" role="img" aria-label=${label}>
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <circle class="track" cx="50" cy="50" r=${R}></circle>
            ${segments}
          </svg>
          <div class="center" aria-hidden="true">
            <strong>${percent(pct['in-range'])}</strong>
            <span class="caption dim">${t('tir.inRange')}</span>
          </div>
        </div>
        <ul aria-hidden="true">
          ${RANGE_ORDER.map(
            (c) =>
              html`<li class=${c}>
                <span class="dot"></span>
                <span class="name"
                  >${RANGE_LABEL[c].text}
                  <span class="caption dim">${this.rangeHint(c)}</span></span
                >
                <span class="value">${percent(pct[c])}</span>
              </li>`,
          )}
        </ul>
      </div>
      ${
        stats.sufficient
          ? nothing
          : html`<p class="caption dim note" role="status">
              ${t('tir.lowCoverage', {
                coverage: PCT.format(stats.coverage * 100),
                minimum: MIN_COVERAGE * 100,
              })}
            </p>`
      }
    `;
  }
}
customElements.define('tir-donut', TirDonut);
