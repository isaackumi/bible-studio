import { chatRequest, type AiRequest, type AiSettings } from "./summarize";
import type { Song } from "../domain/types";

// Song identification and suggestions for a sermon with the church's AI. Search returns metadata
// and a short overview. The song editor gets lyrics from the operator's own sources.

export type SongMatch = {
  title: string;
  authors: string;
  /** The year the words were first published; 0 when unknown. */
  year: number;
  ccli: string;
  copyright: string;
  overview: string;
};

export type SongSuggestions = {
  /** Songs from the church's own library, by their place in the list sent. */
  library: Array<{ index: number; why: string }>;
  /** Songs the church does not have yet. */
  others: Array<{ title: string; authors: string; why: string }>;
};

const clean = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/[*_#`]+/g, "").replace(/\s+/g, " ").trim().slice(0, max) : "");

/** The JSON object in an answer (allowing a ```json fence or stray words around it). */
function jsonIn(text: string): Record<string, unknown> {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const data: unknown = JSON.parse(text.slice(start, end + 1));
      if (data && typeof data === "object") return data as Record<string, unknown>;
    } catch {
      // fall through
    }
  }
  throw new Error("The AI answer was not in the expected shape. Try again.");
}

const FIND = `Identify worship songs and hymns from a title, a remembered lyric line, a CCLI song
number, or a theme. Return at most five real songs, best match first. Prefer a matching title or
lyric over a similar theme. If you cannot identify a plausible match, return {"songs": []}.
For each song give its "title", "authors" (writers), "year" (publication year, 0 if unsure),
"ccli" (SongSelect song number as digits, empty if unsure), "copyright" (empty if unsure or public
domain), and "overview" (one short sentence about the theme or what makes this version a match).
Distinguish different versions when known. Leave uncertain credits and numbers empty. Do not quote
lyrics, supply chords, or invent sources. Write the overview in the language of the query.
Answer with JSON only: {"songs": [{"title": "...", "authors": "...", "year": 0, "ccli": "", "copyright": "", "overview": "..."}]}`;

export function findSongRequest(settings: AiSettings, query: string): AiRequest {
  return chatRequest(settings, FIND, `Find: ${query.slice(0, 500)}`, { maxTokens: 1200, temperature: 0.2 });
}

export function parseSongMatches(text: string): SongMatch[] {
  const record = jsonIn(text);
  const seen = new Set<string>();
  return (Array.isArray(record.songs) ? record.songs : [])
    .map((raw) => {
      const song = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
      const year = typeof song.year === "number" && Number.isInteger(song.year) && song.year > 0 && song.year < 3000 ? song.year : 0;
      return {
        title: clean(song.title, 120),
        authors: clean(song.authors, 200),
        year,
        ccli: typeof song.ccli === "string" || typeof song.ccli === "number" ? String(song.ccli).replace(/\D+/g, "").slice(0, 12) : "",
        copyright: clean(song.copyright, 200),
        overview: clean(song.overview, 240),
      };
    })
    .filter((song) => {
      if (!song.title) return false;
      const key = song.ccli || JSON.stringify([song.title.toLowerCase(), song.authors.toLowerCase()]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 5);
}

const songName = (text: string) => text.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Match a saved version by number or by an unambiguous title and credit. */
export function librarySongForMatch(songs: Song[], match: SongMatch): Song | undefined {
  const numbered = match.ccli ? songs.find((song) => song.ccli === match.ccli) : undefined;
  if (numbered) return numbered;
  const title = songName(match.title);
  if (!title) return undefined;
  const authors = songName(match.authors);
  const byTitle = songs.filter((song) => songName(song.title) === title && (!song.ccli || !match.ccli || song.ccli === match.ccli));
  const credited = authors ? byTitle.filter((song) => songName(song.author) === authors) : [];
  if (credited.length === 1) return credited[0];
  const only = byTitle.length === 1 ? byTitle[0] : undefined;
  return only && (!authors || !songName(only.author)) ? only : undefined;
}

const SUGGEST = `You help a church choose songs for a service. From the sermon below, pick songs that fit
its message and its scriptures.
1. "library": up to 8 songs from the church's own list (given as numbered lines), by their number
   "n", with "why" (at most 15 words). Only use numbers from the list.
2. "others": up to 5 well-known worship songs or hymns the church does not have, with "title",
   "authors" and "why" (at most 15 words). Only name real songs.
Best fit first. Answer with JSON only:
{"library": [{"n": 3, "why": "..."}], "others": [{"title": "...", "authors": "...", "why": "..."}]}`;

/** At most this many library songs go with the request. */
export const SUGGEST_LIBRARY_LIMIT = 800;

const wordSet = (text: string) => new Set(text.toLowerCase().match(/[a-z']{4,}/g) ?? []);

/**
 * The library songs to send: all of them when they fit, else the ones sharing the most words with
 * the sermon (title, notes and the songs' own words), so a large library is not cut off at "M".
 */
export function songsToSuggestFrom<T extends { title: string; author: string; sections?: Array<{ lines: string[] }> }>(songs: T[], sermon: { title: string; notes: string }, limit = SUGGEST_LIBRARY_LIMIT): T[] {
  if (songs.length <= limit) return songs;
  const sermonWords = wordSet(`${sermon.title} ${sermon.notes}`);
  const score = (song: T) => {
    let shared = 0;
    for (const word of wordSet(`${song.title} ${song.title} ${(song.sections ?? []).flatMap((section) => section.lines).join(" ")}`)) if (sermonWords.has(word)) shared += 1;
    return shared;
  };
  return songs
    .map((song, order) => ({ song, order, score: score(song) }))
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, limit)
    .sort((a, b) => a.order - b.order)
    .map((entry) => entry.song);
}

export function suggestSongsRequest(settings: AiSettings, input: { title: string; notes: string; songs: Array<{ title: string; author: string }> }): AiRequest {
  const list = input.songs
    .slice(0, SUGGEST_LIBRARY_LIMIT)
    .map((song, n) => `${n + 1}. ${song.title}${song.author ? ` (${song.author})` : ""}`)
    .join("\n");
  const message = `Sermon: ${input.title || "(untitled)"}\n\n${input.notes.slice(0, 12_000)}\n\nThe church's songs:\n${list || "(none yet)"}`;
  return chatRequest(settings, SUGGEST, message, { maxTokens: 1500, temperature: 0.3 });
}

/** Read the suggestions; library numbers outside the list are dropped. Indexes are 0-based. */
export function parseSongSuggestions(text: string, librarySize: number): SongSuggestions {
  const record = jsonIn(text);
  const seen = new Set<number>();
  const library = (Array.isArray(record.library) ? record.library : [])
    .map((raw) => {
      const entry = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
      const n = typeof entry.n === "number" ? entry.n : typeof entry.n === "string" ? Number(entry.n) : NaN;
      return { index: Number.isInteger(n) ? n - 1 : -1, why: clean(entry.why, 160) };
    })
    .filter((entry) => entry.index >= 0 && entry.index < Math.min(librarySize, SUGGEST_LIBRARY_LIMIT) && !seen.has(entry.index) && seen.add(entry.index))
    .slice(0, 8);
  const others = (Array.isArray(record.others) ? record.others : [])
    .map((raw) => {
      const entry = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
      return { title: clean(entry.title, 120), authors: clean(entry.authors, 200), why: clean(entry.why, 160) };
    })
    .filter((entry) => entry.title)
    .slice(0, 5);
  return { library, others };
}

/** SongSelect's search for a song: by its CCLI number when known, else its title. */
export function songSelectUrl(song: Pick<SongMatch, "title" | "ccli">): string {
  return `https://songselect.ccli.com/search/results?search=${encodeURIComponent(song.ccli || song.title)}`;
}
