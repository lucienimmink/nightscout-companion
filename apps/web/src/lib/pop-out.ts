import { css, html, render, type CSSResult } from 'lit';
import { formatDelta, formatGlucose } from '@nsc/contracts/client';
import { preferences, type Preferences } from '../state/preferences.ts';
import { store, type AppState } from '../state/store.ts';
import { classify, formatAge, isStale, RANGE_LABEL, TREND } from './glucose.ts';
import { t } from '../i18n/index.ts';

/** Document Picture-in-Picture (desktop Chromium): a small window that stays on top. */
interface DocumentPictureInPicture {
  window: Window | null;
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
}
const dpip = () =>
  (window as Window & { documentPictureInPicture?: DocumentPictureInPicture })
    .documentPictureInPicture;

/** Whether this browser can open the floating widget. */
export const canPopOut = (): boolean => !!dpip();

const STYLES: CSSResult = css`
  html,
  body {
    margin: 0;
    height: 100%;
    background: var(--window-bg-color);
    color: var(--view-fg-color);
    font-family: var(--font-family, system-ui, sans-serif);
  }
  main {
    box-sizing: border-box;
    height: 100%;
    display: grid;
    align-content: center;
    justify-items: center;
    gap: 4px;
    padding: 8px 12px;
    text-align: center;
  }
  .value-row {
    display: flex;
    align-items: baseline;
    gap: 10px;
    color: var(--range-color, var(--view-fg-color));
    font-weight: 800;
    line-height: 1;
    font-variant-numeric: tabular-nums;
  }
  .value {
    font-size: clamp(2rem, 30vmin, 5rem);
  }
  .arrow {
    font-size: clamp(1.6rem, 24vmin, 4rem);
  }
  .unit {
    font-size: 0.9rem;
    font-weight: 600;
    color: var(--dim-fg-color);
  }
  .meta {
    font-size: 0.85rem;
    color: var(--dim-fg-color);
  }
  .meta .sym {
    color: var(--range-color);
  }
  .stale .value {
    text-decoration: line-through;
    text-decoration-thickness: 3px;
  }
  .stale {
    --range-color: var(--dim-fg-color);
  }
  .urgent-low {
    --range-color: var(--range-urgent-low);
  }
  .low {
    --range-color: var(--range-low);
  }
  .in-range {
    --range-color: var(--range-in);
  }
  .high {
    --range-color: var(--range-high);
  }
  .urgent-high {
    --range-color: var(--range-urgent-high);
  }
`;

function template(s: AppState, p: Preferences) {
  const snap = s.dashboard?.snapshot;
  const current = snap?.current;
  if (!snap || !current) {
    return html`<main class="stale" role="status">
      <div class="value-row"><span class="value">—</span></div>
      <div class="meta">${t('popout.none')}</div>
    </main>`;
  }
  const stale = snap.stale || isStale(snap.latestReadingAt, snap.staleAfterSeconds, s.now);
  const range = classify(current.valueMgDl, p.thresholds);
  const label = RANGE_LABEL[range];
  const value = formatGlucose(current.valueMgDl, p.unit);
  const age = formatAge(current.timestamp, s.now);
  const arrow = !stale && current.direction ? TREND[current.direction] : undefined;
  const delta =
    !stale && current.deltaMgDl !== undefined ? `Δ ${formatDelta(current.deltaMgDl, p.unit)}` : '';
  const offline = s.offlineCopy ? ` · ${t('popout.offline')}` : '';

  return html`<main
    class=${stale ? 'stale' : range}
    role="status"
    aria-label=${
      stale
        ? t('reading.staleSummary', { value, unit: p.unit, age })
        : arrow
          ? t('popout.summaryTrend', {
              value,
              unit: p.unit,
              range: label.text,
              trend: arrow.label,
              age,
            })
          : t('reading.summary', { value, unit: p.unit, range: label.text, age })
    }
  >
    <div class="value-row" aria-hidden="true">
      <span class="value" data-testid="popout-value">${value}</span>
      ${arrow ? html`<span class="arrow">${arrow.arrow}</span>` : ''}
    </div>
    <div class="meta" aria-hidden="true">
      ${
        stale
          ? html`⚠ ${t('reading.noRecent')} · ${age}`
          : html`<span class="sym">${label.symbol}</span> ${label.text}${delta ? ` · ${delta}` : ''}
              · ${age}`
      }${offline}
      <span class="unit">${p.unit}</span>
    </div>
  </main>`;
}

/**
 * Opens the current value in a small always-on-top window. It is part of this page: it shares
 * the session and the live stream, and closes when the app window closes.
 */
export async function openPopOut(): Promise<void> {
  const api = dpip();
  if (!api) return;
  if (api.window) return; // Already open; browsers do not allow focusing it from script.
  const pip = await api.requestWindow({ width: 260, height: 150 });
  const doc = pip.document;
  doc.title = t('popout.title');
  doc.documentElement.lang = document.documentElement.lang;
  doc.documentElement.dir = document.documentElement.dir;

  // Same theme tokens as the app: copy the app's stylesheets (CSP allows 'self' links) and
  // add the widget's own rules as a constructed stylesheet (not subject to style-src).
  for (const sheet of Array.from(document.styleSheets)) {
    const owner = sheet.ownerNode;
    if (owner instanceof HTMLLinkElement) {
      doc.head.append(
        Object.assign(doc.createElement('link'), { rel: 'stylesheet', href: owner.href }),
      );
    }
  }
  const sheets: CSSStyleSheet[] = [];
  const add = (text: string) => {
    const sheet = new (pip as Window & typeof globalThis).CSSStyleSheet();
    sheet.replaceSync(text);
    sheets.push(sheet);
  };
  // In development Vite injects the app's CSS as <style> elements.
  for (const el of Array.from(document.querySelectorAll('style'))) add(el.textContent ?? '');
  add(STYLES.cssText);
  doc.adoptedStyleSheets = sheets;

  const draw = () => {
    const root = doc.documentElement;
    for (const attr of ['data-theme', 'data-accent']) {
      const v = document.documentElement.getAttribute(attr);
      if (v === null) root.removeAttribute(attr);
      else root.setAttribute(attr, v);
    }
    render(template(store.get(), preferences.get()), doc.body);
  };
  draw();
  const offStore = store.subscribe(draw);
  const offPrefs = preferences.subscribe(draw);
  pip.addEventListener('pagehide', () => {
    offStore();
    offPrefs();
  });
}
