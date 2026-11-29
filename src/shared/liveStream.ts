/**
 * Live FM streaming configuration shared by client and server.
 *
 * The website plays this external live audio stream (Icecast/MP3) instead of
 * exposing what's next in the internal queue. Override with the
 * `LIVE_STREAM_URL` env var (server) when self-hosting your own stream.
 */
export const DEFAULT_LIVE_STREAM_URL =
  'https://win-hcooss8bl95.tail8a2e11.ts.net/jazzfm.mp3';

/** Normalize a possibly-unset env value into a concrete stream URL. */
export function normalizeLiveStreamUrl(value: string | undefined | null): string {
  const trimmed = (value ?? '').trim();
  return trimmed.length > 0 ? trimmed : DEFAULT_LIVE_STREAM_URL;
}

/** Origin (scheme + host + port) of a URL, or null when it cannot be parsed. */
export function getLiveStreamOrigin(streamUrl: string): string | null {
  try {
    return new URL(streamUrl).origin;
  } catch {
    return null;
  }
}

/** Icecast JSON status endpoint for the stream's server. */
export function getIcecastStatusUrl(streamUrl: string): string | null {
  try {
    const url = new URL(streamUrl);
    url.pathname = '/status-json.xsl';
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

/** Path component of the stream URL, e.g. `/jazzfm.mp3`. */
export function getStreamMountPath(streamUrl: string): string {
  try {
    return new URL(streamUrl).pathname;
  } catch {
    return '';
  }
}
