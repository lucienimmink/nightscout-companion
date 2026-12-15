import { LitElement, css, html, nothing, svg, type SVGTemplateResult } from 'lit';
import { documentTitle, formatAge, formatDateTime, windowSubtitle } from '../lib/glucose.ts';
import { PreferencesController, StoreController } from '../state/controllers.ts';
import { store } from '../state/store.ts';
import { shared } from '../styles/shared.ts';
import { currentRoute, hrefFor, navigate, type Page, type Route } from './router.ts';
import { withViewTransition } from './view-transition.ts';
import { t, tr, type MessageKey } from '../i18n/index.ts';
import '../pages/auth-page.ts';
import '../pages/glucose-dashboard.ts';
import '../pages/history-view.ts';
import '../pages/settings-page.ts';

/**
 * Symbolic icons on a 16×16 grid, drawn with currentColor like GNOME's symbolic icons, so
 * they share one size and baseline (Unicode glyphs come from different fonts and don't).
 */
/** Cards of the dashboard that cross-fade on their own when the period changes. */
const DASHBOARD_PARTS = 'dashboard-chart, dashboard-tir';

const ICONS = {
  // Gauge
  dashboard: svg`<path d="M2.5 12a5.5 5.5 0 1 1 11 0" /><path d="M8 12l2.75-4.25" /><circle cx="8" cy="12" r="1.25" class="fill" />`,
  // Clock
  history: svg`<circle cx="8" cy="8" r="6" /><path d="M8 4.75V8l2.25 1.5" />`,
  // Sliders
  settings: svg`<path d="M2 4h12M2 8h12M2 12h12" /><circle cx="5" cy="4" r="1.75" class="fill" /><circle cx="10.5" cy="8" r="1.75" class="fill" /><circle cx="6.5" cy="12" r="1.75" class="fill" />`,
} satisfies Record<Route, SVGTemplateResult>;

const NAV: { route: Route; label: MessageKey }[] = [
  { route: 'dashboard', label: 'nav.dashboard' },
  { route: 'history', label: 'nav.history' },
  { route: 'settings', label: 'nav.settings' },
];

export class AppShell extends LitElement {
  private store = new StoreController(this);
  private prefs = new PreferencesController(this);
  static override properties = { route: { state: true } };
  declare route: Page;

  static override styles = [
    shared,
    css`
      :host {
        display: flex;
        flex-direction: column;
        min-height: 100vh;
        min-height: 100dvh;
      }
      .skip {
        position: absolute;
        inset-inline-start: -9999px;
      }
      .skip:focus {
        inset-inline-start: 12px;
        top: 12px;
        z-index: 10;
        background: var(--popover-bg-color);
        padding: 8px 12px;
        border-radius: var(--radius-button);
      }
      header {
        position: sticky;
        top: 0;
        z-index: 5;
        background: var(--headerbar-bg-color);
        box-shadow: inset 0 -1px var(--headerbar-shade-color);
        padding: 6px 12px;
        padding-top: max(6px, env(safe-area-inset-top));
        display: grid;
        grid-template-columns: 1fr auto 1fr;
        align-items: center;
        gap: 8px;
        min-height: 47px;
      }
      .brand {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        font-weight: 800;
      }
      /*
       * Installed app (PWA) on a desktop: the window's title bar already shows the icon and
       * name. Keep the space so the navigation stays centered, but don't repeat them. Phones
       * and tablets (touch as the primary pointer) have no title bar, so they keep the brand.
       */
      @media (display-mode: standalone) and (pointer: fine) {
        .brand {
          visibility: hidden;
        }
      }
      .brand img {
        flex: none;
        width: 24px;
        height: 24px;
      }
      .brand span {
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      nav ul {
        display: flex;
        gap: 4px;
        list-style: none;
        margin: 0;
        padding: 0;
      }
      nav a {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 6px 14px;
        border-radius: var(--radius-button);
        font-weight: 700;
        color: inherit;
        text-decoration: none;
      }
      .nav-icon {
        flex: none;
        width: 16px;
        height: 16px;
        fill: none;
        stroke: currentColor;
        stroke-width: 1.5;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
      .nav-icon .fill {
        fill: currentColor;
        stroke: none;
      }
      nav a:hover {
        background: var(--hover-color);
      }
      nav a[aria-current='page'] {
        background: var(--active-color);
      }
      .end {
        justify-self: end;
        display: flex;
        gap: 6px;
        align-items: center;
      }
      main {
        flex: 1;
        width: 100%;
        max-width: 1200px;
        margin: 0 auto;
        padding: 18px 14px 24px;
      }
      footer {
        text-align: center;
        padding: 10px 14px 18px;
      }
      .bottom-bar {
        display: none;
      }
      @media (max-width: 640px) {
        header {
          grid-template-columns: 1fr auto;
        }
        header nav {
          display: none;
        }
        .bottom-bar {
          display: block;
          position: sticky;
          bottom: 0;
          z-index: 5;
          background: var(--headerbar-bg-color);
          box-shadow: inset 0 1px var(--headerbar-shade-color);
          /* Like AdwViewSwitcherBar: the bar is padded, buttons share the width equally. */
          padding: 6px max(6px, env(safe-area-inset-right)) max(6px, env(safe-area-inset-bottom))
            max(6px, env(safe-area-inset-left));
        }
        .bottom-bar ul {
          gap: 6px;
        }
        .bottom-bar li {
          flex: 1 1 0;
          min-width: 0;
        }
        .bottom-bar a {
          flex-direction: column;
          justify-content: center;
          gap: 2px;
          width: 100%;
          min-height: 48px;
          font-size: 0.8rem;
          padding: 6px 4px;
        }
        .bottom-bar .nav-icon {
          width: 20px;
          height: 20px;
        }
        main {
          padding: 12px 10px 18px;
        }
      }
    `,
  ];

  constructor() {
    super();
    this.route = currentRoute();
  }

  private onNav = () => {
    const next = currentRoute();
    if (next === this.route) return;
    // Slide in the order of the navigation tabs: to a tab further right moves forward.
    const from = NAV.findIndex((n) => n.route === this.route);
    const to = NAV.findIndex((n) => n.route === next);
    const direction = from < 0 || to < 0 ? 'none' : to > from ? 'forward' : 'back';
    withViewTransition(async () => {
      this.route = next;
      window.scrollTo({ top: 0 });
      await this.updateComplete;
    }, direction);
    void this.updateComplete.then(() =>
      this.renderRoot.querySelector<HTMLElement>('main')?.focus({ preventScroll: true }),
    );
  };

  override connectedCallback(): void {
    super.connectedCallback();
    window.addEventListener('popstate', this.onNav);
    window.addEventListener('app:navigate', this.onNav);
    void store.refreshSession();
  }
  override disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener('popstate', this.onNav);
    window.removeEventListener('app:navigate', this.onNav);
  }

  private link(item: (typeof NAV)[number]) {
    return html`<li>
      <a
        href=${hrefFor(item.route)}
        aria-current=${this.route === item.route ? 'page' : 'false'}
        @click=${(e: MouseEvent) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
          e.preventDefault();
          navigate(item.route);
        }}
        ><svg class="nav-icon" viewBox="0 0 16 16" aria-hidden="true">${ICONS[item.route]}</svg>
        ${t(item.label)}</a
      >
    </li>`;
  }

  private renderPage() {
    switch (this.route) {
      case 'history':
        // Its cards are named for the period transition (styles/view-transitions.css).
        return html`<history-view
          exportparts="history-readings, history-pattern, history-lows, history-average, history-tir, history-stats"
        ></history-view>`;
      case 'settings':
        return html`<settings-page></settings-page>`;
      case 'not-found':
        return html`<section class="stack">
          <h1 class="title-2">${t('shell.notFoundTitle')}</h1>
          <p class="dim">${t('shell.notFoundText')}</p>
          <p><a class="button" href="/">${t('shell.toDashboard')}</a></p>
        </section>`;
      default:
        return html`<glucose-dashboard exportparts=${DASHBOARD_PARTS}></glucose-dashboard>`;
    }
  }

  /** Name of the visible page for the window title; none on the dashboard itself. */
  private pageName(): string | undefined {
    const session = this.store.value.session;
    if (session && !session.authenticated) {
      return session.setupRequired ? t('nav.setUp') : t('nav.signIn');
    }
    if (!session) return undefined;
    const names: Record<Page, string | undefined> = {
      dashboard: undefined,
      history: t('nav.history'),
      settings: t('nav.settings'),
      'not-found': t('shell.notFoundTitle'),
    };
    return names[this.route];
  }

  /**
   * Current value and trend in the window/tab title, on every page. Installed apps in
   * Chromium show `application-title` instead of `document.title`, so both are kept in step.
   */
  override updated(): void {
    const s = this.store.value;
    const unit = this.prefs.value.unit;
    const page = this.pageName();
    const [snapshot, now] =
      s.session?.authenticated || s.offlineCopy
        ? [s.dashboard?.snapshot, s.now]
        : [null, Date.now()];
    const title = documentTitle(snapshot, unit, now, page);
    if (document.title !== title) document.title = title;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="application-title"]');
    const subtitle = windowSubtitle(snapshot, unit, now, page);
    if (meta && meta.content !== subtitle) meta.content = subtitle;
  }

  override render() {
    const s = this.store.value;
    const session = s.session;
    const authed = !!session?.authenticated;

    let content;
    if (s.offlineCopy && s.dashboard && !authed) {
      content = html`<div class="stack">
        <div class="banner warning" role="alert">
          <span class="icon" aria-hidden="true">!</span>
          <span
            >${tr('shell.offline', {
              time: formatDateTime(s.offlineCopy.savedAt),
              age: formatAge(s.offlineCopy.savedAt, s.now),
            })}</span
          >
          <button @click=${() => store.refreshSession()}>${t('common.retry')}</button>
        </div>
        <glucose-dashboard exportparts=${DASHBOARD_PARTS}></glucose-dashboard>
      </div>`;
    } else if (!session) {
      content = s.sessionError
        ? html`<div class="banner error" role="alert">
            <span class="icon" aria-hidden="true">!</span>
            <span>${s.sessionError}</span>
            <button @click=${() => store.refreshSession()}>${t('common.retry')}</button>
          </div>`
        : html`<span class="spinner" role="status" aria-label=${t('common.loading')}></span>`;
    } else if (!authed) {
      content = html`<auth-page .mode=${session.setupRequired ? 'setup' : 'login'}></auth-page>`;
    } else {
      content = this.renderPage();
    }

    return html`
      <a class="skip button" href="#main">${t('nav.skip')}</a>
      <header part="header">
        <span class="brand"
          ><img src="/favicon.svg" alt="" width="24" height="24" /><span dir="ltr"
            >Nightscout Companion</span
          ></span
        >
        ${
          authed
            ? html`<nav aria-label=${t('nav.main')}>
                <ul>
                  ${NAV.map((n) => this.link(n))}
                </ul>
              </nav>`
            : html`<span></span>`
        }
        <div class="end">
          ${
            authed
              ? html`<span class="dim caption" aria-label=${t('nav.signedInAs')}
                    >${session.user?.username}</span
                  >
                  <button class="flat" @click=${() => store.logout()}>${t('nav.signOut')}</button>`
              : nothing
          }
        </div>
      </header>
      <main id="main" part="page" tabindex="-1">${content}</main>
      <footer class="caption dim">${t('shell.footer')}</footer>
      ${
        authed
          ? html`<nav class="bottom-bar" part="bottom-bar" aria-label=${t('nav.mainBottom')}>
              <ul>
                ${NAV.map((n) => this.link(n))}
              </ul>
            </nav>`
          : nothing
      }
    `;
  }
}
customElements.define('app-shell', AppShell);
