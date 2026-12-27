import './styles/tokens.css';
import './styles/view-transitions.css';
import { preferences } from './state/preferences.ts';
import { reloadOnNewVersion } from './lib/app-update.ts';
import { onLanguageChange, setLanguage } from './i18n/index.ts';

/** Re-renders every Lit element, also inside shadow roots: after a language change. */
function refreshAll(root: Document | ShadowRoot): void {
  for (const el of root.querySelectorAll('*')) {
    if ('requestUpdate' in el) (el as { requestUpdate(): void }).requestUpdate();
    if (el.shadowRoot) refreshAll(el.shadowRoot);
  }
}
onLanguageChange(() => refreshAll(document));

reloadOnNewVersion();

let chosen = preferences.get().language;
preferences.subscribe((p) => {
  if (p.language === chosen) return;
  chosen = p.language;
  void setLanguage(chosen);
});
// Following the browser: a change of its language list applies at once.
window.addEventListener('languagechange', () => {
  if (chosen === 'auto') void setLanguage('auto');
});

// The app starts once its language is loaded, so it never flashes in English first. It starts
// anyway (in English) if the language cannot be loaded.
void setLanguage(chosen)
  .catch(() => undefined)
  .finally(() => import('./app/app-shell.ts'));
