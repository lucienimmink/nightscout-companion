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
    border-radius: var(--radius-button) 0 0 var(--radius-button);
  }
  .linked > button:last-child {
    border-radius: 0 var(--radius-button) var(--radius-button) 0;
  }
  .linked > button + button {
    margin-left: 1px;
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
    left: 3px;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 2px rgb(0 0 0 / 30%);
    transition: left 0.15s ease;
  }
  button.switch[aria-checked='true'] {
    background: var(--accent-bg-color);
  }
  button.switch[aria-checked='true']::after {
    left: 25px;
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
  .stack {
    display: grid;
    gap: 16px;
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
`;
