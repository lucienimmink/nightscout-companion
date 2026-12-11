import { css } from 'lit';

/** libadwaita-like building blocks shared by all components (shadow DOM). */
export const shared = css`
  :host {
    font-family: var(--font-family);
  }
  /* Document styles do not reach into shadow roots: repeat the box model reset here. */
  *,
  *::before,
  *::after {
    box-sizing: border-box;
  }
  [hidden] {
    display: none !important;
  }
  .visually-hidden {
    position: absolute !important;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
  h1,
  h2,
  h3 {
    margin: 0;
    line-height: 1.2;
    color: var(--view-fg-color);
  }
  .title-1 {
    font-size: 2rem;
    font-weight: 800;
  }
  .title-2 {
    font-size: 1.4rem;
    font-weight: 800;
  }
  .title-4 {
    font-size: 1.05rem;
    font-weight: 700;
  }
  .heading {
    font-weight: 700;
    font-size: 1rem;
  }
  .dim {
    color: var(--dim-fg-color);
  }
  .caption {
    font-size: 0.85rem;
  }
  .numeric {
    font-variant-numeric: tabular-nums;
  }

  .card {
    background: var(--card-bg-color);
    border-radius: var(--radius-card);
    box-shadow: var(--shadow-card);
    padding: 18px;
  }

  button,
  .button {
    font: inherit;
    font-weight: 700;
    border: none;
    border-radius: var(--radius-button);
    padding: 7px 16px;
    min-height: 36px;
    background: var(--hover-color);
    color: inherit;
    cursor: pointer;
    transition: background var(--transition);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    text-decoration: none;
  }
  button:hover,
  .button:hover {
    background: var(--active-color);
  }
  button:focus-visible,
  .button:focus-visible,
  input:focus-visible,
  select:focus-visible,
  a:focus-visible,
  [tabindex]:focus-visible {
    outline: none;
    box-shadow: var(--focus-ring);
  }
  button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  button.suggested {
    background: var(--accent-bg-color);
    color: var(--accent-fg-color);
  }
  button.suggested:hover {
    background: color-mix(in srgb, var(--accent-bg-color) 88%, black);
  }
  button.destructive {
    background: var(--destructive-bg-color);
    color: #fff;
  }
  button.flat {
    background: transparent;
  }
  button.flat:hover {
    background: var(--hover-color);
  }
  button.pill {
    border-radius: var(--radius-pill);
    padding: 10px 32px;
  }

  .linked {
    display: inline-flex;
  }
  .linked > button {
    border-radius: 0;
  }
  .linked > button:first-child {
    border-start-start-radius: var(--radius-button);
    border-end-start-radius: var(--radius-button);
  }
  .linked > button:last-child {
    border-start-end-radius: var(--radius-button);
    border-end-end-radius: var(--radius-button);
  }
  .linked > button + button {
    margin-inline-start: 1px;
  }
  .linked > button[aria-pressed='true'] {
    background: var(--accent-bg-color);
    color: var(--accent-fg-color);
  }

  /* Boxed list (AdwPreferencesGroup) */
  .boxed-list {
    list-style: none;
    margin: 0;
    padding: 0;
    background: var(--card-bg-color);
    border-radius: var(--radius-card);
    box-shadow: var(--shadow-card);
    overflow: hidden;
  }
  .boxed-list > li,
  .row {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 14px;
    min-height: 52px;
  }
  .boxed-list > li + li {
    border-top: 1px solid var(--border-color);
  }
  .row-title {
    flex: 1;
    min-width: 0;
  }
  /* Adaptive rows: on narrow screens the suffix moves below the title when it does not fit. */
  @media (max-width: 560px) {
    .boxed-list > li {
      flex-wrap: wrap;
    }
    .boxed-list > li > .row-title {
      flex: 1 1 140px;
    }
  }
  .row-title .subtitle {
    display: block;
    font-size: 0.85rem;
    color: var(--dim-fg-color);
    overflow-wrap: anywhere;
  }

  /* AdwSwitchRow-style switch: a button with role="switch" and aria-checked. */
  button.switch {
    position: relative;
    flex: none;
    width: 48px;
    height: 26px;
    min-height: 0;
    padding: 0;
    border-radius: 13px;
    background: color-mix(in srgb, currentColor 20%, transparent);
  }
  button.switch:hover {
    background: color-mix(in srgb, currentColor 26%, transparent);
  }
  button.switch::after {
    content: '';
    position: absolute;
    top: 3px;
    inset-inline-start: 3px;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 2px rgb(0 0 0 / 30%);
    transition: inset-inline-start 0.15s ease;
  }
  button.switch[aria-checked='true'] {
    background: var(--accent-bg-color);
  }
  button.switch[aria-checked='true']::after {
    inset-inline-start: 25px;
  }

  /* AdwPreferencesGroup: title with an optional description, rows, actions at the end. */
  .group-header {
    display: grid;
    gap: 2px;
  }
  .group-header > * {
    margin: 0;
  }
  .group-description {
    margin: 0;
    font-size: 0.85rem;
    color: var(--dim-fg-color);
  }
  .group-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    justify-content: flex-end;
  }

  /*
   * AdwEntryRow / AdwPasswordEntryRow: the title sits in the row and moves up once the
   * entry has focus or text. The input needs placeholder=" " and the label must follow it.
   */
  .boxed-list > li.entry-row {
    position: relative;
    display: block;
    padding: 0;
  }
  .entry-row input {
    display: block;
    width: 100%;
    min-height: 58px;
    padding: 26px 14px 8px;
    border: 0;
    border-radius: 0;
    background: transparent;
  }
  .entry-row.has-suffix input {
    padding-inline-end: 76px;
  }
  .entry-row input:focus-visible {
    box-shadow: none;
  }
  .entry-row label {
    position: absolute;
    inset-inline-start: 14px;
    top: 50%;
    transform: translateY(-50%);
    pointer-events: none;
  }
  @media (prefers-reduced-motion: no-preference) {
    .entry-row label {
      transition:
        top 0.15s ease,
        font-size 0.15s ease;
    }
  }
  .entry-row input:focus + label,
  .entry-row input:not(:placeholder-shown) + label {
    top: 17px;
    font-size: 0.8rem;
    color: var(--dim-fg-color);
  }
  .entry-row input:focus + label {
    color: var(--accent-bg-color);
  }
  .entry-row input[aria-invalid='true'] + label {
    color: var(--error-color);
  }
  .entry-row .suffix {
    position: absolute;
    inset-inline-end: 8px;
    top: 50%;
    transform: translateY(-50%);
  }
  .boxed-list > li.entry-row:focus-within {
    box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--accent-bg-color) 60%, transparent);
  }
  .boxed-list > li.entry-row:has(input[aria-invalid='true']) {
    box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--error-bg-color) 70%, transparent);
  }
  .boxed-list > li:first-child {
    border-top-left-radius: var(--radius-card);
    border-top-right-radius: var(--radius-card);
  }
  .boxed-list > li:last-child {
    border-bottom-left-radius: var(--radius-card);
    border-bottom-right-radius: var(--radius-card);
  }

  /*
   * AdwExpanderRow: a <details> in a row; the summary is the row with a chevron that turns
   * when the content below it is shown.
   */
  .boxed-list > li.expander-row {
    display: block;
    padding: 0;
  }
  .expander-row summary {
    cursor: pointer;
    list-style: none;
    transition: background var(--transition);
  }
  .expander-row summary::-webkit-details-marker {
    display: none;
  }
  .expander-row summary:hover {
    background: var(--hover-color);
  }
  .expander-row summary:focus-visible {
    outline: none;
    box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--accent-bg-color) 60%, transparent);
  }
  .expander-row .chevron {
    flex: none;
    width: 8px;
    height: 8px;
    margin-inline: 4px;
    border-inline-end: 2px solid currentColor;
    border-bottom: 2px solid currentColor;
    transform: translateY(-2px) rotate(45deg);
    opacity: 0.7;
  }
  @media (prefers-reduced-motion: no-preference) {
    .expander-row .chevron {
      transition: transform 0.2s ease;
    }
  }
  .expander-row details[open] .chevron {
    transform: translateY(2px) rotate(-135deg);
  }

  /* AdwActionRow with a check button (radio) as prefix; the whole row is the label. */
  .boxed-list > li.check-row {
    padding: 0;
  }
  .check-row > label {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 52px;
    padding: 10px 14px;
    cursor: pointer;
  }
  .check-row > label:hover {
    background: var(--hover-color);
  }
  .check-row input[type='radio'],
  .check-row input[type='checkbox'] {
    flex: none;
    width: 18px;
    height: 18px;
    min-height: 0;
    margin: 0;
    padding: 0;
    accent-color: var(--accent-bg-color);
  }

  /* AdwStatusPage: icon, title and description, centered. */
  .status-page {
    display: grid;
    justify-items: center;
    gap: 6px;
    text-align: center;
  }
  .status-page img {
    width: 64px;
    height: 64px;
    margin-bottom: 6px;
  }
  .status-page > * {
    margin: 0;
  }

  .field {
    display: grid;
    gap: 4px;
    min-width: 0;
  }
  input,
  select {
    font: inherit;
    color: inherit;
    background: var(--input-bg-color);
    border: 1px solid transparent;
    border-radius: var(--radius-button);
    padding: 8px 10px;
    min-height: 38px;
    width: 100%;
    min-width: 0;
  }
  input[aria-invalid='true'] {
    border-color: var(--error-bg-color);
  }
  select option {
    background: var(--popover-bg-color);
  }

  .banner {
    display: flex;
    gap: 10px;
    align-items: flex-start;
    padding: 12px 14px;
    border-radius: var(--radius-card);
    background: color-mix(in srgb, var(--accent-bg-color) 14%, transparent);
  }
  .banner.warning {
    background: color-mix(in srgb, var(--warning-bg-color) 22%, transparent);
  }
  .banner.error {
    background: color-mix(in srgb, var(--error-bg-color) 16%, transparent);
  }
  .banner.success {
    background: color-mix(in srgb, var(--success-bg-color) 18%, transparent);
  }
  .banner .icon {
    flex: none;
    font-weight: 800;
  }
  .error-text {
    color: var(--error-color);
  }
  code {
    font-family: var(--font-mono);
    font-size: 0.9em;
    background: var(--input-bg-color);
    padding: 1px 4px;
    border-radius: 4px;
  }
  .stack {
    display: grid;
    gap: 16px;
  }
  /* A boxed list with its description or errors right below it. */
  .stack-tight {
    display: grid;
    gap: 6px;
  }
  /* Arrows that point along the reading direction (earlier/later, back) turn in right-to-left. */
  .flip-rtl {
    display: inline-block;
  }
  .flip-rtl:dir(rtl) {
    transform: scaleX(-1);
  }
  .spinner {
    width: 18px;
    height: 18px;
    border: 2px solid var(--border-color);
    border-top-color: var(--accent-bg-color);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
    display: inline-block;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  /*
   * Chart tooltips. A zero-size anchor sits on the selected point (its two coordinates are the
   * only thing set from script, see the charts); the tooltip is placed against it purely by CSS
   * anchor positioning. Fixed positioning takes it out of the page's scrollable area, so it can
   * never add a scrollbar, and the fallbacks keep it inside the window: above the point, centred
   * when there is room, otherwise shifted to one side, otherwise below.
   */
  .chart-anchor {
    position: absolute;
    width: 0;
    height: 0;
    pointer-events: none;
    anchor-name: --chart-point;
  }
  .chart-tooltip {
    position: fixed;
    position-anchor: --chart-point;
    position-area: top;
    position-try-fallbacks:
      top span-right,
      top span-left,
      bottom,
      bottom span-right,
      bottom span-left;
    margin: 12px;
    max-width: min(320px, calc(100vw - 24px));
    pointer-events: none;
    background: var(--popover-bg-color);
    color: var(--view-fg-color);
    box-shadow: var(--shadow-card);
    border-radius: 8px;
    padding: 6px 10px;
    font-size: 0.85rem;
    z-index: 10;
  }
  /* Browsers without anchor positioning: a fixed place at the top of the plot. */
  @supports not (anchor-name: --a) {
    .chart-tooltip {
      position: absolute;
      top: 4px;
      left: 50%;
      translate: -50% 0;
      margin: 0;
      max-width: calc(100% - 8px);
    }
  }
`;
