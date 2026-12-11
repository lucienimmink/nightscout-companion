import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  errorMessage,
  language,
  resolveLanguage,
  serverText,
  setLanguage,
  t,
  tr,
  upstreamMessage,
} from './index.ts';

function browser(languages: string[]) {
  vi.stubGlobal('navigator', { languages });
}

afterEach(async () => {
  vi.unstubAllGlobals();
  await setLanguage('en');
});

describe('resolveLanguage', () => {
  it('uses a chosen language', () => {
    browser(['de-DE']);
    expect(resolveLanguage('nl')).toBe('nl');
  });

  it('follows the first browser language that has a translation', () => {
    browser(['de-DE', 'pt-BR', 'en']);
    expect(resolveLanguage('auto')).toBe('pt');
  });

  it('falls back to English', () => {
    browser(['de-DE', 'it']);
    expect(resolveLanguage('auto')).toBe('en');
    expect(resolveLanguage('xx')).toBe('en');
  });
});

describe('t', () => {
  it('fills placeholders and formats numbers for the language', async () => {
    browser([]);
    await setLanguage('nl');
    expect(language()).toBe('nl');
    expect(t('stats.units', { value: 1234.5 })).toBe('1.234,5 E');
  });

  it('chooses plural forms', async () => {
    browser([]);
    expect(t('history.days', { count: 1 })).toBe('1 day');
    expect(t('history.days', { count: 7 })).toBe('7 days');
    await setLanguage('ru');
    expect(t('history.days', { count: 1 })).toBe('1 день');
    expect(t('history.days', { count: 3 })).toBe('3 дня');
    expect(t('history.days', { count: 5 })).toBe('5 дней');
  });

  it('renders **bold** as <strong> in templates', () => {
    const parts = tr('pattern.medianValue', { value: 5.4, unit: 'mmol/L' }).values[0] as {
      strings?: readonly string[];
    }[];
    const bold = parts.filter((p) => p.strings?.join('') === '<strong></strong>');
    expect(bold).toHaveLength(1);
    expect(JSON.stringify(parts)).not.toContain('**');
  });

  it('drops the **bold** markers in plain text', () => {
    expect(t('pattern.medianValue', { value: 5.4, unit: 'mmol/L' })).toBe('Median 5.4 mmol/L');
  });

  it('keeps the last language when choices overlap', async () => {
    browser([]);
    await Promise.all([setLanguage('fr'), setLanguage('es')]);
    expect(language()).toBe('es');
    expect(t('common.save')).toBe('Guardar');
  });
});

describe('server texts', () => {
  it('translates errors by code, and a 403 "invalid credentials" as a wrong password', async () => {
    browser([]);
    await setLanguage('nl');
    expect(errorMessage('last_admin', 'x')).toBe('Er moet altijd minstens één beheerder zijn.');
    expect(errorMessage('invalid_credentials', 'x', 403)).toBe(
      'Het huidige wachtwoord klopt niet.',
    );
    expect(errorMessage('unknown_code', 'As sent')).toBe('As sent');
  });

  it('keeps the detailed English message of a refused address in English only', async () => {
    browser([]);
    const detail = 'Private addresses are not allowed: 10.0.0.5';
    expect(errorMessage('url_not_allowed', detail)).toBe(detail);
    await setLanguage('nl');
    expect(errorMessage('url_not_allowed', detail)).toBe(
      'Dit Nightscout-adres is niet toegestaan door de instellingen van de server.',
    );
  });

  it('keeps the detailed English upstream message in English only', async () => {
    browser([]);
    expect(upstreamMessage('timeout', 'Nightscout did not respond within 10 s.')).toBe(
      'Nightscout did not respond within 10 s.',
    );
    await setLanguage('fr');
    expect(upstreamMessage('timeout', 'x')).toBe("Nightscout n'a pas répondu à temps.");
  });

  it('translates known fixed texts and passes others through', async () => {
    browser([]);
    await setLanguage('es');
    expect(serverText('Connection works.')).toBe('La conexión funciona.');
    expect(serverText('Something new.')).toBe('Something new.');
  });
});
