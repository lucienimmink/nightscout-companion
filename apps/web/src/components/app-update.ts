import { LitElement, css, html } from 'lit';
import { updateApp } from '../lib/app-update.ts';
import { shared } from '../styles/shared.ts';
import { t } from '../i18n/index.ts';

/** Settings → About: get the newest version of the app now, and restart with it. */
export class AppUpdate extends LitElement {
  static override properties = { state: { state: true } };
  declare state: 'idle' | 'busy' | 'current' | 'failed';

  static override styles = [
    shared,
    css`
      :host {
        display: block;
      }
    `,
  ];

  constructor() {
    super();
    this.state = 'idle';
  }

  private async runUpdate() {
    this.state = 'busy';
    try {
      if ((await updateApp()) === 'current') this.state = 'current';
    } catch {
      this.state = 'failed';
    }
  }

  override render() {
    const text = {
      idle: t('update.hint'),
      busy: t('update.busy'),
      current: t('update.current'),
      failed: t('update.failed'),
    }[this.state];
    return html`<ul class="boxed-list">
      <li>
        <span class="row-title"
          >${t('update.title')}<span class="subtitle" role="status">${text}</span></span
        >
        <button ?disabled=${this.state === 'busy'} @click=${() => this.runUpdate()}>
          ${t('update.button')}
        </button>
      </li>
    </ul>`;
  }
}
customElements.define('app-update', AppUpdate);
