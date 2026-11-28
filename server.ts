import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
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
import { fetchYouTubeTrackMetadata } from './src/server/youtubeMetadata.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';
const STATE_FILE = process.env.STATE_FILE
  ? path.resolve(process.env.STATE_FILE)
  : path.resolve(process.cwd(), '.data', 'jazzfm-state.json');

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
      fs.mkdirSync(dir, { recursive: true });
    }
    const snapshot = Array.from(stationsMap.values()).map((s) => ({
      ...s,
      listenerCount: 0,
    }));
    fs.writeFileSync(STATE_FILE, JSON.stringify(snapshot, null, 2), 'utf8');
  } catch {
    // Non-fatal persistence error
  }
}

loadPersistedState();

// --- Admin Authentication & Session Store ---
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const adminSessions = new Map<string, { expiresAt: number }>();

let claimedAdminHash: { salt: string; hashHex: string } | null = null;

// Sliding-window rate limit for admin login/setup attempts
const authAttempts = new Map<string, number[]>();
const RATE_WINDOW_MS = 5 * 60 * 1000;
const MAX_AUTH_ATTEMPTS = 12;

function isRateLimited(ipKey: string): boolean {
  const now = Date.now();
  const recent = (authAttempts.get(ipKey) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (recent.length >= MAX_AUTH_ATTEMPTS) {
    authAttempts.set(ipKey, recent);
    return true;
  }
  recent.push(now);
  authAttempts.set(ipKey, recent);
  return false;
}

function clearRateLimit(ipKey: string): void {
  authAttempts.delete(ipKey);
}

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
  const token = crypto.randomBytes(32).toString('hex');
  adminSessions.set(token, { expiresAt: Date.now() + SESSION_TTL_MS });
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
}

const clients = new Map<WebSocket, ClientSession>();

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
        station: sanitizeStationForRole(station, session.isAdmin),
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

async function handleTrackRequest(
  stationId: string,
  clientId: string,
  body: Record<string, unknown>
): Promise<
  | { ok: true; track: ReturnType<typeof createQueueTrack>; station: Station }
  | { ok: false; status: number; error: string; errors?: Record<string, string> }
> {
  const station = stationsMap.get(stationId);
  if (!station) {
    return { ok: false, status: 404, error: 'Station not found.' };
  }

  if (!station.requestsOpen) {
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

  // Automatically detect duration (and optional title/artist if blank) from the YouTube link
  const detected = await fetchYouTubeTrackMetadata(validation.value.youtubeUrl);
  const resolvedValue = {
    ...validation.value,
    durationSec:
      detected?.durationSec ??
      (typeof body.durationSec === 'number' && Number.isFinite(body.durationSec)
        ? validation.value.durationSec
        : 225),
    title: rawTitle || detected?.title || validation.value.title,
    artist: rawArtist || detected?.artist || validation.value.artist,
  };

  const track = createQueueTrack(
    resolvedValue,
    clientId,
    Date.now(),
    `req-${crypto.randomUUID().slice(0, 8)}`
  );

  station.queue = sortQueue([...station.queue, track]);
  savePersistedState();
  broadcastStationState(stationId);

  return { ok: true, track, station };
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
  app.use(express.json());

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
    if (isRateLimited(ipKey)) {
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
    claimedAdminHash = {
      salt,
      hashHex: derived.toString('hex'),
    };
    clearRateLimit(ipKey);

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
    if (isRateLimited(ipKey)) {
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

    clearRateLimit(ipKey);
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
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const metadata = await fetchYouTubeTrackMetadata(rawUrl);
    if (!metadata) {
      res.status(400).json({ error: 'Enter a valid YouTube or YouTube Music track link.' });
      return;
    }
    res.json({ ok: true, metadata });
  });

  app.post('/api/stations/:id/requests', async (req, res) => {
    const clientId =
      (typeof req.body?.clientId === 'string' && req.body.clientId.trim()) ||
      `http-${crypto.randomUUID().slice(0, 8)}`;
    const result = await handleTrackRequest(req.params.id, clientId, req.body ?? {});
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, errors: result.errors });
      return;
    }
    const isAdmin = isValidAdminToken(extractBearerToken(req));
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
    const isAdmin = isValidAdminToken(extractBearerToken(req));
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

  // Frontend middleware / static serving
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) {
          next();
          return;
        }
        const patched = result.code.replace(
          'transport.connect(createHMRHandler(handleMessage))',
          'void 0'
        );
        res.setHeader('Content-Type', 'application/javascript');
        res.send(patched);
      } catch (err) {
        next(err);
      }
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
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    const reqUrl = new URL(req.url || '/ws', `http://localhost:${PORT}`);
    const clientId = reqUrl.searchParams.get('clientId')?.trim() || `ws-${crypto.randomUUID().slice(0, 8)}`;
    const requestedStationId = reqUrl.searchParams.get('stationId')?.trim() || 'jazz-fm';
    const stationId = stationsMap.has(requestedStationId) ? requestedStationId : 'jazz-fm';

    clients.set(ws, { clientId, stationId, isAdmin: false });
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

      const type = msg.type;
      const targetStationId =
        typeof msg.stationId === 'string' && stationsMap.has(msg.stationId)
          ? msg.stationId
          : session.stationId;

      if (type === 'admin:auth') {
        const token = typeof msg.token === 'string' ? msg.token : '';
        session.isAdmin = isValidAdminToken(token);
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
        void handleTrackRequest(targetStationId, session.clientId, msg).then((result) => {
          if (!result.ok) {
            sendJson(ws, {
              type: 'request:error',
              error: result.error,
              errors: result.errors ?? {},
            });
          } else {
            const safeTrack = session.isAdmin
              ? result.track
              : (() => {
                  const { youtubeUrl: _omit, ...rest } = result.track;
                  return rest;
                })();
            sendJson(ws, { type: 'request:accepted', track: safeTrack });
          }
        });
        return;
      }

      if (type === 'track:vote') {
        const trackId = typeof msg.trackId === 'string' ? msg.trackId : '';
        const direction: VoteDirection = msg.direction === 'down' ? 'down' : 'up';
        if (trackId) {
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
        if (!session.isAdmin) {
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
