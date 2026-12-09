import { LitElement, css, html, nothing } from 'lit';
import { PreferencesController, StoreController } from '../state/controllers.ts';
import { preferences, PERIODS } from '../state/preferences.ts';
import { store } from '../state/store.ts';
import { shared } from '../styles/shared.ts';
import '../components/glucose-chart.ts';
import '../components/glucose-reading.ts';
import '../components/sync-status.ts';
import '../components/connection-form.ts';

export class GlucoseDashboard extends LitElement {
  private store = new StoreController(this);
  private prefs = new PreferencesController(this);

  static override styles = [
    shared,
    css`
      :host {
        display: grid;
        gap: 16px;
      }
      .grid {
        display: grid;
        gap: 16px;
        grid-template-columns: minmax(0, 1fr);
      }
      @media (min-width: 980px) {
        .grid {
          grid-template-columns: minmax(300px, 380px) minmax(0, 1fr);
          align-items: start;
        }
      }
      .chart-head {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        margin-bottom: 10px;
      }
      .skeleton {
        height: 180px;
        border-radius: var(--radius-card);
        background: linear-gradient(
          90deg,
          var(--hover-color),
          var(--active-color),
          var(--hover-color)
        );
        background-size: 200% 100%;
        animation: shimmer 1.4s infinite;
      }
      @keyframes shimmer {
        to {
          background-position: -200% 0;
        }
      }
    `,
  ];

  private renderSetup() {
    const isAdmin = this.store.value.session?.user?.role === 'admin';
    if (!isAdmin) {
      return html`<div class="banner warning" role="status">
        <span class="icon" aria-hidden="true">!</span>No Nightscout connection is configured yet.
        Ask an administrator to set one up.
      </div>`;
    }
    return html`<section class="card stack" aria-labelledby="setup-h">
      <div>
        <h2 id="setup-h" class="title-2">Connect to Nightscout</h2>
        <p class="dim">
          Enter the address of your Nightscout site. The companion reads glucose data from it;
          nothing is ever written back.
        </p>
      </div>
      <connection-form
        submitLabel="Save and connect"
        @saved=${() => store.reloadDashboard()}
      ></connection-form>
    </section>`;
  }

  override render() {
    const s = this.store.value;
    const p = this.prefs.value;
    const d = s.dashboard;

    if (!d) {
      if (s.dashboardError) {
        return html`<div class="banner error" role="alert">
          <span class="icon" aria-hidden="true">!</span>
          <span>${s.dashboardError}</span>
          <button @click=${() => store.reloadDashboard()}>Retry</button>
        </div>`;
      }
      return html`<div aria-busy="true" aria-label="Loading glucose data" class="stack">
        <div class="skeleton"></div>
        <div class="skeleton"></div>
      </div>`;
    }
    if (!d.connection) return this.renderSetup();

    const now = s.now;
    const fromMs = now - p.periodHours * 3600_000;
    const err = d.sync.lastError;

    return html`
      <sync-status
        .sync=${d.sync}
        .stream=${s.stream}
        .online=${s.online}
        .connectionName=${d.connection.name}
        .now=${now}
      ></sync-status>
      ${
        err && d.sync.state !== 'connected'
          ? html`<div
              class="banner ${d.sync.state === 'disconnected' ? 'error' : 'warning'}"
              role="alert"
            >
              <span class="icon" aria-hidden="true">!</span>
              <span
                ><strong>Cannot get new data from Nightscout.</strong> ${err.message}. Showing the
                last known data; it is not updated.</span
              >
            </div>`
          : nothing
      }
      <div class="grid">
        <glucose-reading
          .snapshot=${d.snapshot}
          .unit=${p.unit}
          .thresholds=${p.thresholds}
          .now=${now}
        ></glucose-reading>
        <section class="card" aria-labelledby="chart-h">
          <div class="chart-head">
            <h2 id="chart-h" class="heading">Last ${p.periodHours} hours</h2>
            <div class="linked" role="group" aria-label="Period">
              ${PERIODS.map(
                (h) =>
                  html`<button
                    aria-pressed=${p.periodHours === h}
                    @click=${() => preferences.update({ periodHours: h })}
                  >
                    ${h}h
                  </button>`,
              )}
            </div>
          </div>
          <glucose-chart
            .readings=${d.snapshot.history}
            .unit=${p.unit}
            .thresholds=${p.thresholds}
            .fromMs=${fromMs}
            .toMs=${now + 5 * 60_000}
            .showNow=${true}
            label="Glucose, last ${p.periodHours} hours"
          ></glucose-chart>
        </section>
      </div>
    `;
  }
}
customElements.define('glucose-dashboard', GlucoseDashboard);
