import { LitElement, css, html, nothing } from 'lit';
import type { Connection, ConnectionTestResult } from '@nsc/contracts/client';
import { api, ApiError } from '../services/api.ts';
import { StoreController } from '../state/controllers.ts';
import { store } from '../state/store.ts';
import { shared } from '../styles/shared.ts';
import './connection-form.ts';
import { t, serverText, upstreamMessage } from '../i18n/index.ts';

const AUTH_LABEL = {
  none: () => t('connForm.noneLabel'),
  'access-token': () => t('connForm.accessToken'),
  'api-secret': () => t('connForm.apiSecret'),
};

/**
 * Manage connections: edit, test, activate, delete. MVP: one active connection. Viewers only
 * see the connections and can test them; the server enforces this too.
 */
export class ConnectionSettings extends LitElement {
  private store = new StoreController(this);
  static override properties = {
    connections: { state: true },
    editing: { state: true },
    adding: { state: true },
    error: { state: true },
    results: { state: true },
    pending: { state: true },
    confirmDelete: { state: true },
  };
  declare connections: Connection[] | null;
  declare editing: string | null;
  declare adding: boolean;
  declare error: string | null;
  declare results: Record<string, ConnectionTestResult>;
  declare pending: string | null;
  declare confirmDelete: Connection | null;

  static override styles = [
    shared,
    css`
      .tag {
        font-size: 0.75rem;
        font-weight: 700;
        padding: 1px 8px;
        border-radius: var(--radius-pill);
        background: color-mix(in srgb, var(--accent-bg-color) 18%, transparent);
        margin-inline-start: 6px;
      }
      .row-actions {
        display: flex;
        gap: 6px;
        flex-wrap: wrap;
        justify-content: flex-end;
      }
      @media (max-width: 640px) {
        .boxed-list > li {
          flex-wrap: wrap;
        }
        .row-actions {
          width: 100%;
          justify-content: flex-start;
        }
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
      /* AdwDialog with the connection form: header with title, the form scrolls below. */
      dialog.form-dialog {
        width: min(600px, 94vw);
        max-width: none;
        max-height: min(860px, 92vh);
        padding: 0;
        background: var(--window-bg-color);
      }
      .dialog-header {
        position: sticky;
        top: 0;
        z-index: 1;
        display: grid;
        grid-template-columns: 1fr auto 1fr;
        align-items: center;
        padding: 8px 10px;
        background: var(--headerbar-bg-color);
        box-shadow: inset 0 -1px var(--headerbar-shade-color);
      }
      .dialog-header h3 {
        margin: 0;
        grid-column: 2;
      }
      .dialog-header button {
        justify-self: end;
      }
      .dialog-body {
        padding: 18px 20px 20px;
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
    this.connections = null;
    this.editing = null;
    this.adding = false;
    this.error = null;
    this.results = {};
    this.pending = null;
    this.confirmDelete = null;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    void this.load();
  }

  private async load() {
    try {
      this.connections = (await api.connections()).connections;
    } catch (err) {
      this.error = err instanceof ApiError ? err.message : t('connections.loadFailed');
    }
  }

  private async run(id: string, fn: () => Promise<unknown>) {
    this.pending = id;
    this.error = null;
    try {
      await fn();
    } catch (err) {
      this.error = err instanceof ApiError ? err.message : t('connections.actionFailed');
    } finally {
      this.pending = null;
    }
  }

  private test(c: Connection) {
    return this.run(c.id, async () => {
      this.results = { ...this.results, [c.id]: await api.testConnection(c.id) };
    });
  }

  private activate(c: Connection) {
    return this.run(c.id, async () => {
      await api.activateConnection(c.id);
      await this.load();
      await store.reloadDashboard();
    });
  }

  private async deleteConnection(c: Connection) {
    this.confirmDelete = null;
    this.renderRoot.querySelector<HTMLDialogElement>('dialog.confirm-dialog')?.close();
    await this.run(c.id, async () => {
      await api.deleteConnection(c.id);
      await this.load();
      await store.reloadDashboard();
    });
  }

  private askDelete(c: Connection) {
    this.confirmDelete = c;
    void this.updateComplete.then(() =>
      this.renderRoot.querySelector<HTMLDialogElement>('dialog.confirm-dialog')?.showModal(),
    );
  }

  private async saved() {
    this.closeForm();
    this.editing = null;
    this.adding = false;
    await this.load();
    await store.reloadDashboard();
  }

  /** Open the connection form in a dialog: an id to edit, or 'new' to add one. */
  private openForm(id: string) {
    if (id === 'new') this.adding = true;
    else this.editing = id;
    void this.updateComplete.then(() =>
      this.renderRoot.querySelector<HTMLDialogElement>('dialog.form-dialog')?.showModal(),
    );
  }

  private closeForm() {
    this.renderRoot.querySelector<HTMLDialogElement>('dialog.form-dialog')?.close();
  }

  private renderFormDialog() {
    const editing = this.connections?.find((c) => c.id === this.editing) ?? null;
    if (!editing && !this.adding) return nothing;
    const title = editing ? t('connections.editTitle') : t('connections.addTitle');
    return html`<dialog
      class="form-dialog"
      aria-labelledby="form-h"
      @close=${() => {
        this.editing = null;
        this.adding = false;
      }}
    >
      <div class="dialog-header">
        <h3 id="form-h" class="heading">${title}</h3>
        <button class="flat" type="button" @click=${this.closeForm} aria-label=${t('common.close')}>
          ✕
        </button>
      </div>
      <div class="dialog-body">
        <connection-form
          .connection=${editing}
          submitLabel=${editing ? t('connections.saveChanges') : t('connections.addAndActivate')}
          @saved=${this.saved}
        >
          <button slot="extra-actions" type="button" class="flat" @click=${this.closeForm}>
            ${t('common.cancel')}
          </button>
        </connection-form>
      </div>
    </dialog>`;
  }

  private get canManage() {
    return this.store.value.session?.user?.role === 'admin';
  }

  private renderRow(c: Connection) {
    const r = this.results[c.id];
    const busy = this.pending === c.id;
    const manage = this.canManage;
    return html`<li>
      <div class="row-title">
        <strong>${c.name}</strong
        >${c.active ? html`<span class="tag">${t('connections.active')}</span>` : nothing}
        <span class="subtitle"
          >${c.baseUrl} ·
          ${
            c.hasSecret
              ? t('connections.stored', { auth: AUTH_LABEL[c.authType]() })
              : AUTH_LABEL[c.authType]()
          }</span
        >
        ${
          r
            ? html`<span class="subtitle ${r.status === 'ok' ? '' : 'error-text'}" role="status"
                >${r.status === 'ok' ? '✓' : '!'}
                ${
                  r.status === 'ok'
                    ? serverText(r.message)
                    : upstreamMessage(r.status, serverText(r.message))
                }</span
              >`
            : nothing
        }
      </div>
      <div class="row-actions">
        <button @click=${() => this.test(c)} ?disabled=${busy}>${t('common.test')}</button>
        ${
          manage
            ? html`${
                  c.active
                    ? nothing
                    : html`<button @click=${() => this.activate(c)} ?disabled=${busy}>
                        ${t('connections.makeActive')}
                      </button>`
                }
                <button @click=${() => this.openForm(c.id)} ?disabled=${busy}>
                  ${t('common.edit')}
                </button>
                <button
                  class="flat error-text"
                  @click=${() => this.askDelete(c)}
                  ?disabled=${busy}
                  aria-label=${t('connections.deleteNamed', { name: c.name })}
                >
                  ${t('common.delete')}
                </button>`
            : nothing
        }
      </div>
    </li>`;
  }

  override render() {
    const list = this.connections;
    return html`<section class="stack" aria-labelledby="conn-h">
      <div class="group-header">
        <h2 id="conn-h" class="title-4">${t('connections.title')}</h2>
        ${
          this.canManage ? nothing : html`<p class="caption dim">${t('connections.viewerNote')}</p>`
        }
      </div>
      ${this.error ? html`<div class="banner error" role="alert"><span class="icon" aria-hidden="true">!</span>${this.error}</div>` : nothing}
      ${
        list === null
          ? html`<span class="spinner" role="status" aria-label=${t('common.loading')}></span>`
          : html`<ul class="boxed-list">
              ${list.length === 0 ? html`<li class="dim">${t('connections.none')}</li>` : list.map((c) => this.renderRow(c))}
            </ul>`
      }
      ${
        this.canManage
          ? html`<div>
                <button @click=${() => this.openForm('new')}>${t('connections.add')}</button>
              </div>
              ${this.renderFormDialog()}`
          : nothing
      }
      ${
        this.confirmDelete
          ? html`<dialog
              class="confirm-dialog"
              aria-labelledby="del-h"
              @close=${() => (this.confirmDelete = null)}
            >
              <h3 id="del-h" class="title-4">
                ${t('connections.deleteTitle', { name: this.confirmDelete.name })}
              </h3>
              <p>${t('connections.deleteText')}</p>
              <div class="dialog-actions">
                <button
                  @click=${() => this.renderRoot.querySelector<HTMLDialogElement>('dialog.confirm-dialog')?.close()}
                >
                  ${t('common.cancel')}
                </button>
                <button
                  class="destructive"
                  @click=${() => this.deleteConnection(this.confirmDelete!)}
                >
                  ${t('common.delete')}
                </button>
              </div>
            </dialog>`
          : nothing
      }
    </section>`;
  }
}
customElements.define('connection-settings', ConnectionSettings);
