# Translating Nightscout Companion

Nightscout Companion is available in English, Chinese (Simplified), Hindi, Spanish, Arabic,
French, Bengali, Portuguese, Russian, Urdu and Dutch. Every translation except English was made
by an AI model and has not yet been checked by a native speaker. If you speak one of these
languages, a review is the most useful thing you can contribute: fix what reads wrong and send
it as a pull request.

You can also add a language that is missing.

Translations are welcome as pull requests on GitHub:
<https://github.com/lucienimmink/nightscout-companion>.

## Where the texts are

Each language has one file in [apps/web/src/i18n/locales/](apps/web/src/i18n/locales/), named by
its language code:

| File      | Language             |
| --------- | -------------------- |
| `en.json` | English (the source) |
| `zh.json` | 中文（简体）         |
| `hi.json` | हिन्दी                |
| `es.json` | Español              |
| `ar.json` | العربية              |
| `fr.json` | Français             |
| `bn.json` | বাংলা                |
| `pt.json` | Português            |
| `ru.json` | Русский              |
| `ur.json` | اردو                 |
| `nl.json` | Nederlands           |

The files are grouped by part of the app (`dashboard`, `history`, `settings` and so on). Only
change the text on the right of each `:`. Keep the names on the left, and keep the structure
the same as in `en.json`.

```json
"history": {
  "title": "Historial",
  "earlier": "Anterior"
}
```

## Fixing a translation

The easiest way needs only a GitHub account and a browser:

1. Open the language file on GitHub, for example
   [apps/web/src/i18n/locales/es.json](apps/web/src/i18n/locales/es.json).
2. Click the pencil icon (**Edit this file**). GitHub makes a copy (a fork) for you.
3. Change the texts. Use `en.json` to see what each one means in English.
4. Click **Commit changes…**, then **Propose changes**, then **Create pull request**.
5. In the description, say what you changed and why, for example "More natural wording on the
   settings page" or "Medical terms as used in Brazil".

If you prefer working locally, see [Checking your work](#checking-your-work) below.

## Adding a language

1. Copy `apps/web/src/i18n/locales/en.json` to a new file named after the language's
   [ISO 639-1 code](https://en.wikipedia.org/wiki/List_of_ISO_639_language_codes), such as
   `de.json` for German or `ja.json` for Japanese.
2. Translate every text in it.
3. Add the language to the list in
   [apps/web/src/i18n/languages.ts](apps/web/src/i18n/languages.ts): its code, its own name (as
   speakers write it, e.g. `Deutsch`), and `dir: 'rtl'` for a right-to-left script such as
   Hebrew or Persian, otherwise `dir: 'ltr'`.
4. Add the language to the table at the top of this file.
5. Send a pull request.

The language then appears in **Settings → Appearance → Language**. People whose browser asks
for it get it automatically.

One file per language: regional variants such as `pt-BR` and `pt-PT` share `pt.json`. The
current Portuguese file uses Brazilian Portuguese; the Chinese file is Simplified Chinese.

## Special parts of a text

### Placeholders: `{name}`

Words in braces are filled in by the app. Keep them exactly as they are, but move them wherever
your language needs them:

```text
en.json   "reading": "{value} {unit} at {time}, {range}"
zh.json   "reading": "{time} {value} {unit}，{range}"
```

Never translate the word inside the braces. Numbers are formatted for the language
automatically (for example `1.234,5` in Dutch).

### Bold: `**…**`

Some texts have a part in bold, marked with two asterisks on each side, as in Markdown. Put them
around the matching words in your language, and keep the same number of bold parts as the
English.

```json
"prediction": "**Prediction** for the next {window}: … **Do not use it for treatment decisions.**"
```

Never use HTML tags such as `<b>` or `<strong>`: the test rejects them. Bold is the only
formatting there is.

### Plurals

Texts that depend on a number are written as a group of forms instead of one text:

```json
"days": {
  "one": "{count} day",
  "other": "{count} days"
}
```

Use the forms your language needs, named as in the
[Unicode plural rules](https://www.unicode.org/cldr/charts/latest/supplemental/language_plural_rules.html):
`zero`, `one`, `two`, `few`, `many` and `other`. `other` is always required.

| Language                                     | Forms used                                   |
| -------------------------------------------- | -------------------------------------------- |
| Chinese, Japanese, Korean                    | `other`                                      |
| English, Dutch, German, Hindi, Bengali, Urdu | `one`, `other`                               |
| French, Spanish, Portuguese                  | `one`, `other` (`many` only for millions)    |
| Russian, Ukrainian                           | `one`, `few`, `many`, `other`                |
| Arabic                                       | `zero`, `one`, `two`, `few`, `many`, `other` |

A form may leave out `{count}` when the word already says the number, such as Arabic `"two":
"يومان"` (two days).

### Names and technical terms

Leave these in English: **Nightscout**, **Nightscout Companion**, **API secret**, unit symbols
(**mg/dL**, **mmol/L**), names from Nightscout's own screens (**Admin Tools → Subjects**, the role
**readable**) and settings such as **AUTH_DEFAULT_ROLES**. People need to find them in Nightscout
exactly as written.

## Medical wording

This app shows medical data. Please take extra care with:

- the warnings that the app and the prediction are **not for treatment decisions** (`shell.footer`,
  `dashboard.prediction`, `settings.showPredictionHint`, `settings.aboutText`): keep them as
  clear and as strong as the English;
- glucose terms (time in range, low, high, bolus, basal, HbA1c, GMI): use the words patients and
  diabetes teams use in your language, not a literal translation.

If you are unsure about a term, say so in the pull request; a reviewer can help.

## Checking your work

A test checks every language file against `en.json`: the same texts, the same placeholders and
bold parts, no HTML, and the plural forms the language needs. It runs automatically on every pull
request.

To run it yourself, with [Node.js](https://nodejs.org/) 26 and [pnpm](https://pnpm.io/)
installed:

```sh
pnpm install
pnpm --filter @nsc/web test
```

To see the app in your language, start it with `pnpm dev` (see
[Development](README.md#development)), open <http://localhost:5173> and choose the language
under **Settings → Appearance**.

## What is not translated yet

- Error details that come straight from the server, such as why a field is not valid, are in
  English. Common errors are translated.
- The Cinnamon desklet in [clients/cinnamon-desklet](clients/cinnamon-desklet) and the app name
  shown when installing the app are English only.
