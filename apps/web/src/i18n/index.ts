import { html, type TemplateResult } from 'lit';
import en from './locales/en.json';
import {
  isLanguage,
  languageInfo,
  LANGUAGES,
  type LanguageCode,
  type LanguagePreference,
} from './languages.ts';

export { LANGUAGES, isLanguage, type LanguageCode, type LanguagePreference };

/**
 * Translations. Messages live in ./locales/<code>.json, nested by part of the app; English is
 * the source and the fallback for anything missing. Other languages are loaded on demand.
 *
 * Message syntax (see TRANSLATING.md):
 * - `{name}` placeholders; numbers are formatted for the language.
 * - Plurals: an object with Intl.PluralRules categories (`zero`, `one`, `two`, `few`, `many`,
 *   `other`; `other` is required), chosen by the `count` parameter.
 * - Markdown `**bold**` for emphasis, never HTML; `tr()` renders it, `t()` drops the asterisks.
 */

type Plural = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };
type Catalog = { [key: string]: string | Plural | Catalog };

/** Dotted paths to every message in the English catalog, e.g. `nav.history`. */
type Paths<T> = {
  [K in keyof T & string]: T[K] extends string
    ? K
    : T[K] extends { other: string }
      ? K
      : `${K}.${Paths<T[K]>}`;
}[keyof T & string];
export type MessageKey = Paths<typeof en>;

export type Params = Record<string, string | number>;
export type RichParams = Record<string, string | number | TemplateResult>;

const loaders = import.meta.glob<Catalog>(['./locales/*.json', '!./locales/en.json'], {
  import: 'default',
});

let preference: LanguagePreference = 'auto';
let current: LanguageCode = 'en';
let catalog: Catalog = en;
let plurals = new Intl.PluralRules('en');
let numbers = new Intl.NumberFormat('en');
let request = 0;
const listeners = new Set<() => void>();

function browserLanguages(): readonly string[] {
  return globalThis.navigator?.languages ?? [];
}

/** The language to show for a setting: the chosen one, else the first browser match, else English. */
export function resolveLanguage(pref: string): LanguageCode {
  if (pref !== 'auto' && isLanguage(pref)) return pref;
  for (const tag of browserLanguages()) {
    const base = tag.toLowerCase().split('-')[0];
    if (isLanguage(base)) return base;
  }
  return 'en';
}

/** The language currently shown. */
export function language(): LanguageCode {
  return current;
}

/**
 * Locales for dates, times and numbers. Following the browser, its own list (so en-GB keeps
 * its date order even though the text is English). With a chosen language: the browser's
 * regional variant of it when there is one (nl-BE), else the language itself.
 */
export function locales(): readonly string[] {
  const browser = browserLanguages();
  if (preference === 'auto') return browser.length > 0 ? browser : [current];
  const regional = browser.find((t) => t.toLowerCase().split('-')[0] === current);
  return [regional ?? current];
}

/** Loads and switches to the language for a setting (`auto` or a code). */
export async function setLanguage(pref: string): Promise<void> {
  const id = ++request;
  const code = resolveLanguage(pref);
  const next: Catalog = code === 'en' ? en : ((await loaders[`./locales/${code}.json`]?.()) ?? en);
  if (id !== request) return; // a newer choice won
  preference = pref === 'auto' || !isLanguage(pref) ? 'auto' : pref;
  current = code;
  catalog = next;
  plurals = new Intl.PluralRules(code);
  numbers = new Intl.NumberFormat(locales());
  const root = globalThis.document?.documentElement;
  if (root) {
    root.lang = code;
    root.dir = languageInfo(code).dir;
  }
  for (const l of listeners) l();
}

/** Called after every language change (formatters are rebuilt, components re-render). */
export function onLanguageChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function find(cat: Catalog, key: string): string | Plural | undefined {
  let node: unknown = cat;
  for (const part of key.split('.')) {
    if (!node || typeof node !== 'object') return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  if (typeof node === 'string') return node;
  if (node && typeof node === 'object' && typeof (node as Plural).other === 'string') {
    return node as Plural;
  }
  return undefined;
}

function message(key: MessageKey, params?: Params | RichParams): string {
  const m = find(catalog, key) ?? find(en, key);
  if (m === undefined) return key;
  if (typeof m === 'string') return m;
  const count = Number(params?.count ?? 0);
  return m[plurals.select(count)] ?? m.other;
}

function value(v: string | number): string {
  return typeof v === 'number' ? numbers.format(v) : v;
}

/** A message as plain text (emphasis tags dropped), with its placeholders filled in. */
export function t(key: MessageKey, params?: Params): string {
  return message(key, params)
    .replace(/\*\*/g, '')
    .replace(/\{(\w+)\}/g, (all, name: string) =>
      params && name in params ? value(params[name]!) : all,
    );
}

/** A message as a template: `**bold**` is rendered, and placeholders may be templates. */
export function tr(key: MessageKey, params?: RichParams): TemplateResult {
  const fill = (text: string) =>
    text.split(/(\{\w+\})/).map((part) => {
      const name = /^\{(\w+)\}$/.exec(part)?.[1];
      if (!name || !params || !(name in params)) return part;
      const v = params[name]!;
      return typeof v === 'string' || typeof v === 'number' ? value(v) : v;
    });
  const segments = message(key, params).split(/\*\*([\s\S]*?)\*\*/);
  return html`${segments.map((s, i) => (i % 2 === 1 ? html`<strong>${fill(s)}</strong>` : fill(s)))}`;
}

/** Errors whose English server message has details (which address, which status) to keep. */
const DETAILED_ERRORS = new Set(['url_not_allowed', 'upstream_error']);

/** Translates a server error by its code; the server's own (English) message otherwise. */
export function errorMessage(code: string, fallback: string, status?: number): string {
  if (current === 'en' && DETAILED_ERRORS.has(code)) return fallback;
  const key = `errors.${status === 403 && code === 'invalid_credentials' ? 'wrong_password' : code}`;
  const m = find(catalog, key) ?? find(en, key);
  return typeof m === 'string' ? m : fallback;
}

/**
 * A Nightscout connection problem, by its code. English keeps the server's message, which has
 * the details (an HTTP status, a timeout); other languages get the translated summary.
 */
export function upstreamMessage(code: string, fallback: string): string {
  if (current === 'en') return fallback;
  const m = find(catalog, `upstream.${code}`);
  return typeof m === 'string' ? m : fallback;
}

/**
 * Fixed English texts the server sends (e.g. why treatments could not be loaded), translated
 * when known; anything else is shown as sent.
 */
export function serverText(text: string): string {
  const key = SERVER_TEXTS[text];
  return key ? t(key) : text;
}

const SERVER_TEXTS: Record<string, MessageKey> = {
  'No permission to read treatments.': 'server.treatmentsDenied',
  'Treatments could not be loaded.': 'server.treatmentsFailed',
  'There are too many treatments in this period to show them all.': 'server.treatmentsTooMany',
  'No permission to read the pump status.': 'server.pumpDenied',
  'No permission to read the basal data.': 'server.basalDenied',
  'There are too many temp basals in this period to add them up.': 'server.basalTooMany',
  'The basal could not be worked out.': 'server.basalFailed',
  'Connection works.': 'server.connectionWorks',
  'Connection works, but Nightscout returned no glucose readings.': 'server.connectionNoReadings',
  'Nightscout requires authentication for reading. Configure an access token.': 'server.needsAuth',
  'Nightscout rejected the credentials (no read permission).': 'server.rejected',
};
