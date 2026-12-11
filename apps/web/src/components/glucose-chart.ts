import { LitElement, css, html, nothing, svg } from 'lit';
import { ref } from 'lit/directives/ref.js';
import { repeat } from 'lit/directives/repeat.js';
import {
  formatGlucose,
  type GlucoseReading,
  type GlucoseUnit,
  type Treatment,
} from '@nsc/contracts/client';
import {
  classify,
  describeReading,
  describeTreatment,
  formatDateTime,
  formatTime,
  RANGE_LABEL,
} from '../lib/glucose.ts';
import { DEFAULT_THRESHOLDS, type Thresholds } from '../state/preferences.ts';
import type { PredictionPoint } from '../lib/prediction.ts';
import { shared } from '../styles/shared.ts';
import { LOCALES } from '../lib/locale.ts';

const PAD = { top: 12, right: 12, bottom: 28, left: 44 };
const HEIGHT = 280;
/** Readings further than this from a treatment are not used to place its marker. */
const MARKER_SNAP_MS = 15 * 60_000;
/** Above this many visible treatments the amount labels are left out to avoid clutter. */
const MAX_LABELLED_TREATMENTS = 40;
/** Above this many readings, changes are not animated (too many elements to move smoothly). */
const MAX_ANIMATED_POINTS = 1500;
/** A treatment belongs to a reading in the tooltip when within half a sensor interval or so. */
const TOOLTIP_TREATMENT_WINDOW_MS = 7.5 * 60_000;

/**
 * Accessible glucose scatter plot in plain SVG. Readings are drawn as dots, never joined
 * across gaps, so missing data stays visible. Keyboard: focus the chart, then use the arrow
 * keys, Home and End. A data table alternative is available.
 *
 * Treatments (read-only, from Nightscout) are drawn in the plot at the glucose level of their
 * time, like Nightscout does: carbs as an upward triangle below the curve, insulin as a
 * downward triangle above it, each with its amount. Other events (temp basals, notes) are
 * not shown.
 */
export class GlucoseChart extends LitElement {
  static override properties = {
    readings: { attribute: false },
    treatments: { attribute: false },
    unit: {},
    thresholds: { attribute: false },
    fromMs: { type: Number },
    toMs: { type: Number },
    label: {},
    showNow: { type: Boolean },
    prediction: { attribute: false },
    width: { state: true },
    selected: { state: true },
    showTable: { state: true },
  };
  declare readings: GlucoseReading[];
  declare treatments: Treatment[];
  declare unit: GlucoseUnit;
  declare thresholds: Thresholds;
  declare fromMs: number;
  declare toMs: number;
  declare label: string;
  declare showNow: boolean;
  /** Estimated values after the latest reading (dashboard, when enabled); empty for none. */
  declare prediction: PredictionPoint[];
  declare width: number;
  declare selected: number | null;
  declare showTable: boolean;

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
        border-radius: var(--radius-button);
      }
      svg {
        display: block;
        width: 100%;
        height: ${HEIGHT}px;
        touch-action: pan-y;
      }
      .tr-guide {
        stroke: var(--dim-fg-color);
        stroke-width: 1;
        stroke-dasharray: 1 3;
        opacity: 0.6;
      }
      .tr-label {
        font-size: 11px;
        font-weight: 700;
        font-family: var(--font-family);
        paint-order: stroke;
        stroke: var(--card-bg-color);
        stroke-width: 3px;
        stroke-linejoin: round;
      }
      .tr-mark path {
        stroke: var(--card-bg-color);
        stroke-width: 1;
      }
      .tr-carbs {
        fill: var(--treatment-carbs);
      }
      .tr-insulin {
        fill: var(--treatment-insulin);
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
        stroke-width: 1.25;
        stroke-dasharray: 5 4;
      }
      .t-urgent {
        stroke: var(--range-urgent-low);
      }
      .t-target {
        stroke: var(--range-in);
      }
      .now {
        stroke: var(--dim-fg-color);
        stroke-dasharray: 2 3;
      }
      circle {
        stroke: var(--view-bg-color);
        stroke-width: 0.75;
      }
      .urgent-low {
        fill: var(--range-urgent-low);
      }
      .low {
        fill: var(--range-low);
      }
      .in-range {
        fill: var(--range-in);
      }
      .high {
        fill: var(--range-high);
      }
      .urgent-high {
        fill: var(--range-urgent-high);
      }
      .cursor {
        stroke: var(--view-fg-color);
        stroke-width: 1;
        opacity: 0.5;
      }
      circle.selected {
        stroke: var(--view-fg-color);
        stroke-width: 2.5;
      }
      .tooltip {
        position: absolute;
        top: 4px;
        transform: translateX(-50%);
        pointer-events: none;
        background: var(--popover-bg-color);
        color: var(--view-fg-color);
        box-shadow: var(--shadow-card);
        border-radius: 8px;
        padding: 6px 10px;
        font-size: 0.85rem;
        white-space: nowrap;
        z-index: 1;
      }
      .empty {
        height: ${HEIGHT}px;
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
        width: 9px;
        height: 9px;
        border-radius: 50%;
        margin-right: 5px;
        background: var(--c);
      }
      .lg-urgent-low {
        --c: var(--range-urgent-low);
      }
      .lg-low {
        --c: var(--range-low);
      }
      .lg-in-range {
        --c: var(--range-in);
      }
      .lg-high {
        --c: var(--range-high);
      }
      .lg-urgent-high {
        --c: var(--range-urgent-high);
      }
      .legend .lg-carbs::before,
      .legend .lg-insulin::before {
        border-radius: 0;
        width: 10px;
        clip-path: polygon(50% 0, 100% 100%, 0 100%);
      }
      .legend .lg-insulin::before {
        clip-path: polygon(0 0, 100% 0, 50% 100%);
      }
      .lg-carbs {
        --c: var(--treatment-carbs);
      }
      .lg-insulin {
        --c: var(--treatment-insulin);
      }
      .legend .lg-prediction::before {
        width: 14px;
        height: 0;
        border-radius: 0;
        border-top: 2px dashed var(--dim-fg-color);
        background: none;
        vertical-align: middle;
      }
      .pred-cone {
        fill: var(--dim-fg-color);
        opacity: 0.14;
      }
      .pred-line {
        fill: none;
        stroke: var(--dim-fg-color);
        stroke-width: 2;
        stroke-dasharray: 4 4;
        stroke-linecap: round;
      }
      .treatments-table {
        margin-top: 16px;
      }
      .tooltip .treatment {
        display: block;
        font-size: 0.8rem;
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
        text-align: left;
        padding: 6px 8px;
        border-bottom: 1px solid var(--border-color);
      }
      /*
       * Changing the period (or new data sliding the window) moves every element to its new
       * place instead of jumping. Elements are keyed (repeat), so a reading keeps its dot.
       * Only when the user has not asked for reduced motion.
       */
      @media (prefers-reduced-motion: no-preference) {
        svg.animate circle {
          transition:
            cx 0.45s ease,
            cy 0.45s ease,
            r 0.15s ease;
          animation: fade-in 0.45s ease;
        }
        svg.animate .move {
          transition: transform 0.45s ease;
        }
        svg.animate .tick,
        svg.animate .tr-mark {
          animation: fade-in 0.45s ease;
        }
        svg.animate .band {
          transition:
            y 0.45s ease,
            height 0.45s ease;
        }
      }
      @keyframes fade-in {
        from {
          opacity: 0;
        }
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
    this.treatments = [];
    this.unit = 'mmol/L';
    this.thresholds = DEFAULT_THRESHOLDS;
    this.fromMs = Date.now() - 6 * 3600_000;
    this.toMs = Date.now();
    this.label = 'Glucose chart';
    this.showNow = false;
    this.prediction = [];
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

  private get visible(): GlucoseReading[] {
    return this.readings.filter((r) => {
      const t = Date.parse(r.timestamp);
      return t >= this.fromMs && t <= this.toMs;
    });
  }

  private get visibleTreatments(): Treatment[] {
    return this.treatments.filter((tr) => {
      // Only carbs and insulin are charted (older data may still hold other events).
      if (tr.carbsGrams === undefined && tr.insulinUnits === undefined) return false;
      const t = Date.parse(tr.timestamp);
      return t >= this.fromMs && t <= this.toMs;
    });
  }

  private scales(points: GlucoseReading[]) {
    const pred = this.prediction;
    const max = Math.max(
      this.thresholds.urgentHigh + 30,
      ...points.map((p) => p.valueMgDl + 15),
      ...pred.map((p) => p.highMgDl + 10),
    );
    const min = Math.min(
      40,
      ...points.map((p) => p.valueMgDl - 10),
      ...pred.map((p) => p.lowMgDl - 5),
    );
    const innerW = Math.max(10, this.width - PAD.left - PAD.right);
    const innerH = HEIGHT - PAD.top - PAD.bottom;
    const x = (ms: number) => PAD.left + ((ms - this.fromMs) / (this.toMs - this.fromMs)) * innerW;
    const y = (mg: number) => PAD.top + (1 - (mg - min) / (max - min)) * innerH;
    return { x, y, min, max, innerW, innerH };
  }

  private timeTicks(): number[] {
    const span = this.toMs - this.fromMs;
    const hour = 3600_000;
    // Smallest "nice" step that keeps labels at least ~70 px apart at the current width.
    const innerW = Math.max(10, this.width - PAD.left - PAD.right);
    const minStep = (span / innerW) * 70;
    const step =
      [1, 2, 3, 4, 6, 12, 24, 48, 72, 168].map((h) => h * hour).find((st) => st >= minStep) ??
      168 * hour;
    const start = new Date(this.fromMs);
    start.setMinutes(0, 0, 0);
    // Align to round local hours (e.g. every 3 h at 00, 03, 06 …).
    if (step >= 24 * hour) start.setHours(0);
    else start.setHours(Math.floor(start.getHours() / (step / hour)) * (step / hour));
    const ticks: number[] = [];
    for (let t = start.getTime(); t <= this.toMs; t += step) {
      if (t >= this.fromMs) ticks.push(t);
    }
    return ticks;
  }

  private onPointer(e: PointerEvent, points: GlucoseReading[]) {
    if (points.length === 0) return;
    const rect = (e.currentTarget as SVGElement).getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * this.width;
    const { x } = this.scales(points);
    let best = 0;
    let bestDist = Infinity;
    points.forEach((p, i) => {
      const d = Math.abs(x(Date.parse(p.timestamp)) - px);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    });
    this.selected = best;
  }

  private onKey(e: KeyboardEvent, count: number) {
    if (count === 0) return;
    const cur = this.selected ?? count - 1;
    const next =
      e.key === 'ArrowLeft'
        ? cur - 1
        : e.key === 'ArrowRight'
          ? cur + 1
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? count - 1
              : null;
    if (next === null) {
      if (e.key === 'Escape') this.selected = null;
      return;
    }
    e.preventDefault();
    this.selected = Math.max(0, Math.min(count - 1, next));
  }

  /** Glucose level at a moment, interpolated between the surrounding readings. */
  private levelAt(ms: number, points: GlucoseReading[]): number | null {
    let before: GlucoseReading | undefined;
    let after: GlucoseReading | undefined;
    for (const p of points) {
      const t = Date.parse(p.timestamp);
      if (t <= ms) before = p;
      else {
        after = p;
        break;
      }
    }
    const tb = before ? Date.parse(before.timestamp) : -Infinity;
    const ta = after ? Date.parse(after.timestamp) : Infinity;
    if (before && after && ms - tb <= MARKER_SNAP_MS && ta - ms <= MARKER_SNAP_MS && ta > tb) {
      return before.valueMgDl + ((after.valueMgDl - before.valueMgDl) * (ms - tb)) / (ta - tb);
    }
    if (before && ms - tb <= MARKER_SNAP_MS) return before.valueMgDl;
    if (after && ta - ms <= MARKER_SNAP_MS) return after.valueMgDl;
    return null;
  }

  private renderTreatments(
    treatments: Treatment[],
    points: GlucoseReading[],
    x: (ms: number) => number,
    y: (mg: number) => number,
  ) {
    const top = PAD.top + 8;
    const bottom = HEIGHT - PAD.bottom - 8;
    const clampY = (v: number) => Math.min(bottom, Math.max(top, v));
    const labelled = treatments.length <= MAX_LABELLED_TREATMENTS;
    const fmt = new Intl.NumberFormat(LOCALES, { maximumFractionDigits: 1 });
    // Markers are drawn around (0, 0) and placed with a transform, so they can glide.
    const tri = (cx: number, cy: number, up: boolean) =>
      up
        ? `M${cx - 6},${cy + 5} L${cx + 6},${cy + 5} L${cx},${cy - 6} Z`
        : `M${cx - 6},${cy - 5} L${cx + 6},${cy - 5} L${cx},${cy + 6} Z`;
    return svg`<g class="treatments">
      ${repeat(
        treatments,
        (tr) => tr.id,
        (tr) => {
          const ms = Date.parse(tr.timestamp);
          const cx = x(ms);
          const level = this.levelAt(ms, points);
          // Without nearby readings, place the marker in the middle of the target range.
          const cy = y(level ?? (this.thresholds.low + this.thresholds.high) / 2);
          const marks = [];
          if (tr.carbsGrams !== undefined) {
            const my = clampY(cy + 16) - cy;
            marks.push(svg`<path class="tr-carbs" d=${tri(0, my, true)}></path>`);
            if (labelled)
              marks.push(
                svg`<text class="tr-label tr-carbs" x="0" y=${Math.min(my + 19, HEIGHT - PAD.bottom - 2 - cy)} text-anchor="middle">${fmt.format(tr.carbsGrams)} g</text>`,
              );
          }
          if (tr.insulinUnits !== undefined) {
            const my = clampY(cy - 16) - cy;
            marks.push(svg`<path class="tr-insulin" d=${tri(0, my, false)}></path>`);
            if (labelled)
              marks.push(
                svg`<text class="tr-label tr-insulin" x="0" y=${Math.max(my - 10, PAD.top + 9 - cy)} text-anchor="middle">${fmt.format(tr.insulinUnits)} U</text>`,
              );
          }
          return svg`<g class="tr-mark move" transform="translate(${cx} ${cy})"><title>${formatDateTime(tr.timestamp)}: ${describeTreatment(tr)}</title><line class="tr-guide" x1="0" x2="0" y1=${PAD.top - cy} y2=${HEIGHT - PAD.bottom - cy}></line>${marks}</g>`;
        },
      )}
    </g>`;
  }

  /** The prediction from the latest reading on: a dashed line in a widening band. */
  private renderPrediction(
    points: GlucoseReading[],
    x: (ms: number) => number,
    y: (mg: number) => number,
  ) {
    const pred = this.prediction.filter((p) => p.t <= this.toMs);
    const start = points.at(-1);
    if (!pred.length || !start) return nothing;
    const t0 = Date.parse(start.timestamp);
    const xy = (t: number, v: number) => `${x(t).toFixed(1)},${y(v).toFixed(1)}`;
    const line = [xy(t0, start.valueMgDl), ...pred.map((p) => xy(p.t, p.valueMgDl))];
    const cone = [
      xy(t0, start.valueMgDl),
      ...pred.map((p) => xy(p.t, p.highMgDl)),
      ...[...pred].reverse().map((p) => xy(p.t, p.lowMgDl)),
    ];
    return svg`<g class="prediction" aria-hidden="true">
      <path class="pred-cone" d=${`M${cone.join('L')}Z`}></path>
      <path class="pred-line" d=${`M${line.join('L')}`}></path>
    </g>`;
  }

  override render() {
    const points = this.visible;
    const treatments = this.visibleTreatments;
    const hasTreatments = treatments.length > 0;
    const totalH = HEIGHT;
    if (this.selected !== null && this.selected >= points.length) this.selected = null;
    const legend = html`<div class="legend" aria-hidden="true">
      ${(['urgent-low', 'low', 'in-range', 'high', 'urgent-high'] as const).map(
        (c) => html`<span class="lg-${c}">${RANGE_LABEL[c].text}</span>`,
      )}
      ${
        hasTreatments
          ? html`<span class="lg-carbs">Carbs</span><span class="lg-insulin">Insulin</span>`
          : nothing
      }
      ${this.prediction.length ? html`<span class="lg-prediction">Prediction</span>` : nothing}
    </div>`;

    if (points.length === 0) {
      return html`<div
        class="empty"
        role="img"
        aria-label="${this.label}: no readings in this period"
      >
        <p>No readings in this period.</p>
      </div>`;
    }

    const { x, y, min, max } = this.scales(points);
    const t = this.thresholds;
    const sel = this.selected !== null ? points[this.selected] : undefined;
    const values = points.map((p) => p.valueMgDl);
    const treatmentSummary = hasTreatments
      ? ` ${treatments.length} treatment${treatments.length === 1 ? '' : 's'} recorded; see the table for details.`
      : '';
    const pred = this.prediction;
    const last = pred.at(-1);
    const predictionSummary = last
      ? ` Prediction, an estimate that is not for treatment decisions: about ${formatGlucose(last.valueMgDl, this.unit)} ${this.unit} at ${formatTime(new Date(last.t).toISOString())}, likely between ${formatGlucose(last.lowMgDl, this.unit)} and ${formatGlucose(last.highMgDl, this.unit)}.`
      : '';
    const summary = `${this.label}. ${points.length} readings from ${formatDateTime(points[0]!.timestamp)} to ${formatDateTime(points.at(-1)!.timestamp)}. Lowest ${formatGlucose(Math.min(...values), this.unit)}, highest ${formatGlucose(Math.max(...values), this.unit)} ${this.unit}.${treatmentSummary}${predictionSummary} Use the arrow keys to explore readings.`;
    const selMs = sel ? Date.parse(sel.timestamp) : 0;
    const selTreatments = sel
      ? treatments.filter(
          (tr) => Math.abs(Date.parse(tr.timestamp) - selMs) <= TOOLTIP_TREATMENT_WINDOW_MS,
        )
      : [];
    const thresholdLines = [
      { key: 'urgentLow', v: t.urgentLow, cls: 't-urgent' },
      { key: 'low', v: t.low, cls: 't-target' },
      { key: 'high', v: t.high, cls: 't-target' },
      { key: 'urgentHigh', v: t.urgentHigh, cls: 't-urgent' },
    ].filter((l) => l.v > min && l.v < max);

    // Labels near the edges are anchored inwards so they are never cut off.
    const tickAnchor = (px: number) =>
      px > this.width - PAD.right - 24 ? 'end' : px < PAD.left + 24 ? 'start' : 'middle';
    return html`
      <div class="plot">
        <svg
          viewBox="0 0 ${this.width} ${totalH}"
          preserveAspectRatio="none"
          class=${points.length <= MAX_ANIMATED_POINTS ? 'animate' : ''}
          role="img"
          tabindex="0"
          aria-label=${summary}
          @pointermove=${(e: PointerEvent) => this.onPointer(e, points)}
          @pointerdown=${(e: PointerEvent) => this.onPointer(e, points)}
          @pointerleave=${() => (this.selected = null)}
          @keydown=${(e: KeyboardEvent) => this.onKey(e, points.length)}
          @blur=${() => (this.selected = null)}
        >
          <rect
            class="band"
            x=${PAD.left}
            y=${y(t.high)}
            width=${this.width - PAD.left - PAD.right}
            height=${Math.max(0, y(t.low) - y(t.high))}
          ></rect>
          <g class="axis">
            ${repeat(
              this.timeTicks(),
              (tick) => tick,
              (
                tick,
              ) => svg`<g class="tick move" transform="translate(${x(tick)} 0)"><line class="grid" x1="0" x2="0" y1=${PAD.top} y2=${HEIGHT - PAD.bottom}></line>
                <text x="0" y=${totalH - 8} text-anchor=${tickAnchor(x(tick))}>${this.toMs - this.fromMs > 48 * 3600_000 ? new Date(tick).toLocaleDateString(LOCALES, { weekday: 'short', day: 'numeric' }) : formatTime(new Date(tick).toISOString())}</text></g>`,
            )}
            ${repeat(
              thresholdLines,
              (l) => l.key,
              (
                l,
              ) => svg`<g class="move" transform="translate(0 ${y(l.v)})"><line class="threshold ${l.cls}" x1=${PAD.left} x2=${this.width - PAD.right} y1="0" y2="0"></line>
                <text x=${PAD.left - 6} y="4" text-anchor="end">${formatGlucose(l.v, this.unit)}</text></g>`,
            )}
          </g>
          ${
            this.showNow && Date.now() <= this.toMs
              ? svg`<g class="move" transform="translate(${x(Date.now())} 0)"><line class="now" x1="0" x2="0" y1=${PAD.top} y2=${HEIGHT - PAD.bottom}></line></g>`
              : nothing
          }
          ${
            sel
              ? svg`<line class="cursor" x1=${x(Date.parse(sel.timestamp))} x2=${x(Date.parse(sel.timestamp))} y1=${PAD.top} y2=${HEIGHT - PAD.bottom}></line>`
              : nothing
          }
          <g>
            ${repeat(
              points,
              (p) => p.id,
              (p, i) =>
                svg`<circle class="${classify(p.valueMgDl, t)} ${i === this.selected ? 'selected' : ''}" cx=${x(Date.parse(p.timestamp))} cy=${y(p.valueMgDl)} r=${i === this.selected ? 5.5 : points.length > 600 ? 2.2 : 3.5}></circle>`,
            )}
          </g>
          ${this.renderPrediction(points, x, y)}
          ${hasTreatments ? this.renderTreatments(treatments, points, x, y) : nothing}
        </svg>
        ${
          sel
            ? html`<div
                class="tooltip"
                role="status"
                aria-live="polite"
                ${ref((el) => {
                  // CSSOM writes are allowed by the strict CSP; style attributes are not.
                  const pct = (x(Date.parse(sel.timestamp)) / this.width) * 100;
                  if (el instanceof HTMLElement)
                    el.style.left = `${Math.min(Math.max(pct, 12), 88)}%`;
                })}
              >
                <strong class="numeric">${formatGlucose(sel.valueMgDl, this.unit)}</strong>
                ${this.unit} · ${RANGE_LABEL[classify(sel.valueMgDl, t)].text} ·
                ${formatDateTime(sel.timestamp)}
                ${selTreatments.map(
                  (tr) =>
                    html`<span class="treatment"
                      >${formatTime(tr.timestamp)} · ${describeTreatment(tr)}</span
                    >`,
                )}
                <span class="visually-hidden">${describeReading(sel, this.unit, t)}</span>
              </div>`
            : nothing
        }
      </div>
      <div class="toolbar">
        ${legend}
        <button
          class="flat caption"
          aria-expanded=${this.showTable}
          @click=${() => (this.showTable = !this.showTable)}
        >
          ${this.showTable ? 'Hide table' : 'Show as table'}
        </button>
      </div>
      ${
        this.showTable
          ? html`<div
              class="table-wrap"
              tabindex="0"
              role="region"
              aria-label="${this.label} as table"
            >
              <table>
                <thead>
                  <tr>
                    <th scope="col">Time</th>
                    <th scope="col">Glucose (${this.unit})</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  ${[...points].reverse().map(
                    (p) =>
                      html`<tr>
                        <td><time datetime=${p.timestamp}>${formatDateTime(p.timestamp)}</time></td>
                        <td class="numeric">${formatGlucose(p.valueMgDl, this.unit)}</td>
                        <td>${RANGE_LABEL[classify(p.valueMgDl, t)].text}</td>
                      </tr>`,
                  )}
                </tbody>
              </table>
              ${
                hasTreatments
                  ? html`<table class="treatments-table">
                      <caption class="visually-hidden">
                        Treatments
                      </caption>
                      <thead>
                        <tr>
                          <th scope="col">Time</th>
                          <th scope="col">Treatment</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${[...treatments].reverse().map(
                          (tr) =>
                            html`<tr>
                              <td>
                                <time datetime=${tr.timestamp}
                                  >${formatDateTime(tr.timestamp)}</time
                                >
                              </td>
                              <td>${describeTreatment(tr)}</td>
                            </tr>`,
                        )}
                      </tbody>
                    </table>`
                  : nothing
              }
            </div>`
          : nothing
      }
    `;
  }
}
customElements.define('glucose-chart', GlucoseChart);
