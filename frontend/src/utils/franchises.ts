import type { Movie } from '../types';

const KNOWN_FRANCHISE_PREFIXES: Array<[RegExp, string]> = [
  [/^the lord of the rings\b/i, 'the lord of the rings'],
  [/^the hobbit\b/i, 'the hobbit'],
  [/^harry potter\b/i, 'harry potter'],
  [/^star wars\b/i, 'star wars'],
  [/^the matrix\b/i, 'the matrix'],
  [/^(batman begins|the dark knight)\b/i, 'the dark knight'],
  [/^the godfather\b/i, 'the godfather'],
  [/^pirates of the caribbean\b/i, 'pirates of the caribbean'],
  [/^mission:\s*impossible\b/i, 'mission: impossible'],
  [/^john wick\b/i, 'john wick'],
  [/^spider-?man\b/i, 'spider-man'],
  [/^guardians of the galaxy\b/i, 'guardians of the galaxy'],
  [/^(the )?avengers\b/i, 'avengers'],
  [/^the hunger games\b/i, 'the hunger games'],
  [/^back to the future\b/i, 'back to the future'],
  [/^(raiders of the lost ark|indiana jones)\b/i, 'indiana jones'],
  [/^jurassic (park|world)\b/i, 'jurassic'],
  [/^mad max\b/i, 'mad max'],
  [/^blade runner\b/i, 'blade runner'],
  [/^kill bill\b/i, 'kill bill'],
  [/^deadpool\b/i, 'deadpool'],
  [/^toy story\b/i, 'toy story'],
  [/^kung fu panda\b/i, 'kung fu panda'],
  [/^how to train your dragon\b/i, 'how to train your dragon'],
  [/^despicable me\b/i, 'despicable me'],
  [/^shrek\b/i, 'shrek'],
  [/^inside out\b/i, 'inside out'],
  [/^paddington\b/i, 'paddington'],
  [/^iron man\b/i, 'iron man'],
  [/^captain america\b/i, 'captain america'],
  [/^thor\b/i, 'thor'],
  [/^dune\b/i, 'dune'],
  [/^avatar(?!\s+aang|\s*:?\s*the last airbender)\b/i, 'avatar'],
  [/^(rocky|creed)\b/i, 'rocky'],
  [/^(the )?terminator\b/i, 'terminator'],
  [/^(alien\b|aliens\b|alien:)/i, 'alien'],
];

function stripPartSuffix(rawTitle: string): string {
  let s = rawTitle.trim().toLowerCase();
  // Strip ": Part Two", ": Chapter 2", ": Vol. 1", etc.
  s = s.replace(
    /\s*[:\-–—]\s*(part|vol\.?|volume|chapter|episode|book|act)\s*([0-9]+|one|two|three|four|five|six|i{1,3}|iv|v|vi)\b.*$/i,
    ''
  );
  // Strip " Part II", " Part 2", " Vol. 2", " Chapter 3"
  s = s.replace(
    /\s+(part|vol\.?|volume|chapter)\s*([0-9]+|one|two|three|four|five|six|i{1,3}|iv|v|vi)\b.*$/i,
    ''
  );
  // Strip trailing sequel numbers or Roman numerals (" 2", " 3", " II", " III")
  s = s.replace(/\s+([2-9]|ii|iii|iv|v|vi)$/i, '');
  return s.trim();
}

function getColonPrefix(rawTitle: string): string | null {
  const idx = rawTitle.indexOf(':');
  if (idx < 4) return null;
  const prefix = rawTitle.slice(0, idx).trim().toLowerCase();
  return prefix.length >= 4 ? prefix : null;
}

export function computeFranchiseKey(movie: Movie, colonCounts?: Map<string, number>): string {
  if (movie.media_type !== 'movie') return `series:${movie.slug}`;

  const title = movie.title.trim();
  for (const [pat, key] of KNOWN_FRANCHISE_PREFIXES) {
    if (pat.test(title)) return `fr:${key}`;
  }

  const stripped = stripPartSuffix(title);
  if (stripped !== title.toLowerCase() && stripped.length >= 3) {
    return `fr:${stripped}`;
  }

  if (colonCounts) {
    const lowerTitle = title.toLowerCase();
    if ((colonCounts.get(lowerTitle) ?? 0) >= 2) {
      return `fr:${lowerTitle}`;
    }
    const prefix = getColonPrefix(title);
    if (prefix && (colonCounts.get(prefix) ?? 0) >= 2) {
      return `fr:${prefix}`;
    }
  }

  return `movie:${movie.slug}`;
}

function buildColonCounts(movies: Movie[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const m of movies) {
    if (m.media_type !== 'movie') continue;
    const t = m.title.trim().toLowerCase();
    counts.set(t, (counts.get(t) ?? 0) + 1);
    const prefix = getColonPrefix(m.title);
    if (prefix) {
      counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
    }
  }
  return counts;
}

export interface GroupedEntry {
  movie: Movie;
  partsCount: number;
  parts: Movie[];
}

/**
 * Collapses multi-part movies into ONE single card (earliest/Part 1 primary) while keeping
 * series as single cards. Returns each representative movie alongside its partsCount.
 */
export function collapseFranchiseMovies(movies: Movie[]): GroupedEntry[] {
  const colonCounts = buildColonCounts(movies);
  const groups = new Map<string, Movie[]>();
  const order: string[] = [];

  for (const m of movies) {
    const key = computeFranchiseKey(m, colonCounts);
    let list = groups.get(key);
    if (!list) {
      list = [];
      groups.set(key, list);
      order.push(key);
    }
    list.push(m);
  }

  return order.map((key) => {
    const list = groups.get(key)!;
    if (list.length === 1) {
      return { movie: list[0], partsCount: 1, parts: list };
    }
    const sorted = [...list].sort(
      (a, b) => a.release_year - b.release_year || a.title.localeCompare(b.title)
    );
    return {
      movie: sorted[0],
      partsCount: sorted.length,
      parts: sorted,
    };
  });
}

const SPECIAL_NOISE_RE =
  /\b(special|behind[- ]the[- ]scenes|first look|a look inside|revisited|making of|premiere|funday football|enigma|defence|swedolation|of green bay|of disco|and the mob|advisor|purusha|spongebob|musical|vs\?\?\?)\b/i;

function isRealFeaturePart(m: Movie): boolean {
  if (m.media_type !== 'movie') return false;
  if (m.genres.some((g) => g.toLowerCase() === 'documentary')) return false;
  if (SPECIAL_NOISE_RE.test(m.title)) return false;
  // Require a real IMDb rating unless it's an upcoming release (>= 2025)
  if (m.rating == null && m.release_year < 2025) return false;
  return true;
}

/**
 * Given a movie on MovieDetailPage, finds all real feature-film parts in the same franchise
 * sorted chronologically by release year (filtering out specials & documentaries).
 */
export function getMovieParts(movie: Movie, allMovies: Movie[]): Movie[] {
  if (movie.media_type !== 'movie') return [];
  const colonCounts = buildColonCounts(allMovies);
  const targetKey = computeFranchiseKey(movie, colonCounts);
  if (targetKey.startsWith('movie:')) return [];

  const matches = allMovies.filter(
    (m) =>
      m.media_type === 'movie' &&
      computeFranchiseKey(m, colonCounts) === targetKey &&
      (m.slug === movie.slug || isRealFeaturePart(m))
  );
  if (matches.length < 2) return [];
  return [...matches].sort(
    (a, b) => a.release_year - b.release_year || a.title.localeCompare(b.title)
  );
}
