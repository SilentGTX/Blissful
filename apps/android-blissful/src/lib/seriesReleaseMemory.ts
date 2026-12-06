// The release pack the user picked BY HAND for a series, so the next episode keeps
// it — the TV side of apps/web-blissful/src/lib/seriesReleaseMemory.ts.
//
// Shared with web/desktop through the account's playerSettings.seriesReleasePacks
// (`<type>:<showId>` -> { infohash, name, updatedAt, source: 'manual' }); the
// storage server shallow-merges playerSettings, so a partial save of just this key
// is safe. Kept OUT of TvSettings on purpose: the Settings screen saves its whole
// object, which would overwrite packs other devices wrote since the last hydrate.
// Only a hand pick writes (Detail stream picker, the player's Releases tab); the
// auto pick and auto-advance never do.
import { fetchStoredSettings, saveStoredSettings } from '@blissful/core';
import { isKitsuId, KITSU_ID_PREFIX } from './animeKitsu';
import { kv } from './storage';

export type RememberedPack = { infohash: string; name: string; updatedAt: number; source: 'manual' };
export type PackMap = Record<string, RememberedPack>;

const PACKS_KEY = 'bliss:seriesReleasePacks';
export const MAX_REMEMBERED_SERIES = 200;
// An unchanged pack isn't re-written every episode (each write is a server sync),
// but it is refreshed this often so a series still being watched isn't evicted.
const REFRESH_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

/** The show id of an episode id: `tt123:1:5` -> `tt123`, `kitsu:244:5` -> `kitsu:244`. */
export function showIdOf(id: string): string {
  if (isKitsuId(id)) {
    const entry = id.slice(KITSU_ID_PREFIX.length).split(':')[0] ?? '';
    return `${KITSU_ID_PREFIX}${entry}`;
  }
  return id.split(':')[0] ?? id;
}

/** Same key the web/desktop players use: the route type + show id. Kitsu shows
 *  are typed `anime` end to end there, everything else `series`. */
export function seriesKeyFor(showId: string): string {
  return `${isKitsuId(showId) ? 'anime' : 'series'}:${showId}`;
}

/** A 40-hex infohash from a row's own field or its URL (torrentio resolve links
 *  carry it in the path). */
export function extractInfohash(value: string | null | undefined): string | null {
  if (!value) return null;
  const m = value.match(/(?:^|[^0-9a-f])([0-9a-f]{40})(?:[^0-9a-f]|$)/i);
  return m ? m[1].toLowerCase() : null;
}

function isPack(value: unknown): value is RememberedPack {
  const v = value as Partial<RememberedPack> | null;
  return !!v && v.source === 'manual' && typeof v.infohash === 'string' && v.infohash.length > 0;
}

function readPacks(): PackMap {
  try {
    const raw = kv.get(PACKS_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === 'object' ? (parsed as PackMap) : {};
  } catch {
    return {};
  }
}

function writePacks(packs: PackMap): void {
  try { kv.set(PACKS_KEY, JSON.stringify(packs)); } catch { /* best-effort */ }
}

/** Fold the account's packs into the local copy (called from the settings hydrate). */
export function hydrateRememberedPacks(remote: unknown): void {
  if (!remote || typeof remote !== 'object') return;
  const merged: PackMap = { ...readPacks() };
  for (const [k, v] of Object.entries(remote as Record<string, unknown>)) {
    if (!isPack(v)) continue;
    const mine = merged[k];
    if (!mine || v.updatedAt >= mine.updatedAt) merged[k] = v;
  }
  writePacks(merged);
}

/** The remembered infohash for a show (hand picks only), or null. */
export function rememberedInfohash(showId: string | null | undefined): string | null {
  if (!showId) return null;
  const hit = readPacks()[seriesKeyFor(showId)];
  return isPack(hit) ? hit.infohash : null;
}

/** Pure: `packs` with `pack` stored under `key`, oldest dropped past the cap. */
export function withRememberedPack(packs: PackMap | undefined, key: string, pack: { infohash: string; name: string }, now: number): PackMap {
  const next: PackMap = { ...(packs ?? {}), [key]: { infohash: pack.infohash, name: pack.name, updatedAt: now, source: 'manual' } };
  const keys = Object.keys(next);
  if (keys.length > MAX_REMEMBERED_SERIES) {
    keys
      .sort((a, b) => next[a].updatedAt - next[b].updatedAt)
      .slice(0, keys.length - MAX_REMEMBERED_SERIES)
      .forEach((k) => { delete next[k]; });
  }
  return next;
}

/**
 * The user picked this release by hand for a series episode: remember its pack
 * locally and on the account. Reads the account's map first so packs other
 * devices wrote since the last hydrate survive. Returns whether anything changed.
 */
export function rememberManualPick(
  token: string | null,
  episodeOrShowId: string,
  release: { url?: string | null; infoHash?: string | null; title?: string | null },
  now: number = Date.now(),
): boolean {
  const infohash = extractInfohash(release.infoHash) ?? extractInfohash(release.url);
  if (!infohash) return false;
  const key = seriesKeyFor(showIdOf(episodeOrShowId));
  const local = readPacks();
  const existing = local[key];
  if (isPack(existing) && existing.infohash === infohash && now - existing.updatedAt < REFRESH_AFTER_MS) return false;
  const pack = { infohash, name: release.title ?? '' };
  writePacks(withRememberedPack(local, key, pack, now));
  if (token) {
    void (async () => {
      try {
        const remote = (await fetchStoredSettings(token)) as { seriesReleasePacks?: unknown } | null;
        const base = remote?.seriesReleasePacks && typeof remote.seriesReleasePacks === 'object'
          ? (remote.seriesReleasePacks as PackMap)
          : readPacks();
        await saveStoredSettings(token, { seriesReleasePacks: withRememberedPack(base, key, pack, now) });
      } catch {
        /* offline — the local copy still steers this device */
      }
    })();
  }
  return true;
}
