import { LitElement, css, html, nothing } from 'lit';
import type { Role, User } from '@nsc/contracts/client';
import { formatDateTime } from '../lib/glucose.ts';
import { api, ApiError } from '../services/api.ts';
import { store } from '../state/store.ts';
import { shared } from '../styles/shared.ts';

const ROLE_LABEL: Record<Role, string> = { admin: 'Administrator', viewer: 'Viewer' };

/**
 * Accounts on this server, for administrators. The server enforces the rules (always one
 * administrator, not deleting yourself, not changing your own role); the UI only avoids
 * offering what would be refused.
 */
export class UserSettings extends LitElement {
  static override properties = {
    me: { type: String },
    users: { state: true },
    error: { state: true },
    notice: { state: true },
    busy: { state: true },
    newRole: { state: true },
    editing: { state: true },
    editRole: { state: true },
    editError: { state: true },
    confirmDelete: { state: true },
  };
  /** Username of the signed-in administrator. */
  declare me: string;
  declare users: User[] | null;
  declare error: string | null;
  declare notice: string | null;
  declare busy: boolean;
  declare newRole: Role;
  declare editing: User | null;
  declare editRole: Role;
  declare editError: string | null;
  declare confirmDelete: User | null;

  static override styles = [
    shared,
    css`
      /* Space between the users list and the form below it. */
      .add-section {
        margin-top: 32px;
      }
      form.add {
        display: grid;
        gap: 12px;
      }
      .role-row {
        display: flex;
        flex-wrap: wrap;
        gap: 8px 16px;
        align-items: center;
        justify-content: space-between;
      }
      .row-actions {
        display: flex;
        gap: 4px;
      }
      .you {
        font-weight: 400;
        color: var(--dim-fg-color);
      }
      dialog {
        border: none;
        border-radius: var(--radius-card);
        background: var(--popover-bg-color);
        color: var(--view-fg-color);
        box-shadow: var(--shadow-card);
        padding: 20px;
        width: min(440px, 92vw);
      }
      dialog::backdrop {
        background: rgb(0 0 0 / 40%);
      }
      dialog form {
        display: grid;
        gap: 12px;
      }
      dialog h3 {
        margin: 0;
      }
      .dialog-actions {
        display: flex;
        gap: 8px;
        justify-content: flex-end;
        margin-top: 4px;
      }
    `,
  ];

  constructor() {
    super();
    this.me = '';
    this.users = null;
    this.error = null;
    this.notice = null;
    this.busy = false;
    this.newRole = 'viewer';
    this.editing = null;
    this.editRole = 'viewer';
    this.editError = null;
    this.confirmDelete = null;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    void this.load();
  }

  private async load() {
    try {
      this.users = (await api.users()).users;
    } catch (err) {
      this.error = err instanceof ApiError ? err.message : 'Could not load users';
    }
  }

  private isMe(u: User) {
    return u.username === this.me;
  }

  private message(err: unknown, fallback: string) {
    if (!(err instanceof ApiError)) return fallback;
    const fields = Object.values(err.fieldErrors);
    return fields.length && err.code === 'validation_error'
      ? `${err.message}: ${fields.join(', ')}.`
      : err.message;
  }

  private async create(e: SubmitEvent) {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const get = (n: string) => (form.elements.namedItem(n) as HTMLInputElement).value;
    const username = get('username').trim();
    const password = get('password');
    if (!username || password.length < 12) {
      this.error = 'Enter a username and a password of at least 12 characters.';
      return;
    }
    if (password !== get('repeat')) {
      this.error = 'The passwords do not match.';
      return;
    }
    this.busy = true;
    this.error = null;
    this.notice = null;
    try {
      const user = await api.createUser({ username, password, role: this.newRole });
      form.reset();
      this.newRole = 'viewer';
      this.notice = `${user.username} can now sign in as ${ROLE_LABEL[user.role].toLowerCase()}.`;
      await this.load();
    } catch (err) {
      this.error = this.message(err, 'Could not create the user');
    } finally {
      this.busy = false;
    }
  }

  private openDialog(id: string) {
    void this.updateComplete.then(() =>
      this.renderRoot.querySelector<HTMLDialogElement>(`#${id}`)?.showModal(),
    );
  }

  private closeDialog(id: string) {
    this.renderRoot.querySelector<HTMLDialogElement>(`#${id}`)?.close();
  }

  private edit(u: User) {
    this.editing = u;
    this.editRole = u.role;
    this.editError = null;
    this.openDialog('edit-dialog');
  }

  private async save(e: SubmitEvent) {
    e.preventDefault();
    const u = this.editing;
    if (!u) return;
    const form = e.target as HTMLFormElement;
    const field = (n: string) => form.elements.namedItem(n) as HTMLInputElement | null;
    const username = field('username')!.value.trim();
    const password = field('password')?.value ?? '';
    if (password && password.length < 12) {
      this.editError = 'The new password needs at least 12 characters.';
      return;
    }
    if (password !== (field('repeat')?.value ?? '')) {
      this.editError = 'The passwords do not match.';
      return;
    }
    const body = {
      ...(username !== u.username ? { username } : {}),
      ...(this.editRole !== u.role ? { role: this.editRole } : {}),
      ...(password ? { password } : {}),
    };
    if (Object.keys(body).length === 0) {
      this.closeDialog('edit-dialog');
      return;
    }
    this.busy = true;
    this.editError = null;
    try {
      const updated = await api.updateUser(u.id, body);
      this.closeDialog('edit-dialog');
      this.notice = password
        ? `Password of ${updated.username} changed. They were signed out everywhere.`
        : `${updated.username} saved.`;
      // Renaming yourself: the session shows the new name.
      if (this.isMe(u)) await store.refreshSession();
      await this.load();
    } catch (err) {
      this.editError = this.message(err, 'Could not save the changes');
    } finally {
      this.busy = false;
    }
  }

  private askDelete(u: User) {
    this.confirmDelete = u;
    this.openDialog('delete-dialog');
  }

  private async deleteUser(u: User) {
    this.closeDialog('delete-dialog');
    this.busy = true;
    this.error = null;
    this.notice = null;
    try {
      await api.deleteUser(u.id);
      this.notice = `${u.username} was deleted.`;
      await this.load();
    } catch (err) {
      this.error = this.message(err, 'Could not delete the user');
    } finally {
      this.busy = false;
    }
  }

  private roleToggle(id: string, value: Role, set: (r: Role) => void, disabled = false) {
    return html`<div class="linked" role="group" aria-labelledby=${id}>
      ${(['viewer', 'admin'] as Role[]).map(
        (r) =>
          html`<button
            type="button"
            aria-pressed=${value === r}
            ?disabled=${disabled}
            @click=${() => set(r)}
          >
            ${ROLE_LABEL[r]}
          </button>`,
      )}
    </div>`;
  }

  private passwordRows(prefix: string, required: boolean) {
    return html`<li class="entry-row">
        <input
          id="${prefix}-password"
          name="password"
          type="password"
          autocomplete="new-password"
          placeholder=" "
          minlength="12"
          ?required=${required}
        />
        <label for="${prefix}-password">${required ? 'Password' : 'New password (optional)'}</label>
      </li>
      <li class="entry-row">
        <input
          id="${prefix}-repeat"
          name="repeat"
          type="password"
          autocomplete="new-password"
          placeholder=" "
          ?required=${required}
        />
        <label for="${prefix}-repeat">Repeat password</label>
      </li>`;
  }

  private renderEdit(u: User) {
    const me = this.isMe(u);
    return html`<dialog
      id="edit-dialog"
      aria-labelledby="edit-h"
      @close=${() => (this.editing = null)}
    >
      <form @submit=${this.save} novalidate>
        <h3 id="edit-h" class="title-4">Edit ${u.username}</h3>
        <ul class="boxed-list">
          <li class="entry-row">
            <input
              id="edit-username"
              name="username"
              placeholder=" "
              autocomplete="off"
              maxlength="64"
              .value=${u.username}
            />
            <label for="edit-username">Username</label>
          </li>
          <li class="role-row">
            <span class="row-title" id="edit-role-l"
              >Role${
                me ? html`<span class="subtitle">You cannot change your own role.</span>` : nothing
              }</span
            >
            ${this.roleToggle('edit-role-l', this.editRole, (r) => (this.editRole = r), me)}
          </li>
          ${me ? nothing : this.passwordRows('edit', false)}
        </ul>
        ${
          me
            ? html`<p class="caption dim">Change your own password under Security.</p>`
            : html`<p class="caption dim">
                Setting a new password signs ${u.username} out on every device.
              </p>`
        }
        ${this.editError ? html`<p class="error-text" role="alert">${this.editError}</p>` : nothing}
        <div class="dialog-actions">
          <button type="button" @click=${() => this.closeDialog('edit-dialog')}>Cancel</button>
          <button class="suggested" type="submit" ?disabled=${this.busy}>Save</button>
        </div>
      </form>
    </dialog>`;
  }

  private renderDelete(u: User) {
    return html`<dialog
      id="delete-dialog"
      aria-labelledby="del-h"
      @close=${() => (this.confirmDelete = null)}
    >
      <h3 id="del-h" class="title-4">Delete ${u.username}?</h3>
      <p>
        ${u.username} is signed out, and their passkeys, device tokens and preferences are removed.
        This cannot be undone.
      </p>
      <div class="dialog-actions">
        <button @click=${() => this.closeDialog('delete-dialog')}>Cancel</button>
        <button class="destructive" @click=${() => this.deleteUser(u)}>Delete</button>
      </div>
    </dialog>`;
  }

  override render() {
    const list = this.users;
    const admins = list?.filter((u) => u.role === 'admin').length ?? 0;
    return html`<section class="stack" aria-labelledby="users-h">
        <div class="group-header">
          <h2 id="users-h" class="title-4">Users</h2>
          <p class="caption dim">
            Administrators can also change the connection (viewers can only test it), manage users
            and create device tokens for widgets. Viewers see the glucose data and manage only their
            own password, passkeys and preferences. There is always at least one administrator.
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
          this.notice
            ? html`<div class="banner success" role="status">
                <span class="icon" aria-hidden="true">✓</span><span>${this.notice}</span>
              </div>`
            : nothing
        }
        ${
          list === null
            ? html`<span class="spinner" role="status" aria-label="Loading"></span>`
            : html`<ul class="boxed-list" aria-label="Users">
                ${list.map((u) => {
                  const me = this.isMe(u);
                  const lastAdmin = u.role === 'admin' && admins <= 1;
                  return html`<li>
                    <div class="row-title">
                      <strong
                        >${u.username}${me ? html` <span class="you">(you)</span>` : nothing}</strong
                      >
                      <span class="subtitle"
                        >${ROLE_LABEL[u.role]} · created ${formatDateTime(u.createdAt)}</span
                      >
                    </div>
                    <div class="row-actions">
                      <button
                        class="flat"
                        @click=${() => this.edit(u)}
                        ?disabled=${this.busy}
                        aria-label="Edit ${u.username}"
                      >
                        Edit
                      </button>
                      ${
                        me || lastAdmin
                          ? nothing
                          : html`<button
                              class="flat error-text"
                              @click=${() => this.askDelete(u)}
                              ?disabled=${this.busy}
                              aria-label="Delete ${u.username}"
                            >
                              Delete
                            </button>`
                      }
                    </div>
                  </li>`;
                })}
              </ul>`
        }
      </section>

      <section class="stack add-section" aria-labelledby="add-user-h">
        <h3 id="add-user-h" class="heading">Add a user</h3>
        <form class="add" @submit=${this.create} novalidate>
          <ul class="boxed-list">
            <li class="entry-row">
              <input
                id="new-username"
                name="username"
                placeholder=" "
                autocomplete="off"
                maxlength="64"
                required
              />
              <label for="new-username">Username</label>
            </li>
            ${this.passwordRows('new', true)}
            <li class="role-row">
              <span class="row-title" id="new-role-l">Role</span>
              ${this.roleToggle('new-role-l', this.newRole, (r) => (this.newRole = r))}
            </li>
          </ul>
          <p class="caption dim">
            Letters, digits, dot, dash and underscore; the password needs at least 12 characters.
            Share it with the person in a safe way; they can change it under Security.
          </p>
          <div class="group-actions">
            <button class="suggested" type="submit" ?disabled=${this.busy}>Add user</button>
          </div>
        </form>
      </section>
      ${this.editing ? this.renderEdit(this.editing) : nothing}
      ${this.confirmDelete ? this.renderDelete(this.confirmDelete) : nothing}`;
  }
}
customElements.define('user-settings', UserSettings);
