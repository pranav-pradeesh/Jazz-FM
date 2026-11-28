export type VoteDirection = 'up' | 'down';
export type UserVoteState = 'up' | 'down' | 'none';
export type QueueFilterMode = 'all' | 'approved' | 'pending' | 'mine';
export type RequestStatus = 'pending' | 'approved' | 'playing';

export interface QueueTrack {
  id: string;
  title: string;
  artist: string;
  youtubeUrl?: string;
  /** Cover art URL (embedded art served by the server, or remote). */
  coverUrl?: string;
  /** Where the track came from. 'playlist' = connected local playlist; 'request' = outside-playlist request. */
  source?: 'playlist' | 'request';
  /** Local file path for playlist tracks (admin-only; stripped for non-admins like youtubeUrl). */
  localPath?: string;
  durationSec: number;
  requestedBy: string;
  requesterId: string;
  dedication: string;
  createdAt: number;
  upvoters: string[];
  downvoters: string[];
  votes: number;
  status: 'pending' | 'approved';
}

export interface NowPlayingTrack {
  id: string;
  title: string;
  artist: string;
  youtubeUrl?: string;
  coverUrl?: string;
  source?: 'playlist' | 'request';
  localPath?: string;
  durationSec: number;
  startedAt: number;
  requestedBy: string;
  requesterId?: string;
  dedication: string;
  status: 'playing';
}

export interface HistoryTrack {
  id: string;
  title: string;
  artist: string;
  youtubeUrl?: string;
  durationSec: number;
  requestedBy: string;
  playedAt: number;
}

export interface CrateTrack {
  id: string;
  title: string;
  artist: string;
  youtubeUrl?: string;
  durationSec: number;
  bpm: number;
}

export interface Station {
  id: string;
  name: string;
  frequency: string;
  city: string;
  showName: string;
  djName: string;
  genre: string;
  accentHex: string;
  logoUrl: string | null;
  requestsOpen: boolean;
  votingEnabled: boolean;
  autoApproveVotes: number;
  listenerCount: number;
  nowPlaying: NowPlayingTrack | null;
  queue: QueueTrack[];
  history: HistoryTrack[];
  crate: CrateTrack[];
}

export interface StationSummary {
  id: string;
  name: string;
  frequency: string;
  city: string;
  showName: string;
  djName: string;
  genre: string;
  accentHex: string;
  logoUrl: string | null;
  requestsOpen: boolean;
  votingEnabled: boolean;
  listenerCount: number;
  queueLength: number;
  nowPlayingTitle: string | null;
  nowPlayingArtist: string | null;
}

export interface SongRequestInput {
  title?: string;
  artist?: string;
  youtubeUrl: string;
  requestedBy: string;
  dedication?: string;
  durationSec?: number;
}

export interface ValidatedSongRequest {
  title: string;
  artist: string;
  youtubeUrl: string;
  requestedBy: string;
  dedication: string;
  durationSec: number;
}

export interface RequestValidationErrors {
  title?: string;
  artist?: string;
  youtubeUrl?: string;
  requestedBy?: string;
  dedication?: string;
}

export type ValidationResult =
  | { ok: true; value: ValidatedSongRequest }
  | { ok: false; errors: RequestValidationErrors };

export interface AheadTrackItem {
  id: string;
  title: string;
  artist: string;
  waitContributionSec: number;
  isNowPlaying: boolean;
  status: RequestStatus;
}

export interface TrackQueueTiming {
  trackId: string;
  position: number; // 1-indexed in queue
  waitSeconds: number;
  tracksAhead: AheadTrackItem[];
}

const ALLOWED_YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
]);

export function parseAndNormalizeYouTubeUrl(rawUrl: string): string | null {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) return null;

  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(withProtocol);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_YOUTUBE_HOSTS.has(host)) {
    return null;
  }

  if (host === 'youtu.be') {
    const videoId = parsed.pathname.replace(/^\/+/, '').split('/')[0];
    if (!videoId || videoId.length < 6) return null;
    return `https://music.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
  }

  if (parsed.pathname.startsWith('/watch')) {
    const videoId = parsed.searchParams.get('v')?.trim();
    if (!videoId || videoId.length < 6) return null;
    const preferredHost = host === 'music.youtube.com' ? 'music.youtube.com' : 'www.youtube.com';
    return `https://${preferredHost}/watch?v=${encodeURIComponent(videoId)}`;
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length >= 2 && (segments[0] === 'shorts' || segments[0] === 'live' || segments[0] === 'embed')) {
    const videoId = segments[1];
    if (!videoId || videoId.length < 6) return null;
    return `https://music.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
  }

  if (parsed.pathname.startsWith('/playlist') && parsed.searchParams.get('list')) {
    return `https://${host}/playlist?list=${encodeURIComponent(parsed.searchParams.get('list')!)}`;
  }

  // Prevent duplicate identical YouTube URL already waiting in this station's queue
  // (handled on server with authoritative Station data).
  return null;
}

export function extractYouTubeVideoId(rawUrl: string): string | null {
  const normalized = parseAndNormalizeYouTubeUrl(rawUrl);
  if (!normalized) return null;

  try {
    const parsed = new URL(normalized);
    if (parsed.pathname.startsWith('/watch')) {
      const id = parsed.searchParams.get('v')?.trim() ?? '';
      return id && /^[A-Za-z0-9_-]{6,20}$/.test(id) ? id : null;
    }
  } catch {
    return null;
  }

  return null;
}

export function parseDurationTextToSeconds(rawText: string): number | null {
  const trimmed = (rawText ?? '').trim();
  if (!trimmed) return null;

  // ISO 8601 duration (e.g. PT5M39S, PT1H2M10S, PT45S)
  const isoMatch = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i.exec(trimmed);
  if (isoMatch && (isoMatch[1] || isoMatch[2] || isoMatch[3])) {
    const hours = Number(isoMatch[1] || 0);
    const mins = Number(isoMatch[2] || 0);
    const secs = Number(isoMatch[3] || 0);
    const total = hours * 3600 + mins * 60 + secs;
    return total > 0 ? total : null;
  }

  // Colon-separated mm:ss or hh:mm:ss
  const parts = trimmed.split(':').map((p) => p.trim());
  if (parts.length < 2 || parts.length > 3) return null;
  if (parts.some((p) => !/^\d+$/.test(p))) return null;

  const nums = parts.map(Number);
  if (nums.length === 2) {
    const [mins, secs] = nums;
    if (secs >= 60) return null;
    const total = mins * 60 + secs;
    return total > 0 ? total : null;
  }

  const [hours, mins, secs] = nums;
  if (mins >= 60 || secs >= 60) return null;
  const total = hours * 3600 + mins * 60 + secs;
  return total > 0 ? total : null;
}

export function sanitizeStationForRole(station: Station, isAdmin: boolean): Station {
  if (isAdmin) {
    return station;
  }

  return {
    ...station,
    nowPlaying: station.nowPlaying
      ? (() => {
          const { youtubeUrl: _omitYt, localPath: _omitLocal, ...rest } = station.nowPlaying;
          return rest;
        })()
      : null,
    queue: station.queue.map(({ youtubeUrl: _omitYt, localPath: _omitLocal, ...rest }) => rest),
    history: station.history.map(({ youtubeUrl: _omit, ...rest }) => rest),
    crate: station.crate.map(({ youtubeUrl: _omitYt, ...rest }) => rest),
  };
}

export function computeNetVotes(upvoters: readonly string[], downvoters: readonly string[]): number {
  return upvoters.length - downvoters.length;
}

/**
 * Play order: Approved tracks are prioritized ahead of pending tracks when advancing,
 * or sorted by votes within each status group; wait — let's make queue order super intuitive:
 * Higher votes first, with approved tracks before pending tracks on tie? Wait:
 * If a user votes on a track, seeing it climb the queue is the core voting mechanic.
 * So we sort strictly by net votes descending, then earliest createdAt ascending!
 * When the DJ advances, they can play top-voted or pick any track.
 */
export function sortQueue(queue: readonly QueueTrack[]): QueueTrack[] {
  return [...queue].sort((a, b) => {
    if (b.votes !== a.votes) {
      return b.votes - a.votes;
    }
    return a.createdAt - b.createdAt;
  });
}

export function getUserVote(track: Pick<QueueTrack, 'upvoters' | 'downvoters'>, clientId: string): UserVoteState {
  if (track.upvoters.includes(clientId)) return 'up';
  if (track.downvoters.includes(clientId)) return 'down';
  return 'none';
}

export function applyVote(
  queue: readonly QueueTrack[],
  trackId: string,
  clientId: string,
  direction: VoteDirection,
  autoApproveVotes: number = 5
): { queue: QueueTrack[]; changed: boolean; userVote: UserVoteState } {
  let changed = false;
  let userVote: UserVoteState = 'none';

  const updated = queue.map((track) => {
    if (track.id !== trackId) return track;

    const alreadyUp = track.upvoters.includes(clientId);
    const alreadyDown = track.downvoters.includes(clientId);

    let nextUp = track.upvoters.filter((id) => id !== clientId);
    let nextDown = track.downvoters.filter((id) => id !== clientId);

    if (direction === 'up') {
      if (alreadyUp) {
        userVote = 'none';
      } else {
        nextUp = [...nextUp, clientId];
        userVote = 'up';
      }
      changed = true;
    } else {
      if (alreadyDown) {
        userVote = 'none';
      } else {
        nextDown = [...nextDown, clientId];
        userVote = 'down';
      }
      changed = true;
    }

    const nextVotes = computeNetVotes(nextUp, nextDown);
    const nextStatus: 'pending' | 'approved' =
      track.status === 'approved' || nextVotes >= autoApproveVotes ? 'approved' : 'pending';

    return {
      ...track,
      upvoters: nextUp,
      downvoters: nextDown,
      votes: nextVotes,
      status: nextStatus,
    };
  });

  return {
    queue: changed ? sortQueue(updated) : [...queue],
    changed,
    userVote,
  };
}

export function setQueueTrackStatus(
  queue: readonly QueueTrack[],
  trackId: string,
  status: 'pending' | 'approved'
): QueueTrack[] {
  return queue.map((t) => (t.id === trackId ? { ...t, status } : t));
}

export function validateSongRequest(input: SongRequestInput): ValidationResult {
  const errors: RequestValidationErrors = {};

  const titleRaw = (input.title ?? '').trim();
  const artist = (input.artist ?? '').trim();
  const rawUrl = (input.youtubeUrl ?? '').trim();
  const requestedBy = (input.requestedBy ?? '').trim();
  const dedication = (input.dedication ?? '').trim();

  if (!requestedBy) {
    errors.requestedBy = 'Enter your name.';
  } else if (requestedBy.length < 2) {
    errors.requestedBy = 'Name must be at least 2 characters.';
  } else if (requestedBy.length > 40) {
    errors.requestedBy = 'Your name must be 40 characters or fewer.';
  }

  if (titleRaw.length > 80) {
    errors.title = 'Song name must be 80 characters or fewer.';
  }

  if (artist.length > 60) {
    errors.artist = 'Artist name must be 60 characters or fewer.';
  }

  const normalizedUrl = parseAndNormalizeYouTubeUrl(rawUrl);
  if (!rawUrl) {
    errors.youtubeUrl = 'Paste a YouTube or YouTube Music link.';
  } else if (!normalizedUrl) {
    errors.youtubeUrl = 'Enter a valid YouTube Music or YouTube URL (e.g. music.youtube.com/watch?v=...).';
  }

  if (dedication.length > 140) {
    errors.dedication = 'Note must be 140 characters or fewer.';
  }

  if (Object.keys(errors).length > 0 || !normalizedUrl) {
    return { ok: false, errors };
  }

  const rawDuration =
    typeof input.durationSec === 'number' && Number.isFinite(input.durationSec)
      ? Math.round(input.durationSec)
      : 225;
  const durationSec = Math.min(3600, Math.max(15, rawDuration));

  return {
    ok: true,
    value: {
      title: titleRaw || `Request from ${requestedBy}`,
      artist: artist || 'YouTube Music Request',
      youtubeUrl: normalizedUrl,
      requestedBy,
      dedication,
      durationSec,
    },
  };
}

export function createQueueTrack(
  validated: ValidatedSongRequest,
  clientId: string,
  now: number,
  id: string
): QueueTrack {
  return {
    id,
    title: validated.title,
    artist: validated.artist,
    youtubeUrl: validated.youtubeUrl,
    durationSec: validated.durationSec,
    requestedBy: validated.requestedBy,
    requesterId: clientId,
    dedication: validated.dedication,
    createdAt: now,
    upvoters: [clientId],
    downvoters: [],
    votes: 1,
    status: 'pending',
  };
}

export const RECENTLY_PLAYED_LIMIT = 5;

export function advanceStationQueue(station: Station, now: number, specificTrackId?: string): Station {
  const sorted = sortQueue(station.queue);
  const nextHistory: HistoryTrack[] = station.nowPlaying
    ? [
        {
          id: station.nowPlaying.id,
          title: station.nowPlaying.title,
          artist: station.nowPlaying.artist,
          youtubeUrl: station.nowPlaying.youtubeUrl,
          durationSec: station.nowPlaying.durationSec,
          requestedBy: station.nowPlaying.requestedBy,
          playedAt: station.nowPlaying.startedAt,
        },
        ...station.history,
      ].slice(0, RECENTLY_PLAYED_LIMIT)
    : [...station.history].slice(0, RECENTLY_PLAYED_LIMIT);

  if (sorted.length === 0) {
    return {
      ...station,
      nowPlaying: null,
      queue: [],
      history: nextHistory,
    };
  }

  let nextTrack: QueueTrack | undefined;
  let remaining: QueueTrack[];

  if (specificTrackId) {
    nextTrack = sorted.find((t) => t.id === specificTrackId);
    if (!nextTrack) {
      return station;
    }
    remaining = sorted.filter((t) => t.id !== specificTrackId);
  } else {
    nextTrack = sorted[0];
    remaining = sorted.slice(1);
  }

  return {
    ...station,
    nowPlaying: {
      id: nextTrack.id,
      title: nextTrack.title,
      artist: nextTrack.artist,
      youtubeUrl: nextTrack.youtubeUrl,
      durationSec: nextTrack.durationSec,
      startedAt: now,
      requestedBy: nextTrack.requestedBy,
      requesterId: nextTrack.requesterId,
      dedication: nextTrack.dedication,
      status: 'playing',
    },
    queue: remaining,
    history: nextHistory,
  };
}

export function removeQueueTrack(queue: readonly QueueTrack[], trackId: string): QueueTrack[] {
  return queue.filter((t) => t.id !== trackId);
}

export function removeTrackToRecentlyPlayed(
  station: Station,
  trackId: string,
  now: number
): Station {
  const target = station.queue.find((t) => t.id === trackId);
  if (!target) {
    return station;
  }

  const historyEntry: HistoryTrack = {
    id: target.id,
    title: target.title,
    artist: target.artist,
    youtubeUrl: target.youtubeUrl,
    durationSec: target.durationSec,
    requestedBy: target.requestedBy,
    playedAt: now,
  };

  return {
    ...station,
    queue: station.queue.filter((t) => t.id !== trackId),
    history: [historyEntry, ...station.history].slice(0, RECENTLY_PLAYED_LIMIT),
  };
}

export function stopNowPlaying(station: Station): Station {
  if (!station.nowPlaying) {
    return station;
  }

  const historyEntry: HistoryTrack = {
    id: station.nowPlaying.id,
    title: station.nowPlaying.title,
    artist: station.nowPlaying.artist,
    youtubeUrl: station.nowPlaying.youtubeUrl,
    durationSec: station.nowPlaying.durationSec,
    requestedBy: station.nowPlaying.requestedBy,
    playedAt: station.nowPlaying.startedAt,
  };

  return {
    ...station,
    nowPlaying: null,
    history: [historyEntry, ...station.history].slice(0, RECENTLY_PLAYED_LIMIT),
  };
}

export function clearStationQueue(station: Station): Station {
  if (station.queue.length === 0) {
    return station;
  }
  return {
    ...station,
    queue: [],
  };
}

export function formatTimeAgo(playedAtMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - playedAtMs) / 1000));
  if (diffSec < 45) return 'Just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  return `${hours}h ago`;
}

export function filterQueue(
  queue: readonly QueueTrack[],
  query: string,
  filterMode: QueueFilterMode,
  clientId: string
): QueueTrack[] {
  const normalized = query.trim().toLowerCase();
  const sorted = sortQueue(queue);

  return sorted.filter((track) => {
    if (filterMode === 'approved' && track.status !== 'approved') {
      return false;
    }
    if (filterMode === 'pending' && track.status !== 'pending') {
      return false;
    }
    if (filterMode === 'mine' && track.requesterId !== clientId && !track.upvoters.includes(clientId)) {
      return false;
    }
    if (!normalized) return true;
    return (
      track.title.toLowerCase().includes(normalized) ||
      track.artist.toLowerCase().includes(normalized) ||
      track.requestedBy.toLowerCase().includes(normalized)
    );
  });
}

export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function formatWaitTime(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  if (safe < 60) {
    return `${safe}s`;
  }
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) {
    return `${hours}h ${mins}m`;
  }
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

export function getRemainingSeconds(nowPlaying: NowPlayingTrack | null, nowMs: number): number {
  if (!nowPlaying) return 0;
  const elapsedSec = Math.max(0, (nowMs - nowPlaying.startedAt) / 1000);
  return Math.max(0, Math.ceil(nowPlaying.durationSec - elapsedSec));
}

export function computeTrackQueueTimings(
  station: Pick<Station, 'nowPlaying' | 'queue'>,
  nowMs: number
): Record<string, TrackQueueTiming> {
  const sorted = sortQueue(station.queue);
  const currentRemaining = getRemainingSeconds(station.nowPlaying, nowMs);

  const timings: Record<string, TrackQueueTiming> = {};
  const aheadSoFar: AheadTrackItem[] = [];
  let accumulatedSec = 0;

  if (station.nowPlaying && currentRemaining > 0) {
    aheadSoFar.push({
      id: station.nowPlaying.id,
      title: station.nowPlaying.title,
      artist: station.nowPlaying.artist,
      waitContributionSec: currentRemaining,
      isNowPlaying: true,
      status: 'playing',
    });
    accumulatedSec += currentRemaining;
  }

  sorted.forEach((track, index) => {
    timings[track.id] = {
      trackId: track.id,
      position: index + 1,
      waitSeconds: accumulatedSec,
      tracksAhead: [...aheadSoFar],
    };

    aheadSoFar.push({
      id: track.id,
      title: track.title,
      artist: track.artist,
      waitContributionSec: track.durationSec,
      isNowPlaying: false,
      status: track.status,
    });
    accumulatedSec += track.durationSec;
  });

  return timings;
}

export function computeTotalQueueWaitSeconds(
  station: Pick<Station, 'nowPlaying' | 'queue'>,
  nowMs: number
): { totalSeconds: number; tracksAheadCount: number; aheadList: AheadTrackItem[] } {
  const sorted = sortQueue(station.queue);
  const currentRemaining = getRemainingSeconds(station.nowPlaying, nowMs);
  const aheadList: AheadTrackItem[] = [];
  let totalSeconds = 0;

  if (station.nowPlaying && currentRemaining > 0) {
    aheadList.push({
      id: station.nowPlaying.id,
      title: station.nowPlaying.title,
      artist: station.nowPlaying.artist,
      waitContributionSec: currentRemaining,
      isNowPlaying: true,
      status: 'playing',
    });
    totalSeconds += currentRemaining;
  }

  for (const track of sorted) {
    aheadList.push({
      id: track.id,
      title: track.title,
      artist: track.artist,
      waitContributionSec: track.durationSec,
      isNowPlaying: false,
      status: track.status,
    });
    totalSeconds += track.durationSec;
  }

  return {
    totalSeconds,
    tracksAheadCount: aheadList.length,
    aheadList,
  };
}

export function toStationSummary(station: Station): StationSummary {
  return {
    id: station.id,
    name: station.name,
    frequency: station.frequency,
    city: station.city,
    showName: station.showName,
    djName: station.djName,
    genre: station.genre,
    accentHex: station.accentHex,
    logoUrl: station.logoUrl,
    requestsOpen: station.requestsOpen,
    votingEnabled: station.votingEnabled,
    listenerCount: station.listenerCount,
    queueLength: station.queue.length,
    nowPlayingTitle: station.nowPlaying?.title ?? null,
    nowPlayingArtist: station.nowPlaying?.artist ?? null,
  };
}
