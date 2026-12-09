import { LitElement, css, html, nothing } from 'lit';
import { passkeyErrorMessage, passkeysSupported, signInWithPasskey } from '../lib/passkeys.ts';
import { api, ApiError } from '../services/api.ts';
import { store } from '../state/store.ts';
import { shared } from '../styles/shared.ts';

/** First-run administrator setup (needs the one-time setup token) or login. */
export class AuthPage extends LitElement {
  static override properties = {
    mode: {},
    busy: { state: true },
    error: { state: true },
    fieldErrors: { state: true },
  };
  declare mode: 'setup' | 'login';
  declare busy: boolean;
  declare error: string | null;
  declare fieldErrors: Record<string, string>;

  static override styles = [
    shared,
    css`
      :host {
        display: grid;
        place-items: center;
        min-height: 70vh;
        padding: 24px 12px;
      }
      form {
        width: min(400px, 100%);
        gap: 18px;
      }
      .submit,
      .passkey {
        justify-self: center;
        min-width: 200px;
      }
      .or {
        display: grid;
        grid-template-columns: 1fr auto 1fr;
        align-items: center;
        gap: 12px;
        color: var(--dim-fg-color);
        font-size: 0.9rem;
      }
      .or::before,
      .or::after {
        content: '';
        border-top: 1px solid var(--border-color);
      }
    `,
  ];

  constructor() {
    super();
    this.mode = 'login';
    this.busy = false;
    this.error = null;
    this.fieldErrors = {};
  }

  private async submit(e: SubmitEvent) {
    e.preventDefault();
    const data = new FormData(e.target as HTMLFormElement);
    const get = (k: string) => String(data.get(k) ?? '');
    this.error = null;
    this.fieldErrors = {};
    if (this.mode === 'setup' && get('password') !== get('confirm')) {
      this.fieldErrors = { confirm: 'Passwords do not match' };
      return;
    }
    this.busy = true;
    try {
      const session =
        this.mode === 'setup'
          ? await api.setup({
              setupToken: get('setupToken').trim(),
              username: get('username'),
              password: get('password'),
            })
          : await api.login({ username: get('username'), password: get('password') });
      store.applySession(session);
    } catch (err) {
      if (err instanceof ApiError) {
        this.error = err.message;
        this.fieldErrors = err.fieldErrors;
      } else {
        this.error = 'Something went wrong';
      }
    } finally {
      this.busy = false;
    }
  }

  private async passkey() {
    this.error = null;
    this.fieldErrors = {};
    this.busy = true;
    try {
      store.applySession(await signInWithPasskey());
    } catch (err) {
      this.error = passkeyErrorMessage(err, 'sign in with a passkey');
    } finally {
      this.busy = false;
    }
  }

  /** An AdwEntryRow: the label floats inside the row. */
  private row(name: string, label: string, type: string, autocomplete: string, describedBy = '') {
    const err = this.fieldErrors[name];
    const ids = [describedBy, err ? `${name}-err` : ''].filter(Boolean).join(' ');
    return html`<li class="entry-row">
      <input
        id=${name}
        name=${name}
        type=${type}
        autocomplete=${autocomplete}
        placeholder=" "
        required
        aria-invalid=${err ? 'true' : 'false'}
        aria-describedby=${ids || nothing}
      />
      <label for=${name}>${label}</label>
    </li>`;
  }

  override render() {
    const setup = this.mode === 'setup';
    const errors = Object.entries(this.fieldErrors);
    return html`<form class="stack" @submit=${this.submit} novalidate>
      <div class="status-page">
        <img src="/favicon.svg" alt="" width="64" height="64" />
        <h1 class="title-1">${setup ? 'Welcome' : 'Sign in'}</h1>
        <p class="dim">
          ${
            setup
              ? html`Create the administrator account. You need the one-time setup token from the
                  server log (<code>docker logs</code>) or from <code>NSC_SETUP_TOKEN</code>.`
              : 'Sign in to Nightscout Companion.'
          }
        </p>
      </div>
      ${this.error ? html`<div class="banner error" role="alert"><span class="icon" aria-hidden="true">!</span>${this.error}</div>` : nothing}
      ${
        setup
          ? html`<ul class="boxed-list" aria-label="Setup">
              ${this.row('setupToken', 'Setup token', 'password', 'one-time-code')}
            </ul>`
          : nothing
      }
      <div class="stack-tight">
        <ul class="boxed-list" aria-label="Account">
          ${this.row('username', 'Username', 'text', 'username')}
          ${this.row(
            'password',
            'Password',
            'password',
            setup ? 'new-password' : 'current-password',
            setup ? 'password-hint' : '',
          )}
          ${setup ? this.row('confirm', 'Repeat password', 'password', 'new-password') : nothing}
        </ul>
        ${
          setup
            ? html`<p class="group-description" id="password-hint">At least 12 characters.</p>`
            : nothing
        }
        ${errors.map(
          ([name, message]) => html`<p id="${name}-err" class="error-text caption">${message}</p>`,
        )}
      </div>
      <button class="suggested pill submit" type="submit" ?disabled=${this.busy}>
        ${this.busy ? html`<span class="spinner" aria-hidden="true"></span>` : nothing}
        ${setup ? 'Create account' : 'Sign in'}
      </button>
      ${
        !setup && passkeysSupported()
          ? html`<div class="or" aria-hidden="true">or</div>
              <button
                class="pill passkey"
                type="button"
                @click=${this.passkey}
                ?disabled=${this.busy}
              >
                Sign in with a passkey
              </button>`
          : nothing
      }
    </form>`;
  }
}
customElements.define('auth-page', AuthPage);
