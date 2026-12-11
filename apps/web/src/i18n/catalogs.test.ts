import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LANGUAGES } from './languages.ts';

/**
 * Every translation must have exactly the English messages, with the same placeholders and
 * emphasis tags, and plural forms the language uses. See TRANSLATING.md.
 */

const dir = join(dirname(fileURLToPath(import.meta.url)), 'locales');
type Node = string | { [key: string]: Node };
const read = (code: string) =>
  existsSync(join(dir, `${code}.json`))
    ? (JSON.parse(readFileSync(join(dir, `${code}.json`), 'utf8')) as Record<string, Node>)
    : {}; // reported by the first test

const isPlural = (n: Node): n is Record<string, string> =>
  typeof n === 'object' && typeof n.other === 'string';

/** Flattens a catalog to `path → string | plural object`. */
function flatten(node: Record<string, Node>, prefix = ''): Map<string, Node> {
  const out = new Map<string, Node>();
  for (const [k, v] of Object.entries(node)) {
    const path = prefix + k;
    if (typeof v === 'string' || isPlural(v)) out.set(path, v);
    else for (const [p, m] of flatten(v, `${path}.`)) out.set(p, m);
  }
  return out;
}

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const bold = (s: string) => (s.match(/\*\*/g) ?? []).length;
/** An HTML tag such as `<b>` or `</strong>` (a lone `<` in `low < high` is fine). */
const HTML_TAG = /<\/?[a-z][^>]*>/i;
const texts = (n: Node) =>
  typeof n === 'string' ? [n] : Object.values(n as Record<string, string>);

const english = flatten(read('en'));
const PLURAL_CATEGORIES = new Set(['zero', 'one', 'two', 'few', 'many', 'other']);

describe('translation catalogs', () => {
  it('has a catalog for every language and a language for every catalog', () => {
    const files = readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.replace(/\.json$/, ''))
      .sort();
    expect(files).toEqual(LANGUAGES.map((l) => l.code).sort());
  });

  it('English uses **bold**, never HTML', () => {
    const html = [...english].filter(([, m]) => texts(m).some((x) => HTML_TAG.test(x)));
    expect(html.map(([k]) => k)).toEqual([]);
  });

  for (const { code } of LANGUAGES.filter((l) => l.code !== 'en')) {
    describe(code, () => {
      const messages = flatten(read(code));

      it('has exactly the English messages', () => {
        expect([...messages.keys()].filter((k) => !english.has(k))).toEqual([]);
        expect([...english.keys()].filter((k) => !messages.has(k))).toEqual([]);
      });

      it('keeps placeholders and **bold**, and uses no HTML', () => {
        const problems: string[] = [];
        for (const [key, source] of english) {
          const target = messages.get(key);
          if (target === undefined) continue;
          const want = placeholders(texts(source)[0]!);
          const wantBold = bold(texts(source)[0]!);
          for (const text of texts(target)) {
            if (placeholders(text).join() !== want.join()) {
              // Plural forms may leave out {count} (e.g. "one day ago"), but nothing else.
              const missing = want.filter((p) => !placeholders(text).includes(p));
              const extra = placeholders(text).filter((p) => !want.includes(p));
              if (extra.length > 0 || missing.some((p) => p !== 'count' || !isPlural(source))) {
                problems.push(`${key}: placeholders ${placeholders(text)} ≠ ${want}`);
              }
            }
            if (bold(text) !== wantBold) problems.push(`${key}: **bold** differs from English`);
            if (HTML_TAG.test(text)) problems.push(`${key}: contains HTML; use **bold**`);
            if (text.trim() === '') problems.push(`${key}: empty`);
          }
        }
        expect(problems).toEqual([]);
      });

      it('uses the plural forms of the language', () => {
        const needed = new Set(new Intl.PluralRules(code).resolvedOptions().pluralCategories);
        const problems: string[] = [];
        for (const [key, source] of english) {
          const target = messages.get(key);
          if (!isPlural(source)) {
            if (target !== undefined && typeof target !== 'string')
              problems.push(`${key}: not text`);
            continue;
          }
          if (!target || !isPlural(target)) {
            problems.push(`${key}: not a plural`);
            continue;
          }
          for (const c of Object.keys(target)) {
            if (!PLURAL_CATEGORIES.has(c)) problems.push(`${key}: unknown form "${c}"`);
          }
          // In French, Spanish and Portuguese "many" is only for millions; `other` covers it.
          const optional = ['fr', 'es', 'pt'].includes(code) ? ['many'] : [];
          for (const c of needed) {
            if (!optional.includes(c) && !(c in target)) problems.push(`${key}: missing "${c}"`);
          }
        }
        expect(problems).toEqual([]);
      });
    });
  }
});
