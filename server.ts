import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { WebSocketServer, WebSocket } from 'ws';
import {
  advanceStationQueue,
  applyVote,
  clearStationQueue,
  createQueueTrack,
  removeTrackToRecentlyPlayed,
  sanitizeStationForRole,
  setQueueTrackStatus,
  sortQueue,
  Station,
  stopNowPlaying,
  toStationSummary,
  validateSongRequest,
  VoteDirection,
} from './src/shared/queueLogic.ts';
import { createInitialStations } from './src/shared/seedStations.ts';
import {
  getIcecastStatusUrl,
  getLiveStreamOrigin,
  getStreamMountPath,
  normalizeLiveStreamUrl,
} from './src/shared/liveStream.ts';
import { fetchYouTubeTrackMetadata } from './src/server/youtubeMetadata.ts';
import { findTrackById, getCover, resolveAudioPath, scanPlaylist } from './src/server/localPlaylist.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';
const STATE_FILE = process.env.STATE_FILE
  ? path.resolve(process.env.STATE_FILE)
  : path.resolve(process.cwd(), '.data', 'jazzfm-state.json');
const ADMIN_CREDENTIALS_FILE = process.env.ADMIN_CREDENTIALS_FILE
  ? path.resolve(process.env.ADMIN_CREDENTIALS_FILE)
  : path.join(path.dirname(STATE_FILE), 'admin-credentials.json');

// --- Live FM streaming (external audio source, e.g. Icecast MP3) ---
const LIVE_STREAM_URL = normalizeLiveStreamUrl(
  process.env.LIVE_STREAM_URL || process.env.VITE_LIVE_STREAM_URL
);
const LIVE_STREAM_ORIGIN = getLiveStreamOrigin(LIVE_STREAM_URL);
const STREAM_STATUS_CACHE_TTL_MS = 5000;
const STREAM_PROBE_TIMEOUT_MS = 5000;

let cachedStreamStatus: { live: boolean; checkedAt: number } | null = null;
let streamStatusInFlight: Promise<boolean> | null = null;

/**
 * fetch + consume body under a single timeout. The timer stays armed until
 * `consume` finishes, so a hung body (e.g. a live stream) can't stall us.
 */
async function fetchWithTimeout<T>(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  consume: (res: Response) => Promise<T>
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    return await consume(res);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

interface IcecastSource {
  listenurl?: string;
  server_type?: string;
  content_type?: string;
}

/** Probe Icecast `/status-json.xsl` to see if our mount has a live source. */
async function probeIcecastStatus(streamUrl: string): Promise<boolean> {
  const statusUrl = getIcecastStatusUrl(streamUrl);
  if (!statusUrl) return false;
  try {
    const list = await fetchWithTimeout(
      statusUrl,
      { headers: { accept: 'application/json' }, cache: 'no-store' },
      STREAM_PROBE_TIMEOUT_MS,
      async (res): Promise<IcecastSource[]> => {
        if (!res.ok) {
          await res.body?.cancel().catch(() => {});
          return [];
        }
        const data = (await res.json()) as {
          icestats?: { source?: IcecastSource | IcecastSource[] | null };
        };
        const sources = data?.icestats?.source;
        return Array.isArray(sources) ? sources : sources ? [sources] : [];
      }
    );
    if (list.length === 0) return false;

    const mount = getStreamMountPath(streamUrl);
    const mountMatch = list.some((s) => {
      const listenUrl = s.listenurl ?? '';
      try {
        return new URL(listenUrl).pathname === mount;
      } catch {
        return mount.length > 0 && listenUrl.endsWith(mount);
      }
    });
    if (mountMatch) return true;

    // Fall back to any active audio source if mount info isn't reported.
    return list.some((s) =>
      (s.server_type ?? s.content_type ?? '').toLowerCase().startsWith('audio')
    );
  } catch {
    return false;
  }
}

/** Fallback probe: request a small byte range and confirm audio data flows. */
async function probeStreamData(streamUrl: string): Promise<boolean> {
  try {
    return await fetchWithTimeout(
      streamUrl,
      { headers: { range: 'bytes=0-2047', accept: 'audio/*' }, cache: 'no-store' },
      STREAM_PROBE_TIMEOUT_MS,
      async (res): Promise<boolean> => {
        if (!(res.status === 200 || res.status === 206)) {
          await res.body?.cancel().catch(() => {});
          return false;
        }
        const reader = res.body?.getReader();
        if (!reader) return false;
        try {
          // Race the first chunk against the probe timeout — never block on a silent stream.
          const read = await Promise.race([
            reader.read(),
            new Promise<null>((resolve) => {
              const t = setTimeout(() => resolve(null), STREAM_PROBE_TIMEOUT_MS);
              // Avoid keeping the event loop alive on this race timer.
              (t as unknown as { unref?: () => void }).unref?.();
            }),
          ]);
          if (!read) return false;
          return !read.done && (read.value?.byteLength ?? 0) > 0;
        } finally {
          await reader.cancel().catch(() => {});
        }
      }
    );
  } catch {
    return false;
  }
}

/** Whether the external live stream currently has an on-air source. */
async function checkLiveStream(): Promise<boolean> {
  const now = Date.now();
  if (cachedStreamStatus && now - cachedStreamStatus.checkedAt < STREAM_STATUS_CACHE_TTL_MS) {
    return cachedStreamStatus.live;
  }
  if (streamStatusInFlight) return streamStatusInFlight;

  streamStatusInFlight = (async () => {
    let live = await probeIcecastStatus(LIVE_STREAM_URL);
    if (!live) {
      live = await probeStreamData(LIVE_STREAM_URL);
    }
    cachedStreamStatus = { live, checkedAt: Date.now() };
    return live;
  })().finally(() => {
    streamStatusInFlight = null;
  });

  return streamStatusInFlight;
}

// Authoritative server-side station store
const stationsMap = new Map<string, Station>();
for (const station of createInitialStations(Date.now())) {
  stationsMap.set(station.id, station);
}

function loadPersistedState(): void {
  try {
    if (!fs.existsSync(STATE_FILE)) return;
    const raw = fs.readFileSync(STATE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Station[];
    if (Array.isArray(parsed)) {
      for (const saved of parsed) {
        if (saved && saved.id && stationsMap.has(saved.id)) {
          const base = stationsMap.get(saved.id)!;
          stationsMap.set(saved.id, {
            ...base,
            requestsOpen: typeof saved.requestsOpen === 'boolean' ? saved.requestsOpen : base.requestsOpen,
            votingEnabled: typeof saved.votingEnabled === 'boolean' ? saved.votingEnabled : base.votingEnabled,
            nowPlaying: saved.nowPlaying ?? null,
            queue: Array.isArray(saved.queue) ? sortQueue(saved.queue) : [],
            history: Array.isArray(saved.history) ? saved.history.slice(0, 5) : [],
            listenerCount: 0,
          });
        }
      }
    }
  } catch {
    // Ignore corrupt or unreadable state file and use clean defaults
  }
}

function savePersistedState(): void {
  try {
    const dir = path.dirname(STATE_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    const snapshot = Array.from(stationsMap.values()).map((s) => ({
      ...s,
      listenerCount: 0,
    }));
    const payload = JSON.stringify(snapshot, null, 2);
    // Atomic write: temp file + rename so a crash can't leave a torn state file.
    const tmp = `${STATE_FILE}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, payload, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, STATE_FILE);
  } catch {
    // Non-fatal persistence error
  }
}

loadPersistedState();

// --- Admin Authentication & Session Store ---
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const adminSessions = new Map<string, { expiresAt: number }>();

interface StoredAdminCredentials {
  salt: string;
  hashHex: string;
}

let claimedAdminHash: StoredAdminCredentials | null = null;

// Persist the first-time admin passcode hash so a server restart cannot reopen
// the unauthenticated setup endpoint (which would allow anyone to claim admin).
function loadAdminCredentials(): void {
  try {
    if (!fs.existsSync(ADMIN_CREDENTIALS_FILE)) return;
    const raw = fs.readFileSync(ADMIN_CREDENTIALS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoredAdminCredentials>;
    if (
      typeof parsed.salt === 'string' &&
      /^[0-9a-f]{32}$/i.test(parsed.salt) &&
      typeof parsed.hashHex === 'string' &&
      /^[0-9a-f]{128}$/i.test(parsed.hashHex)
    ) {
      claimedAdminHash = { salt: parsed.salt, hashHex: parsed.hashHex };
    }
  } catch {
    // Ignore unreadable or corrupt credential files; the env passcode still works.
  }
}

function saveAdminCredentials(): boolean {
  if (!claimedAdminHash) return false;
  try {
    const dir = path.dirname(ADMIN_CREDENTIALS_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    // Atomic write.
    const tmp = `${ADMIN_CREDENTIALS_FILE}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(claimedAdminHash, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
    fs.renameSync(tmp, ADMIN_CREDENTIALS_FILE);
    return true;
  } catch {
    return false;
  }
}

loadAdminCredentials();

interface WindowRateLimiter {
  isLimited(key: string): boolean;
  clear(key: string): void;
}

function createWindowRateLimiter(windowMs: number, maxAttempts: number): WindowRateLimiter {
  const attempts = new Map<string, number[]>();

  return {
    isLimited(key: string): boolean {
      const now = Date.now();
      const recent = (attempts.get(key) ?? []).filter((ts) => now - ts < windowMs);
      if (recent.length >= maxAttempts) {
        attempts.set(key, recent);
        return true;
      }
      recent.push(now);
      attempts.set(key, recent);

      // Keep the limiter map bounded when many distinct clients hit the server.
      if (attempts.size > 10_000) {
        for (const [existingKey, timestamps] of attempts) {
          if (timestamps.every((ts) => now - ts >= windowMs)) {
            attempts.delete(existingKey);
          }
        }
      }
      return false;
    },
    clear(key: string): void {
      attempts.delete(key);
    },
  };
}

// Sliding-window limits for authentication, requests, voting, and metadata lookups.
const authRateLimiter = createWindowRateLimiter(5 * 60 * 1000, 12);
const requestRateLimiter = createWindowRateLimiter(60 * 1000, 15);
const voteRateLimiter = createWindowRateLimiter(60 * 1000, 60);
const metadataRateLimiter = createWindowRateLimiter(60 * 1000, 30);

function getConfiguredEnvPasscode(): string {
  return (process.env.ADMIN_PASSCODE ?? '').trim();
}

function isSetupRequired(): boolean {
  return !getConfiguredEnvPasscode() && !claimedAdminHash;
}

function timingSafeSha256Equal(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

function verifyAdminPasscode(candidate: string): boolean {
  const trimmed = candidate.trim();
  if (!trimmed) return false;

  const envPasscode = getConfiguredEnvPasscode();
  if (envPasscode) {
    return timingSafeSha256Equal(trimmed, envPasscode);
  }

  if (claimedAdminHash) {
    const derived = crypto.scryptSync(trimmed, claimedAdminHash.salt, 64);
    const stored = Buffer.from(claimedAdminHash.hashHex, 'hex');
    if (derived.length !== stored.length) return false;
    return crypto.timingSafeEqual(derived, stored);
  }

  return false;
}

function createAdminToken(): string {
  const now = Date.now();
  for (const [existingToken, record] of adminSessions) {
    if (record.expiresAt <= now) {
      adminSessions.delete(existingToken);
    }
  }
  const token = crypto.randomBytes(32).toString('hex');
  adminSessions.set(token, { expiresAt: now + SESSION_TTL_MS });
  return token;
}

function isValidAdminToken(token: string | null | undefined): boolean {
  if (!token) return false;
  const record = adminSessions.get(token);
  if (!record) return false;
  if (record.expiresAt <= Date.now()) {
    adminSessions.delete(token);
    return false;
  }
  return true;
}

function extractBearerToken(req: express.Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token || null;
}

function requireAdmin(req: express.Request, res: express.Response): boolean {
  const token = extractBearerToken(req);
  if (!isValidAdminToken(token)) {
    res.status(401).json({ error: 'Admin sign-in required.' });
    return false;
  }
  return true;
}

// --- WebSocket Room Management ---
interface ClientSession {
  clientId: string;
  stationId: string;
  isAdmin: boolean;
  adminToken: string | null;
  messageWindowStart: number;
  messageCount: number;
  requestWindowStart: number;
  requestCount: number;
  voteWindowStart: number;
  voteCount: number;
}

const clients = new Map<WebSocket, ClientSession>();

// Revalidate the stored token on every privileged action so expired or
// revoked admin sessions cannot keep controlling the queue over an open socket.
function refreshSessionAdmin(session: ClientSession): boolean {
  if (!session.adminToken || !isValidAdminToken(session.adminToken)) {
    session.adminToken = null;
    session.isAdmin = false;
    return false;
  }
  session.isAdmin = true;
  return true;
}

function recalculateListenerCounts(): void {
  const counts = new Map<string, number>();
  for (const session of clients.values()) {
    counts.set(session.stationId, (counts.get(session.stationId) ?? 0) + 1);
  }
  for (const [id, station] of stationsMap.entries()) {
    station.listenerCount = counts.get(id) ?? 0;
  }
}

function getStationSummaries() {
  recalculateListenerCounts();
  return Array.from(stationsMap.values()).map(toStationSummary);
}

function sendJson(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastStationState(stationId: string): void {
  recalculateListenerCounts();
  const station = stationsMap.get(stationId);
  if (!station) return;

  const summaries = getStationSummaries();

  for (const [ws, session] of clients.entries()) {
    if (session.stationId === stationId) {
      sendJson(ws, {
        type: 'station:state',
        station: sanitizeStationForRole(station, refreshSessionAdmin(session)),
      });
    }
    sendJson(ws, { type: 'stations:summary', stations: summaries });
  }
}

function broadcastSummaries(): void {
  const summaries = getStationSummaries();
  for (const ws of clients.keys()) {
    sendJson(ws, { type: 'stations:summary', stations: summaries });
  }
}

/** Send a message only to currently-authenticated admin sessions. */
function notifyAdmins(payload: unknown): void {
  for (const [ws, session] of clients.entries()) {
    if (refreshSessionAdmin(session)) {
      sendJson(ws, payload);
    }
  }
}

async function handleTrackRequest(
  stationId: string,
  clientId: string,
  body: Record<string, unknown>,
  isAdmin: boolean = false
): Promise<
  | { ok: true; track: ReturnType<typeof createQueueTrack>; station: Station }
  | { ok: false; status: number; error: string; errors?: Record<string, string> }
> {
  const station = stationsMap.get(stationId);
  if (!station) {
    return { ok: false, status: 404, error: 'Station not found.' };
  }

  // Admins can keep adding tracks while listener requests are paused.
  if (!station.requestsOpen && !isAdmin) {
    return {
      ok: false,
      status: 403,
      error: `${station.name} has paused new listener requests for this segment.`,
    };
  }

  const rawTitle = typeof body.title === 'string' ? body.title.trim() : '';
  const rawArtist = typeof body.artist === 'string' ? body.artist.trim() : '';

  const validation = validateSongRequest({
    title: rawTitle,
    artist: rawArtist,
    youtubeUrl: typeof body.youtubeUrl === 'string' ? body.youtubeUrl : '',
    requestedBy: typeof body.requestedBy === 'string' ? body.requestedBy : '',
    dedication: typeof body.dedication === 'string' ? body.dedication : '',
    durationSec: typeof body.durationSec === 'number' ? body.durationSec : undefined,
  });

  if (!validation.ok) {
    return {
      ok: false,
      status: 400,
      error: 'Please fix the highlighted request fields.',
      errors: validation.errors as Record<string, string>,
    };
  }

  // Prevent duplicate identical YouTube URL already waiting in this station's queue
  const duplicate = station.queue.find(
    (t) => (t.youtubeUrl ?? '').toLowerCase() === validation.value.youtubeUrl.toLowerCase()
  );
  if (duplicate) {
    return {
      ok: false,
      status: 409,
      error: `"${duplicate.title}" is already in the queue.`,
    };
  }

  // Realtime + fast: enqueue and broadcast IMMEDIATELY. We don't block the
  // response on slow YouTube metadata lookups; enrichment happens in the
  // background and re-broadcasts when it arrives.
  const track = createQueueTrack(
    {
      ...validation.value,
      title: rawTitle || validation.value.title,
      artist: rawArtist || validation.value.artist,
      durationSec: validation.value.durationSec,
    },
    clientId,
    Date.now(),
    `req-${crypto.randomUUID().slice(0, 8)}`
  );

  station.queue = sortQueue([...station.queue, track]);
  savePersistedState();
  broadcastStationState(stationId);

  // Admins-only popup notification for every queue request (not for admin-added tracks).
  if (!isAdmin) {
    notifyAdmins({
      type: 'queue:request',
      stationId,
      track: track,
      requestedBy: track.requestedBy,
      at: track.createdAt,
    });
  }

  // Background realtime enrichment: fill in duration + title/artist from the
  // YouTube link, then re-broadcast. Never blocks the initial response.
  void enrichTrackMetadata(
    stationId,
    track.id,
    validation.value.youtubeUrl,
    rawTitle,
    rawArtist
  );

  return { ok: true, track, station };
}

/**
 * Best-effort async metadata enrichment for an already-queued track. Updates
 * duration + fills blank title/artist, persists, and re-broadcasts. Safe if
 * the track has since been removed or the lookup fails.
 */
async function enrichTrackMetadata(
  stationId: string,
  trackId: string,
  youtubeUrl: string,
  rawTitle: string,
  rawArtist: string
): Promise<void> {
  try {
    const detected = await fetchYouTubeTrackMetadata(youtubeUrl);
    if (!detected) return;

    const station = stationsMap.get(stationId);
    if (!station) return;
    const current = station.queue.find((t) => t.id === trackId);
    if (!current) return; // removed/advanced meanwhile

    const nextTitle = rawTitle || detected.title || current.title;
    const nextArtist = rawArtist || detected.artist || current.artist;
    const nextDuration =
      typeof detected.durationSec === 'number' && detected.durationSec > 0
        ? detected.durationSec
        : current.durationSec;

    if (
      nextTitle === current.title &&
      nextArtist === current.artist &&
      nextDuration === current.durationSec
    ) {
      return;
    }

    const updated = {
      ...current,
      title: nextTitle,
      artist: nextArtist,
      durationSec: nextDuration,
    };
    station.queue = sortQueue(station.queue.map((t) => (t.id === trackId ? updated : t)));
    savePersistedState();
    broadcastStationState(stationId);
  } catch {
    /* best-effort enrichment; ignore */
  }
}

function handleVote(
  stationId: string,
  trackId: string,
  clientId: string,
  direction: VoteDirection
): { ok: true; station: Station } | { ok: false; status: number; error: string } {
  const station = stationsMap.get(stationId);
  if (!station) {
    return { ok: false, status: 404, error: 'Station not found.' };
  }

  if (!station.votingEnabled) {
    return {
      ok: false,
      status: 403,
      error: 'Listener voting is currently disabled by Jazz FM admins.',
    };
  }

  const result = applyVote(station.queue, trackId, clientId, direction, station.autoApproveVotes);
  if (!result.changed) {
    return { ok: false, status: 404, error: 'Track not found in queue.' };
  }

  station.queue = result.queue;
  savePersistedState();
  broadcastStationState(stationId);
  return { ok: true, station };
}

async function startServer() {
  const app = express();
  // Behind a platform proxy (Render/Vercel/etc.) use the real client IP for rate limiting.
  app.set('trust proxy', 1);
  app.use(express.json());

  // Security headers + CSP. CSP is production-only (Vite dev injects inline HMR).
  // The live FM stream origin is allowed for media playback (+ connect for probes).
  const streamOriginCsp = LIVE_STREAM_ORIGIN ? ` ${LIVE_STREAM_ORIGIN}` : '';
  const contentSecurityPolicy = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: https:",
    `media-src 'self' blob:${streamOriginCsp}`,
    `connect-src 'self' ws: wss:${streamOriginCsp}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Permissions-Policy',
      'geolocation=(), microphone=(), camera=(), usb=(), payment=(), fullscreen=(self), clipboard-write=(self)'
    );
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    if (isProduction) {
      res.setHeader('Content-Security-Policy', contentSecurityPolicy);
    }
    next();
  });

  // API responses are never cached.
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // --- Admin Auth Endpoints ---
  app.get('/api/admin/status', (req, res) => {
    const token = extractBearerToken(req);
    const isAdmin = isValidAdminToken(token);
    res.json({
      isAdmin,
      setupRequired: isSetupRequired(),
      envConfigured: Boolean(getConfiguredEnvPasscode()),
    });
  });

  app.post('/api/admin/setup', (req, res) => {
    const ipKey = req.ip || 'unknown';
    if (authRateLimiter.isLimited(ipKey)) {
      res.status(429).json({ error: 'Too many attempts. Wait a few minutes and try again.' });
      return;
    }

    if (!isSetupRequired()) {
      res.status(409).json({ error: 'Admin passcode is already configured. Please sign in.' });
      return;
    }

    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (passcode.length < 6 || passcode.length > 128) {
      res.status(400).json({ error: 'Admin passcode must be between 6 and 128 characters.' });
      return;
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(passcode, salt, 64);
    const previousHash = claimedAdminHash;
    claimedAdminHash = {
      salt,
      hashHex: derived.toString('hex'),
    };
    if (!saveAdminCredentials()) {
      claimedAdminHash = previousHash;
      res.status(500).json({
        error: 'Could not save the admin passcode. Check server storage permissions.',
      });
      return;
    }
    authRateLimiter.clear(ipKey);

    const token = createAdminToken();
    res.status(201).json({
      ok: true,
      token,
      isAdmin: true,
      setupRequired: false,
    });
  });

  app.post('/api/admin/login', (req, res) => {
    const ipKey = req.ip || 'unknown';
    if (authRateLimiter.isLimited(ipKey)) {
      res.status(429).json({ error: 'Too many sign-in attempts. Wait a few minutes and try again.' });
      return;
    }

    if (isSetupRequired()) {
      res.status(400).json({ error: 'No admin passcode has been set yet. Create one first.' });
      return;
    }

    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    if (!verifyAdminPasscode(passcode)) {
      res.status(401).json({ error: 'Incorrect admin passcode.' });
      return;
    }

    authRateLimiter.clear(ipKey);
    const token = createAdminToken();
    res.json({
      ok: true,
      token,
      isAdmin: true,
      setupRequired: false,
    });
  });

  app.post('/api/admin/logout', (req, res) => {
    const token = extractBearerToken(req);
    if (token) {
      adminSessions.delete(token);
    }
    res.json({ ok: true, isAdmin: false });
  });

  // --- Station & Queue API Routes ---
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, stations: stationsMap.size });
  });

  // Live FM stream status: is the external stream on air right now?
  app.get('/api/stream-status', async (_req, res) => {
    try {
      const live = await checkLiveStream();
      res.json({
        live,
        streamUrl: LIVE_STREAM_URL,
        checkedAt: Date.now(),
      });
    } catch {
      res.status(200).json({ live: false, streamUrl: LIVE_STREAM_URL, checkedAt: Date.now() });
    }
  });

  app.get('/api/stream-config', (_req, res) => {
    res.json({ streamUrl: LIVE_STREAM_URL });
  });

  // Same-origin audio proxy for the live stream. Solves upstream CORS and lets
  // the browser Web Audio API read samples for a real, audio-reactive
  // visualizer. Streams through; aborts upstream when the client disconnects.
  app.get('/api/stream-proxy', async (req, res) => {
    const controller = new AbortController();
    const abortUpstream = () => controller.abort();
    req.on('close', abortUpstream);
    res.on('close', abortUpstream);

    try {
      const upstream = await fetch(LIVE_STREAM_URL, {
        signal: controller.signal,
        headers: { accept: 'audio/*' },
        cache: 'no-store',
      });

      if (!upstream.ok || !upstream.body) {
        req.off('close', abortUpstream);
        res.off('close', abortUpstream);
        res.status(502).end();
        return;
      }

      res.status(200);
      res.setHeader('Content-Type', upstream.headers.get('content-type') ?? 'audio/mpeg');
      res.setHeader('Cache-Control', 'no-cache, no-store');
      res.setHeader('Access-Control-Allow-Origin', '*'); // same-origin anyway
      res.setHeader('X-Content-Type-Options', 'nosniff');

      const nodeStream = Readable.fromWeb(upstream.body as unknown as Parameters<typeof Readable.fromWeb>[0]);
      nodeStream.on('error', () => { try { res.end(); } catch { /* noop */ } });
      nodeStream.pipe(res);
      res.on('close', () => nodeStream.destroy());
    } catch {
      if (!res.headersSent) res.status(502);
      try { res.end(); } catch { /* noop */ }
    }
  });

  app.get('/api/stations', (_req, res) => {
    res.json({ stations: getStationSummaries() });
  });

  app.get('/api/stations/:id', (req, res) => {
    recalculateListenerCounts();
    const station = stationsMap.get(req.params.id);
    if (!station) {
      res.status(404).json({ error: 'Station not found.' });
      return;
    }
    const isAdmin = isValidAdminToken(extractBearerToken(req));
    res.json({ station: sanitizeStationForRole(station, isAdmin) });
  });

  app.get('/api/youtube-metadata', async (req, res) => {
    const ipKey = req.ip || 'unknown';
    if (metadataRateLimiter.isLimited(ipKey)) {
      res.status(429).json({ error: 'Too many metadata lookups. Please wait a minute.' });
      return;
    }
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const metadata = await fetchYouTubeTrackMetadata(rawUrl);
    if (!metadata) {
      res.status(400).json({ error: 'Enter a valid YouTube or YouTube Music track link.' });
      return;
    }
    res.json({ ok: true, metadata });
  });

  app.post('/api/stations/:id/requests', async (req, res) => {
    const isAdmin = isValidAdminToken(extractBearerToken(req));
    const ipKey = req.ip || 'unknown';
    if (!isAdmin && requestRateLimiter.isLimited(ipKey)) {
      res.status(429).json({ error: 'Too many requests. Please wait a minute and try again.' });
      return;
    }
    const clientId =
      (typeof req.body?.clientId === 'string' && req.body.clientId.trim()) ||
      `http-${crypto.randomUUID().slice(0, 8)}`;
    const result = await handleTrackRequest(req.params.id, clientId, req.body ?? {}, isAdmin);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, errors: result.errors });
      return;
    }
    const safeTrack = isAdmin
      ? result.track
      : (() => {
          const { youtubeUrl: _omit, ...rest } = result.track;
          return rest;
        })();
    res.status(201).json({
      ok: true,
      track: safeTrack,
      station: sanitizeStationForRole(result.station, isAdmin),
    });
  });

  app.post('/api/stations/:id/vote', (req, res) => {
    const isAdmin = isValidAdminToken(extractBearerToken(req));
    const ipKey = req.ip || 'unknown';
    if (!isAdmin && voteRateLimiter.isLimited(ipKey)) {
      res.status(429).json({ error: 'Too many votes. Please wait a minute and try again.' });
      return;
    }
    const trackId = typeof req.body?.trackId === 'string' ? req.body.trackId : '';
    const clientId = typeof req.body?.clientId === 'string' ? req.body.clientId : '';
    const direction = req.body?.direction === 'down' ? 'down' : 'up';
    if (!trackId || !clientId) {
      res.status(400).json({ error: 'trackId and clientId are required.' });
      return;
    }
    const result = handleVote(req.params.id, trackId, clientId, direction);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true, station: sanitizeStationForRole(result.station, isAdmin) });
  });

  // --- Protected Admin Queue Management Endpoints ---
  app.post('/api/stations/:id/dj/approve', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const station = stationsMap.get(req.params.id);
    if (!station) {
      res.status(404).json({ error: 'Station not found.' });
      return;
    }
    const trackId = typeof req.body?.trackId === 'string' ? req.body.trackId : '';
    const status = req.body?.status === 'pending' ? 'pending' : 'approved';
    station.queue = setQueueTrackStatus(station.queue, trackId, status);
    savePersistedState();
    broadcastStationState(station.id);
    res.json({ ok: true, station });
  });

  app.post('/api/stations/:id/dj/advance', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const station = stationsMap.get(req.params.id);
    if (!station) {
      res.status(404).json({ error: 'Station not found.' });
      return;
    }
    const trackId = typeof req.body?.trackId === 'string' ? req.body.trackId : undefined;
    const updated = advanceStationQueue(station, Date.now(), trackId);
    stationsMap.set(station.id, updated);
    savePersistedState();
    broadcastStationState(station.id);
    res.json({ ok: true, station: updated });
  });

  app.post('/api/stations/:id/dj/remove', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const station = stationsMap.get(req.params.id);
    if (!station) {
      res.status(404).json({ error: 'Station not found.' });
      return;
    }
    const trackId = typeof req.body?.trackId === 'string' ? req.body.trackId : '';
    const updated = removeTrackToRecentlyPlayed(station, trackId, Date.now());
    stationsMap.set(station.id, updated);
    savePersistedState();
    broadcastStationState(station.id);
    res.json({ ok: true, station: updated });
  });

  app.post('/api/stations/:id/dj/stop-playing', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const station = stationsMap.get(req.params.id);
    if (!station) {
      res.status(404).json({ error: 'Station not found.' });
      return;
    }
    const updated = stopNowPlaying(station);
    stationsMap.set(station.id, updated);
    savePersistedState();
    broadcastStationState(station.id);
    res.json({ ok: true, station: updated });
  });

  app.post('/api/stations/:id/dj/clear-queue', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const station = stationsMap.get(req.params.id);
    if (!station) {
      res.status(404).json({ error: 'Station not found.' });
      return;
    }
    const updated = clearStationQueue(station);
    stationsMap.set(station.id, updated);
    savePersistedState();
    broadcastStationState(station.id);
    res.json({ ok: true, station: updated });
  });

  app.post('/api/stations/:id/dj/toggle-requests', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const station = stationsMap.get(req.params.id);
    if (!station) {
      res.status(404).json({ error: 'Station not found.' });
      return;
    }
    station.requestsOpen = !station.requestsOpen;
    savePersistedState();
    broadcastStationState(station.id);
    res.json({ ok: true, station });
  });

  app.post('/api/stations/:id/dj/toggle-voting', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const station = stationsMap.get(req.params.id);
    if (!station) {
      res.status(404).json({ error: 'Station not found.' });
      return;
    }
    station.votingEnabled = !station.votingEnabled;
    savePersistedState();
    broadcastStationState(station.id);
    res.json({ ok: true, station });
  });

  // --- Connected local playlist (offline USB / PLAYLIST_DIR) ---
  app.get('/api/playlist', async (req, res) => {
    const force = req.query.refresh === '1' || req.query.refresh === 'true';
    try {
      const tracks = await scanPlaylist(force);
      const isAdmin = isValidAdminToken(extractBearerToken(req));
      res.json({
        ok: true,
        count: tracks.length,
        playlistConfigured: Boolean((process.env.PLAYLIST_DIR ?? '').trim()),
        tracks: tracks.map((t) => (isAdmin ? t : { ...t, localPath: undefined })),
      });
    } catch {
      res.status(500).json({ error: 'Could not read playlist.' });
    }
  });

  app.get('/api/playlist/:id/cover', (req, res) => {
    const cover = getCover(req.params.id);
    if (!cover) {
      res.status(404).json({ error: 'Cover not found.' });
      return;
    }
    res.setHeader('Content-Type', cover.mime);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(cover.data);
  });

  app.get('/api/playlist/:id/audio', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    try {
      const track = await findTrackById(req.params.id);
      if (!track) {
        res.status(404).json({ error: 'Track not found.' });
        return;
      }
      const filePath = resolveAudioPath(track);
      if (!filePath) {
        res.status(404).json({ error: 'Audio file not available.' });
        return;
      }
      res.sendFile(filePath);
    } catch {
      res.status(500).json({ error: 'Could not stream audio.' });
    }
  });

  app.post('/api/stations/:id/dj/add-playlist', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const station = stationsMap.get(req.params.id);
    if (!station) {
      res.status(404).json({ error: 'Station not found.' });
      return;
    }
    const trackId = typeof req.body?.trackId === 'string' ? req.body.trackId : '';
    const playlistTrack = await findTrackById(trackId);
    if (!playlistTrack) {
      res.status(404).json({ error: 'Playlist track not found.' });
      return;
    }
    const clientId =
      (typeof req.body?.clientId === 'string' && req.body.clientId.trim()) || 'admin';
    const track = {
      id: `pl-${crypto.randomUUID().slice(0, 8)}`,
      title: playlistTrack.title,
      artist: playlistTrack.artist,
      coverUrl: playlistTrack.coverUrl ?? undefined,
      source: 'playlist' as const,
      localPath: playlistTrack.localPath,
      durationSec: playlistTrack.durationSec,
      requestedBy: typeof req.body?.requestedBy === 'string' ? req.body.requestedBy : 'Jazz FM Studio',
      requesterId: clientId,
      dedication: typeof req.body?.dedication === 'string' ? req.body.dedication : '',
      createdAt: Date.now(),
      upvoters: [clientId],
      downvoters: [],
      votes: 1,
      status: 'approved' as const,
    };
    station.queue = sortQueue([...station.queue, track]);
    savePersistedState();
    broadcastStationState(station.id);
    res.json({ ok: true, station });
  });

  // Plain HTTP requests to the socket endpoint are not meaningful.
  app.get('/ws', (_req, res) => {
    res.status(426).set('Upgrade', 'websocket').send('Upgrade Required');
  });

  // Frontend middleware / static serving
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  }

  const server = http.createServer(app);
  // Cap frame size so a client cannot force the server to buffer huge messages.
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
  // HMR is disabled, but Vite's dev client still opens a socket. Accept it and
  // keep it idle so the browser console is not flooded with reconnect errors.
  const viteHmrWss = new WebSocketServer({
    noServer: true,
    handleProtocols: () => 'vite-hmr',
  });

  server.on('upgrade', (req, socket, head) => {
    let pathname = '/';
    try {
      pathname = new URL(req.url || '/', `http://localhost:${PORT}`).pathname;
    } catch {
      socket.destroy();
      return;
    }

    if (pathname === '/ws') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
      return;
    }

    if (!isProduction) {
      viteHmrWss.handleUpgrade(req, socket, head, (ws) => {
        ws.on('message', (data) => {
          try {
            const message = JSON.parse(data.toString()) as { type?: unknown };
            if (message.type === 'ping') {
              ws.send(JSON.stringify({ type: 'pong' }));
            }
          } catch {
            // Ignore malformed HMR frames.
          }
        });
        ws.on('error', () => {
          // Ignore idle HMR socket errors.
        });
      });
      return;
    }

    socket.destroy();
  });

  wss.on('connection', (ws, req) => {
    const reqUrl = new URL(req.url || '/ws', `http://localhost:${PORT}`);
    const clientId = reqUrl.searchParams.get('clientId')?.trim() || `ws-${crypto.randomUUID().slice(0, 8)}`;
    const requestedStationId = reqUrl.searchParams.get('stationId')?.trim() || 'jazz-fm';
    const stationId = stationsMap.has(requestedStationId) ? requestedStationId : 'jazz-fm';

    clients.set(ws, {
      clientId,
      stationId,
      isAdmin: false,
      adminToken: null,
      messageWindowStart: Date.now(),
      messageCount: 0,
      requestWindowStart: Date.now(),
      requestCount: 0,
      voteWindowStart: Date.now(),
      voteCount: 0,
    });
    recalculateListenerCounts();

    const activeStation = stationsMap.get(stationId)!;
    sendJson(ws, { type: 'session:ready', clientId, stationId });
    sendJson(ws, {
      type: 'station:state',
      station: sanitizeStationForRole(activeStation, false),
    });
    broadcastSummaries();

    for (const [peerWs, peerSession] of clients.entries()) {
      if (peerWs !== ws && peerSession.stationId === stationId) {
        sendJson(peerWs, {
          type: 'station:state',
          station: sanitizeStationForRole(activeStation, peerSession.isAdmin),
        });
      }
    }

    ws.on('message', (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        return;
      }

      const session = clients.get(ws);
      if (!session) return;

      const now = Date.now();
      if (now - session.messageWindowStart >= 10_000) {
        session.messageWindowStart = now;
        session.messageCount = 0;
      }
      session.messageCount += 1;
      if (session.messageCount > 100) {
        sendJson(ws, { type: 'action:error', error: 'Too many messages. Please slow down.' });
        return;
      }

      const type = msg.type;
      const targetStationId =
        typeof msg.stationId === 'string' && stationsMap.has(msg.stationId)
          ? msg.stationId
          : session.stationId;

      if (type === 'admin:auth') {
        const token = typeof msg.token === 'string' ? msg.token : '';
        session.adminToken = isValidAdminToken(token) ? token : null;
        session.isAdmin = session.adminToken !== null;
        const station = stationsMap.get(session.stationId);
        if (station) {
          sendJson(ws, {
            type: 'station:state',
            station: sanitizeStationForRole(station, session.isAdmin),
          });
        }
        sendJson(ws, { type: 'admin:authResult', isAdmin: session.isAdmin });
        return;
      }

      if (type === 'admin:logout') {
        session.isAdmin = false;
        session.adminToken = null;
        const station = stationsMap.get(session.stationId);
        if (station) {
          sendJson(ws, {
            type: 'station:state',
            station: sanitizeStationForRole(station, false),
          });
        }
        sendJson(ws, { type: 'admin:authResult', isAdmin: false });
        return;
      }

      if (type === 'station:join') {
        const previousStationId = session.stationId;
        session.stationId = targetStationId;
        recalculateListenerCounts();

        const nextStation = stationsMap.get(targetStationId)!;
        sendJson(ws, {
          type: 'station:state',
          station: sanitizeStationForRole(nextStation, session.isAdmin),
        });
        broadcastStationState(targetStationId);
        if (previousStationId !== targetStationId) {
          broadcastStationState(previousStationId);
        }
        return;
      }

      if (type === 'request:submit') {
        const requesterIsAdmin = refreshSessionAdmin(session);
        if (now - session.requestWindowStart >= 60_000) {
          session.requestWindowStart = now;
          session.requestCount = 0;
        }
        session.requestCount += 1;
        if (!requesterIsAdmin && session.requestCount > 10) {
          sendJson(ws, {
            type: 'request:error',
            error: 'Too many requests. Please wait a minute and try again.',
            errors: {},
          });
          return;
        }
        void handleTrackRequest(targetStationId, session.clientId, msg, requesterIsAdmin).then(
          (result) => {
            if (!result.ok) {
              sendJson(ws, {
                type: 'request:error',
                error: result.error,
                errors: result.errors ?? {},
              });
            } else {
              const safeTrack = requesterIsAdmin
                ? result.track
                : (() => {
                    const { youtubeUrl: _omit, ...rest } = result.track;
                    return rest;
                  })();
              sendJson(ws, { type: 'request:accepted', track: safeTrack });
            }
          }
        );
        return;
      }

      if (type === 'track:vote') {
        const trackId = typeof msg.trackId === 'string' ? msg.trackId : '';
        const direction: VoteDirection = msg.direction === 'down' ? 'down' : 'up';
        if (trackId) {
          if (now - session.voteWindowStart >= 60_000) {
            session.voteWindowStart = now;
            session.voteCount = 0;
          }
          session.voteCount += 1;
          if (session.voteCount > 60) {
            sendJson(ws, { type: 'action:error', error: 'Too many votes. Please wait a minute.' });
            return;
          }
          const res = handleVote(targetStationId, trackId, session.clientId, direction);
          if (!res.ok) {
            sendJson(ws, { type: 'action:error', error: res.error });
          }
        }
        return;
      }

      // Privileged Admin WebSocket actions
      if (
        type === 'dj:approve' ||
        type === 'dj:advance' ||
        type === 'dj:remove' ||
        type === 'dj:stopPlaying' ||
        type === 'dj:clearQueue' ||
        type === 'dj:toggleRequests' ||
        type === 'dj:toggleVoting'
      ) {
        if (!refreshSessionAdmin(session)) {
          sendJson(ws, { type: 'action:error', error: 'Admin sign-in required.' });
          return;
        }
      }

      if (type === 'dj:approve') {
        const station = stationsMap.get(targetStationId);
        const trackId = typeof msg.trackId === 'string' ? msg.trackId : '';
        const status = msg.status === 'pending' ? 'pending' : 'approved';
        if (station && trackId) {
          station.queue = setQueueTrackStatus(station.queue, trackId, status);
          savePersistedState();
          broadcastStationState(targetStationId);
        }
        return;
      }

      if (type === 'dj:advance') {
        const station = stationsMap.get(targetStationId);
        const trackId = typeof msg.trackId === 'string' ? msg.trackId : undefined;
        if (station) {
          const updated = advanceStationQueue(station, Date.now(), trackId);
          stationsMap.set(targetStationId, updated);
          savePersistedState();
          broadcastStationState(targetStationId);
        }
        return;
      }

      if (type === 'dj:remove') {
        const station = stationsMap.get(targetStationId);
        const trackId = typeof msg.trackId === 'string' ? msg.trackId : '';
        if (station && trackId) {
          const updated = removeTrackToRecentlyPlayed(station, trackId, Date.now());
          stationsMap.set(targetStationId, updated);
          savePersistedState();
          broadcastStationState(targetStationId);
        }
        return;
      }

      if (type === 'dj:stopPlaying') {
        const station = stationsMap.get(targetStationId);
        if (station) {
          const updated = stopNowPlaying(station);
          stationsMap.set(targetStationId, updated);
          savePersistedState();
          broadcastStationState(targetStationId);
        }
        return;
      }

      if (type === 'dj:clearQueue') {
        const station = stationsMap.get(targetStationId);
        if (station) {
          const updated = clearStationQueue(station);
          stationsMap.set(targetStationId, updated);
          savePersistedState();
          broadcastStationState(targetStationId);
        }
        return;
      }

      if (type === 'dj:toggleRequests') {
        const station = stationsMap.get(targetStationId);
        if (station) {
          station.requestsOpen = !station.requestsOpen;
          savePersistedState();
          broadcastStationState(targetStationId);
        }
        return;
      }

      if (type === 'dj:toggleVoting') {
        const station = stationsMap.get(targetStationId);
        if (station) {
          station.votingEnabled = !station.votingEnabled;
          savePersistedState();
          broadcastStationState(targetStationId);
        }
      }
    });

    ws.on('close', () => {
      const session = clients.get(ws);
      clients.delete(ws);
      if (session) {
        broadcastStationState(session.stationId);
      }
    });
  });

  // Authoritative broadcast clock: advance Now Playing when its track duration finishes
  setInterval(() => {
    const now = Date.now();
    for (const [id, station] of stationsMap.entries()) {
      if (station.nowPlaying) {
        const elapsed = (now - station.nowPlaying.startedAt) / 1000;
        if (elapsed >= station.nowPlaying.durationSec) {
          const updated = advanceStationQueue(station, now);
          stationsMap.set(id, updated);
          savePersistedState();
          broadcastStationState(id);
        }
      }
    }
  }, 1000);

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Jazz FM live queue server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
