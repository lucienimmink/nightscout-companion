import { LitElement, css, html, nothing } from 'lit';
import { formatGlucose, mmolToMgDl, type GlucoseUnit } from '@nsc/contracts/client';
import { PreferencesController, StoreController } from '../state/controllers.ts';
import {
  ACCENTS,
  DEFAULT_THRESHOLDS,
  preferences,
  validThresholds,
  type ThemePreference,
  type Thresholds,
} from '../state/preferences.ts';
import { shared } from '../styles/shared.ts';
import '../components/connection-settings.ts';

export class SettingsPage extends LitElement {
  private store = new StoreController(this);
  private prefs = new PreferencesController(this);
  static override properties = { thresholdError: { state: true } };
  declare thresholdError: string | null;

  static override styles = [
    shared,
    css`
      :host {
        display: grid;
        gap: 28px;
        max-width: 760px;
        margin: 0 auto;
        width: 100%;
      }
      .swatches {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
      .swatch {
        width: 32px;
        height: 32px;
        min-height: 0;
        padding: 0;
        border-radius: 50%;
        background: var(--c);
        border: 2px solid transparent;
      }
      .swatch-blue {
        --c: #3584e4;
      }
      .swatch-teal {
        --c: #2190a4;
      }
      .swatch-green {
        --c: #3a944a;
      }
      .swatch-yellow {
        --c: #c88800;
      }
      .swatch-orange {
        --c: #ed5b00;
      }
      .swatch-red {
        --c: #e62d42;
      }
      .swatch-pink {
        --c: #d56199;
      }
      .swatch-purple {
        --c: #9141ac;
      }
      .swatch-slate {
        --c: #6f8396;
      }
      .swatch:hover {
        background: var(--c);
        filter: brightness(1.08);
      }
      .swatch[aria-checked='true'] {
        box-shadow:
          0 0 0 2px var(--view-bg-color),
          0 0 0 4px var(--c);
      }
      .thresholds {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
        gap: 12px;
      }
      .row select {
        width: auto;
      }
    `,
  ];

  constructor() {
    super();
    this.thresholdError = null;
  }

  private setThreshold(key: keyof Thresholds, raw: string, unit: GlucoseUnit) {
    const n = Number(raw.replace(',', '.'));
    if (!Number.isFinite(n)) return;
    const mg = unit === 'mg/dL' ? Math.round(n) : mmolToMgDl(n);
    const next = { ...this.prefs.value.thresholds, [key]: mg };
    if (!validThresholds(next)) {
      this.thresholdError = 'Limits must increase: urgent low < low < high < urgent high.';
      return;
    }
    this.thresholdError = null;
    preferences.update({ thresholds: next });
  }

  override render() {
    const p = this.prefs.value;
    const isAdmin = this.store.value.session?.user?.role === 'admin';
    const thresholdField = (key: keyof Thresholds, label: string) =>
      html`<div class="field">
        <label for="t-${key}">${label}</label>
        <input
          id="t-${key}"
          type="number"
          inputmode="decimal"
          step=${p.unit === 'mg/dL' ? '1' : '0.1'}
          .value=${formatGlucose(p.thresholds[key], p.unit)}
          @change=${(e: Event) => this.setThreshold(key, (e.target as HTMLInputElement).value, p.unit)}
        />
      </div>`;

    return html`
      <h1 class="title-2">Settings</h1>
      ${isAdmin ? html`<connection-settings></connection-settings>` : nothing}

      <section class="stack" aria-labelledby="look-h">
        <h2 id="look-h" class="title-4">Appearance</h2>
        <ul class="boxed-list">
          <li>
            <span class="row-title" id="theme-l">Style</span>
            <div class="linked" role="group" aria-labelledby="theme-l">
              ${(['system', 'light', 'dark'] as ThemePreference[]).map(
                (t) =>
                  html`<button
                    aria-pressed=${p.theme === t}
                    @click=${() => preferences.update({ theme: t })}
                  >
                    ${t === 'system' ? 'Follow system' : t === 'light' ? 'Light' : 'Dark'}
                  </button>`,
              )}
            </div>
          </li>
          <li>
            <span class="row-title" id="accent-l">Accent color</span>
            <div class="swatches" role="radiogroup" aria-labelledby="accent-l">
              ${ACCENTS.map(
                (a) =>
                  html`<button
                    class="swatch swatch-${a}"
                    role="radio"
                    aria-checked=${p.accent === a}
                    aria-label=${a}
                    title=${a}
                    @click=${() => preferences.update({ accent: a })}
                  ></button>`,
              )}
            </div>
          </li>
        </ul>
      </section>

      <section class="stack" aria-labelledby="units-h">
        <h2 id="units-h" class="title-4">Glucose display</h2>
        <ul class="boxed-list">
          <li>
            <span class="row-title" id="unit-l"
              >Unit<span class="subtitle"
                >Values are stored in mg/dL; mmol/L is shown with one decimal (÷ 18).</span
              ></span
            >
            <div class="linked" role="group" aria-labelledby="unit-l">
              ${(['mmol/L', 'mg/dL'] as GlucoseUnit[]).map(
                (u) =>
                  html`<button
                    aria-pressed=${p.unit === u}
                    @click=${() => preferences.update({ unit: u })}
                  >
                    ${u}
                  </button>`,
              )}
            </div>
          </li>
        </ul>
        <div class="card stack">
          <div>
            <h3 class="heading">Range limits (${p.unit})</h3>
            <p class="caption dim">
              Only used for colors and labels in this app. They do not change your Nightscout
              settings or alarms.
            </p>
          </div>
          <div class="thresholds">
            ${thresholdField('urgentLow', 'Urgent low below')} ${thresholdField('low', 'Low below')}
            ${thresholdField('high', 'High above')}
            ${thresholdField('urgentHigh', 'Urgent high above')}
          </div>
          ${this.thresholdError ? html`<p class="error-text" role="alert">${this.thresholdError}</p>` : nothing}
          <div>
            <button
              class="flat"
              @click=${() => {
                this.thresholdError = null;
                preferences.update({ thresholds: DEFAULT_THRESHOLDS });
              }}
            >
              Reset to defaults
            </button>
          </div>
        </div>
      </section>

      <section class="stack" aria-labelledby="about-h">
        <h2 id="about-h" class="title-4">About</h2>
        <p class="dim">
          Nightscout Companion is a read-only view on your Nightscout data. It does not give medical
          advice, does not replace your CGM app, pump or Nightscout alarms, and must not be used for
          treatment decisions.
        </p>
      </section>
    `;
  }
}
customElements.define('settings-page', SettingsPage);
