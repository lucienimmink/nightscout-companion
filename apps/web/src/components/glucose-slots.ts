import { LitElement, css, html } from 'lit';
import {
  formatGlucose,
  mgDlToMmol,
  mmolToMgDl,
  type GlucoseReading,
  type GlucoseUnit,
} from '@nsc/contracts/client';
import { niceTicks } from '../lib/ticks.ts';
import {
  averageBySlot,
  lowEvents,
  lowEventsBySlot,
  SLOT_MIN_READINGS,
  type AverageSlot,
  type LowSlot,
} from '../lib/slots.ts';
import { DEFAULT_THRESHOLDS, type Thresholds } from '../state/preferences.ts';
import { t, tr } from '../i18n/index.ts';
import { slotClock, type SlotBar } from './slot-bars.ts';
import { SLOT_HOURS } from '../lib/slots.ts';
import './slot-bars.ts';

/** Shared inputs of both cards: the period's readings, as the other history cards get them. */
class SlotCard extends LitElement {
  static override properties = {
    readings: { attribute: false },
    unit: {},
    thresholds: { attribute: false },
    fromMs: { type: Number },
    toMs: { type: Number },
    days: { type: Number },
  };
  declare readings: GlucoseReading[];
  declare unit: GlucoseUnit;
  declare thresholds: Thresholds;
  declare fromMs: number;
  declare toMs: number;
  /** Length of the period in days, for the summary. */
  declare days: number;

  static override styles = css`
    :host {
      display: block;
    }
    .empty {
      min-height: 120px;
      display: grid;
      place-items: center;
      text-align: center;
      color: var(--dim-fg-color);
    }
  `;

  constructor() {
    super();
    this.readings = [];
    this.unit = 'mmol/L';
    this.thresholds = DEFAULT_THRESHOLDS;
    this.fromMs = 0;
    this.toMs = 0;
    this.days = 1;
  }

  protected g(mg: number): string {
    return formatGlucose(mg, this.unit);
  }

  protected period(): string {
    return t('history.days', { count: this.days });
  }

  protected empty() {
    return html`<div class="empty"><p>${t('chart.empty')}</p></div>`;
  }
}

const recomputeOn = ['readings', 'fromMs', 'toMs', 'thresholds'];

/** Low events per 3 hours of the day, by the time they started. */
export class GlucoseLows extends SlotCard {
  private slots: LowSlot[] = [];
  private hasReadings = false;

  override willUpdate(changed: Map<PropertyKey, unknown>): void {
    if (recomputeOn.some((k) => changed.has(k))) {
      const th = this.thresholds;
      this.slots = lowEventsBySlot(
        lowEvents(this.readings, th.low, this.fromMs, this.toMs),
        th.urgentLow,
      );
      this.hasReadings = this.readings.some((r) => {
        const ms = Date.parse(r.timestamp);
        return ms >= this.fromMs && ms <= this.toMs;
      });
    }
  }

  private summary(): string {
    const total = this.slots.reduce((a, s) => a + s.events, 0);
    if (total === 0) return t('slots.lowsNone', { period: this.period() });
    const most = this.slots.reduce(
      (best, s, i) => (s.events > this.slots[best]!.events ? i : best),
      0,
    );
    return t('slots.lowsSummary', {
      total: t('slots.events', { count: total }),
      period: this.period(),
      from: slotClock(most * SLOT_HOURS * 60),
      to: slotClock(((most + 1) * SLOT_HOURS * 60) % 1440),
    });
  }

  override render() {
    if (!this.hasReadings) return this.empty();
    const urgent = { value: this.g(this.thresholds.urgentLow), unit: this.unit };
    const bars: SlotBar[] = this.slots.map((s) => ({
      value: s.events,
      label: String(s.events),
      tooltip: [
        t('slots.events', { count: s.events }),
        ...(s.urgent > 0 ? [t('slots.urgentOf', { count: s.urgent, ...urgent })] : []),
      ],
    }));
    // Counts: whole numbers from zero.
    const ticks = niceTicks(Math.max(...this.slots.map((s) => s.events)), true).map((v) => ({
      value: v,
      label: String(v),
    }));
    return html`<slot-bars
      tone="low"
      .bars=${bars}
      .yMax=${ticks.at(-1)!.value}
      .ticks=${ticks}
      summary=${this.summary()}
      tableLabel=${t('slots.lowsTable')}
      .columns=${[t('slots.lowsColumn'), t('slots.urgentColumn', urgent)]}
      .rows=${this.slots.map((s) => [s.events, s.urgent])}
    ></slot-bars>`;
  }
}
customElements.define('glucose-lows', GlucoseLows);

/** Mean glucose per 3 hours of the day, over the target range. */
export class GlucoseSlotAverage extends SlotCard {
  private slots: (AverageSlot | null)[] = [];

  override willUpdate(changed: Map<PropertyKey, unknown>): void {
    if (recomputeOn.some((k) => changed.has(k))) {
      this.slots = averageBySlot(this.readings, this.fromMs, this.toMs);
    }
  }

  private summary(filled: [AverageSlot, number][]): string {
    const lowest = filled.reduce((a, b) => (b[0].meanMgDl < a[0].meanMgDl ? b : a));
    const highest = filled.reduce((a, b) => (b[0].meanMgDl > a[0].meanMgDl ? b : a));
    const start = (i: number) => slotClock(i * SLOT_HOURS * 60);
    const end = (i: number) => slotClock(((i + 1) * SLOT_HOURS * 60) % 1440);
    return t('slots.averageSummary', {
      period: this.period(),
      lowFrom: start(lowest[1]),
      lowTo: end(lowest[1]),
      low: this.g(lowest[0].meanMgDl),
      highFrom: start(highest[1]),
      highTo: end(highest[1]),
      high: this.g(highest[0].meanMgDl),
      unit: this.unit,
    });
  }

  override render() {
    const filled = this.slots.flatMap((s, i) => (s ? [[s, i] as [AverageSlot, number]] : []));
    if (filled.length === 0) return this.empty();
    const th = this.thresholds;
    const tooFew = t('pattern.tooFew', { minimum: SLOT_MIN_READINGS });
    /** Where a slot's average lies against the target range, in words. */
    const status = (mg: number) =>
      mg > th.high
        ? t('slots.aboveRange')
        : mg < th.low
          ? t('slots.belowRange')
          : t('slots.inRange');
    const outside = (mg: number) => mg > th.high || mg < th.low;
    const bars: SlotBar[] = this.slots.map((s) =>
      s
        ? {
            value: s.meanMgDl,
            label: this.g(s.meanMgDl),
            warn: outside(s.meanMgDl),
            tooltip: [
              tr('slots.averageValue', { value: this.g(s.meanMgDl), unit: this.unit }),
              status(s.meanMgDl),
              t('pattern.readings', { count: s.count }),
            ],
          }
        : { value: null, label: '', tooltip: [tooFew] },
    );
    // Round values in the user's unit, from zero to above the high limit and the highest bar.
    const mmol = this.unit === 'mmol/L';
    const topMg = Math.max(th.high * 1.1, ...filled.map(([s]) => s.meanMgDl * 1.1));
    const ticks = niceTicks(mmol ? mgDlToMmol(topMg) : topMg).map((v) => {
      const mg = mmol ? mmolToMgDl(v) : v;
      return { value: mg, label: this.g(mg) };
    });
    const yMax = ticks.at(-1)!.value;
    return html`<slot-bars
      tone="accent"
      .bars=${bars}
      .yMax=${yMax}
      .ticks=${ticks}
      .band=${{ from: th.low, to: th.high }}
      .refLines=${[th.low, th.high].map((v) => ({ value: v, label: this.g(v) }))}
      summary=${this.summary(filled)}
      tableLabel=${t('slots.averageTable')}
      .legend=${[
        { label: t('slots.inRange'), warn: false },
        { label: t('slots.outsideRange'), warn: true },
      ]}
      .columns=${[
        t('slots.averageColumn', { unit: this.unit }),
        t('chart.status'),
        t('pattern.readingsColumn'),
      ]}
      .rows=${this.slots.map((s) =>
        s ? [this.g(s.meanMgDl), status(s.meanMgDl), s.count] : [tooFew, '', ''],
      )}
    ></slot-bars>`;
  }
}
customElements.define('glucose-slot-average', GlucoseSlotAverage);
