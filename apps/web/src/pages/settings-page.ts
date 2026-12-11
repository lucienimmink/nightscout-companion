import { LitElement, css, html, nothing } from 'lit';
import { formatGlucose, mmolToMgDl, type GlucoseUnit } from '@nsc/contracts/client';
import { api, ApiError } from '../services/api.ts';
import { PreferencesController, StoreController } from '../state/controllers.ts';
import {
  ACCENTS,
  DEFAULT_THRESHOLDS,
  PREDICTION_MINUTES,
  preferences,
  validThresholds,
  type ThemePreference,
  type Thresholds,
} from '../state/preferences.ts';
import { shared } from '../styles/shared.ts';
import '../components/connection-settings.ts';
import '../components/device-token-settings.ts';
import '../components/passkey-settings.ts';
import '../components/user-settings.ts';

type SectionId = 'glucose' | 'appearance' | 'connection' | 'users' | 'security' | 'apps' | 'about';

/**
 * Settings categories, most used first (GNOME HIG). Like AdwNavigationSplitView: a sidebar
 * next to the selected category on wide screens; on narrow screens the list first, then the
 * category with a back button. The selected category is in the URL hash (/settings#security).
 */
const SECTIONS: { id: SectionId; label: string; subtitle: string; adminOnly?: boolean }[] = [
  { id: 'glucose', label: 'Glucose & data', subtitle: 'Unit, range limits, treatments' },
  { id: 'appearance', label: 'Appearance', subtitle: 'Style and accent color' },
  { id: 'connection', label: 'Connection', subtitle: 'Your Nightscout site' },
  { id: 'users', label: 'Users', subtitle: 'Accounts and roles', adminOnly: true },
  { id: 'security', label: 'Security', subtitle: 'Password and passkeys' },
  { id: 'apps', label: 'Connected apps', subtitle: 'Widgets and devices' },
  { id: 'about', label: 'About', subtitle: 'What this app is, and is not' },
];

export class SettingsPage extends LitElement {
  private store = new StoreController(this);
  private prefs = new PreferencesController(this);
  static override properties = {
    thresholdError: { state: true },
    pwError: { state: true },
    pwDone: { state: true },
    pwBusy: { state: true },
    hashSection: { state: true },
  };
  /** The category named in the URL hash, if any (unchecked: see visibleSections). */
  declare hashSection: string;
  declare thresholdError: string | null;
  declare pwError: string | null;
  declare pwDone: boolean;
  declare pwBusy: boolean;

  static override styles = [
    shared,
    css`
      :host {
        display: grid;
        gap: 20px;
        max-width: 1000px;
        margin: 0 auto;
        width: 100%;
      }
      .split {
        display: grid;
        grid-template-columns: 220px minmax(0, 1fr);
        gap: 28px;
        align-items: start;
      }
      .content {
        display: grid;
        gap: 28px;
        min-width: 0;
      }
      /* Navigation sidebar: plain rows, the selected one highlighted. */
      .sidebar {
        list-style: none;
        margin: 0;
        padding: 0;
        display: grid;
        gap: 2px;
        position: sticky;
        top: 12px;
      }
      .sidebar a {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 9px 12px;
        border-radius: var(--radius-button);
        color: inherit;
        text-decoration: none;
      }
      .sidebar a:hover {
        background: var(--hover-color);
      }
      .sidebar a[aria-current='page'] {
        background: var(--active-color);
        font-weight: 700;
      }
      .sidebar .label {
        flex: 1;
        min-width: 0;
      }
      .sidebar .subtitle,
      .sidebar .chevron,
      .back,
      .narrow-title {
        display: none;
      }
      @media (max-width: 720px) {
        .split {
          grid-template-columns: minmax(0, 1fr);
        }
        /* Collapsed: the list of categories as a boxed list of navigation rows... */
        .sidebar {
          position: static;
          gap: 0;
          background: var(--card-bg-color);
          border-radius: var(--radius-card);
          box-shadow: var(--shadow-card);
          overflow: hidden;
        }
        .sidebar li + li {
          border-top: 1px solid var(--border-color);
        }
        .sidebar a {
          border-radius: 0;
          padding: 12px 14px;
          min-height: 52px;
          box-sizing: border-box;
        }
        .sidebar a[aria-current='page'] {
          background: none;
          font-weight: inherit;
        }
        .sidebar .subtitle {
          display: block;
          font-size: 0.85rem;
          color: var(--dim-fg-color);
        }
        .sidebar .chevron {
          display: block;
          color: var(--dim-fg-color);
        }
        :host(:not([chosen])) .content {
          display: none;
        }
        /* ...and once one is chosen, only that category, with a way back. */
        :host([chosen]) nav {
          display: none;
        }
        :host([chosen]) .back {
          display: inline-flex;
          justify-self: start;
        }
        :host([chosen]) .narrow-title {
          display: inline;
        }
        :host([chosen]) .wide-title {
          display: none;
        }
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
    this.hashSection = location.hash.slice(1);
  }

  private onHistory = () => {
    this.hashSection = location.hash.slice(1);
  };

  override connectedCallback(): void {
    super.connectedCallback();
    window.addEventListener('popstate', this.onHistory);
    window.addEventListener('hashchange', this.onHistory);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener('popstate', this.onHistory);
    window.removeEventListener('hashchange', this.onHistory);
  }

  private visibleSections() {
    const isAdmin = this.store.value.session?.user?.role === 'admin';
    return SECTIONS.filter((x) => isAdmin || !x.adminOnly);
  }

  private open(e: MouseEvent, id: SectionId) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    if (this.hashSection === id) return;
    // Remember that this came from the list, so "back" can return to it in history.
    history.pushState({ settingsList: true }, '', `#${id}`);
    this.hashSection = id;
    window.scrollTo({ top: 0 });
  }

  /** Narrow screens: from a category back to the list of categories. */
  private back() {
    if ((history.state as { settingsList?: boolean } | null)?.settingsList) {
      history.back();
    } else {
      history.replaceState(null, '', location.pathname);
      this.hashSection = '';
    }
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

  /** Where these settings live: the account (all devices), unless saving it failed. */
  private syncNote() {
    switch (preferences.syncState) {
      case 'unsaved':
        return html`<p class="caption" role="status">
          Not saved to your account yet; this device uses your changes for now. They are saved when
          the server can be reached again.
        </p>`;
      case 'off':
        return nothing;
      default:
        return html`<p class="caption dim">
          Saved to your account: all your devices use the same settings.
        </p>`;
    }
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

  private renderSection(id: SectionId) {
    const p = this.prefs.value;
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

    switch (id) {
      case 'glucose':
        return html`
          <section class="stack" aria-labelledby="units-h">
            <h2 id="units-h" class="title-4">Glucose display</h2>
            ${this.syncNote()}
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
                ${thresholdRow('urgentHigh', 'Urgent high above')}
                ${thresholdRow('high', 'High above')} ${thresholdRow('low', 'Low below')}
                ${thresholdRow('urgentLow', 'Urgent low below')}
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

          <section class="stack" aria-labelledby="pred-h">
            <h2 id="pred-h" class="title-4">Prediction</h2>
            <ul class="boxed-list">
              ${this.switchRow(
                'sw-prediction',
                'Show prediction',
                'An estimate of the coming glucose values on the dashboard chart, from the last two readings. It knows nothing about food, insulin or exercise. Do not use it for treatment decisions.',
                p.showPrediction,
                (v) => preferences.update({ showPrediction: v }),
              )}
              ${
                p.showPrediction
                  ? html`<li>
                      <span class="row-title" id="pred-window-l"
                        >Prediction window<span class="subtitle">At most 2 hours ahead.</span></span
                      >
                      <div class="linked" role="group" aria-labelledby="pred-window-l">
                        ${PREDICTION_MINUTES.map(
                          (m) =>
                            html`<button
                              aria-pressed=${p.predictionMinutes === m}
                              @click=${() => preferences.update({ predictionMinutes: m })}
                            >
                              ${m < 60 ? `${m} min` : `${m / 60} h`}
                            </button>`,
                        )}
                      </div>
                    </li>`
                  : nothing
              }
            </ul>
          </section>
        `;
      case 'appearance':
        return html`
          <section class="stack" aria-labelledby="look-h">
            <h2 id="look-h" class="title-4">Appearance</h2>
            ${this.syncNote()}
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
        `;
      case 'connection':
        return html`<connection-settings></connection-settings>`;
      case 'users':
        return html`<user-settings
          .me=${this.store.value.session?.user?.username ?? ''}
        ></user-settings>`;
      case 'security':
        return html`
          <section class="stack" aria-labelledby="account-h">
            <div class="group-header">
              <h2 id="account-h" class="title-4">Password</h2>
              <p class="caption dim" id="account-d">
                Change the password of
                ${this.store.value.session?.user?.username ?? 'this account'}. The new password
                needs at least 12 characters. Your other sessions are signed out.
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

          <passkey-settings></passkey-settings>
        `;
      case 'apps':
        return html`<device-token-settings></device-token-settings>`;
      case 'about':
        return html`
          <section class="stack" aria-labelledby="about-h">
            <h2 id="about-h" class="title-4">About</h2>
            <p class="dim">
              Nightscout Companion is a read-only view on your Nightscout data. It does not give
              medical advice, does not replace your CGM app, pump or Nightscout alarms, and must not
              be used for treatment decisions.
            </p>
          </section>
        `;
    }
  }

  /** The category in the URL, if it is one this user can open. */
  private chosenSection() {
    return this.visibleSections().find((x) => x.id === this.hashSection);
  }

  override willUpdate(): void {
    this.toggleAttribute('chosen', !!this.chosenSection());
  }

  override render() {
    const sections = this.visibleSections();
    const current = this.chosenSection() ?? sections[0]!;
    return html`
      <button class="flat back" @click=${() => this.back()}>‹ Settings</button>
      <h1 class="title-2">
        <span class="wide-title">Settings</span><span class="narrow-title">${current.label}</span>
      </h1>
      <div class="split">
        <nav aria-label="Settings categories">
          <ul class="sidebar">
            ${sections.map(
              (x) =>
                html`<li>
                  <a
                    href="#${x.id}"
                    aria-current=${x.id === current.id ? 'page' : 'false'}
                    @click=${(e: MouseEvent) => this.open(e, x.id)}
                    ><span class="label">${x.label}<span class="subtitle">${x.subtitle}</span></span
                    ><span class="chevron" aria-hidden="true">›</span></a
                  >
                </li>`,
            )}
          </ul>
        </nav>
        <div class="content" aria-label=${current.label} role="region">
          ${this.renderSection(current.id)}
        </div>
      </div>
    `;
  }
}
customElements.define('settings-page', SettingsPage);
