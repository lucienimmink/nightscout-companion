/**
 * The languages the app is translated into. Each has a catalog in ./locales/<code>.json; see
 * TRANSLATING.md for adding one. `name` is the language's own name (shown in the language
 * setting); `dir` is the writing direction.
 */
export const LANGUAGES = [
  { code: 'en', name: 'English', dir: 'ltr' },
  { code: 'zh', name: '中文（简体）', dir: 'ltr' },
  { code: 'hi', name: 'हिन्दी', dir: 'ltr' },
  { code: 'es', name: 'Español', dir: 'ltr' },
  { code: 'ar', name: 'العربية', dir: 'rtl' },
  { code: 'fr', name: 'Français', dir: 'ltr' },
  { code: 'bn', name: 'বাংলা', dir: 'ltr' },
  { code: 'pt', name: 'Português', dir: 'ltr' },
  { code: 'ru', name: 'Русский', dir: 'ltr' },
  { code: 'ur', name: 'اردو', dir: 'rtl' },
  { code: 'nl', name: 'Nederlands', dir: 'ltr' },
] as const satisfies readonly { code: string; name: string; dir: 'ltr' | 'rtl' }[];

export type LanguageCode = (typeof LANGUAGES)[number]['code'];
/** The language setting: a language, or `auto` to follow the browser. */
export type LanguagePreference = 'auto' | LanguageCode;

export function isLanguage(code: unknown): code is LanguageCode {
  return LANGUAGES.some((l) => l.code === code);
}

export function languageInfo(code: LanguageCode) {
  return LANGUAGES.find((l) => l.code === code)!;
}
