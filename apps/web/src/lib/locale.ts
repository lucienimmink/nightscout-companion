import { locales, onLanguageChange } from '../i18n/index.ts';

/**
 * Locales for every date, time and number format in the app: the browser's preferred languages
 * (the same list it sends as Accept-Language), or the language chosen in the settings
 * (i18n/index.ts).
 *
 * Passing no locale (`undefined` or `[]`) is not the same: Chromium then uses its UI language,
 * which on Linux follows LANG. With LANG=en_US and en-GB preferred, that would format dates
 * the US way.
 */
export { locales };

const numberCache = new Map<string, Intl.NumberFormat>();
const dateCache = new Map<string, Intl.DateTimeFormat>();
onLanguageChange(() => {
  numberCache.clear();
  dateCache.clear();
});

function cached<F>(cache: Map<string, F>, opts: object, make: () => F): F {
  const key = JSON.stringify(opts);
  let f = cache.get(key);
  if (!f) {
    f = make();
    cache.set(key, f);
  }
  return f;
}

/** A number format that follows the current language (safe to create at module level). */
export function numberFormat(opts: Intl.NumberFormatOptions) {
  const get = () => cached(numberCache, opts, () => new Intl.NumberFormat(locales(), opts));
  return { format: (v: number) => get().format(v) };
}

/** A date/time format that follows the current language (safe to create at module level). */
export function dateTimeFormat(opts: Intl.DateTimeFormatOptions) {
  const get = () => cached(dateCache, opts, () => new Intl.DateTimeFormat(locales(), opts));
  return {
    format: (d: Date | number) => get().format(d),
    formatRange: (a: Date | number, b: Date | number) => get().formatRange(a, b),
  };
}
