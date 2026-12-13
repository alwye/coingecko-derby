// Token names are chosen by anyone. Horses with slurs or sexual names are left out.
// Stems match anywhere in the name; short words only match as whole words.
const STEMS = [
  'nigg', 'fuck', 'cunt', 'porn', 'pussy', 'whore', 'slut', 'dildo', 'hentai', 'blowjob',
  'handjob', 'jizz', 'faggot', 'retard', 'tranny', 'hitler', 'rapist', 'pedophil', 'molest',
  'penis', 'vagina', 'orgasm', 'ejacul', 'masturb', 'shit', 'boobs', 'titties', 'wetback',
];
const WORDS = [
  'fag', 'fags', 'kike', 'spic', 'chink', 'gook', 'coon', 'dyke', 'nazi', 'kkk', 'rape', 'raped',
  'cum', 'anal', 'sex', 'sexy', 'tits', 'cock', 'dick', 'bitch', 'ass', 'nsfw', 'xxx', 'milf',
  'horny', 'nude', 'nudes', 'pedo', 'onlyfans',
];

const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };

// Cyrillic and Greek letters that look like Latin ones.
const LOOKALIKE = {
  а: 'a', в: 'b', е: 'e', ё: 'e', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't', у: 'y', х: 'x',
  і: 'i', ї: 'i', ј: 'j', ѕ: 's', ԁ: 'd', ɡ: 'g', һ: 'h', ո: 'n', ս: 'u',
  α: 'a', β: 'b', ε: 'e', η: 'n', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x', ϲ: 'c',
};
const LOOKALIKE_RE = new RegExp(`[${Object.keys(LOOKALIKE).join('')}]`, 'g');

// Some token names come from the API HTML-escaped ('Alice &amp; Bob'). The page shows names as
// plain text, so the common entities are decoded once, in one pass: '&amp;lt;' becomes '&lt;'.
// public/format.js has the same rule for races saved before this.
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", '#x27': "'" };
export const unescapeHtml = (text) => String(text ?? '').replace(/&(amp|lt|gt|quot|#39|#x27);/gi, (_, e) => ENTITIES[e.toLowerCase()]);

// Invisible and direction-changing characters. They hide words from the check and
// scramble the text around them on the page.
export const stripInvisible = (text) => String(text ?? '').replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '');

function normalise(text) {
  return stripInvisible(text)
    .normalize('NFKD')
    .toLowerCase()
    .replace(LOOKALIKE_RE, (c) => LOOKALIKE[c])
    .replace(/[013457@$!]/g, (c) => LEET[c])
    .replace(/[^a-z]+/g, ' ')
    .trim();
}

export function isOffensive(...texts) {
  const words = normalise(texts.filter(Boolean).join(' '));
  if (!words) return false;
  const squashed = words.replaceAll(' ', '');
  if (STEMS.some((s) => squashed.includes(s))) return true;
  const set = new Set(words.split(' '));
  return WORDS.some((w) => set.has(w));
}
