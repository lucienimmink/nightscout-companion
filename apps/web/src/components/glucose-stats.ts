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
import { LOCALES } from '../lib/locale.ts';

const PCT = new Intl.NumberFormat(LOCALES, { maximumFractionDigits: 0 });
const GRAMS = new Intl.NumberFormat(LOCALES, { maximumFractionDigits: 0 });
const UNITS = new Intl.NumberFormat(LOCALES, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const GMI_PCT = new Intl.NumberFormat(LOCALES, {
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
        margin-right: 8px;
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
        padding-left: 1.2em;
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
    const na = (why: string) => html`<span class="dim" title=${why}>Not available</span>`;
    const t = this.treatmentsError
      ? null
      : treatmentTotals(this.treatments, this.fromMs, this.toMs);
    const days = Math.max(0, this.toMs - this.fromMs) / 86_400_000;
    const basalPerDay = this.basalUnits !== null && days > 0 ? this.basalUnits / days : null;
    const metric = (label: string, value: unknown) =>
      html`<div>
        <dt>${label}</dt>
        <dd>${value}</dd>
      </div>`;
    return html`
      ${metric('Carbs per day', t ? `${GRAMS.format(t.carbsPerDay)} g` : na(this.treatmentsError!))}
      ${metric(
        this.hasBasal ? 'Bolus per day' : 'Insulin per day',
        t ? `${UNITS.format(t.insulinPerDay)} U` : na(this.treatmentsError!),
      )}
      ${
        this.hasBasal
          ? metric(
              'Basal per day',
              basalPerDay !== null
                ? `${UNITS.format(basalPerDay)} U`
                : na(this.basalError ?? 'No basal in this period.'),
            )
          : nothing
      }
      ${
        basalPerDay !== null
          ? metric(
              'Total insulin per day',
              t ? `${UNITS.format(t.insulinPerDay + basalPerDay)} U` : na(this.treatmentsError!),
            )
          : nothing
      }
    `;
  }

  private g(mg: number): string {
    return formatGlucose(mg, this.unit);
  }

  private rangeBounds(c: RangeClass): string {
    const t = this.thresholds;
    switch (c) {
      case 'urgent-low':
        return `below ${this.g(t.urgentLow)}`;
      case 'low':
        return `${this.g(t.urgentLow)}–${this.g(t.low)}`;
      case 'in-range':
        return `${this.g(t.low)}–${this.g(t.high)}`;
      case 'high':
        return `${this.g(t.high)}–${this.g(t.urgentHigh)}`;
      case 'urgent-high':
        return `above ${this.g(t.urgentHigh)}`;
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
      return html`<p class="dim">Not enough readings in this period for statistics.</p>`;
    }
    const pct = roundedPercentages(stats.ranges);
    const u = this.unit;

    return html`
      ${
        stats.sufficient
          ? nothing
          : html`<div class="banner warning" role="status">
              <span class="icon" aria-hidden="true">!</span>
              <span
                >Only ${PCT.format(stats.coverage * 100)}% of the expected readings are available
                (less than ${MIN_COVERAGE * 100}%). These numbers may not be representative.</span
              >
            </div>`
      }
      ${this.renderBar(stats)}
      <ul class="boxed-list" aria-label="Time in range">
        ${RANGE_ORDER.map(
          (c) =>
            html`<li class="r-${c}">
              <span class="swatch" aria-hidden="true"></span>
              <span class="row-title"
                >${RANGE_LABEL[c].text}
                <span class="subtitle">${this.rangeBounds(c)} ${u}</span></span
              >
              <span class="value">${pct[c]}%</span>
            </li>`,
        )}
      </ul>
      <dl class="metrics">
        <div>
          <dt>Average</dt>
          <dd>${this.g(stats.meanMgDl)} ${u}</dd>
        </div>
        <div>
          <dt>Standard deviation</dt>
          <dd>${this.g(stats.sdMgDl)} ${u}</dd>
        </div>
        <div>
          <dt>Coefficient of variation</dt>
          <dd>${PCT.format(stats.cvPercent)}%</dd>
        </div>
        ${
          this.showGmi
            ? html`<div>
                <dt>GMI (estimated HbA1c)</dt>
                <dd>
                  ${
                    stats.sufficient
                      ? html`${GMI_PCT.format(stats.gmiPercent)}% · ${PCT.format(stats.gmiMmolMol)}
                        mmol/mol`
                      : html`<span class="dim">Not enough data</span>`
                  }
                </dd>
              </div>`
            : nothing
        }
        ${this.renderTreatmentMetrics()}
        <div>
          <dt>Lowest – highest</dt>
          <dd>${this.g(stats.minMgDl)} – ${this.g(stats.maxMgDl)} ${u}</dd>
        </div>
        <div>
          <dt>Readings</dt>
          <dd>${stats.count}</dd>
        </div>
        <div>
          <dt>Data coverage</dt>
          <dd>${PCT.format(stats.coverage * 100)}%</dd>
        </div>
      </dl>
      <details>
        <summary>How is this calculated?</summary>
        <ul class="caption">
          <li>
            Only readings in the selected period are used. Values are rounded only for display.
          </li>
          <li>
            <strong>Time in range</strong>: the number of readings in each range divided by all
            readings. Ranges use your thresholds from Settings; a value exactly on a threshold
            counts as the less extreme range. Percentages are rounded so they add up to 100.
          </li>
          <li><strong>Average</strong>: the sum of all readings divided by their number.</li>
          <li>
            <strong>Standard deviation</strong>: the square root of Σ(reading − average)² ÷
            (readings − 1).
          </li>
          <li><strong>Coefficient of variation</strong>: standard deviation ÷ average × 100%.</li>
          <li>
            <strong>Data coverage</strong>: readings received ÷ readings expected. The expected
            number is the period length divided by the typical interval between readings (here
            ${stats.intervalMinutes} min, the median gap). Below ${MIN_COVERAGE * 100}% the numbers
            may not represent the whole period.
          </li>
          <li>
            <strong>GMI</strong> (Glucose Management Indicator) estimates the HbA1c a lab would
            measure from the average: 3.31 + 0.02392 × average in mg/dL gives %, and (GMI % − 2.152)
            × 10.929 gives mmol/mol. It is shown only for periods of ${GMI_MIN_DAYS} days or more
            with at least ${MIN_COVERAGE * 100}% data coverage. A lab HbA1c can differ from it, for
            example with anaemia or a recent change in glucose levels.
          </li>
          ${
            this.treatments !== null
              ? html`<li>
                  <strong>Carbs and ${this.hasBasal ? 'bolus' : 'insulin'} per day</strong>: all
                  carbs and all insulin recorded as treatments in Nightscout in the period (boluses,
                  including automatic ones, and logged injections), divided by the length of the
                  period in days (a period that ends now counts the part that has passed). A day
                  without entries counts as zero.
                </li>`
              : nothing
          }
          ${
            this.treatments !== null && this.hasBasal
              ? html`<li>
                  <strong>Basal per day</strong>: the basal your pump delivered, worked out like
                  Nightscout does from the basal schedule in the Nightscout profile (in the
                  profile's time zone, including profile switches) and the temp basals your pump or
                  loop uploaded. A temp basal replaces the scheduled rate while it runs. A pump
                  suspension counts only when it was uploaded as a temp basal of zero, and times
                  without data in Nightscout count at the scheduled rate. So it is an estimate; your
                  pump's own history is exact. <strong>Total insulin per day</strong> is bolus plus
                  basal.
                </li>`
              : nothing
          }
          <li>These numbers describe the data; they are not medical advice.</li>
        </ul>
      </details>
    `;
  }
}
customElements.define('glucose-stats', GlucoseStatsCard);
