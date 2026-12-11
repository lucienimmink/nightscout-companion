import { LitElement, css, html, nothing } from 'lit';
import type { CreateDeviceTokenResponse, DeviceToken } from '@nsc/contracts/client';
import { formatDateTime } from '../lib/glucose.ts';
import { api, ApiError } from '../services/api.ts';
import { StoreController } from '../state/controllers.ts';
import { shared } from '../styles/shared.ts';

/**
 * Device tokens for widgets (Cinnamon desklet, your own tools, …). A token only reads the
 * current value; it is shown once, after creation, and can be revoked here.
 */
export class DeviceTokenSettings extends LitElement {
  private store = new StoreController(this);
  static override properties = {
    tokens: { state: true },
    created: { state: true },
    error: { state: true },
    busy: { state: true },
    confirmRevoke: { state: true },
    copied: { state: true },
  };
  declare tokens: DeviceToken[] | null;
  declare created: CreateDeviceTokenResponse | null;
  declare error: string | null;
  declare busy: boolean;
  declare confirmRevoke: DeviceToken | null;
  declare copied: string | null;

  static override styles = [
    shared,
    css`
      .secret {
        display: grid;
        gap: 10px;
      }
      code {
        display: block;
        padding: 8px 10px;
        border-radius: var(--radius-button);
        background: var(--view-bg-color);
        font-family: var(--monospace-font, ui-monospace, monospace);
        font-size: 0.85rem;
        overflow-wrap: anywhere;
        user-select: all;
      }
      .copy-row {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        gap: 8px;
        align-items: center;
      }
      form.add {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        gap: 8px;
        align-items: center;
      }
      dialog {
        border: none;
        border-radius: var(--radius-card);
        background: var(--popover-bg-color);
        color: var(--view-fg-color);
        box-shadow: var(--shadow-card);
        padding: 20px;
        max-width: min(420px, 92vw);
      }
      dialog::backdrop {
        background: rgb(0 0 0 / 40%);
      }
      .dialog-actions {
        display: flex;
        gap: 8px;
        justify-content: flex-end;
        margin-top: 16px;
      }
    `,
  ];

  constructor() {
    super();
    this.tokens = null;
    this.created = null;
    this.error = null;
    this.busy = false;
    this.confirmRevoke = null;
    this.copied = null;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    void this.load();
  }

  private async load() {
    try {
      this.tokens = (await api.deviceTokens()).tokens;
    } catch (err) {
      this.error = err instanceof ApiError ? err.message : 'Could not load device tokens';
    }
  }

  private async create(e: SubmitEvent) {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const input = form.elements.namedItem('name') as HTMLInputElement;
    const name = input.value.trim();
    if (!name) {
      this.error = 'Enter a name for the device, for example “Laptop desklet”.';
      return;
    }
    this.busy = true;
    this.error = null;
    try {
      this.created = await api.createDeviceToken(name);
      form.reset();
      await this.load();
    } catch (err) {
      this.error = err instanceof ApiError ? err.message : 'Could not create the token';
    } finally {
      this.busy = false;
    }
  }

  private async revoke(t: DeviceToken) {
    this.renderRoot.querySelector<HTMLDialogElement>('dialog')?.close();
    this.busy = true;
    this.error = null;
    try {
      await api.deleteDeviceToken(t.id);
      if (this.created?.id === t.id) this.created = null;
      await this.load();
    } catch (err) {
      this.error = err instanceof ApiError ? err.message : 'Could not revoke the token';
    } finally {
      this.busy = false;
    }
  }

  private askRevoke(t: DeviceToken) {
    this.confirmRevoke = t;
    void this.updateComplete.then(() =>
      this.renderRoot.querySelector<HTMLDialogElement>('dialog')?.showModal(),
    );
  }

  private async copy(what: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      this.copied = what;
      setTimeout(() => {
        if (this.copied === what) this.copied = null;
      }, 2000);
    } catch {
      /* clipboard may be unavailable; the text can still be selected */
    }
  }

  private copyRow(what: string, label: string, text: string) {
    return html`<div class="copy-row">
      <code aria-label=${label} data-testid="${what}-value">${text}</code>
      <button type="button" @click=${() => this.copy(what, text)}>
        ${this.copied === what ? 'Copied' : 'Copy'}
      </button>
    </div>`;
  }

  private renderCreated(c: CreateDeviceTokenResponse) {
    const url = `${location.origin}/api/v1/widget`;
    return html`<div class="banner success secret" role="status">
      <div>
        <strong>Token for “${c.name}” created.</strong> Copy it now: it is shown only once. It can
        only read the current glucose value.
      </div>
      ${this.copyRow('token', 'Device token', c.token)}
      <div>Address for the widget:</div>
      ${this.copyRow('url', 'Widget address', url)}
      <div>
        For tools that cannot send an Authorization header, use this address instead. Keep it
        private: it contains the token.
      </div>
      ${this.copyRow('url-token', 'Widget address with token', `${url}?token=${c.token}`)}
      <div>
        <button type="button" class="flat" @click=${() => (this.created = null)}>Done</button>
      </div>
    </div>`;
  }

  private renderCreateForm() {
    return html`<form class="add" @submit=${this.create} novalidate>
      <ul class="boxed-list">
        <li class="entry-row">
          <input
            id="dev-name"
            name="name"
            placeholder=" "
            maxlength="100"
            autocomplete="off"
            aria-describedby="dev-d"
          />
          <label for="dev-name">Device name</label>
        </li>
      </ul>
      <button type="submit" ?disabled=${this.busy}>Create token</button>
    </form>`;
  }

  override render() {
    const list = this.tokens;
    // Only administrators create tokens (the server enforces it); viewers can revoke their own.
    const canCreate = this.store.value.session?.user?.role === 'admin';
    return html`<section class="stack" aria-labelledby="dev-h">
      <div class="group-header">
        <h2 id="dev-h" class="title-4">Widgets and devices</h2>
        <p class="caption dim" id="dev-d">
          A device token lets a desktop widget or another tool show your current glucose value. It
          cannot see history, settings or anything else, and you can revoke it at any time.
        </p>
      </div>
      ${
        this.error
          ? html`<div class="banner error" role="alert">
              <span class="icon" aria-hidden="true">!</span>${this.error}
            </div>`
          : nothing
      }
      ${this.created ? this.renderCreated(this.created) : nothing}
      ${
        list === null
          ? html`<span class="spinner" role="status" aria-label="Loading"></span>`
          : html`<ul class="boxed-list" aria-label="Device tokens">
              ${
                list.length === 0
                  ? html`<li class="dim">No device tokens yet.</li>`
                  : list.map(
                      (t) =>
                        html`<li>
                          <div class="row-title">
                            <strong>${t.name}</strong>
                            <span class="subtitle"
                              >Created ${formatDateTime(t.createdAt)} ·
                              ${t.lastUsedAt ? `last used ${formatDateTime(t.lastUsedAt)}` : 'never used'}</span
                            >
                          </div>
                          <button
                            class="flat error-text"
                            @click=${() => this.askRevoke(t)}
                            ?disabled=${this.busy}
                            aria-label="Revoke ${t.name}"
                          >
                            Revoke
                          </button>
                        </li>`,
                    )
              }
            </ul>`
      }
      ${
        canCreate
          ? this.renderCreateForm()
          : html`<p class="caption dim">Only an administrator can create device tokens.</p>`
      }
      ${
        this.confirmRevoke
          ? html`<dialog aria-labelledby="rev-h" @close=${() => (this.confirmRevoke = null)}>
              <h3 id="rev-h" class="title-4">Revoke “${this.confirmRevoke.name}”?</h3>
              <p>Widgets using this token stop showing values. This cannot be undone.</p>
              <div class="dialog-actions">
                <button
                  @click=${() => this.renderRoot.querySelector<HTMLDialogElement>('dialog')?.close()}
                >
                  Cancel
                </button>
                <button class="destructive" @click=${() => this.revoke(this.confirmRevoke!)}>
                  Revoke
                </button>
              </div>
            </dialog>`
          : nothing
      }
    </section>`;
  }
}
customElements.define('device-token-settings', DeviceTokenSettings);
