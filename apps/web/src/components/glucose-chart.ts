import { LitElement, css, html, nothing, svg } from 'lit';
import { ref } from 'lit/directives/ref.js';
import { formatGlucose, type GlucoseReading, type GlucoseUnit } from '@nsc/contracts/client';
import {
  classify,
  describeReading,
  formatDateTime,
  formatTime,
  RANGE_LABEL,
} from '../lib/glucose.ts';
import { DEFAULT_THRESHOLDS, type Thresholds } from '../state/preferences.ts';
import { shared } from '../styles/shared.ts';

const PAD = { top: 12, right: 12, bottom: 28, left: 44 };
const HEIGHT = 280;

/**
 * Accessible glucose scatter plot in plain SVG. Readings are drawn as dots, never joined
 * across gaps, so missing data stays visible. Keyboard: focus the chart, then use the arrow
 * keys, Home and End. A data table alternative is available.
 */
export class GlucoseChart extends LitElement {
  static override properties = {
    readings: { attribute: false },
    unit: {},
    thresholds: { attribute: false },
    fromMs: { type: Number },
    toMs: { type: Number },
    label: {},
    showNow: { type: Boolean },
    width: { state: true },
    selected: { state: true },
    showTable: { state: true },
  };
  declare readings: GlucoseReading[];
  declare unit: GlucoseUnit;
  declare thresholds: Thresholds;
  declare fromMs: number;
  declare toMs: number;
  declare label: string;
  declare showNow: boolean;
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
    this.fromMs = Date.now() - 6 * 3600_000;
    this.toMs = Date.now();
    this.label = 'Glucose chart';
    this.showNow = false;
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

  private scales(points: GlucoseReading[]) {
    const max = Math.max(this.thresholds.urgentHigh + 30, ...points.map((p) => p.valueMgDl + 15));
    const min = Math.min(40, ...points.map((p) => p.valueMgDl - 10));
    const innerW = Math.max(10, this.width - PAD.left - PAD.right);
    const innerH = HEIGHT - PAD.top - PAD.bottom;
    const x = (ms: number) => PAD.left + ((ms - this.fromMs) / (this.toMs - this.fromMs)) * innerW;
    const y = (mg: number) => PAD.top + (1 - (mg - min) / (max - min)) * innerH;
    return { x, y, min, max, innerW, innerH };
  }

  private timeTicks(): number[] {
    const span = this.toMs - this.fromMs;
    const hour = 3600_000;
    const step =
      span <= 6 * hour
        ? hour
        : span <= 12 * hour
          ? 2 * hour
          : span <= 24 * hour
            ? 3 * hour
            : span <= 72 * hour
              ? 12 * hour
              : 24 * hour;
    const start = new Date(this.fromMs);
    start.setMinutes(0, 0, 0);
    if (step >= 24 * hour) start.setHours(0);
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

  override render() {
    const points = this.visible;
    if (this.selected !== null && this.selected >= points.length) this.selected = null;
    const legend = html`<div class="legend" aria-hidden="true">
      ${(['urgent-low', 'low', 'in-range', 'high', 'urgent-high'] as const).map(
        (c) => html`<span class="lg-${c}">${RANGE_LABEL[c].text}</span>`,
      )}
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
    const summary = `${this.label}. ${points.length} readings from ${formatDateTime(points[0]!.timestamp)} to ${formatDateTime(points.at(-1)!.timestamp)}. Lowest ${formatGlucose(Math.min(...values), this.unit)}, highest ${formatGlucose(Math.max(...values), this.unit)} ${this.unit}. Use the arrow keys to explore readings.`;
    const thresholdLines = [
      { v: t.urgentLow, cls: 't-urgent' },
      { v: t.low, cls: 't-target' },
      { v: t.high, cls: 't-target' },
      { v: t.urgentHigh, cls: 't-urgent' },
    ].filter((l) => l.v > min && l.v < max);

    return html`
      <div class="plot">
        <svg
          viewBox="0 0 ${this.width} ${HEIGHT}"
          preserveAspectRatio="none"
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
            ${this.timeTicks().map(
              (
                tick,
              ) => svg`<line class="grid" x1=${x(tick)} x2=${x(tick)} y1=${PAD.top} y2=${HEIGHT - PAD.bottom}></line>
                <text x=${x(tick)} y=${HEIGHT - 8} text-anchor="middle">${this.toMs - this.fromMs > 48 * 3600_000 ? new Date(tick).toLocaleDateString([], { weekday: 'short', day: 'numeric' }) : formatTime(new Date(tick).toISOString())}</text>`,
            )}
            ${thresholdLines.map(
              (
                l,
              ) => svg`<line class="threshold ${l.cls}" x1=${PAD.left} x2=${this.width - PAD.right} y1=${y(l.v)} y2=${y(l.v)}></line>
                <text x=${PAD.left - 6} y=${y(l.v) + 4} text-anchor="end">${formatGlucose(l.v, this.unit)}</text>`,
            )}
          </g>
          ${
            this.showNow && Date.now() <= this.toMs
              ? svg`<line class="now" x1=${x(Date.now())} x2=${x(Date.now())} y1=${PAD.top} y2=${HEIGHT - PAD.bottom}></line>`
              : nothing
          }
          ${
            sel
              ? svg`<line class="cursor" x1=${x(Date.parse(sel.timestamp))} x2=${x(Date.parse(sel.timestamp))} y1=${PAD.top} y2=${HEIGHT - PAD.bottom}></line>`
              : nothing
          }
          <g>
            ${points.map(
              (p, i) =>
                svg`<circle class="${classify(p.valueMgDl, t)} ${i === this.selected ? 'selected' : ''}" cx=${x(Date.parse(p.timestamp))} cy=${y(p.valueMgDl)} r=${i === this.selected ? 5.5 : points.length > 600 ? 2.2 : 3.5}></circle>`,
            )}
          </g>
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
            </div>`
          : nothing
      }
    `;
  }
}
customElements.define('glucose-chart', GlucoseChart);
