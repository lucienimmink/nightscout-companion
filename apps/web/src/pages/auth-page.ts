import { LitElement, css, html, nothing } from 'lit';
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
        width: min(420px, 100%);
      }
      .hint {
        font-size: 0.85rem;
      }
      code {
        font-family: var(--font-mono);
        background: var(--input-bg-color);
        padding: 1px 4px;
        border-radius: 4px;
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

  private field(name: string, label: string, type: string, autocomplete: string, hint?: string) {
    const err = this.fieldErrors[name];
    const describedBy = [hint ? `${name}-hint` : '', err ? `${name}-err` : '']
      .filter(Boolean)
      .join(' ');
    return html`<div class="field">
      <label for=${name}>${label}</label>
      <input
        id=${name}
        name=${name}
        type=${type}
        autocomplete=${autocomplete}
        required
        aria-invalid=${err ? 'true' : 'false'}
        aria-describedby=${describedBy || nothing}
      />
      ${hint ? html`<span id="${name}-hint" class="hint dim">${hint}</span>` : nothing}
      ${err ? html`<span id="${name}-err" class="error-text caption">${err}</span>` : nothing}
    </div>`;
  }

  override render() {
    const setup = this.mode === 'setup';
    return html`<form class="card stack" @submit=${this.submit} novalidate>
      <h1 class="title-2">${setup ? 'Welcome' : 'Sign in'}</h1>
      ${
        setup
          ? html`<p class="dim">
              Create the administrator account. You need the one-time setup token from the server
              log (<code>docker logs</code>) or from <code>NSC_SETUP_TOKEN</code>.
            </p>`
          : nothing
      }
      ${this.error ? html`<div class="banner error" role="alert"><span class="icon" aria-hidden="true">!</span>${this.error}</div>` : nothing}
      ${setup ? this.field('setupToken', 'Setup token', 'password', 'one-time-code') : nothing}
      ${this.field('username', 'Username', 'text', 'username')}
      ${this.field(
        'password',
        'Password',
        'password',
        setup ? 'new-password' : 'current-password',
        setup ? 'At least 12 characters.' : undefined,
      )}
      ${setup ? this.field('confirm', 'Repeat password', 'password', 'new-password') : nothing}
      <button class="suggested pill" type="submit" ?disabled=${this.busy}>
        ${this.busy ? html`<span class="spinner" aria-hidden="true"></span>` : nothing}
        ${setup ? 'Create account' : 'Sign in'}
      </button>
    </form>`;
  }
}
customElements.define('auth-page', AuthPage);
