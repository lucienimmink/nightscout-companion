import { LitElement, css, html, nothing } from 'lit';
import { formatGlucose, mmolToMgDl, type GlucoseUnit } from '@nsc/contracts/client';
import { api, ApiError } from '../services/api.ts';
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
  static override properties = {
    thresholdError: { state: true },
    pwError: { state: true },
    pwDone: { state: true },
    pwBusy: { state: true },
  };
  declare thresholdError: string | null;
  declare pwError: string | null;
  declare pwDone: boolean;
  declare pwBusy: boolean;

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
      /* AdwSpinRow-like: title on the left, a compact number entry on the right. */
      .spin-row input {
        flex: none;
        width: 96px;
        text-align: right;
        font-variant-numeric: tabular-nums;
      }
      .spin-row .unit {
        flex: none;
        min-width: 52px;
        color: var(--dim-fg-color);
      }
      /* Group header with a suffix button, like AdwPreferencesGroup's header-suffix. */
      .group-header.with-suffix {
        grid-template-columns: 1fr auto;
        align-items: end;
        column-gap: 12px;
      }
      .group-header.with-suffix > button {
        grid-column: 2;
        grid-row: 1 / span 2;
        align-self: center;
      }
      .row select {
        width: auto;
      }
    `,
  ];

  constructor() {
    super();
    this.thresholdError = null;
    this.pwError = null;
    this.pwDone = false;
    this.pwBusy = false;
  }

  private async changePassword(e: SubmitEvent) {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const data = new FormData(form);
    const currentPassword = String(data.get('current') ?? '');
    const newPassword = String(data.get('new') ?? '');
    const repeat = String(data.get('repeat') ?? '');
    this.pwDone = false;
    if (!currentPassword) {
      this.pwError = 'Enter your current password.';
      return;
    }
    if (newPassword.length < 12) {
      this.pwError = 'The new password must be at least 12 characters.';
      return;
    }
    if (newPassword !== repeat) {
      this.pwError = 'The new passwords do not match.';
      return;
    }
    this.pwBusy = true;
    this.pwError = null;
    try {
      await api.changePassword({ currentPassword, newPassword });
      form.reset();
      this.pwDone = true;
    } catch (err) {
      this.pwError =
        err instanceof ApiError && err.status === 403
          ? 'The current password is not correct.'
          : err instanceof ApiError
            ? err.message
            : 'Could not change the password.';
    } finally {
      this.pwBusy = false;
    }
  }

  private switchRow(
    id: string,
    title: string,
    subtitle: string,
    checked: boolean,
    set: (v: boolean) => void,
  ) {
    return html`<li>
      <span class="row-title"
        ><span id="${id}-l">${title}</span
        ><span class="subtitle" id="${id}-d">${subtitle}</span></span
      >
      <button
        class="switch"
        role="switch"
        aria-checked=${checked}
        aria-labelledby="${id}-l"
        aria-describedby="${id}-d"
        @click=${() => set(!checked)}
      ></button>
    </li>`;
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
    const thresholdRow = (key: keyof Thresholds, label: string) =>
      html`<li class="spin-row">
        <label class="row-title" for="t-${key}">${label}</label>
        <input
          id="t-${key}"
          type="number"
          inputmode="decimal"
          step=${p.unit === 'mg/dL' ? '1' : '0.1'}
          aria-describedby="range-d"
          aria-invalid=${this.thresholdError ? 'true' : 'false'}
          .value=${formatGlucose(p.thresholds[key], p.unit)}
          @change=${(e: Event) => this.setThreshold(key, (e.target as HTMLInputElement).value, p.unit)}
        />
        <span class="unit" aria-hidden="true">${p.unit}</span>
      </li>`;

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
        <div class="stack-tight">
          <div class="group-header with-suffix">
            <h3 class="heading" id="range-h">Range limits</h3>
            <p class="caption dim" id="range-d">
              Only used for colors and labels in this app. They do not change your Nightscout
              settings or alarms.
            </p>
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
          <ul class="boxed-list" aria-labelledby="range-h">
            ${thresholdRow('urgentHigh', 'Urgent high above')} ${thresholdRow('high', 'High above')}
            ${thresholdRow('low', 'Low below')} ${thresholdRow('urgentLow', 'Urgent low below')}
          </ul>
          ${this.thresholdError ? html`<p class="error-text caption" role="alert">${this.thresholdError}</p>` : nothing}
        </div>
      </section>

      <section class="stack" aria-labelledby="data-h">
        <h2 id="data-h" class="title-4">Data</h2>
        <ul class="boxed-list">
          ${this.switchRow(
            'sw-treatments',
            'Show treatments',
            'Carbs and insulin from Nightscout, shown as markers in the charts. Read-only.',
            p.showTreatments,
            (v) => preferences.update({ showTreatments: v }),
          )}
          ${this.switchRow(
            'sw-offline',
            'Keep last data on this device',
            'Lets you view the most recent data, clearly marked with its age, when the server cannot be reached. Removed when you sign out.',
            p.keepOfflineCopy,
            (v) => preferences.update({ keepOfflineCopy: v }),
          )}
        </ul>
      </section>

      <section class="stack" aria-labelledby="account-h">
        <div class="group-header">
          <h2 id="account-h" class="title-4">Account</h2>
          <p class="caption dim" id="account-d">
            Change the password of ${this.store.value.session?.user?.username ?? 'this account'}.
            The new password needs at least 12 characters. Your other sessions are signed out.
          </p>
        </div>
        <form class="stack" @submit=${this.changePassword} novalidate>
          <input
            type="text"
            name="username"
            autocomplete="username"
            .value=${this.store.value.session?.user?.username ?? ''}
            hidden
          />
          <ul class="boxed-list" aria-label="Change password">
            <li class="entry-row">
              <input
                id="pw-current"
                name="current"
                type="password"
                autocomplete="current-password"
                placeholder=" "
                required
              />
              <label for="pw-current">Current password</label>
            </li>
            <li class="entry-row">
              <input
                id="pw-new"
                name="new"
                type="password"
                autocomplete="new-password"
                placeholder=" "
                required
                minlength="12"
                aria-describedby="account-d"
              />
              <label for="pw-new">New password</label>
            </li>
            <li class="entry-row">
              <input
                id="pw-repeat"
                name="repeat"
                type="password"
                autocomplete="new-password"
                placeholder=" "
                required
              />
              <label for="pw-repeat">Repeat new password</label>
            </li>
          </ul>
          ${this.pwError ? html`<p class="error-text" role="alert">${this.pwError}</p>` : nothing}
          ${
            this.pwDone
              ? html`<div class="banner success" role="status">
                  <span class="icon" aria-hidden="true">✓</span>
                  <span>Password changed. Other sessions were signed out.</span>
                </div>`
              : nothing
          }
          <div class="group-actions">
            <button class="suggested" type="submit" ?disabled=${this.pwBusy}>
              Change password
            </button>
          </div>
        </form>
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
