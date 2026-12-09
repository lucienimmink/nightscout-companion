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
      form {
        gap: 22px;
      }
      fieldset {
        border: none;
        margin: 0;
        padding: 0;
        min-width: 0;
      }
      legend {
        padding: 0;
        margin-bottom: 8px;
      }
      .check-row .row-title {
        display: grid;
        gap: 2px;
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

    const secretLabel = this.authType === 'api-secret' ? 'API secret' : 'Access token';
    const errorFor = (...names: string[]) =>
      names.map((n) =>
        fe[n] ? html`<p id="${n}-err" class="error-text caption">${fe[n]}</p>` : nothing,
      );

    return html`<form class="stack" @submit=${this.submit} novalidate>
      ${this.error ? html`<div class="banner error" role="alert"><span class="icon" aria-hidden="true">!</span>${this.error}</div>` : nothing}

      <div class="stack-tight">
        <ul class="boxed-list" aria-label="Nightscout site">
          <li class="entry-row">
            <input
              id="name"
              name="name"
              required
              maxlength="100"
              placeholder=" "
              .value=${c?.name ?? 'Nightscout'}
              aria-invalid=${fe.name ? 'true' : 'false'}
              aria-describedby=${fe.name ? 'name-err' : nothing}
            />
            <label for="name">Name</label>
          </li>
          <li class="entry-row">
            <input
              id="baseUrl"
              name="baseUrl"
              type="url"
              inputmode="url"
              autocomplete="url"
              spellcheck="false"
              required
              placeholder=" "
              .value=${c?.baseUrl ?? ''}
              aria-invalid=${fe.baseUrl ? 'true' : 'false'}
              aria-describedby="url-help ${fe.baseUrl ? 'baseUrl-err' : ''}"
            />
            <label for="baseUrl">Nightscout URL</label>
          </li>
        </ul>
        <p class="group-description" id="url-help">
          The address you open Nightscout with, e.g. <code>https://my-nightscout.example.com</code>.
          Plain http and local addresses (such as a Docker container name) only work when the server
          administrator has allowlisted them.
        </p>
        ${errorFor('name', 'baseUrl')}
      </div>

      <fieldset>
        <legend class="heading">Authentication</legend>
        <ul class="boxed-list">
          ${AUTH_OPTIONS.map(
            (o) =>
              html`<li class="check-row">
                <label>
                  <input
                    type="radio"
                    name="authType"
                    aria-labelledby="auth-${o.value}-title"
                    aria-describedby="auth-${o.value}-help"
                    .value=${o.value}
                    .checked=${this.authType === o.value}
                    @change=${() => {
                      this.authType = o.value;
                      this.testResult = null;
                    }}
                  />
                  <span class="row-title">
                    <span id="auth-${o.value}-title">${o.label}</span>
                    <span class="subtitle" id="auth-${o.value}-help">${o.help}</span>
                  </span>
                </label>
              </li>`,
          )}
        </ul>
      </fieldset>

      ${
        needsSecret
          ? html`<div class="stack-tight">
              <ul class="boxed-list" aria-label=${secretLabel}>
                <li class="entry-row has-suffix">
                  <input
                    id="secret"
                    name="secret"
                    type=${this.revealSecret ? 'text' : 'password'}
                    autocomplete="off"
                    spellcheck="false"
                    placeholder=" "
                    aria-invalid=${fe.secret ? 'true' : 'false'}
                    aria-describedby="secret-help ${fe.secret ? 'secret-err' : ''}"
                  />
                  <label for="secret">${secretLabel}</label>
                  <button
                    type="button"
                    class="flat suffix"
                    aria-pressed=${this.revealSecret}
                    aria-label="Show secret"
                    @click=${() => (this.revealSecret = !this.revealSecret)}
                  >
                    ${this.revealSecret ? 'Hide' : 'Show'}
                  </button>
                </li>
              </ul>
              <p class="group-description" id="secret-help">
                ${keepsSecret ? 'A secret is stored; leave this empty to keep it. ' : ''}Stored
                encrypted on the server. It is never shown again.
              </p>
              ${errorFor('secret')}
            </div>`
          : nothing
      }
      ${this.renderTestResult()}
      <div class="group-actions">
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
