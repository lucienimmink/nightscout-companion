import { LitElement, css, html, nothing } from 'lit';
import { PreferencesController, StoreController } from '../state/controllers.ts';
import { preferences, PERIODS } from '../state/preferences.ts';
import { store } from '../state/store.ts';
import { shared } from '../styles/shared.ts';
import '../components/glucose-chart.ts';
import '../components/glucose-reading.ts';
import '../components/pump-status.ts';
import { hasPumpInfo } from '../lib/pump.ts';
import '../components/sync-status.ts';
import '../components/tir-donut.ts';
import '../components/connection-form.ts';
import { predict } from '../lib/prediction.ts';
import { withViewTransition } from '../app/view-transition.ts';
import { t, tr, serverText, upstreamMessage } from '../i18n/index.ts';

/** "30 minutes", "1 hour", "1.5 hours", "2 hours". */
/** A cause put into a sentence: the sentence adds its own full stop. */
const reason = (text: string) => text.replace(/[.。।]\s*$/u, '');

function windowLabel(minutes: number): string {
  return minutes < 60
    ? t('time.minutes', { count: minutes })
    : t('time.hours', { count: minutes / 60 });
}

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
        grid-template-areas: 'reading' 'chart' 'tir';
      }
      .a-reading {
        grid-area: reading;
      }
      .grid.has-pump {
        grid-template-areas: 'reading' 'chart' 'pump' 'tir';
      }
      .a-pump {
        grid-area: pump;
      }
      .a-chart {
        grid-area: chart;
      }
      .a-tir {
        grid-area: tir;
      }
      @media (min-width: 980px) {
        .grid {
          grid-template-columns: minmax(300px, 380px) minmax(0, 1fr);
          grid-template-rows: auto 1fr;
          grid-template-areas:
            'reading chart'
            'tir chart';
          align-items: start;
        }
        .grid.has-pump {
          grid-template-rows: auto auto 1fr;
          grid-template-areas:
            'reading chart'
            'pump chart'
            'tir chart';
        }
      }
      .setup {
        width: min(640px, 100%);
        justify-self: center;
        margin-top: 12px;
      }
      .prediction-note {
        margin: 8px 0 0;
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
        <span class="icon" aria-hidden="true">!</span>${t('dashboard.noConnection')}
      </div>`;
    }
    return html`<section class="stack setup" aria-labelledby="setup-h">
      <div class="status-page">
        <img src="/favicon.svg" alt="" width="64" height="64" />
        <h2 id="setup-h" class="title-1">${t('dashboard.connectTitle')}</h2>
        <p class="dim">${t('dashboard.connectIntro')}</p>
      </div>
      <connection-form
        submitLabel=${t('dashboard.saveAndConnect')}
        @saved=${() => store.reloadDashboard()}
      ></connection-form>
    </section>`;
  }

  /**
   * A new period redraws the whole chart (hundreds of dots, ticks and markers at once). Instead
   * of animating each element, the old and new chart cross-fade in a View Transition.
   */
  private choosePeriod(hours: (typeof PERIODS)[number]) {
    if (hours === preferences.get().periodHours) return;
    withViewTransition(async () => {
      preferences.update({ periodHours: hours });
      await this.updateComplete;
      const children = this.renderRoot.querySelectorAll<LitElement>('glucose-chart, tir-donut');
      await Promise.all([...children].map((c) => c.updateComplete));
    }, 'period');
  }

  override render() {
    // Every page has one h1; here the cards speak for themselves, so it is for screen
    // readers and the document outline only.
    return html`<h1 class="visually-hidden">${t('dashboard.title')}</h1>
      ${this.renderBody()}`;
  }

  private renderBody() {
    const s = this.store.value;
    const p = this.prefs.value;
    const d = s.dashboard;

    if (!d) {
      if (s.dashboardError) {
        return html`<div class="banner error" role="alert">
          <span class="icon" aria-hidden="true">!</span>
          <span>${s.dashboardError}</span>
          <button @click=${() => store.reloadDashboard()}>${t('common.retry')}</button>
        </div>`;
      }
      return html`<div aria-busy="true" aria-label=${t('dashboard.loadingData')} class="stack">
        <div class="skeleton"></div>
        <div class="skeleton"></div>
      </div>`;
    }
    if (!d.connection) return this.renderSetup();

    const now = s.now;
    const fromMs = now - p.periodHours * 3600_000;
    const err = d.sync.lastError;
    // Offline copy: the shell shows its age; live sync details would only be misleading.
    const offline = !!s.offlineCopy;
    const treatmentsErr = d.sync.treatmentsError;
    // Absent in an offline copy saved by an older version.
    const pump = d.pump ?? null;
    const showPump = hasPumpInfo(pump, now);
    const pumpErr = d.sync.pumpError ?? null;
    // Never from an offline copy: that data is old by definition.
    const showPrediction = p.showPrediction && !offline;
    const prediction = showPrediction
      ? predict(d.snapshot.history, p.predictionMinutes, now, d.snapshot.staleAfterSeconds * 1000)
      : null;

    return html`
      ${
        offline
          ? nothing
          : html`<sync-status
              .sync=${d.sync}
              .stream=${s.stream}
              .online=${s.online}
              .connectionName=${d.connection.name}
              .now=${now}
            ></sync-status>`
      }
      ${
        !offline && p.showTreatments && treatmentsErr && !err
          ? html`<div class="banner" role="status">
              <span class="icon" aria-hidden="true">i</span>
              <span
                >${t('dashboard.treatmentsHidden', {
                  reason: reason(
                    upstreamMessage(treatmentsErr.code, serverText(treatmentsErr.message)),
                  ),
                })}</span
              >
            </div>`
          : nothing
      }
      ${
        !offline && pumpErr?.code === 'unauthorized' && !err
          ? html`<div class="banner" role="status">
              <span class="icon" aria-hidden="true">i</span>
              <span
                >${t('pump.hidden', {
                  reason: reason(upstreamMessage(pumpErr.code, serverText(pumpErr.message))),
                })}</span
              >
            </div>`
          : nothing
      }
      ${
        !offline && err && d.sync.state !== 'connected'
          ? html`<div
              class="banner ${d.sync.state === 'disconnected' ? 'error' : 'warning'}"
              role="alert"
            >
              <span class="icon" aria-hidden="true">!</span>
              <span
                >${tr('dashboard.syncFailed', {
                  reason: reason(upstreamMessage(err.code, err.message)),
                })}</span
              >
            </div>`
          : nothing
      }
      <div class="grid ${showPump ? 'has-pump' : ''}">
        <glucose-reading
          class="a-reading"
          .snapshot=${d.snapshot}
          .unit=${p.unit}
          .thresholds=${p.thresholds}
          .now=${now}
        ></glucose-reading>
        <section class="card a-chart" part="dashboard-chart" aria-labelledby="chart-h">
          <div class="chart-head">
            <h2 id="chart-h" class="heading">
              ${t('dashboard.lastHours', { hours: p.periodHours })}
            </h2>
            <div class="linked" role="group" aria-label=${t('dashboard.period')} ?hidden=${offline}>
              ${PERIODS.map(
                (h) =>
                  html`<button
                    aria-pressed=${p.periodHours === h}
                    @click=${() => this.choosePeriod(h)}
                  >
                    ${t('time.hoursShort', { hours: h })}
                  </button>`,
              )}
            </div>
          </div>
          <glucose-chart
            .readings=${d.snapshot.history}
            .treatments=${p.showTreatments ? (d.snapshot.treatments ?? []) : []}
            .unit=${p.unit}
            .thresholds=${p.thresholds}
            .fromMs=${fromMs}
            .toMs=${now + (prediction ? p.predictionMinutes * 60_000 : 5 * 60_000)}
            .showNow=${true}
            .prediction=${prediction ?? []}
            label=${t('dashboard.chartLabel', { hours: p.periodHours })}
          ></glucose-chart>
          ${
            showPrediction
              ? html`<p class="caption dim prediction-note" data-testid="prediction-note">
                  ${
                    prediction
                      ? tr('dashboard.prediction', { window: windowLabel(p.predictionMinutes) })
                      : t('dashboard.noPrediction')
                  }
                </p>`
              : nothing
          }
        </section>
        ${
          showPump
            ? html`<pump-status class="a-pump" .status=${pump} .now=${now}></pump-status>`
            : nothing
        }
        <section class="card a-tir" part="dashboard-tir" aria-label=${t('dashboard.timeInRange')}>
          <tir-donut
            .readings=${d.snapshot.history}
            .unit=${p.unit}
            .thresholds=${p.thresholds}
            .fromMs=${fromMs}
            .toMs=${now}
            .periodHours=${p.periodHours}
          ></tir-donut>
        </section>
      </div>
    `;
  }
}
customElements.define('glucose-dashboard', GlucoseDashboard);
