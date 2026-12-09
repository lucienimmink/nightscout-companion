import { LitElement, css, html, nothing } from 'lit';
import { documentTitle, formatAge, formatDateTime } from '../lib/glucose.ts';
import { PreferencesController, StoreController } from '../state/controllers.ts';
import { store } from '../state/store.ts';
import { shared } from '../styles/shared.ts';
import { currentRoute, hrefFor, navigate, type Route } from './router.ts';
import '../pages/auth-page.ts';
import '../pages/glucose-dashboard.ts';
import '../pages/history-view.ts';
import '../pages/settings-page.ts';

const NAV: { route: Route; label: string; icon: string }[] = [
  { route: 'dashboard', label: 'Dashboard', icon: '◉' },
  { route: 'history', label: 'History', icon: '◷' },
  { route: 'settings', label: 'Settings', icon: '⚙' },
];

export class AppShell extends LitElement {
  private store = new StoreController(this);
  private prefs = new PreferencesController(this);
  static override properties = { route: { state: true } };
  declare route: Route;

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
        left: -9999px;
      }
      .skip:focus {
        left: 12px;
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
        .bottom-bar .icon {
          font-size: 1.2rem;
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
    this.route = currentRoute();
    window.scrollTo({ top: 0 });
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
        ><span class="icon" aria-hidden="true">${item.icon}</span> ${item.label}</a
      >
    </li>`;
  }

  private renderPage() {
    switch (this.route) {
      case 'history':
        return html`<history-view></history-view>`;
      case 'settings':
        return html`<settings-page></settings-page>`;
      default:
        return html`<glucose-dashboard></glucose-dashboard>`;
    }
  }

  /** Current value and trend in the window/tab title, on every page. */
  override updated(): void {
    const s = this.store.value;
    const title =
      s.session?.authenticated || s.offlineCopy
        ? documentTitle(s.dashboard?.snapshot, this.prefs.value.unit, s.now)
        : documentTitle(null, this.prefs.value.unit);
    if (document.title !== title) document.title = title;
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
            ><strong>Offline.</strong> Showing data saved on this device at
            ${formatDateTime(s.offlineCopy.savedAt)} (${formatAge(s.offlineCopy.savedAt, s.now)}).
            It is not updated until the server can be reached again.</span
          >
          <button @click=${() => store.refreshSession()}>Retry</button>
        </div>
        <glucose-dashboard></glucose-dashboard>
      </div>`;
    } else if (!session) {
      content = s.sessionError
        ? html`<div class="banner error" role="alert">
            <span class="icon" aria-hidden="true">!</span>
            <span>${s.sessionError}</span>
            <button @click=${() => store.refreshSession()}>Retry</button>
          </div>`
        : html`<span class="spinner" role="status" aria-label="Loading"></span>`;
    } else if (!authed) {
      content = html`<auth-page .mode=${session.setupRequired ? 'setup' : 'login'}></auth-page>`;
    } else {
      content = this.renderPage();
    }

    return html`
      <a class="skip button" href="#main">Skip to content</a>
      <header>
        <span class="brand"
          ><img src="/favicon.svg" alt="" width="24" height="24" /><span
            >Nightscout Companion</span
          ></span
        >
        ${
          authed
            ? html`<nav aria-label="Main">
                <ul>
                  ${NAV.map((n) => this.link(n))}
                </ul>
              </nav>`
            : html`<span></span>`
        }
        <div class="end">
          ${
            authed
              ? html`<span class="dim caption" aria-label="Signed in as"
                    >${session.user?.username}</span
                  >
                  <button class="flat" @click=${() => store.logout()}>Sign out</button>`
              : nothing
          }
        </div>
      </header>
      <main id="main" tabindex="-1">${content}</main>
      <footer class="caption dim">
        Read-only view on Nightscout. Not a medical device; do not use for treatment decisions.
      </footer>
      ${
        authed
          ? html`<nav class="bottom-bar" aria-label="Main (bottom)">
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
