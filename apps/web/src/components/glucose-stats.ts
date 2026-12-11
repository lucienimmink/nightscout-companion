import { LitElement, css, html, nothing } from 'lit';
import {
  formatGlucose,
  type GlucoseReading,
  type GlucoseUnit,
  type Treatment,
} from '@nsc/contracts/client';
import { computeStats, GMI_MIN_DAYS, MIN_COVERAGE, treatmentTotals } from '../lib/stats.ts';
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
 * Simple statistics for a period, as an AdwPreferencesGroup: one row per figure with its value
 * as suffix, and an expander row that spells out the formulas. Purely descriptive, no advice. GMI (an estimate of HbA1c from the average) only for periods of at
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
      .boxed-list > li > .value {
        flex: none;
        color: var(--dim-fg-color);
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        text-align: end;
      }
      .expander-row ul {
        margin: 0;
        padding: 4px 14px 14px;
        padding-inline-start: calc(14px + 1.2em);
      }
      .expander-row li {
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
    const metric = (label: string, value: unknown) => this.row(label, value);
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

  /** An AdwActionRow with the figure as its suffix. */
  private row(label: string, value: unknown) {
    return html`<li>
      <span class="row-title">${label}</span>
      <span class="value">${value}</span>
    </li>`;
  }

  override render() {
    const stats = computeStats(this.readings, this.thresholds, this.fromMs, this.toMs);
    if (!stats) {
      return html`<p class="dim">${t('stats.notEnough')}</p>`;
    }
    const u = this.unit;
    const percent = (v: number) => t('common.percent', { value: PCT.format(v) });

    return html`
      <ul class="boxed-list" aria-label=${t('history.stats')}>
        ${this.row(t('stats.average'), `${this.g(stats.meanMgDl)} ${u}`)}
        ${this.row(t('stats.sd'), `${this.g(stats.sdMgDl)} ${u}`)}
        ${this.row(t('stats.cv'), percent(stats.cvPercent))}
        ${
          this.showGmi
            ? this.row(
                t('stats.gmi'),
                stats.sufficient
                  ? t('stats.gmiValue', {
                      percent: GMI_PCT.format(stats.gmiPercent),
                      mmol: PCT.format(stats.gmiMmolMol),
                    })
                  : t('stats.notEnoughData'),
              )
            : nothing
        }
        ${this.renderTreatmentMetrics()}
        ${this.row(t('stats.lowestHighest'), `${this.g(stats.minMgDl)} – ${this.g(stats.maxMgDl)} ${u}`)}
        ${this.row(t('stats.readings'), String(stats.count))}
        ${this.row(t('stats.coverage'), percent(stats.coverage * 100))}
        <li class="expander-row">
          <details>
            <summary class="row">
              <span class="row-title">${t('stats.how')}</span>
              <span class="chevron" aria-hidden="true"></span>
            </summary>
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
        </li>
      </ul>
    `;
  }
}
customElements.define('glucose-stats', GlucoseStatsCard);
