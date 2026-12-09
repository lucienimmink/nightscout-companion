import { LitElement, css, html, nothing } from 'lit';
import type { Passkey } from '@nsc/contracts/client';
import { formatDateTime } from '../lib/glucose.ts';
import { passkeyErrorMessage, passkeysSupported, registerPasskey } from '../lib/passkeys.ts';
import { api, ApiError } from '../services/api.ts';
import { shared } from '../styles/shared.ts';

/** The own passkeys: add one on this device, see when each was used, remove them. */
export class PasskeySettings extends LitElement {
  static override properties = {
    passkeys: { state: true },
    error: { state: true },
    added: { state: true },
    busy: { state: true },
    confirmRemove: { state: true },
  };
  declare passkeys: Passkey[] | null;
  declare error: string | null;
  declare added: string | null;
  declare busy: boolean;
  declare confirmRemove: Passkey | null;

  static override styles = [
    shared,
    css`
      form.add {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        gap: 8px;
        align-items: center;
      }
      .tag {
        font-size: 0.75rem;
        font-weight: 700;
        padding: 1px 8px;
        border-radius: var(--radius-pill);
        background: color-mix(in srgb, var(--accent-bg-color) 18%, transparent);
        margin-left: 6px;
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
    this.passkeys = null;
    this.error = null;
    this.added = null;
    this.busy = false;
    this.confirmRemove = null;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    void this.load();
  }

  private async load() {
    try {
      this.passkeys = (await api.passkeys()).passkeys;
    } catch (err) {
      this.error = err instanceof ApiError ? err.message : 'Could not load passkeys';
    }
  }

  private async add(e: SubmitEvent) {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const input = form.elements.namedItem('name') as HTMLInputElement;
    const name = input.value.trim() || 'Passkey';
    this.busy = true;
    this.error = null;
    this.added = null;
    try {
      const passkey = await registerPasskey(name);
      this.added = passkey.name;
      form.reset();
      await this.load();
    } catch (err) {
      this.error = passkeyErrorMessage(err, 'add the passkey');
    } finally {
      this.busy = false;
    }
  }

  private async removePasskey(p: Passkey) {
    this.renderRoot.querySelector<HTMLDialogElement>('dialog')?.close();
    this.busy = true;
    this.error = null;
    this.added = null;
    try {
      await api.deletePasskey(p.id);
      await this.load();
    } catch (err) {
      this.error = err instanceof ApiError ? err.message : 'Could not remove the passkey';
    } finally {
      this.busy = false;
    }
  }

  private askRemove(p: Passkey) {
    this.confirmRemove = p;
    void this.updateComplete.then(() =>
      this.renderRoot.querySelector<HTMLDialogElement>('dialog')?.showModal(),
    );
  }

  override render() {
    const list = this.passkeys;
    const supported = passkeysSupported();
    return html`<section class="stack" aria-labelledby="pk-h">
      <div class="group-header">
        <h2 id="pk-h" class="title-4">Passkeys</h2>
        <p class="caption dim" id="pk-d">
          Sign in with your fingerprint, face, screen lock or a security key instead of your
          password. Your password keeps working.
        </p>
      </div>
      ${
        this.error
          ? html`<div class="banner error" role="alert">
              <span class="icon" aria-hidden="true">!</span>${this.error}
            </div>`
          : nothing
      }
      ${
        this.added
          ? html`<div class="banner success" role="status">
              <span class="icon" aria-hidden="true">✓</span>
              <span>Passkey “${this.added}” added. You can now use it to sign in.</span>
            </div>`
          : nothing
      }
      ${
        list === null
          ? html`<span class="spinner" role="status" aria-label="Loading"></span>`
          : html`<ul class="boxed-list" aria-label="Passkeys">
              ${
                list.length === 0
                  ? html`<li class="dim">No passkeys yet.</li>`
                  : list.map(
                      (p) =>
                        html`<li>
                          <div class="row-title">
                            <strong>${p.name}</strong
                            >${p.backedUp ? html`<span class="tag">Synced</span>` : nothing}
                            <span class="subtitle"
                              >Added ${formatDateTime(p.createdAt)} ·
                              ${p.lastUsedAt ? `last used ${formatDateTime(p.lastUsedAt)}` : 'never used'}</span
                            >
                          </div>
                          <button
                            class="flat error-text"
                            @click=${() => this.askRemove(p)}
                            ?disabled=${this.busy}
                            aria-label="Remove ${p.name}"
                          >
                            Remove
                          </button>
                        </li>`,
                    )
              }
            </ul>`
      }
      ${
        supported
          ? html`<form class="add" @submit=${this.add} novalidate>
              <ul class="boxed-list">
                <li class="entry-row">
                  <input
                    id="pk-name"
                    name="name"
                    placeholder=" "
                    maxlength="100"
                    autocomplete="off"
                    aria-describedby="pk-d"
                  />
                  <label for="pk-name">Passkey name, e.g. “Phone”</label>
                </li>
              </ul>
              <button type="submit" ?disabled=${this.busy}>Add passkey</button>
            </form>`
          : html`<p class="caption dim">
              This browser can't create passkeys here. Passkeys need a browser that supports them
              and a secure (https) address.
            </p>`
      }
      ${
        this.confirmRemove
          ? html`<dialog aria-labelledby="rm-h" @close=${() => (this.confirmRemove = null)}>
              <h3 id="rm-h" class="title-4">Remove “${this.confirmRemove.name}”?</h3>
              <p>
                You can no longer sign in with it. The passkey may stay on your device or in your
                password manager; you can delete it there.
              </p>
              <div class="dialog-actions">
                <button
                  @click=${() => this.renderRoot.querySelector<HTMLDialogElement>('dialog')?.close()}
                >
                  Cancel
                </button>
                <button class="destructive" @click=${() => this.removePasskey(this.confirmRemove!)}>
                  Remove
                </button>
              </div>
            </dialog>`
          : nothing
      }
    </section>`;
  }
}
customElements.define('passkey-settings', PasskeySettings);
