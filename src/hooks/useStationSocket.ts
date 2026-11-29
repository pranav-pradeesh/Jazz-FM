import { useCallback, useEffect, useRef, useState } from 'react';
import {
  QueueTrack,
  SongRequestInput,
  Station,
  StationSummary,
  VoteDirection,
} from '../shared/queueLogic';

const CLIENT_ID_STORAGE_KEY = 'wavequeue_client_id';

function getOrCreateClientId(): string {
  try {
    const existing = window.localStorage.getItem(CLIENT_ID_STORAGE_KEY);
    if (existing && existing.trim().length >= 4) {
      return existing;
    }
    const created = `listener-${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(CLIENT_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return `listener-${Math.random().toString(36).slice(2, 10)}`;
  }
}

export type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'offline';

export interface AdminNotification {
  id: string;
  kind: 'queue:request';
  stationId: string;
  title: string;
  artist: string;
  requestedBy: string;
  at: number;
}

export interface SubmitRequestResponse {
  ok: boolean;
  track?: QueueTrack;
  error?: string;
  errors?: Record<string, string>;
}

export interface AdminStatus {
  isAdmin: boolean;
  setupRequired: boolean;
  envConfigured: boolean;
}

export interface AdminAuthResponse {
  ok: boolean;
  error?: string;
}

export function useStationSocket(initialStationId: string = 'jazz-fm') {
  const [clientId] = useState<string>(() => getOrCreateClientId());
  const [activeStationId, setActiveStationId] = useState<string>(initialStationId);
  const [stationsSummary, setStationsSummary] = useState<StationSummary[]>([]);
  const [station, setStation] = useState<Station | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>('connecting');
  const [loading, setLoading] = useState<boolean>(true);
  const [actionError, setActionError] = useState<string | null>(null);
  const [adminNotifications, setAdminNotifications] = useState<AdminNotification[]>([]);

  // Admin session token held strictly in JS/React memory (never localStorage/sessionStorage)
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [adminStatus, setAdminStatus] = useState<AdminStatus>({
    isAdmin: false,
    setupRequired: false,
    envConfigured: false,
  });

  const wsRef = useRef<WebSocket | null>(null);
  const pendingRequestRef = useRef<((result: SubmitRequestResponse) => void) | null>(null);
  const activeStationIdRef = useRef<string>(initialStationId);
  const adminTokenRef = useRef<string | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptsRef = useRef<number>(0);
  const unmountedRef = useRef<boolean>(false);

  activeStationIdRef.current = activeStationId;
  adminTokenRef.current = adminToken;

  const authHeaders = useCallback((): Record<string, string> => {
    const token = adminTokenRef.current;
    return token ? { Authorization: `Bearer ${token}` } : {};
  }, []);

  const fetchAdminStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/status', {
        headers: authHeaders(),
      });
      if (res.ok) {
        const data = (await res.json()) as AdminStatus;
        setAdminStatus(data);
      }
    } catch {
      // Ignore transient status fetch failure
    }
  }, [authHeaders]);

  const fetchInitialData = useCallback(
    async (stationId: string) => {
      try {
        const [summariesRes, stationRes] = await Promise.all([
          fetch('/api/stations'),
          fetch(`/api/stations/${encodeURIComponent(stationId)}`, {
            headers: authHeaders(),
          }),
        ]);
        if (summariesRes.ok) {
          const data = (await summariesRes.json()) as { stations: StationSummary[] };
          setStationsSummary((prev) => (prev.length > 0 ? prev : data.stations));
        }
        if (stationRes.ok) {
          const data = (await stationRes.json()) as { station: Station };
          setStation((prev) => (prev && prev.id === stationId ? prev : data.station));
        } else {
          setActionError('Could not reach Jazz FM backend (/api/stations).');
        }
      } catch {
        // Don't hang on the skeleton; surface error + let WebSocket retry.
        setActionError('Could not reach Jazz FM backend. Check connection / API.');
      } finally {
        setLoading(false);
      }
    },
    [authHeaders]
  );

  const connect = useCallback(() => {
    if (unmountedRef.current) return;

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws?clientId=${encodeURIComponent(
      clientId
    )}&stationId=${encodeURIComponent(activeStationIdRef.current)}`;

    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      if (unmountedRef.current) {
        ws.close();
        return;
      }
      setConnectionState('connected');
      reconnectAttemptsRef.current = 0; // reset backoff on successful connect
      setActionError(null);
      if (adminTokenRef.current) {
        ws.send(JSON.stringify({ type: 'admin:auth', token: adminTokenRef.current }));
      }
    };

    ws.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data as string) as Record<string, unknown>;
        if (payload.type === 'station:state' && payload.station) {
          const incoming = payload.station as Station;
          if (incoming.id === activeStationIdRef.current) {
            setStation(incoming);
            setLoading(false);
          }
        } else if (payload.type === 'stations:summary' && Array.isArray(payload.stations)) {
          setStationsSummary(payload.stations as StationSummary[]);
        } else if (payload.type === 'admin:authResult') {
          const ok = Boolean(payload.isAdmin);
          if (!ok && adminTokenRef.current) {
            setAdminToken(null);
            setAdminStatus((prev) => ({ ...prev, isAdmin: false }));
          }
        } else if (payload.type === 'action:error' && typeof payload.error === 'string') {
          setActionError(payload.error);
        } else if (payload.type === 'request:accepted') {
          const track = payload.track as QueueTrack;
          pendingRequestRef.current?.({ ok: true, track });
          pendingRequestRef.current = null;
        } else if (payload.type === 'request:error') {
          const errors = payload.errors as Record<string, string> | undefined;
          pendingRequestRef.current?.({
            ok: false,
            error:
              typeof payload.error === 'string' ? payload.error : 'Could not submit song request.',
            errors,
          });
          pendingRequestRef.current = null;
        } else if (payload.type === 'queue:request') {
          // Admins-only (server sends this only to admin sessions).
          const track = (payload.track ?? {}) as Record<string, unknown>;
          const note: AdminNotification = {
            id: `qn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            kind: 'queue:request',
            stationId: typeof payload.stationId === 'string' ? payload.stationId : '',
            title: typeof track.title === 'string' ? track.title : 'Untitled',
            artist: typeof track.artist === 'string' ? track.artist : 'Unknown artist',
            requestedBy:
              typeof payload.requestedBy === 'string'
                ? payload.requestedBy
                : typeof track.requestedBy === 'string'
                  ? track.requestedBy
                  : 'Listener',
            at: typeof payload.at === 'number' ? payload.at : Date.now(),
          };
          setAdminNotifications((prev) => [note, ...prev].slice(0, 20));
          if (
            typeof Notification !== 'undefined' &&
            Notification.permission === 'granted'
          ) {
            try {
              new Notification(`New queue request`, {
                body: `${note.title} — ${note.artist} · by ${note.requestedBy}`,
              });
            } catch {
              // ignore notification errors
            }
          }
        }
      } catch {
        // Ignore malformed socket frames
      }
    };

    ws.onclose = () => {
      // Fail any in-flight realtime request so callers can fall back.
      if (pendingRequestRef.current) {
        pendingRequestRef.current({ ok: false, error: 'Connection lost. Please try again.' });
        pendingRequestRef.current = null;
      }
      if (unmountedRef.current) return;
      reconnectAttemptsRef.current += 1;
      const MAX_RECONNECT = 10;
      if (reconnectAttemptsRef.current > MAX_RECONNECT) {
        setConnectionState('offline'); // stop console spam; caller can retry
        return;
      }
      setConnectionState('reconnecting');
      // Exponential backoff + jitter.
      const base = Math.min(1500 * 2 ** (reconnectAttemptsRef.current - 1), 15000);
      const delay = base + Math.random() * 500;
      reconnectTimerRef.current = window.setTimeout(() => {
        connect();
      }, delay);
    };

    ws.onerror = () => {
      ws.close();
    };
  }, [clientId]);

  useEffect(() => {
    unmountedRef.current = false;
    void fetchAdminStatus();
    void fetchInitialData(activeStationIdRef.current);
    connect();

    return () => {
      unmountedRef.current = true;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      if (pendingRequestRef.current) {
        pendingRequestRef.current({ ok: false, error: 'Connection closed.' });
        pendingRequestRef.current = null;
      }
      wsRef.current?.close();
    };
  }, [connect, fetchAdminStatus, fetchInitialData]);

  const sendWsMessage = useCallback((payload: Record<string, unknown>): boolean => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }, []);

  const setupAdminPasscode = useCallback(
    async (passcode: string): Promise<AdminAuthResponse> => {
      try {
        const res = await fetch('/api/admin/setup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passcode }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          token?: string;
          setupRequired?: boolean;
          error?: string;
        };
        if (!res.ok || !data.token) {
          await fetchAdminStatus();
          return { ok: false, error: data.error || 'Could not configure admin passcode.' };
        }
        adminTokenRef.current = data.token;
        setAdminToken(data.token);
        setAdminStatus((prev) => ({
          ...prev,
          isAdmin: true,
          setupRequired: false,
        }));
        sendWsMessage({ type: 'admin:auth', token: data.token });
        return { ok: true };
      } catch {
        return { ok: false, error: 'Network error while setting admin passcode.' };
      }
    },
    [fetchAdminStatus, sendWsMessage]
  );

  const loginAdmin = useCallback(
    async (passcode: string): Promise<AdminAuthResponse> => {
      try {
        const res = await fetch('/api/admin/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passcode }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          token?: string;
          error?: string;
        };
        if (!res.ok || !data.token) {
          return { ok: false, error: data.error || 'Invalid admin passcode.' };
        }
        adminTokenRef.current = data.token;
        setAdminToken(data.token);
        setAdminStatus((prev) => ({
          ...prev,
          isAdmin: true,
          setupRequired: false,
        }));
        sendWsMessage({ type: 'admin:auth', token: data.token });
        return { ok: true };
      } catch {
        return { ok: false, error: 'Network error while signing in.' };
      }
    },
    [sendWsMessage]
  );

  const logoutAdmin = useCallback(async () => {
    const token = adminTokenRef.current;
    adminTokenRef.current = null;
    setAdminToken(null);
    setAdminStatus((prev) => ({ ...prev, isAdmin: false }));
    sendWsMessage({ type: 'admin:logout' });

    try {
      if (token) {
        await fetch('/api/admin/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      }
    } catch {
      // Ignore network errors during sign-out
    }
  }, [sendWsMessage]);

  const selectStation = useCallback(
    async (stationId: string) => {
      setActiveStationId(stationId);
      activeStationIdRef.current = stationId;
      setActionError(null);

      const sent = sendWsMessage({ type: 'station:join', stationId });
      if (!sent) {
        setLoading(true);
        await fetchInitialData(stationId);
      }
    },
    [fetchInitialData, sendWsMessage]
  );

  const submitRequest = useCallback(
    async (input: SongRequestInput): Promise<SubmitRequestResponse> => {
      setActionError(null);
      const stationId = activeStationIdRef.current;

      // HTTP fallback (used if the realtime socket isn't open or times out).
      const httpSubmit = async (): Promise<SubmitRequestResponse> => {
        try {
          const response = await fetch(
            `/api/stations/${encodeURIComponent(stationId)}/requests`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...authHeaders(),
              },
              body: JSON.stringify({ ...input, clientId }),
            }
          );
          const data = (await response.json()) as {
            ok?: boolean;
            track?: QueueTrack;
            station?: Station;
            error?: string;
            errors?: Record<string, string>;
          };
          if (!response.ok) {
            return {
              ok: false,
              error: data.error || 'Could not submit song request.',
              errors: data.errors,
            };
          }
          if (data.station) {
            setStation(data.station);
          }
          return { ok: true, track: data.track };
        } catch {
          return { ok: false, error: 'Network error while sending request. Please try again.' };
        }
      };

      // Realtime first: send over the live WebSocket for fastest delivery +
      // realtime updates; resolve on `request:accepted` / `request:error`.
      const sentRealtime = sendWsMessage({
        type: 'request:submit',
        stationId,
        title: input.title,
        artist: input.artist,
        youtubeUrl: input.youtubeUrl,
        requestedBy: input.requestedBy,
        dedication: input.dedication,
        durationSec: input.durationSec,
        clientId,
      });

      if (sentRealtime) {
        return await new Promise<SubmitRequestResponse>((resolve) => {
          // Cancel any superseded pending request.
          pendingRequestRef.current?.({ ok: false, error: 'Superseded by a newer request.' });

          const timer = window.setTimeout(() => {
            if (pendingRequestRef.current) {
              pendingRequestRef.current = null;
              void httpSubmit().then(resolve); // fall back if no realtime ack
            }
          }, 8000);

          pendingRequestRef.current = (result) => {
            window.clearTimeout(timer);
            resolve(result);
          };
        });
      }

      return httpSubmit();
    },
    [authHeaders, clientId, sendWsMessage]
  );

  const castVote = useCallback(
    async (trackId: string, direction: VoteDirection) => {
      setActionError(null);
      const sent = sendWsMessage({
        type: 'track:vote',
        stationId: activeStationIdRef.current,
        trackId,
        direction,
      });
      if (!sent) {
        const res = await fetch(
          `/api/stations/${encodeURIComponent(activeStationIdRef.current)}/vote`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...authHeaders(),
            },
            body: JSON.stringify({ trackId, clientId, direction }),
          }
        );
        if (res.ok) {
          const data = (await res.json()) as { station: Station };
          setStation(data.station);
        }
      }
    },
    [authHeaders, clientId, sendWsMessage]
  );

  const djApprove = useCallback(
    async (trackId: string, status: 'pending' | 'approved') => {
      const sent = sendWsMessage({
        type: 'dj:approve',
        stationId: activeStationIdRef.current,
        trackId,
        status,
      });
      if (!sent) {
        const res = await fetch(
          `/api/stations/${encodeURIComponent(activeStationIdRef.current)}/dj/approve`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...authHeaders(),
            },
            body: JSON.stringify({ trackId, status }),
          }
        );
        if (res.ok) {
          const data = (await res.json()) as { station: Station };
          setStation(data.station);
        }
      }
    },
    [authHeaders, sendWsMessage]
  );

  const djAdvance = useCallback(
    async (trackId?: string) => {
      const sent = sendWsMessage({
        type: 'dj:advance',
        stationId: activeStationIdRef.current,
        trackId,
      });
      if (!sent) {
        const res = await fetch(
          `/api/stations/${encodeURIComponent(activeStationIdRef.current)}/dj/advance`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...authHeaders(),
            },
            body: JSON.stringify({ trackId }),
          }
        );
        if (res.ok) {
          const data = (await res.json()) as { station: Station };
          setStation(data.station);
        }
      }
    },
    [authHeaders, sendWsMessage]
  );

  const djRemove = useCallback(
    async (trackId: string) => {
      const sent = sendWsMessage({
        type: 'dj:remove',
        stationId: activeStationIdRef.current,
        trackId,
      });
      if (!sent) {
        const res = await fetch(
          `/api/stations/${encodeURIComponent(activeStationIdRef.current)}/dj/remove`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...authHeaders(),
            },
            body: JSON.stringify({ trackId }),
          }
        );
        if (res.ok) {
          const data = (await res.json()) as { station: Station };
          setStation(data.station);
        }
      }
    },
    [authHeaders, sendWsMessage]
  );

  const djToggleRequests = useCallback(async () => {
    const sent = sendWsMessage({
      type: 'dj:toggleRequests',
      stationId: activeStationIdRef.current,
    });
    if (!sent) {
      const res = await fetch(
        `/api/stations/${encodeURIComponent(activeStationIdRef.current)}/dj/toggle-requests`,
        {
          method: 'POST',
          headers: authHeaders(),
        }
      );
      if (res.ok) {
        const data = (await res.json()) as { station: Station };
        setStation(data.station);
      }
    }
  }, [authHeaders, sendWsMessage]);

  const addPlaylistTrack = useCallback(
    async (trackId: string): Promise<boolean> => {
      const res = await fetch(
        `/api/stations/${encodeURIComponent(activeStationIdRef.current)}/dj/add-playlist`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({ trackId, clientId }),
        }
      );
      if (res.ok) {
        const data = (await res.json()) as { station: Station };
        setStation(data.station);
        return true;
      }
      return false;
    },
    [authHeaders, clientId]
  );

  const djToggleVoting = useCallback(async () => {
    const sent = sendWsMessage({
      type: 'dj:toggleVoting',
      stationId: activeStationIdRef.current,
    });
    if (!sent) {
      const res = await fetch(
        `/api/stations/${encodeURIComponent(activeStationIdRef.current)}/dj/toggle-voting`,
        {
          method: 'POST',
          headers: authHeaders(),
        }
      );
      if (res.ok) {
        const data = (await res.json()) as { station: Station };
        setStation(data.station);
      }
    }
  }, [authHeaders, sendWsMessage]);

  const djStopPlaying = useCallback(async () => {
    const sent = sendWsMessage({
      type: 'dj:stopPlaying',
      stationId: activeStationIdRef.current,
    });
    if (!sent) {
      const res = await fetch(
        `/api/stations/${encodeURIComponent(activeStationIdRef.current)}/dj/stop-playing`,
        {
          method: 'POST',
          headers: authHeaders(),
        }
      );
      if (res.ok) {
        const data = (await res.json()) as { station: Station };
        setStation(data.station);
      }
    }
  }, [authHeaders, sendWsMessage]);

  const djClearQueue = useCallback(async () => {
    const sent = sendWsMessage({
      type: 'dj:clearQueue',
      stationId: activeStationIdRef.current,
    });
    if (!sent) {
      const res = await fetch(
        `/api/stations/${encodeURIComponent(activeStationIdRef.current)}/dj/clear-queue`,
        {
          method: 'POST',
          headers: authHeaders(),
        }
      );
      if (res.ok) {
        const data = (await res.json()) as { station: Station };
        setStation(data.station);
      }
    }
  }, [authHeaders, sendWsMessage]);

  return {
    clientId,
    activeStationId,
    stationsSummary,
    station,
    loading,
    connectionState,
    actionError,
    clearActionError: () => setActionError(null),
    adminNotifications,
    dismissAdminNotification: (id: string) =>
      setAdminNotifications((prev) => prev.filter((n) => n.id !== id)),
    clearAdminNotifications: () => setAdminNotifications([]),
    adminStatus,
    refreshAdminStatus: fetchAdminStatus,
    setupAdminPasscode,
    loginAdmin,
    logoutAdmin,
    selectStation,
    submitRequest,
    castVote,
    djApprove,
    djAdvance,
    djRemove,
    djStopPlaying,
    djClearQueue,
    djToggleRequests,
    djToggleVoting,
    addPlaylistTrack,
    adminToken,
    authHeaders,
  };
}
