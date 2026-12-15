import { LitElement, css, html, nothing, svg } from 'lit';
import { ref } from 'lit/directives/ref.js';
import { dateTimeFormat } from '../lib/locale.ts';
import { placeAnchor } from '../lib/chart-anchor.ts';
import { SLOT_COUNT, SLOT_HOURS } from '../lib/slots.ts';
import { shared } from '../styles/shared.ts';
import { t } from '../i18n/index.ts';

const PAD = { top: 22, right: 12, bottom: 28, left: 44 };
/** Room on the right for the labels of the limit lines, when there are any. */
const PAD_RIGHT_LABELS = 40;
const HEIGHT = 220;
/** Rounded data end, as in libadwaita's level bars and the chart guidelines. */
const RADIUS = 4;
/** At most this wide, so a few bars on a wide card stay bars rather than blocks. */
const MAX_BAR_PX = 44;
const MIN_TICK_SPACING_PX = 56;

const TIME = dateTimeFormat({ hour: 'numeric', minute: '2-digit' });
const HOUR = dateTimeFormat({ hour: 'numeric' });
const SLOT_MINUTES = SLOT_HOURS * 60;

/** A clock time of day, e.g. "03:00" or "3:00 AM". */
export function slotClock(minute: number): string {
  return TIME.format(new Date(2000, 0, 1, Math.floor(minute / 60) % 24, minute % 60));
}
/** A slot as a time range, e.g. "03:00–06:00". */
export function slotRange(slot: number): string {
  return `${slotClock(slot * SLOT_MINUTES)}–${slotClock(((slot + 1) * SLOT_MINUTES) % 1440)}`;
}

export interface SlotBar {
  /** Height in the chart's own unit; null: not enough data (no bar). */
  value: number | null;
  /** Direct label above the bar. */
  label: string;
  /** Lines of the tooltip, under the slot's time range. */
  tooltip: unknown[];
  /** Drawn in the warning color (e.g. outside the target range); the tooltip says why. */
  warn?: boolean;
}

/**
 * Vertical bars per 3-hour slot of the day (00:00–03:00 … 21:00–24:00), anchored to a zero
 * baseline. Plain SVG like the other charts: one bar per slot with a direct label, a tooltip per
 * slot from pointer or keyboard, and a table alternative. Optionally the target range as a band
 * with its limits as dashed lines. What the bars mean is up to the parent.
 */
export class SlotBars extends LitElement {
  static override properties = {
    bars: { attribute: false },
    yMax: { type: Number },
    band: { attribute: false },
    refLines: { attribute: false },
    ticks: { attribute: false },
    tone: {},
    summary: {},
    tableLabel: {},
    columns: { attribute: false },
    rows: { attribute: false },
    legend: { attribute: false },
    width: { state: true },
    selected: { state: true },
    showTable: { state: true },
  };
  declare bars: SlotBar[];
  declare yMax: number;
  declare band: { from: number; to: number } | null;
  declare refLines: { value: number; label: string }[];
  /** The value axis: gridlines and labels from zero up; the last one is the top (yMax). */
  declare ticks: { value: number; label: string }[];
  /** Bar color: the accent, or the low range color. */
  declare tone: 'accent' | 'low';
  declare summary: string;
  declare tableLabel: string;
  /** Table headers after the time column. */
  declare columns: string[];
  /** Table cells per slot after the time column. */
  declare rows: unknown[][];
  /** Legend for the bar colors; none when every bar means the same. */
  declare legend: { label: string; warn: boolean }[];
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
      }
      svg {
        display: block;
        direction: ltr;
        width: 100%;
        height: ${HEIGHT}px;
        touch-action: pan-y;
      }
      .axis text,
      .value {
        fill: var(--dim-fg-color);
        font-size: 11px;
        font-family: var(--font-family);
        font-variant-numeric: tabular-nums;
      }
      .grid {
        stroke: var(--border-color);
        stroke-width: 1;
      }
      .axis-line {
        stroke: var(--border-color);
        stroke-width: 1;
      }
      .value-grid {
        stroke: var(--border-color);
        stroke-width: 1;
        opacity: 0.5;
      }
      .baseline {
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
      .hover {
        fill: var(--hover-color);
      }
      .bar {
        fill: var(--accent-bg-color);
        transition: opacity var(--transition);
      }
      :host([tone='low']) .bar {
        fill: var(--range-low);
      }
      /* Adwaita's warning color: legible on the card in light and dark (unlike warning_bg). */
      .bar.warn {
        fill: var(--warning-color);
      }
      .has-selection .bar:not(.selected) {
        opacity: 0.55;
      }
      /* A halo in the card's color keeps a label legible where it crosses a limit line. */
      .value {
        paint-order: stroke;
        stroke: var(--card-bg-color);
        stroke-width: 3px;
        stroke-linejoin: round;
      }
      .value.selected {
        fill: var(--view-fg-color);
        font-weight: 700;
      }
      .chart-tooltip span {
        display: block;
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
        width: 10px;
        height: 10px;
        border-radius: 3px;
        margin-inline-end: 5px;
        vertical-align: baseline;
        background: var(--accent-bg-color);
      }
      :host([tone='low']) .legend span::before {
        background: var(--range-low);
      }
      .legend span.warn::before {
        background: var(--warning-color);
      }
      .table-wrap {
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
      @media (forced-colors: active) {
        .bar {
          fill: CanvasText;
        }
      }
    `,
  ];

  constructor() {
    super();
    this.bars = [];
    this.yMax = 1;
    this.band = null;
    this.refLines = [];
    this.ticks = [];
    this.tone = 'accent';
    this.summary = '';
    this.tableLabel = '';
    this.columns = [];
    this.rows = [];
    this.legend = [];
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

  override updated(changed: Map<PropertyKey, unknown>): void {
    // The tone is reflected so the stylesheet can pick the bar color.
    if (changed.has('tone')) this.setAttribute('tone', this.tone);
  }

  /** Right padding: wider when the limit lines are labelled there. */
  private get padRight(): number {
    return this.refLines.length ? PAD_RIGHT_LABELS : PAD.right;
  }

  private geometry() {
    const innerW = Math.max(10, this.width - PAD.left - this.padRight);
    const innerH = HEIGHT - PAD.top - PAD.bottom;
    const slotW = innerW / SLOT_COUNT;
    const barW = Math.max(4, Math.min(MAX_BAR_PX, slotW * 0.62));
    const x = (slot: number) => PAD.left + slot * slotW;
    const y = (v: number) => PAD.top + (1 - Math.min(v, this.yMax) / this.yMax) * innerH;
    return { innerW, slotW, barW, x, y, base: HEIGHT - PAD.bottom };
  }

  /** A bar on the baseline with rounded top corners only. */
  private barPath(cx: number, top: number, w: number, base: number): string {
    const h = base - top;
    if (h <= 0) return '';
    const r = Math.min(RADIUS, w / 2, h);
    const l = cx - w / 2;
    const rt = cx + w / 2;
    return (
      `M${l.toFixed(1)},${base}V${(top + r).toFixed(1)}` +
      `Q${l.toFixed(1)},${top.toFixed(1)} ${(l + r).toFixed(1)},${top.toFixed(1)}` +
      `H${(rt - r).toFixed(1)}Q${rt.toFixed(1)},${top.toFixed(1)} ${rt.toFixed(1)},${(top + r).toFixed(1)}` +
      `V${base}Z`
    );
  }

  private onPointer(e: PointerEvent) {
    const rect = (e.currentTarget as SVGElement).getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * this.width;
    const { slotW } = this.geometry();
    const i = Math.floor((px - PAD.left) / slotW);
    this.selected = i >= 0 && i < SLOT_COUNT ? i : null;
  }

  private onKey(e: KeyboardEvent) {
    const last = SLOT_COUNT - 1;
    const cur = this.selected;
    let next: number | null = null;
    if (e.key === 'ArrowRight') next = cur === null ? 0 : Math.min(last, cur + 1);
    else if (e.key === 'ArrowLeft') next = cur === null ? last : Math.max(0, cur - 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = last;
    else if (e.key === 'Escape') this.selected = null;
    if (next === null) return;
    e.preventDefault();
    this.selected = next;
  }

  override render() {
    const { innerW, slotW, barW, x, y, base } = this.geometry();
    const step =
      [SLOT_MINUTES, 2 * SLOT_MINUTES, 4 * SLOT_MINUTES].find(
        (m) => (m / 1440) * innerW >= MIN_TICK_SPACING_PX,
      ) ?? 720;
    const ticks = Array.from({ length: 1440 / step + 1 }, (_, i) => i * step);
    const tickX = (m: number) => PAD.left + (m / 1440) * innerW;
    const tickAnchor = (m: number) => (m === 0 ? 'start' : m === 1440 ? 'end' : 'middle');
    const sel = this.selected;
    const selBar = sel !== null ? this.bars[sel] : undefined;
    const lines = this.refLines.filter((l) => l.value > 0 && l.value < this.yMax);

    return html`
      <div class="plot">
        <svg
          class=${sel !== null ? 'has-selection' : ''}
          viewBox="0 0 ${this.width} ${HEIGHT}"
          preserveAspectRatio="none"
          role="img"
          tabindex="0"
          aria-label=${this.summary}
          @pointermove=${this.onPointer}
          @pointerdown=${this.onPointer}
          @pointerleave=${() => (this.selected = null)}
          @keydown=${this.onKey}
          @blur=${() => (this.selected = null)}
        >
          ${
            this.band
              ? svg`<rect class="band" x=${PAD.left} y=${y(this.band.to)} width=${innerW}
                  height=${Math.max(0, y(this.band.from) - y(this.band.to))}></rect>`
              : nothing
          }
          ${sel !== null ? svg`<rect class="hover" x=${x(sel)} y=${PAD.top} width=${slotW} height=${base - PAD.top} rx="6"></rect>` : nothing}
          <g class="axis">
            ${this.ticks.map(
              (tk) =>
                svg`${tk.value > 0 ? svg`<line class="value-grid" x1=${PAD.left} x2=${this.width - this.padRight} y1=${y(tk.value)} y2=${y(tk.value)}></line>` : nothing}
                <text x=${PAD.left - 6} y=${y(tk.value) + 4} text-anchor="end">${tk.label}</text>`,
            )}
            <line class="axis-line" x1=${PAD.left} x2=${PAD.left} y1=${PAD.top} y2=${base}></line>
            ${ticks.map(
              (m) =>
                svg`<line class="grid" x1=${tickX(m)} x2=${tickX(m)} y1=${base} y2=${base + 4}></line>
                <text x=${tickX(m)} y=${HEIGHT - 8} text-anchor=${tickAnchor(m)}>${HOUR.format(new Date(2000, 0, 1, (m / 60) % 24))}</text>`,
            )}
            ${lines.map(
              (l) =>
                svg`<line class="threshold" x1=${PAD.left} x2=${this.width - this.padRight} y1=${y(l.value)} y2=${y(l.value)}></line>
                <text x=${this.width - this.padRight + 4} y=${y(l.value) + 4} text-anchor="start">${l.label}</text>`,
            )}
          </g>
          <line
            class="baseline"
            x1=${PAD.left}
            x2=${this.width - this.padRight}
            y1=${base}
            y2=${base}
          ></line>
          ${this.bars.map((b, i) => {
            const cx = x(i) + slotW / 2;
            const top = b.value === null ? base : y(b.value);
            return svg`<path class="bar ${b.warn ? 'warn' : ''} ${i === sel ? 'selected' : ''}" d=${this.barPath(cx, top, barW, base)}></path>
              <text class="value ${i === sel ? 'selected' : ''}" x=${cx} y=${top - 6} text-anchor="middle">${b.label}</text>`;
          })}
        </svg>
        ${
          sel !== null && selBar
            ? html`<span
                  class="chart-anchor"
                  ${ref((el) =>
                    placeAnchor(
                      el,
                      (x(sel) + slotW / 2) / this.width,
                      (selBar.value === null ? base : y(selBar.value)) / HEIGHT,
                    ),
                  )}
                ></span>
                <div class="chart-tooltip" role="status" aria-live="polite">
                  <strong>${slotRange(sel)}</strong>
                  ${selBar.tooltip.map((line) => html`<span>${line}</span>`)}
                </div>`
            : nothing
        }
      </div>
      <div class="toolbar">
        <div class="legend" aria-hidden="true">
          ${this.legend.map((l) => html`<span class=${l.warn ? 'warn' : ''}>${l.label}</span>`)}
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
        this.showTable
          ? html`<div class="table-wrap" tabindex="0" role="region" aria-label=${this.tableLabel}>
              <table>
                <thead>
                  <tr>
                    <th scope="col">${t('chart.time')}</th>
                    ${this.columns.map((c) => html`<th scope="col">${c}</th>`)}
                  </tr>
                </thead>
                <tbody>
                  ${this.rows.map(
                    (cells, i) =>
                      html`<tr>
                        <td>${slotRange(i)}</td>
                        ${cells.map((c) => html`<td class="numeric">${c}</td>`)}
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
customElements.define('slot-bars', SlotBars);
