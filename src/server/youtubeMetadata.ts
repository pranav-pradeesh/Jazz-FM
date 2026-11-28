import {
  extractYouTubeVideoId,
  parseAndNormalizeYouTubeUrl,
  parseDurationTextToSeconds,
} from '../shared/queueLogic.ts';

export interface YouTubeTrackMetadata {
  videoId: string;
  normalizedUrl: string;
  durationSec: number | null;
  title: string | null;
  artist: string | null;
}

interface CacheEntry {
  expiresAt: number;
  data: YouTubeTrackMetadata;
}

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;
const metadataCache = new Map<string, CacheEntry>();

function cacheMetadata(videoId: string, data: YouTubeTrackMetadata): void {
  if (!metadataCache.has(videoId) && metadataCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = metadataCache.keys().next().value;
    if (oldestKey !== undefined) {
      metadataCache.delete(oldestKey);
    }
  }
  metadataCache.set(videoId, { expiresAt: Date.now() + CACHE_TTL_MS, data });
}

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
};

function cleanYouTubeArtist(rawAuthor: string | undefined | null): string | null {
  if (!rawAuthor || typeof rawAuthor !== 'string') return null;
  const cleaned = rawAuthor.replace(/\s*-\s*Topic$/i, '').trim();
  return cleaned || null;
}

function clampDetectedDuration(seconds: number | null): number | null {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return null;
  return Math.min(3600, Math.max(15, Math.round(seconds)));
}

function extractDurationFromWatchHtml(html: string): number | null {
  const lenMatch = /"lengthSeconds"\s*:\s*"(\d+)"/.exec(html);
  if (lenMatch) {
    const sec = Number(lenMatch[1]);
    if (Number.isFinite(sec) && sec > 0) return clampDetectedDuration(sec);
  }

  const approxMatch = /"approxDurationMs"\s*:\s*"(\d+)"/.exec(html);
  if (approxMatch) {
    const ms = Number(approxMatch[1]);
    if (Number.isFinite(ms) && ms > 0) return clampDetectedDuration(Math.round(ms / 1000));
  }

  const isoMatch = /itemprop="duration"\s+content="(PT[^"]+)"/i.exec(html);
  if (isoMatch) {
    return clampDetectedDuration(parseDurationTextToSeconds(isoMatch[1]));
  }

  return null;
}

function extractDurationFromSearchHtml(html: string, videoId: string): number | null {
  const marker = `"videoId":"${videoId}"`;
  let searchFrom = 0;

  while (searchFrom < html.length) {
    const idx = html.indexOf(marker, searchFrom);
    if (idx === -1) break;

    const nextIdx = html.indexOf('"videoId":"', idx + marker.length);
    const sliceEnd = nextIdx !== -1 ? Math.min(nextIdx, idx + 8000) : idx + 8000;
    const slice = html.slice(idx, sliceEnd);

    const lenMatch = /"lengthText"\s*:\s*\{.*?"simpleText"\s*:\s*"([^"]+)"/.exec(slice);
    if (lenMatch) {
      const parsed = parseDurationTextToSeconds(lenMatch[1]);
      if (parsed !== null) {
        return clampDetectedDuration(parsed);
      }
    }

    const overlayMatch =
      /"thumbnailOverlayTimeStatusRenderer"\s*:\s*\{\s*"text"\s*:\s*\{.*?"simpleText"\s*:\s*"([^"]+)"/.exec(
        slice
      );
    if (overlayMatch) {
      const parsed = parseDurationTextToSeconds(overlayMatch[1]);
      if (parsed !== null) {
        return clampDetectedDuration(parsed);
      }
    }

    searchFrom = idx + marker.length;
  }

  return null;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = 3200
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function lookupViaYouTubeDataApi(
  videoId: string
): Promise<{ durationSec: number | null; title: string | null; artist: string | null } | null> {
  const apiKey = (process.env.YOUTUBE_API_KEY ?? '').trim();
  if (!apiKey) return null;

  try {
    const res = await fetchWithTimeout(
      `https://www.googleapis.com/youtube/v3/videos?part=contentDetails,snippet&id=${encodeURIComponent(
        videoId
      )}&key=${encodeURIComponent(apiKey)}`
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      items?: Array<{
        snippet?: { title?: string; channelTitle?: string };
        contentDetails?: { duration?: string };
      }>;
    };
    const item = data.items?.[0];
    if (!item) return null;
    return {
      durationSec: item.contentDetails?.duration
        ? clampDetectedDuration(parseDurationTextToSeconds(item.contentDetails.duration))
        : null,
      title: item.snippet?.title?.trim() || null,
      artist: cleanYouTubeArtist(item.snippet?.channelTitle),
    };
  } catch {
    return null;
  }
}

async function lookupOEmbed(
  videoId: string
): Promise<{ title: string | null; artist: string | null }> {
  try {
    const res = await fetchWithTimeout(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(
        `https://www.youtube.com/watch?v=${videoId}`
      )}&format=json`
    );
    if (!res.ok) return { title: null, artist: null };
    const data = (await res.json()) as { title?: string; author_name?: string };
    return {
      title: typeof data.title === 'string' && data.title.trim() ? data.title.trim() : null,
      artist: cleanYouTubeArtist(data.author_name),
    };
  } catch {
    return { title: null, artist: null };
  }
}

async function lookupDurationFromSearch(query: string, videoId: string): Promise<number | null> {
  try {
    const res = await fetchWithTimeout(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
      { headers: BROWSER_HEADERS }
    );
    if (!res.ok) return null;
    const html = await res.text();
    return extractDurationFromSearchHtml(html, videoId);
  } catch {
    return null;
  }
}

async function lookupDurationFromWatchPage(videoId: string): Promise<number | null> {
  try {
    const res = await fetchWithTimeout(
      `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
      {
        headers: {
          ...BROWSER_HEADERS,
          Cookie: 'CONSENT=YES+cb.20210328-17-p0.en+FX+667; SOCS=CAESEwgDEgk0ODE3Nzk3MjQaAmVuIAEaBgiA_LyaBg',
        },
      }
    );
    if (!res.ok) return null;
    const html = await res.text();
    return extractDurationFromWatchHtml(html);
  } catch {
    return null;
  }
}

export async function fetchYouTubeTrackMetadata(
  rawUrl: string
): Promise<YouTubeTrackMetadata | null> {
  const normalizedUrl = parseAndNormalizeYouTubeUrl(rawUrl);
  const videoId = extractYouTubeVideoId(rawUrl);
  if (!normalizedUrl || !videoId) {
    return null;
  }

  const cached = metadataCache.get(videoId);
  if (cached && cached.expiresAt > Date.now()) {
    return { ...cached.data, normalizedUrl };
  }

  // 1. Optional YouTube Data API v3 (if key is configured)
  const apiResult = await lookupViaYouTubeDataApi(videoId);
  if (apiResult && apiResult.durationSec !== null) {
    const data: YouTubeTrackMetadata = {
      videoId,
      normalizedUrl,
      durationSec: apiResult.durationSec,
      title: apiResult.title,
      artist: apiResult.artist,
    };
    cacheMetadata(videoId, data);
    return data;
  }

  // 2. Parallel lookup: YouTube oEmbed (title/artist) + Watch HTML + Search HTML by videoId
  const [oembed, watchDuration, idSearchDuration] = await Promise.all([
    lookupOEmbed(videoId),
    lookupDurationFromWatchPage(videoId),
    lookupDurationFromSearch(videoId, videoId),
  ]);

  let durationSec = watchDuration ?? idSearchDuration;

  // 3. Fallback search by oEmbed title + artist when videoId wasn't indexed directly
  if (durationSec === null && oembed.title) {
    const titleQuery = oembed.artist ? `${oembed.title} ${oembed.artist}` : oembed.title;
    durationSec = await lookupDurationFromSearch(titleQuery, videoId);
  }

  const data: YouTubeTrackMetadata = {
    videoId,
    normalizedUrl,
    durationSec,
    title: apiResult?.title ?? oembed.title,
    artist: apiResult?.artist ?? oembed.artist,
  };

  if (durationSec !== null || data.title !== null) {
    cacheMetadata(videoId, data);
  }

  return data;
}
