import { LitElement, css, html, nothing } from 'lit';
import type { SyncStatus } from '@nsc/contracts/client';
import { formatAge, formatDateTime } from '../lib/glucose.ts';
import type { StreamState } from '../state/store.ts';
import { shared } from '../styles/shared.ts';
import { t, tr } from '../i18n/index.ts';

/** Connection to Nightscout (via the server) and the live stream to this browser. */
export class SyncStatusView extends LitElement {
  static override properties = {
    sync: { attribute: false },
    stream: {},
    online: { type: Boolean },
    connectionName: {},
    now: { type: Number },
  };
  declare sync: SyncStatus | null;
  declare stream: StreamState;
  declare online: boolean;
  declare connectionName: string | null;
  declare now: number;

  static override styles = [
    shared,
    css`
      :host {
        display: block;
      }
      .wrap {
        display: flex;
        flex-wrap: wrap;
        gap: 6px 20px;
        align-items: center;
        font-size: 0.9rem;
      }
      .item {
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .dot {
        width: 10px;
        height: 10px;
        border-radius: 50%;
        background: var(--dim-fg-color);
        flex: none;
      }
      .ok {
        background: var(--success-bg-color);
      }
      .warn {
        background: var(--warning-bg-color);
      }
      .bad {
        background: var(--error-bg-color);
      }
    `,
  ];

  constructor() {
    super();
    this.sync = null;
    this.stream = 'idle';
    this.online = true;
    this.connectionName = null;
    this.now = Date.now();
  }

  override render() {
    const s = this.sync;
    const state = s?.state ?? 'disconnected';
    const nsText = t(`sync.${state}`);
    const nsClass = { connected: 'ok', degraded: 'warn', disconnected: 'bad' }[state];
    const streamText = !this.online ? t('sync.deviceOffline') : t(`sync.${this.stream}`);
    const streamClass = !this.online ? 'bad' : this.stream === 'open' ? 'ok' : 'warn';

    return html`<div class="wrap" role="status" aria-live="polite" data-testid="sync-status">
      <span class="item">
        <span class="dot ${nsClass}" aria-hidden="true"></span>
        <span
          >${
            this.connectionName
              ? tr('sync.nightscoutNamed', { name: this.connectionName, state: nsText })
              : tr('sync.nightscout', { state: nsText })
          }</span
        >
      </span>
      <span class="item">
        <span class="dot ${streamClass}" aria-hidden="true"></span>
        <span>${streamText}</span>
      </span>
      ${
        s?.lastSuccessAt
          ? html`<span class="item dim"
              >${tr('sync.lastSync', {
                age: html`<time datetime=${s.lastSuccessAt} title=${formatDateTime(s.lastSuccessAt)}
                  >${formatAge(s.lastSuccessAt, this.now)}</time
                >`,
              })}</span
            >`
          : nothing
      }
    </div>`;
  }
}
customElements.define('sync-status', SyncStatusView);
