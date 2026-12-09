import { LitElement, css, html, nothing } from 'lit';
import type { TrendDirection } from '@nsc/contracts/client';
import { TREND } from '../lib/glucose.ts';

/** Trend arrow with an accessible text label. Renders nothing without a validated direction. */
export class GlucoseTrend extends LitElement {
  static override properties = { direction: {}, dimmed: { type: Boolean } };
  declare direction: TrendDirection | undefined;
  declare dimmed: boolean;

  static override styles = css`
    :host {
      display: inline-flex;
      align-items: center;
    }
    .arrow {
      font-size: 1em;
      line-height: 1;
    }
    :host([dimmed]) .arrow {
      opacity: 0.45;
    }
  `;

  constructor() {
    super();
    this.dimmed = false;
  }

  override render() {
    if (!this.direction) return nothing;
    const t = TREND[this.direction];
    return html`<span class="arrow" role="img" aria-label="Trend: ${t.label}" title=${t.label}
      >${t.arrow}</span
    >`;
  }
}
customElements.define('glucose-trend', GlucoseTrend);
