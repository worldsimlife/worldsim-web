// Output language is configuration, never a hardcoded branch.
//
// A pack declares its language in pack.json ("language": "en"); the
// deployment may override it (WORLDSIM_LANGUAGE, applied server-side
// onto the assembled seed's pack section). The default is zh-CN, and
// the default path injects nothing: engine prompts are written in
// Chinese, so a Chinese world behaves exactly as before.
//
// For any other language the archives and setting stay in whatever
// language the author wrote them — the model reads them as-is — and
// one directive in the system prompt tells it which language every
// player-visible string must come back in. Structured values (JSON
// keys, enum values such as tier/pressure/defense, ids, character
// names) are canonical and never translated; only free text follows
// the configured language.

export const DEFAULT_LANGUAGE = 'zh-CN';

const LANGUAGE_TAG = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

/** Canonical BCP-47-ish tag ("en-us" -> "en-US", "zh-cn" -> "zh-CN"),
 *  or null when the value is not a plausible language tag. */
export function normalizeLanguage(value) {
  if (typeof value !== 'string') return null;
  const tag = value.trim().replace(/_/g, '-');
  if (!LANGUAGE_TAG.test(tag)) return null;
  const [primary, ...rest] = tag.split('-');
  const parts = [primary.toLowerCase()];
  for (const part of rest) {
    // Region subtags are uppercase, script subtags titlecase.
    parts.push(part.length === 2 ? part.toUpperCase()
      : part.length === 4 ? part[0].toUpperCase() + part.slice(1).toLowerCase()
      : part.toLowerCase());
  }
  return parts.join('-');
}

/** Effective language: explicit override, then the pack's declared
 *  language, then the default. */
export function languageOf(seed, override) {
  return normalizeLanguage(override)
    ?? normalizeLanguage(seed?.pack?.language)
    ?? DEFAULT_LANGUAGE;
}

export const isDefaultLanguage = (language) =>
  (normalizeLanguage(language) ?? DEFAULT_LANGUAGE).split('-')[0] === 'zh';

/** Dictionary key for framework copy: 'zh' and 'en' ship today;
 *  anything else falls back to the default dictionary. Adding a
 *  language is adding a dictionary, not touching call sites. */
export function dictionaryKey(language) {
  const primary = (normalizeLanguage(language) ?? DEFAULT_LANGUAGE).split('-')[0];
  return primary === 'en' ? 'en' : 'zh';
}

/** English name of a language tag, for the directive itself. */
export function languageName(language) {
  const tag = normalizeLanguage(language) ?? DEFAULT_LANGUAGE;
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}

/**
 * The output-language directive for one prompt's system section.
 * Empty for the default language (prompts already speak it, behavior
 * unchanged); otherwise one paragraph the model cannot miss.
 */
export function outputLanguageDirective(language) {
  const tag = normalizeLanguage(language) ?? DEFAULT_LANGUAGE;
  if (isDefaultLanguage(tag)) return '';
  const name = languageName(tag);
  return [
    `Output language: write every player-visible string in ${name} (${tag}) —`,
    'narration, dialogue, suggested options, scene titles, impressions,',
    'memories, promises, item and outfit names, and every other free-text',
    'field. The archives and setting above may be written in another',
    `language; read them as they are and answer in ${name}. Keep structured`,
    'values exactly as the schema gives them: JSON keys, enum values',
    '(tier / pressure / defense and the like), ids, and character names',
    'are canonical and must not be translated.',
  ].join(' ');
}
