import { LitElement, css, html, nothing } from 'lit';
import type { AuthType, Connection, ConnectionTestResult } from '@nsc/contracts/client';
import { api, ApiError } from '../services/api.ts';
import { formatDateTime } from '../lib/glucose.ts';
import { shared } from '../styles/shared.ts';

const AUTH_OPTIONS: { value: AuthType; label: string; help: string }[] = [
  {
    value: 'access-token',
    label: 'Access token (recommended)',
    help: 'Create a token with the "readable" role in Nightscout under Admin Tools → Subjects.',
  },
  {
    value: 'none',
    label: 'No authentication',
    help: 'Only works when your Nightscout allows anonymous reading (AUTH_DEFAULT_ROLES=readable).',
  },
  {
    value: 'api-secret',
    label: 'API secret',
    help: 'Gives full admin rights to Nightscout. Prefer a read-only access token.',
  },
];

/**
 * Create or edit a Nightscout connection, with a test step. The stored secret is never shown;
 * when editing, leave the secret empty to keep it.
 */
export class ConnectionForm extends LitElement {
  static override properties = {
    connection: { attribute: false },
    submitLabel: {},
    authType: { state: true },
    busy: { state: true },
    testing: { state: true },
    error: { state: true },
    fieldErrors: { state: true },
    testResult: { state: true },
    revealSecret: { state: true },
  };
  declare connection: Connection | null;
  declare submitLabel: string;
  declare authType: AuthType;
  declare busy: boolean;
  declare testing: boolean;
  declare error: string | null;
  declare fieldErrors: Record<string, string>;
  declare testResult: ConnectionTestResult | null;
  declare revealSecret: boolean;

  static override styles = [
    shared,
    css`
      fieldset {
        border: none;
        margin: 0;
        padding: 0;
        display: grid;
        gap: 8px;
      }
      legend {
        padding: 0;
        margin-bottom: 6px;
      }
      .radio {
        display: flex;
        gap: 10px;
        align-items: flex-start;
        padding: 10px 12px;
        border-radius: var(--radius-button);
        background: var(--input-bg-color);
        cursor: pointer;
      }
      .radio input {
        width: auto;
        min-height: 0;
        margin-top: 4px;
        accent-color: var(--accent-bg-color);
      }
      .secret-row {
        display: flex;
        gap: 6px;
      }
      .actions {
        display: flex;
        gap: 8px;
        flex-wrap: wrap;
        justify-content: flex-end;
      }
      dl {
        display: grid;
        grid-template-columns: auto 1fr;
        gap: 2px 12px;
        margin: 6px 0 0;
        font-size: 0.9rem;
      }
      dt {
        color: var(--dim-fg-color);
      }
      dd {
        margin: 0;
      }
    `,
  ];

  constructor() {
    super();
    this.connection = null;
    this.submitLabel = 'Save';
    this.authType = 'access-token';
    this.busy = false;
    this.testing = false;
    this.error = null;
    this.fieldErrors = {};
    this.testResult = null;
    this.revealSecret = false;
  }

  override willUpdate(changed: Map<string, unknown>) {
    if (changed.has('connection') && this.connection) this.authType = this.connection.authType;
  }

  private values() {
    const form = this.renderRoot.querySelector('form')!;
    const data = new FormData(form);
    const secret = String(data.get('secret') ?? '');
    return {
      name: String(data.get('name') ?? '').trim(),
      baseUrl: String(data.get('baseUrl') ?? '').trim(),
      authType: this.authType,
      secret: this.authType === 'none' || secret === '' ? undefined : secret,
    };
  }

  private handleError(err: unknown) {
    if (err instanceof ApiError) {
      this.error = err.message;
      this.fieldErrors = err.fieldErrors;
    } else {
      this.error = 'Something went wrong';
    }
  }

  private async test() {
    const v = this.values();
    this.error = null;
    this.fieldErrors = {};
    this.testResult = null;
    this.testing = true;
    try {
      this.testResult = await api.testDraft({
        baseUrl: v.baseUrl,
        authType: v.authType,
        ...(v.secret ? { secret: v.secret } : {}),
        ...(this.connection ? { connectionId: this.connection.id } : {}),
      });
    } catch (err) {
      this.handleError(err);
    } finally {
      this.testing = false;
    }
  }

  private async submit(e: SubmitEvent) {
    e.preventDefault();
    const v = this.values();
    this.error = null;
    this.fieldErrors = {};
    this.busy = true;
    try {
      const saved = this.connection
        ? await api.updateConnection(this.connection.id, {
            name: v.name,
            baseUrl: v.baseUrl,
            authType: v.authType,
            ...(v.secret ? { secret: v.secret } : {}),
          })
        : await api.createConnection({ ...v, activate: true });
      this.dispatchEvent(
        new CustomEvent('saved', { detail: saved, bubbles: true, composed: true }),
      );
    } catch (err) {
      this.handleError(err);
    } finally {
      this.busy = false;
    }
  }

  private renderTestResult() {
    const r = this.testResult;
    if (!r) return nothing;
    const ok = r.status === 'ok';
    return html`<div
      class="banner ${ok ? 'success' : 'error'}"
      role="status"
      data-testid="test-result"
    >
      <span class="icon" aria-hidden="true">${ok ? '✓' : '!'}</span>
      <div>
        <strong>${ok ? 'Connection works' : 'Connection failed'}</strong>
        <div>${r.message}</div>
        <dl>
          <dt>Reachable</dt>
          <dd>${r.reachable ? 'Yes' : 'No'}</dd>
          <dt>Authorized</dt>
          <dd>${r.authorized ? 'Yes' : 'No'}</dd>
          ${
            r.latestReadingAt
              ? html`<dt>Latest reading</dt>
                  <dd>${formatDateTime(r.latestReadingAt)}</dd>`
              : nothing
          }
          <dt>Response time</dt>
          <dd>${r.durationMs} ms</dd>
        </dl>
      </div>
    </div>`;
  }

  override render() {
    const c = this.connection;
    const fe = this.fieldErrors;
    const needsSecret = this.authType !== 'none';
    const keepsSecret = !!c && c.hasSecret && c.authType === this.authType;
    const err = (name: string) =>
      fe[name]
        ? html`<span id="${name}-err" class="error-text caption">${fe[name]}</span>`
        : nothing;

    return html`<form class="stack" @submit=${this.submit} novalidate>
      ${this.error ? html`<div class="banner error" role="alert"><span class="icon" aria-hidden="true">!</span>${this.error}</div>` : nothing}
      <div class="field">
        <label for="name">Name</label>
        <input
          id="name"
          name="name"
          required
          maxlength="100"
          .value=${c?.name ?? 'Nightscout'}
          aria-invalid=${fe.name ? 'true' : 'false'}
          aria-describedby=${fe.name ? 'name-err' : nothing}
        />
        ${err('name')}
      </div>
      <div class="field">
        <label for="baseUrl">Nightscout URL</label>
        <input
          id="baseUrl"
          name="baseUrl"
          type="url"
          inputmode="url"
          required
          placeholder="https://my-nightscout.example.com"
          .value=${c?.baseUrl ?? ''}
          aria-invalid=${fe.baseUrl ? 'true' : 'false'}
          aria-describedby="url-help ${fe.baseUrl ? 'baseUrl-err' : ''}"
        />
        <span id="url-help" class="caption dim">
          The address you open Nightscout with. Plain http and local addresses (such as a Docker
          container name) only work when the server administrator has allowlisted them.
        </span>
        ${err('baseUrl')}
      </div>
      <fieldset>
        <legend class="heading">Authentication</legend>
        ${AUTH_OPTIONS.map(
          (o) =>
            html`<div class="radio">
              <input
                id="auth-${o.value}"
                type="radio"
                name="authType"
                aria-describedby="auth-${o.value}-help"
                .value=${o.value}
                .checked=${this.authType === o.value}
                @change=${() => {
                  this.authType = o.value;
                  this.testResult = null;
                }}
              />
              <span>
                <label for="auth-${o.value}"><strong>${o.label}</strong></label
                ><br />
                <span id="auth-${o.value}-help" class="caption dim">${o.help}</span>
              </span>
            </div>`,
        )}
      </fieldset>
      ${
        needsSecret
          ? html`<div class="field">
              <label for="secret"
                >${this.authType === 'api-secret' ? 'API secret' : 'Access token'}</label
              >
              <span class="secret-row">
                <input
                  id="secret"
                  name="secret"
                  type=${this.revealSecret ? 'text' : 'password'}
                  autocomplete="off"
                  spellcheck="false"
                  placeholder=${keepsSecret ? 'Stored — leave empty to keep' : ''}
                  aria-invalid=${fe.secret ? 'true' : 'false'}
                  aria-describedby="secret-help ${fe.secret ? 'secret-err' : ''}"
                />
                <button
                  type="button"
                  class="flat"
                  aria-pressed=${this.revealSecret}
                  aria-label="Show secret"
                  @click=${() => (this.revealSecret = !this.revealSecret)}
                >
                  ${this.revealSecret ? 'Hide' : 'Show'}
                </button>
              </span>
              <span id="secret-help" class="caption dim"
                >Stored encrypted on the server. It is never shown again.</span
              >
              ${err('secret')}
            </div>`
          : nothing
      }
      ${this.renderTestResult()}
      <div class="actions">
        <slot name="extra-actions"></slot>
        <button type="button" @click=${this.test} ?disabled=${this.testing || this.busy}>
          ${this.testing ? html`<span class="spinner" aria-hidden="true"></span>` : nothing} Test
          connection
        </button>
        <button type="submit" class="suggested" ?disabled=${this.busy}>
          ${this.busy ? html`<span class="spinner" aria-hidden="true"></span>` : nothing}
          ${this.submitLabel}
        </button>
      </div>
    </form>`;
  }
}
customElements.define('connection-form', ConnectionForm);
