// Filler map for an Anime Kitsu show — the React face of lib/animeFiller (port of
// the web's hooks/useAnimeFiller). Serves the MMKV copy synchronously (badges on
// first paint for a show seen before) and refreshes in the background when it's
// missing or stale. Null (feature invisible) for non-Kitsu content, when switched
// off in Settings, before data exists, and when MAL's count doesn't match the
// addon's list (a wrong mapping must not badge the wrong episodes).
import { useEffect, useMemo, useState } from 'react';
import {
  fetchFillerEpisodes,
  fillerEpisodesCompatible,
  kitsuEntryId,
  readCachedFillerEpisodes,
  type FillerEpisodes,
} from './animeFiller';
import { fillerWarningsEnabled } from './tvSettings';

export function useAnimeFiller(metaId: string | null | undefined, episodeCount: number): FillerEpisodes | null {
  const enabled = fillerWarningsEnabled();
  const kitsuId = useMemo(() => (enabled ? kitsuEntryId(metaId) : null), [metaId, enabled]);
  const cached = useMemo(() => (kitsuId ? readCachedFillerEpisodes(kitsuId) : null), [kitsuId]);
  const [fetched, setFetched] = useState<{ kitsuId: string; data: FillerEpisodes | null } | null>(null);

  useEffect(() => {
    if (!kitsuId) return;
    if (cached && !cached.stale) return;
    let cancelled = false;
    fetchFillerEpisodes(kitsuId)
      .then((data) => { if (!cancelled) setFetched({ kitsuId, data }); })
      .catch(() => { /* lookup failed — a stale cache entry (if any) keeps serving */ });
    return () => { cancelled = true; };
  }, [kitsuId, cached]);

  const data = fetched && fetched.kitsuId === kitsuId ? fetched.data : cached?.data ?? null;
  return useMemo(() => (data && fillerEpisodesCompatible(data, episodeCount) ? data : null), [data, episodeCount]);
}
