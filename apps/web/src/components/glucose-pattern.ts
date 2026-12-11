import { LitElement, css, html, nothing, svg } from 'lit';
import { ref } from 'lit/directives/ref.js';
import { formatGlucose, type GlucoseReading, type GlucoseUnit } from '@nsc/contracts/client';
import {
  dailyPattern,
  PATTERN_MIN_DAYS,
  PATTERN_MIN_PER_BIN,
  type DailyPattern,
  type PatternBin,
} from '../lib/pattern.ts';
import { dateTimeFormat } from '../lib/locale.ts';
import { placeAnchor } from '../lib/chart-anchor.ts';
import { DEFAULT_THRESHOLDS, type Thresholds } from '../state/preferences.ts';
import { shared } from '../styles/shared.ts';
import { t, tr } from '../i18n/index.ts';

const PAD = { top: 12, right: 12, bottom: 28, left: 44 };
const HEIGHT = 260;
/** Below this many days the pattern is shown, with a note that 14 days are recommended. */
const RECOMMENDED_DAYS = 14;

const TIME = dateTimeFormat({ hour: 'numeric', minute: '2-digit' });
/** Axis labels: whole hours only ("06" or "6 AM"), so they fit on a phone. */
const HOUR = dateTimeFormat({ hour: 'numeric' });
/** Axis labels at least this far apart. */
const MIN_TICK_SPACING_PX = 56;
/** A minute of the day as a local clock time, e.g. "08:30" or "8:30 AM". */
function clock(minute: number): string {
  return TIME.format(new Date(2000, 0, 1, Math.floor(minute / 60), minute % 60));
}

/**
 * The daily pattern (ambulatory glucose profile): every day of the period folded onto 24
 * hours. Per half hour the median as a line, the middle 50 % as a dark band and the middle
 * 90 % as a light band, over the target range. Plain SVG, explorable with pointer and keyboard,
 * with a table alternative.
 */
export class GlucosePattern extends LitElement {
  static override properties = {
    readings: { attribute: false },
    unit: {},
    thresholds: { attribute: false },
    fromMs: { type: Number },
    toMs: { type: Number },
    width: { state: true },
    selected: { state: true },
    showTable: { state: true },
  };
  declare readings: GlucoseReading[];
  declare unit: GlucoseUnit;
  declare thresholds: Thresholds;
  declare fromMs: number;
  declare toMs: number;
  declare width: number;
  declare selected: number | null;
  declare showTable: boolean;

  private pattern: DailyPattern | null = null;

  private resizeObserver = new ResizeObserver((entries) => {
    const w = Math.floor(entries[0]?.contentRect.width ?? 0);
    if (w > 0 && w !== this.width) this.width = w;
  });

  static override styles = [
    shared,
    css`
      :host {
        display: block;
      }
      .plot {
        position: relative;
      }
      svg {
        display: block;
        /* Time runs left to right in right-to-left languages too, as in their charts. */
        direction: ltr;
        width: 100%;
        height: ${HEIGHT}px;
        touch-action: pan-y;
      }
      .axis text {
        fill: var(--dim-fg-color);
        font-size: 11px;
        font-family: var(--font-family);
      }
      .grid {
        stroke: var(--border-color);
        stroke-width: 1;
      }
      .band {
        fill: var(--target-band);
      }
      .threshold {
        stroke: var(--range-in);
        stroke-width: 1.25;
        stroke-dasharray: 5 4;
      }
      .p90 {
        fill: var(--accent-bg-color);
        opacity: 0.18;
      }
      .p50 {
        fill: var(--accent-bg-color);
        opacity: 0.4;
      }
      .median {
        fill: none;
        stroke: var(--accent-bg-color);
        stroke-width: 2;
        stroke-linejoin: round;
        stroke-linecap: round;
      }
      .cursor {
        stroke: var(--view-fg-color);
        stroke-width: 1;
        opacity: 0.5;
      }
      .dot {
        fill: var(--accent-bg-color);
        stroke: var(--card-bg-color);
        stroke-width: 2;
      }
      .chart-tooltip span {
        display: block;
      }
      .empty {
        min-height: 120px;
        display: grid;
        place-items: center;
        text-align: center;
        color: var(--dim-fg-color);
      }
      .toolbar {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        margin-top: 6px;
      }
      .legend {
        display: flex;
        flex-wrap: wrap;
        gap: 4px 14px;
        font-size: 0.8rem;
        color: var(--dim-fg-color);
      }
      .legend span::before {
        content: '';
        display: inline-block;
        width: 14px;
        height: 9px;
        border-radius: 2px;
        margin-inline-end: 5px;
        vertical-align: baseline;
        background: var(--accent-bg-color);
      }
      .legend .lg-median::before {
        height: 2px;
        vertical-align: middle;
      }
      .legend .lg-p50::before {
        opacity: 0.4;
      }
      .legend .lg-p90::before {
        opacity: 0.18;
      }
      .table-wrap {
        max-height: 320px;
        overflow: auto;
        margin-top: 8px;
      }
      table {
        border-collapse: collapse;
        width: 100%;
        font-size: 0.9rem;
      }
      th,
      td {
        text-align: start;
        padding: 6px 8px;
        border-bottom: 1px solid var(--border-color);
      }
      th {
        position: sticky;
        top: 0;
        background: var(--card-bg-color);
        backdrop-filter: blur(8px);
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
    this.width = 600;
    this.selected = null;
    this.showTable = false;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.resizeObserver.observe(this);
  }
  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.resizeObserver.disconnect();
  }

  /** Recomputed only when the data or period changes, not on hover. */
  override willUpdate(changed: Map<PropertyKey, unknown>): void {
    if (!this.pattern || changed.has('readings') || changed.has('fromMs') || changed.has('toMs')) {
      this.pattern = dailyPattern(this.readings, this.fromMs, this.toMs);
      // New readings for the same period (the import refreshing) keep the hovered half hour.
      const samePeriod = !changed.has('fromMs') && !changed.has('toMs');
      if (!samePeriod || this.selected === null || !this.pattern.bins[this.selected]) {
        this.selected = null;
      }
    }
  }

  private g(mg: number): string {
    return formatGlucose(mg, this.unit);
  }

  private scales(bins: PatternBin[]) {
    const max = Math.max(this.thresholds.urgentHigh + 30, ...bins.map((b) => b.p95 + 15));
    const min = Math.min(40, ...bins.map((b) => b.p5 - 10));
    const innerW = Math.max(10, this.width - PAD.left - PAD.right);
    const innerH = HEIGHT - PAD.top - PAD.bottom;
    const x = (minute: number) => PAD.left + (minute / 1440) * innerW;
    const y = (mg: number) => PAD.top + (1 - (mg - min) / (max - min)) * innerH;
    return { x, y, min, max, innerW };
  }

  /** Consecutive bins with data; gaps are never bridged. */
  private runs(bins: (PatternBin | null)[]): PatternBin[][] {
    const runs: PatternBin[][] = [];
    let cur: PatternBin[] = [];
    for (const b of bins) {
      if (b) cur.push(b);
      else if (cur.length) {
        runs.push(cur);
        cur = [];
      }
    }
    if (cur.length) runs.push(cur);
    return runs;
  }

  /** Points at bin centres, stretched to the outer edges of the run. */
  private runPoints(run: PatternBin[], binMinutes: number, get: (b: PatternBin) => number) {
    const pts = run.map((b) => [b.startMinute + binMinutes / 2, get(b)] as const);
    return [
      [run[0]!.startMinute, get(run[0]!)] as const,
      ...pts,
      [run.at(-1)!.startMinute + binMinutes, get(run.at(-1)!)] as const,
    ];
  }

  private area(
    run: PatternBin[],
    binMinutes: number,
    lo: (b: PatternBin) => number,
    hi: (b: PatternBin) => number,
    x: (m: number) => number,
    y: (v: number) => number,
  ): string {
    const top = this.runPoints(run, binMinutes, hi);
    const bottom = this.runPoints(run, binMinutes, lo).reverse();
    return (
      [...top, ...bottom]
        .map(([m, v], i) => `${i ? 'L' : 'M'}${x(m).toFixed(1)},${y(v).toFixed(1)}`)
        .join('') + 'Z'
    );
  }

  private line(
    run: PatternBin[],
    binMinutes: number,
    x: (m: number) => number,
    y: (v: number) => number,
  ): string {
    return this.runPoints(run, binMinutes, (b) => b.p50)
      .map(([m, v], i) => `${i ? 'L' : 'M'}${x(m).toFixed(1)},${y(v).toFixed(1)}`)
      .join('');
  }

  private onPointer(e: PointerEvent, p: DailyPattern) {
    const rect = (e.currentTarget as SVGElement).getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * this.width;
    const innerW = Math.max(10, this.width - PAD.left - PAD.right);
    const minute = ((px - PAD.left) / innerW) * 1440;
    const i = Math.max(0, Math.min(p.bins.length - 1, Math.floor(minute / p.binMinutes)));
    this.selected = p.bins[i] ? i : null;
  }

  private onKey(e: KeyboardEvent, p: DailyPattern) {
    const filled = p.bins.flatMap((b, i) => (b ? [i] : []));
    if (filled.length === 0) return;
    const pos = this.selected === null ? -1 : filled.indexOf(this.selected);
    let next: number | null = null;
    if (e.key === 'ArrowRight') next = pos < 0 ? 0 : Math.min(filled.length - 1, pos + 1);
    else if (e.key === 'ArrowLeft') next = pos < 0 ? filled.length - 1 : Math.max(0, pos - 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = filled.length - 1;
    else if (e.key === 'Escape') this.selected = null;
    if (next === null) return;
    e.preventDefault();
    this.selected = filled[next]!;
  }

  private summary(p: DailyPattern, bins: PatternBin[]): string {
    const lowest = bins.reduce((a, b) => (b.p50 < a.p50 ? b : a));
    const highest = bins.reduce((a, b) => (b.p50 > a.p50 ? b : a));
    return t('pattern.summary', {
      days: p.days,
      count: p.count,
      lowTime: clock(lowest.startMinute),
      low: this.g(lowest.p50),
      highTime: clock(highest.startMinute),
      high: this.g(highest.p50),
      unit: this.unit,
    });
  }

  override render() {
    const p = this.pattern!;
    const bins = p.bins.filter((b): b is PatternBin => b !== null);
    if (p.days < PATTERN_MIN_DAYS || bins.length === 0) {
      return html`<div class="empty">
        <p>
          ${
            p.days > 0
              ? t('pattern.needsDaysNow', { minimum: PATTERN_MIN_DAYS, days: p.days })
              : t('pattern.needsDays', { minimum: PATTERN_MIN_DAYS })
          }
        </p>
      </div>`;
    }
    const { x, y, min, max } = this.scales(bins);
    const th = this.thresholds;
    const sel = this.selected !== null ? p.bins[this.selected] : null;
    const runs = this.runs(p.bins);
    const innerW = this.width - PAD.left - PAD.right;
    const step =
      [120, 180, 360, 720].find((m) => (m / 1440) * innerW >= MIN_TICK_SPACING_PX) ?? 720;
    const ticks = Array.from({ length: 1440 / step + 1 }, (_, i) => i * step);
    const tickAnchor = (m: number) => (m === 0 ? 'start' : m === 1440 ? 'end' : 'middle');
    const lines = [th.low, th.high].filter((v) => v > min && v < max);

    return html`
      <div class="plot">
        <svg
          viewBox="0 0 ${this.width} ${HEIGHT}"
          preserveAspectRatio="none"
          role="img"
          tabindex="0"
          aria-label=${this.summary(p, bins)}
          @pointermove=${(e: PointerEvent) => this.onPointer(e, p)}
          @pointerdown=${(e: PointerEvent) => this.onPointer(e, p)}
          @pointerleave=${() => (this.selected = null)}
          @keydown=${(e: KeyboardEvent) => this.onKey(e, p)}
          @blur=${() => (this.selected = null)}
        >
          <rect
            class="band"
            x=${PAD.left}
            y=${y(th.high)}
            width=${this.width - PAD.left - PAD.right}
            height=${Math.max(0, y(th.low) - y(th.high))}
          ></rect>
          <g class="axis">
            ${ticks.map(
              (m) =>
                svg`<line class="grid" x1=${x(m)} x2=${x(m)} y1=${PAD.top} y2=${HEIGHT - PAD.bottom}></line>
                <text x=${x(m)} y=${HEIGHT - 8} text-anchor=${tickAnchor(m)}>${HOUR.format(new Date(2000, 0, 1, (m / 60) % 24))}</text>`,
            )}
            ${lines.map(
              (v) =>
                svg`<line class="threshold" x1=${PAD.left} x2=${this.width - PAD.right} y1=${y(v)} y2=${y(v)}></line>
                <text x=${PAD.left - 6} y=${y(v) + 4} text-anchor="end">${this.g(v)}</text>`,
            )}
          </g>
          ${runs.map(
            (run) =>
              svg`<path class="p90" d=${this.area(
                run,
                p.binMinutes,
                (b) => b.p5,
                (b) => b.p95,
                x,
                y,
              )}></path>
              <path class="p50" d=${this.area(
                run,
                p.binMinutes,
                (b) => b.p25,
                (b) => b.p75,
                x,
                y,
              )}></path>
              <path class="median" d=${this.line(run, p.binMinutes, x, y)}></path>`,
          )}
          ${
            sel
              ? svg`<line class="cursor" x1=${x(sel.startMinute + p.binMinutes / 2)} x2=${x(sel.startMinute + p.binMinutes / 2)} y1=${PAD.top} y2=${HEIGHT - PAD.bottom}></line>
                <circle class="dot" r="5" cx=${x(sel.startMinute + p.binMinutes / 2)} cy=${y(sel.p50)}></circle>`
              : nothing
          }
        </svg>
        ${
          sel
            ? html`<span
                class="chart-anchor"
                ${ref((el) =>
                  placeAnchor(
                    el,
                    x(sel.startMinute + p.binMinutes / 2) / this.width,
                    y(sel.p50) / HEIGHT,
                  ),
                )}
              ></span>`
            : nothing
        }
        ${
          sel
            ? html`<div class="chart-tooltip" role="status" aria-live="polite">
                <strong
                  >${clock(sel.startMinute)}–${clock((sel.startMinute + p.binMinutes) % 1440)}</strong
                >
                <span
                  >${tr('pattern.medianValue', { value: this.g(sel.p50), unit: this.unit })}</span
                >
                <span
                  >${t('pattern.range50', { range: `${this.g(sel.p25)}–${this.g(sel.p75)}` })}</span
                >
                <span
                  >${t('pattern.range90', { range: `${this.g(sel.p5)}–${this.g(sel.p95)}` })}</span
                >
                <span class="dim">${t('pattern.readings', { count: sel.count })}</span>
              </div>`
            : nothing
        }
      </div>
      <div class="toolbar">
        <div class="legend" aria-hidden="true">
          <span class="lg-median">${t('pattern.median')}</span>
          <span class="lg-p50">${t('pattern.middle50')}</span>
          <span class="lg-p90">${t('pattern.middle90')}</span>
        </div>
        <button
          class="flat caption"
          aria-expanded=${this.showTable}
          @click=${() => (this.showTable = !this.showTable)}
        >
          ${this.showTable ? t('chart.hideTable') : t('chart.showTable')}
        </button>
      </div>
      ${
        p.days < RECOMMENDED_DAYS
          ? html`<p class="caption dim">
              ${t('pattern.fewDays', { days: p.days, recommended: RECOMMENDED_DAYS })}
            </p>`
          : nothing
      }
      ${
        this.showTable
          ? html`<div
              class="table-wrap"
              tabindex="0"
              role="region"
              aria-label=${t('pattern.tableLabel')}
            >
              <table>
                <thead>
                  <tr>
                    <th scope="col">${t('chart.time')}</th>
                    <th scope="col">${t('pattern.medianUnit', { unit: this.unit })}</th>
                    <th scope="col">${t('pattern.middle50')}</th>
                    <th scope="col">${t('pattern.middle90')}</th>
                    <th scope="col">${t('pattern.readingsColumn')}</th>
                  </tr>
                </thead>
                <tbody>
                  ${p.bins.map((b, i) => {
                    const start = i * p.binMinutes;
                    const label = `${clock(start)}–${clock((start + p.binMinutes) % 1440)}`;
                    return b
                      ? html`<tr>
                          <td>${label}</td>
                          <td class="numeric">${this.g(b.p50)}</td>
                          <td class="numeric">${this.g(b.p25)}–${this.g(b.p75)}</td>
                          <td class="numeric">${this.g(b.p5)}–${this.g(b.p95)}</td>
                          <td class="numeric">${b.count}</td>
                        </tr>`
                      : html`<tr>
                          <td>${label}</td>
                          <td colspan="4" class="dim">
                            ${t('pattern.tooFew', { minimum: PATTERN_MIN_PER_BIN })}
                          </td>
                        </tr>`;
                  })}
                </tbody>
              </table>
            </div>`
          : nothing
      }
    `;
  }
}
customElements.define('glucose-pattern', GlucosePattern);
