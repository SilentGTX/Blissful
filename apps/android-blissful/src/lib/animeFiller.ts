// Anime filler detection for Anime Kitsu content (`kitsu:` ids) — the TV side of
// apps/web-blissful/src/lib/animeFiller.ts (same pure helpers, same rules).
//
// Source: MyAnimeList's per-episode Filler / Recap flags. The Kitsu id becomes a
// MAL id through ani.zip (`resolveMalId`, the AniSkip lookup); the flags come
// from the addon-proxy's `/skip-times?filler=1&mal=<id>`, which walks Jikan once
// and caches for 30 days — so the TV makes ONE request instead of paging Jikan.
//
// Kitsu and MAL both number episodes absolutely within an entry, so a MAL episode
// number is matched straight against the Kitsu video's `episode` / id tail.
// `fillerEpisodesCompatible` compares MAL's count with the addon's list and the
// UI shows nothing on a mismatch — no data beats wrong data.
//
// Cached in MMKV (a day for a hit, six hours for a miss), de-duplicated in flight.
// "Watch anyway" acknowledgements live in a module Map: they last until the app
// restarts (the web keeps them per tab in sessionStorage).
import { getStorageBaseUrl } from '@blissful/core';
import { resolveMalId } from './aniskip';
import { isKitsuId, KITSU_ID_PREFIX } from './animeKitsu';
import { kv } from './storage';

export type FillerKind = 'filler' | 'recap';

export type FillerEpisodes = {
  malId: number;
  /** Highest episode number MAL lists for the entry (canon or not). */
  total: number;
  /** Episode number -> kind. Canon episodes are simply absent. */
  kinds: Readonly<Record<number, FillerKind>>;
};

/** A stretch of consecutive skippable (filler / recap) episodes. */
export type FillerRun = {
  first: number;
  last: number;
  count: number;
  /** First canon episode after the run, or null when the run reaches the end. */
  nextCanon: number | null;
};

export type FillerAck = { first: number; last: number };

const CACHE_PREFIX = 'bliss:animeFiller:';
const CACHE_HIT_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MISS_TTL_MS = 6 * 60 * 60 * 1000;

/** The numeric Kitsu entry id of a show or episode id (`kitsu:244:3` -> "244"). */
export function kitsuEntryId(id: string | null | undefined): string | null {
  if (!id || !isKitsuId(id)) return null;
  const value = id.slice(KITSU_ID_PREFIX.length).split(':')[0]?.trim() ?? '';
  return /^\d+$/.test(value) ? value : null;
}

/** The episode number a Kitsu video refers to: the meta's `episode` when it has
 *  one, else the id's last segment (`kitsu:244:33` -> 33). */
export function episodeNumberOf(video: { id: string; episode?: number | null }): number | null {
  if (typeof video.episode === 'number' && Number.isFinite(video.episode) && video.episode > 0) {
    return video.episode;
  }
  const parts = video.id.split(':');
  if (parts.length < 3) return null;
  const tail = Number.parseInt(parts[parts.length - 1], 10);
  return Number.isFinite(tail) && tail > 0 ? tail : null;
}

export function fillerKindFor(map: FillerEpisodes | null | undefined, episode: number | null | undefined): FillerKind | null {
  if (!map || episode == null) return null;
  return map.kinds[episode] ?? null;
}

/** The run of consecutive skippable episodes starting AT `episode` (null = canon). */
export function fillerRunFrom(map: FillerEpisodes | null | undefined, episode: number | null | undefined): FillerRun | null {
  if (!map || episode == null || !map.kinds[episode]) return null;
  let last = episode;
  while (map.kinds[last + 1]) last += 1;
  const nextCanon = last + 1 <= map.total ? last + 1 : null;
  return { first: episode, last, count: last - episode + 1, nextCanon };
}

/** True for the first episode of a skippable run. */
export function isFillerRunStart(map: FillerEpisodes | null | undefined, episode: number | null | undefined): boolean {
  if (!map || episode == null || !map.kinds[episode]) return false;
  return !map.kinds[episode - 1];
}

/** Does MAL's episode count plausibly describe the same entry as the addon's list?
 *  Lenient (an airing show can be a few episodes apart); an unknown count passes. */
export function fillerEpisodesCompatible(map: FillerEpisodes, episodeCount: number): boolean {
  if (!(episodeCount > 0) || !(map.total > 0)) return true;
  const tolerance = Math.max(10, Math.ceil(Math.max(map.total, episodeCount) * 0.15));
  return Math.abs(map.total - episodeCount) <= tolerance;
}

/** "The next 45 episodes are filler" / "This episode is a recap". */
export function describeFillerRun(run: FillerRun, kind: FillerKind, position: 'this' | 'next'): string {
  const noun = kind === 'recap' && run.count === 1 ? 'a recap' : 'filler';
  if (run.count === 1) {
    return position === 'this' ? `This episode is ${noun}.` : `The next episode is ${noun}.`;
  }
  const range = `Episodes ${run.first}-${run.last}`;
  return position === 'this'
    ? `${range} are filler (${run.count} episodes).`
    : `The next ${run.count} episodes are filler (${range}).`;
}

/** The proxy's `{ mal, total, episodes: { "<ep>": "filler"|"recap" } }` -> map.
 *  The proxy's `total` counts listed episodes; use the highest number when larger. */
export function parseProxyFiller(malId: number, json: unknown): FillerEpisodes | null {
  const root = (json ?? {}) as { total?: unknown; episodes?: Record<string, unknown> };
  const kinds: Record<number, FillerKind> = {};
  let max = 0;
  for (const [k, v] of Object.entries(root.episodes ?? {})) {
    const n = Number.parseInt(k, 10);
    if (!Number.isFinite(n) || n < 1) continue;
    if (v === 'filler' || v === 'recap') kinds[n] = v;
    if (n > max) max = n;
  }
  const total = Math.max(typeof root.total === 'number' ? root.total : 0, max);
  return total > 0 ? { malId, total, kinds } : null;
}

// ── Cache (MMKV) ────────────────────────────────────────────────────────────
type CacheEntry = { v: 1; at: number; malId: number | null; total: number; filler: number[]; recap: number[] };

export function readCachedFillerEpisodes(kitsuId: string, now = Date.now()): { data: FillerEpisodes | null; stale: boolean } | null {
  try {
    const raw = kv.get(CACHE_PREFIX + kitsuId);
    if (!raw) return null;
    const entry = JSON.parse(raw) as Partial<CacheEntry>;
    if (entry.v !== 1 || typeof entry.at !== 'number') return null;
    if (entry.malId == null) return { data: null, stale: now - entry.at > CACHE_MISS_TTL_MS };
    const kinds: Record<number, FillerKind> = {};
    for (const n of Array.isArray(entry.recap) ? entry.recap : []) kinds[n] = 'recap';
    for (const n of Array.isArray(entry.filler) ? entry.filler : []) kinds[n] = 'filler';
    return {
      data: { malId: entry.malId, total: typeof entry.total === 'number' ? entry.total : 0, kinds },
      stale: now - entry.at > CACHE_HIT_TTL_MS,
    };
  } catch {
    return null;
  }
}

function writeCachedFillerEpisodes(kitsuId: string, data: FillerEpisodes | null, now = Date.now()): void {
  const entry: CacheEntry = data
    ? {
        v: 1,
        at: now,
        malId: data.malId,
        total: data.total,
        filler: Object.entries(data.kinds).filter(([, k]) => k === 'filler').map(([n]) => Number(n)),
        recap: Object.entries(data.kinds).filter(([, k]) => k === 'recap').map(([n]) => Number(n)),
      }
    : { v: 1, at: now, malId: null, total: 0, filler: [], recap: [] };
  try { kv.set(CACHE_PREFIX + kitsuId, JSON.stringify(entry)); } catch { /* best-effort */ }
}

// ── Fetch ───────────────────────────────────────────────────────────────────
const inflight = new Map<string, Promise<FillerEpisodes | null>>();

function proxyBaseUrl(): string {
  try {
    return getStorageBaseUrl().replace(/\/storage\/?$/i, '');
  } catch {
    return '';
  }
}

/** Kitsu -> MAL (ani.zip) -> the proxy's filler map. Null when there's no MAL
 *  mapping or no flags; a network failure throws (the stale cache keeps serving). */
export function fetchFillerEpisodes(kitsuId: string): Promise<FillerEpisodes | null> {
  const existing = inflight.get(kitsuId);
  if (existing) return existing;
  const task = (async (): Promise<FillerEpisodes | null> => {
    const malId = await resolveMalId('kitsu', kitsuId);
    if (!malId) {
      writeCachedFillerEpisodes(kitsuId, null);
      return null;
    }
    const base = proxyBaseUrl();
    if (!base) throw new Error('no proxy');
    const res = await fetch(`${base}/skip-times?filler=1&mal=${malId}`);
    if (!res.ok) throw new Error(`filler ${res.status}`);
    const data = parseProxyFiller(malId, await res.json());
    writeCachedFillerEpisodes(kitsuId, data);
    return data;
  })();
  const tracked = task.finally(() => { inflight.delete(kitsuId); });
  inflight.set(kitsuId, tracked);
  return tracked;
}

// ── "Watch anyway" acknowledgements (until app restart) ─────────────────────
const acks = new Map<string, FillerAck[]>();

export function isFillerAcknowledged(metaId: string | null | undefined, episode: number): boolean {
  const list = metaId ? acks.get(kitsuEntryId(metaId) ?? metaId) ?? [] : [];
  return list.some((a) => episode >= a.first && episode <= a.last);
}

export function acknowledgeFillerRun(metaId: string | null | undefined, run: FillerAck): void {
  if (!metaId) return;
  const key = kitsuEntryId(metaId) ?? metaId;
  const list = (acks.get(key) ?? []).filter((a) => !(a.first === run.first && a.last === run.last));
  acks.set(key, [...list, { first: run.first, last: run.last }]);
}
