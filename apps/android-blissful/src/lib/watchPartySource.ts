// Watch Party v2 "same-file" source identity — the TV side of
// apps/web-blissful/src/lib/watchPartySource.ts (read that for the full story).
//
// The room carries a platform-neutral `source`. The HOST announces what it is
// actually playing; every GUEST resolves it its own way so the whole room lands
// on the SAME file instead of each picking its own release.
//
// TV specifics (expo-video plays remote files and HLS natively, but the TV has no
// local stremio-service):
//   torrent  -> the proxy's /rd-by-hash (key-free RD direct link), else keep ours
//   rd       -> play the RD link directly (full quality, no transcode)
//   relay    -> the ORIGIN file when the host said what it is (native 4K, same as
//               the desktop guest), else the relayed HLS itself
//   vidking  -> unshareable; keep our own pick (timeline-only sync)
//
// As HOST the TV can't relay (that needs the desktop shell's stremio-service +
// tunnel), so it announces the plain identity of the URL it plays.
import { getStorageBaseUrl } from '@blissful/core';
import type { WatchPartySource } from './watchParty';

type TorrentSource = Extract<WatchPartySource, { kind: 'torrent' }>;

/** A Real-Debrid direct download host. The storage server only accepts these as
 *  an `rd` source, so it's the only shape the TV announces as `rd`. */
export function isRdDirectLink(url: string): boolean {
  try {
    return /(^|\.)real-debrid\.com$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * A debrid "resolve" link as torrentio & co hand them out:
 *   `…/resolve/<service>/<apiKey>/<infoHash>/<cachedEntryInfo>/<fileIdx>/<name>`
 * It embeds the HOST's debrid key, so the link itself never leaves the host —
 * only the torrent identity inside it does. null for any other URL.
 */
export function debridResolveLinkToTorrent(url: string): TorrentSource | null {
  try {
    const { pathname } = new URL(url);
    const m = pathname.match(/\/resolve\/[a-z0-9]+\/[^/]+\/([0-9a-fA-F]{40})\/[^/]*\/([^/]+)(?:\/|$)/i);
    if (!m) return null;
    return {
      kind: 'torrent',
      infoHash: m[1].toLowerCase(),
      fileIdx: /^\d+$/.test(m[2]) ? Number.parseInt(m[2], 10) : null,
    };
  } catch {
    return null;
  }
}

/** TV HOST: the URL expo-video is playing -> a shareable source (null = unshareable). */
export function tvPlayingUrlToSource(url: string | null | undefined): WatchPartySource {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  const viaDebrid = debridResolveLinkToTorrent(url);
  if (viaDebrid) return viaDebrid;
  if (isRdDirectLink(url)) return { kind: 'rd', rdUrl: url };
  return null;
}

/** Drop the `#hdr=…` marker a desktop host appends to an HDR relay URL. The TV
 *  hands the stream to the platform decoder, which handles HDR itself. */
export function stripRelayMarker(url: string): string {
  const i = url.indexOf('#');
  return i >= 0 ? url.slice(0, i) : url;
}

function proxyBaseUrl(): string {
  try {
    return getStorageBaseUrl().replace(/\/storage\/?$/i, '');
  } catch {
    return '';
  }
}

/** Resolve a torrent to a key-free RD direct link via the proxy (null on a miss). */
export async function rdByHash(infoHash: string, fileIdx: number | null): Promise<string | null> {
  const base = proxyBaseUrl();
  if (!base) return null;
  try {
    const qs = new URLSearchParams({ infoHash });
    if (fileIdx != null) qs.set('fileIdx', String(fileIdx));
    const res = await fetch(`${base}/rd-by-hash?${qs.toString()}`);
    if (!res.ok) return null;
    const json = (await res.json()) as { url?: unknown };
    return typeof json.url === 'string' && /^https?:\/\//i.test(json.url) ? json.url : null;
  } catch {
    return null;
  }
}

/** TV GUEST: the host's source -> a URL expo-video can load, or null to keep our own. */
export async function resolveSourceForTv(source: WatchPartySource): Promise<string | null> {
  if (!source) return null;
  if (source.kind === 'rd') return source.rdUrl;
  if (source.kind === 'torrent') return rdByHash(source.infoHash, source.fileIdx);
  if (source.kind === 'relay') {
    // Prefer the original file (native quality, no transcode), like the desktop
    // guest; the relayed HLS is the fallback when the origin can't be resolved.
    const origin = source.origin ? await resolveSourceForTv(source.origin) : null;
    return origin ?? stripRelayMarker(source.url);
  }
  return null;
}

/** Stable key for "did the announced source change?". */
export function sourceKey(source: WatchPartySource): string {
  return JSON.stringify(source ?? null);
}
