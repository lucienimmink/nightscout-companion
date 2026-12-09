/**
 * The user's preferred languages, as set in the browser (the same list it sends as
 * Accept-Language), for every date, time and number format in the app.
 *
 * Passing no locale (`undefined` or `[]`) is not the same: Chromium then uses its UI language,
 * which on Linux follows LANG. With LANG=en_US and en-GB preferred, that would format dates
 * the US way.
 */
export const LOCALES: readonly string[] = globalThis.navigator?.languages ?? [];
