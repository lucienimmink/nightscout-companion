import { LitElement, css, html, nothing } from 'lit';
import type { PumpStatus } from '@nsc/contracts/client';
import { formatAge, formatDateTime } from '../lib/glucose.ts';
import { numberFormat } from '../lib/locale.ts';
import { batteryLeft, currentPump, daysAndHours, isAging, latestPumpData } from '../lib/pump.ts';
import { shared } from '../styles/shared.ts';
import { t } from '../i18n/index.ts';

const WHOLE = numberFormat({ maximumFractionDigits: 0 });
const DECIMALS = numberFormat({ maximumFractionDigits: 2 });

/** Read-only pump, loop, infusion set and sensor details. What is not reported is left out. */
export class PumpStatusView extends LitElement {
  static override properties = {
    status: { attribute: false },
    now: { type: Number },
  };
  declare status: PumpStatus | null;
  declare now: number;

  static override styles = [
    shared,
    css`
      :host {
        display: block;
      }
      .head {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 4px 12px;
      }
      .suspended {
        font-size: 0.85rem;
        font-weight: 700;
        padding: 2px 10px;
        border-radius: var(--radius-pill);
        background: var(--hover-color);
      }
      dl {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
        gap: 12px 16px;
        margin: 12px 0 0;
      }
      dt {
        font-size: 0.85rem;
        color: var(--dim-fg-color);
      }
      dd {
        margin: 0;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
      }
      dd .age {
        display: block;
        font-weight: 400;
      }
    `,
  ];

  constructor() {
    super();
    this.status = null;
    this.now = Date.now();
  }

  /** `at` is given for values that go out of date: their age is shown once it matters. */
  private item(label: string, value: string, at?: string) {
    return html`<div data-testid="pump-item">
      <dt>${label}</dt>
      <dd>
        ${value}
        ${
          at && isAging(at, this.now)
            ? html`<span class="age caption dim">${formatAge(at, this.now)}</span>`
            : nothing
        }
      </dd>
    </div>`;
  }

  private duration({ days, hours }: { days: number; hours: number }) {
    return days > 0 ? t('pump.daysHours', { days, hours }) : t('pump.hours', { hours });
  }

  private changed(label: string, at: string) {
    const text = this.duration(daysAndHours(at, this.now));
    return html`<div data-testid="pump-item">
      <dt>${label}</dt>
      <dd><time datetime=${at} title=${formatDateTime(at)}>${text}</time></dd>
    </div>`;
  }

  private battery(pump: NonNullable<PumpStatus['pump']>) {
    if (pump.batteryPercent !== undefined) {
      const value = t('common.percent', { value: WHOLE.format(pump.batteryPercent) });
      return this.item(t('pump.battery'), value, pump.at);
    }
    if (pump.batteryVolts !== undefined) {
      const value = `${DECIMALS.format(pump.batteryVolts)} V`;
      return this.item(t('pump.battery'), value, pump.at);
    }
    return nothing;
  }

  override render() {
    if (!this.status) return nothing;
    const status = currentPump(this.status, this.now);
    const { pump, iob, cob, siteChangedAt, insulinChangedAt, sensorChangedAt } = status;
    const dataAt = latestPumpData(status);
    const reservoir = pump?.reservoirUnits;
    const left = batteryLeft(status, this.now);
    return html`<section class="card" aria-labelledby="pump-h">
      <div class="head">
        <h2 id="pump-h" class="heading">${t('pump.title')}</h2>
        ${pump?.suspended ? html`<span class="suspended">${t('pump.suspended')}</span>` : nothing}
      </div>
      <dl>
        ${
          iob
            ? this.item(
                t('pump.iob'),
                t('pump.units', { amount: DECIMALS.format(iob.units) }),
                iob.at,
              )
            : nothing
        }
        ${
          cob
            ? this.item(t('pump.cob'), t('pump.grams', { amount: WHOLE.format(cob.grams) }), cob.at)
            : nothing
        }
        ${
          pump && reservoir !== undefined
            ? this.item(
                t('pump.reservoir'),
                t('pump.units', {
                  amount: `${WHOLE.format(reservoir)}${pump.reservoirAtLeast ? '+' : ''}`,
                }),
                pump.at,
              )
            : nothing
        }
        ${pump ? this.battery(pump) : nothing}
        ${
          pump && left
            ? this.item(t('pump.batteryLeft'), `≈ ${this.duration(left)}`, pump.at)
            : nothing
        }
        ${
          dataAt
            ? html`<div data-testid="pump-item">
                <dt>${t('pump.latestData')}</dt>
                <dd>
                  <time datetime=${dataAt} title=${formatDateTime(dataAt)}
                    >${formatAge(dataAt, this.now)}</time
                  >
                </dd>
              </div>`
            : nothing
        }
        ${insulinChangedAt ? this.changed(t('pump.reservoirFilled'), insulinChangedAt) : nothing}
        ${siteChangedAt ? this.changed(t('pump.site'), siteChangedAt) : nothing}
        ${sensorChangedAt ? this.changed(t('pump.sensor'), sensorChangedAt) : nothing}
      </dl>
    </section>`;
  }
}
customElements.define('pump-status', PumpStatusView);
