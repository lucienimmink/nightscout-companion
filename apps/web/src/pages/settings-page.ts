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
import '../components/app-update.ts';
import '../components/connection-settings.ts';
import '../components/device-token-settings.ts';
import '../components/passkey-settings.ts';
import '../components/storage-settings.ts';
import '../components/user-settings.ts';
import { t, LANGUAGES, resolveLanguage, type MessageKey } from '../i18n/index.ts';

type SectionId =
  'glucose' | 'appearance' | 'connection' | 'storage' | 'users' | 'security' | 'apps' | 'about';

/**
 * Settings categories, most used first (GNOME HIG). Like AdwNavigationSplitView: a sidebar
 * next to the selected category on wide screens; on narrow screens the list first, then the
 * category with a back button. The selected category is in the URL hash (/settings#security).
 */
const SECTIONS: { id: SectionId; adminOnly?: boolean }[] = [
  { id: 'glucose' },
  { id: 'appearance' },
  { id: 'connection' },
  { id: 'storage' },
  { id: 'users', adminOnly: true },
  { id: 'security' },
  { id: 'apps' },
  { id: 'about' },
];
const label = (id: SectionId) => t(`settings.${id}`);
const subtitle = (id: SectionId) => t(`settings.${id}Sub` as MessageKey);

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
      select.language {
        flex: none;
        width: auto;
        max-width: 55%;
      }
      .spin-row input {
        flex: none;
        width: 96px;
        text-align: end;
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
      this.pwError = t('settings.pwEnterCurrent');
      return;
    }
    if (newPassword.length < 12) {
      this.pwError = t('settings.pwTooShort');
      return;
    }
    if (newPassword !== repeat) {
      this.pwError = t('settings.pwMismatch');
      return;
    }
    this.pwBusy = true;
    this.pwError = null;
    try {
      await api.changePassword({ currentPassword, newPassword });
      form.reset();
      this.pwDone = true;
    } catch (err) {
      this.pwError = err instanceof ApiError ? err.message : t('settings.pwFailed');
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
        return html`<p class="caption" role="status">${t('settings.unsaved')}</p>`;
      case 'off':
        return nothing;
      default:
        return html`<p class="caption dim">${t('settings.saved')}</p>`;
    }
  }

  private setThreshold(key: keyof Thresholds, raw: string, unit: GlucoseUnit) {
    const n = Number(raw.replace(',', '.'));
    if (!Number.isFinite(n)) return;
    const mg = unit === 'mg/dL' ? Math.round(n) : mmolToMgDl(n);
    const next = { ...this.prefs.value.thresholds, [key]: mg };
    if (!validThresholds(next)) {
      this.thresholdError = t('settings.limitsOrder');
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
            <h2 id="units-h" class="title-4">${t('settings.glucoseDisplay')}</h2>
            ${this.syncNote()}
            <ul class="boxed-list">
              <li>
                <span class="row-title" id="unit-l"
                  >${t('settings.unit')}<span class="subtitle"
                    >${t('settings.unitHint')}</span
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
                <h3 class="heading" id="range-h">${t('settings.rangeLimits')}</h3>
                <p class="caption dim" id="range-d">${t('settings.rangeHint')}</p>
                <button
                  class="flat"
                  @click=${() => {
                    this.thresholdError = null;
                    preferences.update({ thresholds: DEFAULT_THRESHOLDS });
                  }}
                >
                  ${t('settings.resetDefaults')}
                </button>
              </div>
              <ul class="boxed-list" aria-labelledby="range-h">
                ${thresholdRow('urgentHigh', t('settings.urgentHighAbove'))}
                ${thresholdRow('high', t('settings.highAbove'))}
                ${thresholdRow('low', t('settings.lowBelow'))}
                ${thresholdRow('urgentLow', t('settings.urgentLowBelow'))}
              </ul>
              ${this.thresholdError ? html`<p class="error-text caption" role="alert">${this.thresholdError}</p>` : nothing}
            </div>
          </section>

          <section class="stack" aria-labelledby="data-h">
            <h2 id="data-h" class="title-4">${t('settings.data')}</h2>
            <ul class="boxed-list">
              ${this.switchRow(
                'sw-treatments',
                t('settings.showTreatments'),
                t('settings.showTreatmentsHint'),
                p.showTreatments,
                (v) => preferences.update({ showTreatments: v }),
              )}
              ${this.switchRow(
                'sw-offline',
                t('settings.keepOffline'),
                t('settings.keepOfflineHint'),
                p.keepOfflineCopy,
                (v) => preferences.update({ keepOfflineCopy: v }),
              )}
            </ul>
          </section>

          <section class="stack" aria-labelledby="pred-h">
            <h2 id="pred-h" class="title-4">${t('settings.prediction')}</h2>
            <ul class="boxed-list">
              ${this.switchRow(
                'sw-prediction',
                t('settings.showPrediction'),
                t('settings.showPredictionHint'),
                p.showPrediction,
                (v) => preferences.update({ showPrediction: v }),
              )}
              ${
                p.showPrediction
                  ? html`<li>
                      <span class="row-title" id="pred-window-l"
                        >${t('settings.predictionWindow')}<span class="subtitle"
                          >${t('settings.predictionWindowHint')}</span
                        ></span
                      >
                      <div class="linked" role="group" aria-labelledby="pred-window-l">
                        ${PREDICTION_MINUTES.map(
                          (m) =>
                            html`<button
                              aria-pressed=${p.predictionMinutes === m}
                              @click=${() => preferences.update({ predictionMinutes: m })}
                            >
                              ${
                                m < 60
                                  ? t('settings.minutesShort', { minutes: m })
                                  : t('settings.hoursShortest', { hours: m / 60 })
                              }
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
            <h2 id="look-h" class="title-4">${t('settings.appearance')}</h2>
            ${this.syncNote()}
            <ul class="boxed-list">
              <li>
                <label class="row-title" for="language"
                  >${t('settings.language')}<span class="subtitle"
                    >${t('settings.languageHint')}</span
                  ></label
                >
                <select
                  id="language"
                  class="language"
                  @change=${(e: Event) =>
                    preferences.update({
                      language: (e.target as HTMLSelectElement).value as typeof p.language,
                    })}
                >
                  <option value="auto" ?selected=${p.language === 'auto'}>
                    ${t('settings.languageAuto', {
                      language: LANGUAGES.find((l) => l.code === resolveLanguage('auto'))!.name,
                    })}
                  </option>
                  ${LANGUAGES.map(
                    (l) =>
                      html`<option
                        value=${l.code}
                        lang=${l.code}
                        ?selected=${p.language === l.code}
                      >
                        ${l.name}
                      </option>`,
                  )}
                </select>
              </li>
              <li>
                <span class="row-title" id="theme-l">${t('settings.style')}</span>
                <div class="linked" role="group" aria-labelledby="theme-l">
                  ${(['system', 'light', 'dark'] as ThemePreference[]).map(
                    (theme) =>
                      html`<button
                        aria-pressed=${p.theme === theme}
                        @click=${() => preferences.update({ theme })}
                      >
                        ${
                          theme === 'system'
                            ? t('settings.followSystem')
                            : theme === 'light'
                              ? t('settings.light')
                              : t('settings.dark')
                        }
                      </button>`,
                  )}
                </div>
              </li>
              <li>
                <span class="row-title" id="accent-l">${t('settings.accent')}</span>
                <div class="swatches" role="radiogroup" aria-labelledby="accent-l">
                  ${ACCENTS.map(
                    (a) =>
                      html`<button
                        class="swatch swatch-${a}"
                        role="radio"
                        aria-checked=${p.accent === a}
                        aria-label=${t(`accent.${a}`)}
                        title=${t(`accent.${a}`)}
                        @click=${() => preferences.update({ accent: a })}
                      ></button>`,
                  )}
                </div>
              </li>
            </ul>
            <p class="caption dim">${t('settings.translate')}</p>
          </section>
        `;
      case 'connection':
        return html`<connection-settings></connection-settings>`;
      case 'storage':
        return html`<storage-settings></storage-settings>`;
      case 'users':
        return html`<user-settings
          .me=${this.store.value.session?.user?.username ?? ''}
        ></user-settings>`;
      case 'security':
        return html`
          <section class="stack" aria-labelledby="account-h">
            <div class="group-header">
              <h2 id="account-h" class="title-4">${t('settings.password')}</h2>
              <p class="caption dim" id="account-d">
                ${t('settings.passwordIntro', {
                  username: this.store.value.session?.user?.username ?? t('settings.thisAccount'),
                })}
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
              <ul class="boxed-list" aria-label=${t('settings.changePassword')}>
                <li class="entry-row">
                  <input
                    id="pw-current"
                    name="current"
                    type="password"
                    autocomplete="current-password"
                    placeholder=" "
                    required
                  />
                  <label for="pw-current">${t('settings.currentPassword')}</label>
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
                  <label for="pw-new">${t('settings.newPassword')}</label>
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
                  <label for="pw-repeat">${t('settings.repeatNewPassword')}</label>
                </li>
              </ul>
              ${this.pwError ? html`<p class="error-text" role="alert">${this.pwError}</p>` : nothing}
              ${
                this.pwDone
                  ? html`<div class="banner success" role="status">
                      <span class="icon" aria-hidden="true">✓</span>
                      <span>${t('settings.passwordChanged')}</span>
                    </div>`
                  : nothing
              }
              <div class="group-actions">
                <button class="suggested" type="submit" ?disabled=${this.pwBusy}>
                  ${t('settings.changePassword')}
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
            <h2 id="about-h" class="title-4">${t('settings.about')}</h2>
            <p class="dim">${t('settings.aboutText')}</p>
            <app-update></app-update>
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
      <button class="flat back" @click=${() => this.back()}>
        <span class="flip-rtl" aria-hidden="true">‹</span> ${t('settings.back')}
      </button>
      <h1 class="title-2">
        <span class="wide-title">${t('settings.title')}</span
        ><span class="narrow-title">${label(current.id)}</span>
      </h1>
      <div class="split">
        <nav aria-label=${t('settings.categories')}>
          <ul class="sidebar">
            ${sections.map(
              (x) =>
                html`<li>
                  <a
                    href="#${x.id}"
                    aria-current=${x.id === current.id ? 'page' : 'false'}
                    @click=${(e: MouseEvent) => this.open(e, x.id)}
                    ><span class="label"
                      >${label(x.id)}<span class="subtitle">${subtitle(x.id)}</span></span
                    ><span class="chevron flip-rtl" aria-hidden="true">›</span></a
                  >
                </li>`,
            )}
          </ul>
        </nav>
        <div class="content" aria-label=${label(current.id)} role="region">
          ${this.renderSection(current.id)}
        </div>
      </div>
    `;
  }
}
customElements.define('settings-page', SettingsPage);
