import { LitElement, css, html, nothing } from 'lit';
import { ref } from 'lit/directives/ref.js';
import {
  formatGlucose,
  type GlucoseReading,
  type GlucoseUnit,
  type Treatment,
} from '@nsc/contracts/client';
import { RANGE_LABEL, type RangeClass } from '../lib/glucose.ts';
import {
  computeStats,
  GMI_MIN_DAYS,
  MIN_COVERAGE,
  RANGE_ORDER,
  roundedPercentages,
  treatmentTotals,
  type GlucoseStats,
} from '../lib/stats.ts';
import { DEFAULT_THRESHOLDS, type Thresholds } from '../state/preferences.ts';
import { shared } from '../styles/shared.ts';
import { numberFormat } from '../lib/locale.ts';
import { t, tr, serverText } from '../i18n/index.ts';

const PCT = numberFormat({ maximumFractionDigits: 0 });
const GRAMS = numberFormat({ maximumFractionDigits: 0 });
const UNITS = numberFormat({
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const GMI_PCT = numberFormat({
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/**
 * Time in range and simple statistics for a period, with the formulas spelled out. Purely
 * descriptive, no advice. GMI (an estimate of HbA1c from the average) only for periods of at
 * least 14 days, as the consensus requires.
 */
export class GlucoseStatsCard extends LitElement {
  static override properties = {
    readings: { attribute: false },
    unit: {},
    thresholds: { attribute: false },
    fromMs: { type: Number },
    toMs: { type: Number },
    showGmi: { type: Boolean },
    treatments: { attribute: false },
    treatmentsError: {},
    basalUnits: { attribute: false },
    basalError: {},
  };
  declare readings: GlucoseReading[];
  declare unit: GlucoseUnit;
  declare thresholds: Thresholds;
  declare fromMs: number;
  declare toMs: number;
  /** Set by the page when the selected period is at least GMI_MIN_DAYS long. */
  declare showGmi: boolean;
  /** Treatments of the period; null hides carbs and insulin (the "Show treatments" setting). */
  declare treatments: Treatment[] | null;
  /** Why treatments could not be loaded, or null. */
  declare treatmentsError: string | null;
  /** Basal insulin of the period up to now (server-side, from the profile); null: none. */
  declare basalUnits: number | null;
  /** Why the basal could not be worked out, or null. */
  declare basalError: string | null;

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
      .bar span {
        background: var(--c);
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
      .boxed-list .value {
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }
      .metrics {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
        gap: 10px 20px;
        margin: 16px 0 0;
      }
      .metrics div {
        display: grid;
      }
      .metrics dt {
        font-size: 0.8rem;
        color: var(--dim-fg-color);
      }
      .metrics dd {
        margin: 0;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
      }
      details {
        margin-top: 14px;
      }
      summary {
        cursor: pointer;
        font-weight: 700;
      }
      details ul {
        padding-inline-start: 1.2em;
      }
      details li {
        margin: 4px 0;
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
    this.showGmi = false;
    this.treatments = null;
    this.treatmentsError = null;
    this.basalUnits = null;
    this.basalError = null;
  }

  /** Whether there is a pump basal to show (a value, or a reason it is missing). */
  private get hasBasal(): boolean {
    return this.basalUnits !== null || this.basalError !== null;
  }

  /**
   * Carbs and insulin per day. With a pump basal the insulin is split into bolus, basal and
   * total; without one (injections) it is one figure, as recorded.
   */
  private renderTreatmentMetrics() {
    if (this.treatments === null) return nothing;
    const na = (why: string) =>
      html`<span class="dim" title=${serverText(why)}>${t('stats.notAvailable')}</span>`;
    const tot = this.treatmentsError
      ? null
      : treatmentTotals(this.treatments, this.fromMs, this.toMs);
    const units = (v: number) => t('stats.units', { value: UNITS.format(v) });
    const days = Math.max(0, this.toMs - this.fromMs) / 86_400_000;
    const basalPerDay = this.basalUnits !== null && days > 0 ? this.basalUnits / days : null;
    const metric = (label: string, value: unknown) =>
      html`<div>
        <dt>${label}</dt>
        <dd>${value}</dd>
      </div>`;
    return html`
      ${metric(
        t('stats.carbsPerDay'),
        tot
          ? t('stats.grams', { value: GRAMS.format(tot.carbsPerDay) })
          : na(this.treatmentsError!),
      )}
      ${metric(
        this.hasBasal ? t('stats.bolusPerDay') : t('stats.insulinPerDay'),
        tot ? units(tot.insulinPerDay) : na(this.treatmentsError!),
      )}
      ${
        this.hasBasal
          ? metric(
              t('stats.basalPerDay'),
              basalPerDay !== null ? units(basalPerDay) : na(this.basalError ?? t('stats.noBasal')),
            )
          : nothing
      }
      ${
        basalPerDay !== null
          ? metric(
              t('stats.totalPerDay'),
              tot ? units(tot.insulinPerDay + basalPerDay) : na(this.treatmentsError!),
            )
          : nothing
      }
    `;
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
    const u = this.unit;
    const percent = (v: number) => t('common.percent', { value: PCT.format(v) });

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
                <span class="subtitle">${this.rangeBounds(c)} ${u}</span></span
              >
              <span class="value">${percent(pct[c])}</span>
            </li>`,
        )}
      </ul>
      <dl class="metrics">
        <div>
          <dt>${t('stats.average')}</dt>
          <dd>${this.g(stats.meanMgDl)} ${u}</dd>
        </div>
        <div>
          <dt>${t('stats.sd')}</dt>
          <dd>${this.g(stats.sdMgDl)} ${u}</dd>
        </div>
        <div>
          <dt>${t('stats.cv')}</dt>
          <dd>${percent(stats.cvPercent)}</dd>
        </div>
        ${
          this.showGmi
            ? html`<div>
                <dt>${t('stats.gmi')}</dt>
                <dd>
                  ${
                    stats.sufficient
                      ? t('stats.gmiValue', {
                          percent: GMI_PCT.format(stats.gmiPercent),
                          mmol: PCT.format(stats.gmiMmolMol),
                        })
                      : html`<span class="dim">${t('stats.notEnoughData')}</span>`
                  }
                </dd>
              </div>`
            : nothing
        }
        ${this.renderTreatmentMetrics()}
        <div>
          <dt>${t('stats.lowestHighest')}</dt>
          <dd>${this.g(stats.minMgDl)} – ${this.g(stats.maxMgDl)} ${u}</dd>
        </div>
        <div>
          <dt>${t('stats.readings')}</dt>
          <dd>${stats.count}</dd>
        </div>
        <div>
          <dt>${t('stats.coverage')}</dt>
          <dd>${percent(stats.coverage * 100)}</dd>
        </div>
      </dl>
      <details>
        <summary>${t('stats.how')}</summary>
        <ul class="caption">
          <li>${t('stats.howPeriod')}</li>
          <li>${tr('stats.howTir')}</li>
          <li>${tr('stats.howAverage')}</li>
          <li>${tr('stats.howSd')}</li>
          <li>${tr('stats.howCv')}</li>
          <li>
            ${tr('stats.howCoverage', {
              interval: stats.intervalMinutes,
              minimum: MIN_COVERAGE * 100,
            })}
          </li>
          <li>${tr('stats.howGmi', { days: GMI_MIN_DAYS, minimum: MIN_COVERAGE * 100 })}</li>
          ${
            this.treatments !== null
              ? html`<li>
                  ${this.hasBasal ? tr('stats.howCarbsBolus') : tr('stats.howCarbsInsulin')}
                </li>`
              : nothing
          }
          ${
            this.treatments !== null && this.hasBasal
              ? html`<li>${tr('stats.howBasal')}</li>`
              : nothing
          }
          <li>${t('stats.howAdvice')}</li>
        </ul>
      </details>
    `;
  }
}
customElements.define('glucose-stats', GlucoseStatsCard);
