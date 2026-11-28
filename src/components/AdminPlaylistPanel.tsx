import { useCallback, useEffect, useState } from 'react';
import { formatDuration } from '../shared/queueLogic';

interface PlaylistTrack {
  id: string;
  title: string;
  artist: string;
  album?: string;
  durationSec: number;
  coverUrl: string | null;
  audioUrl: string;
  localPath?: string;
}

interface AdminPlaylistPanelProps {
  stationId: string;
  adminToken: string | null;
  onAddPlaylistTrack: (trackId: string) => Promise<boolean>;
}

/** Admin: browse connected local playlist (USB / PLAYLIST_DIR) and add tracks. */
export function AdminPlaylistPanel({ stationId, adminToken, onAddPlaylistTrack }: AdminPlaylistPanelProps) {
  const [tracks, setTracks] = useState<PlaylistTrack[]>([]);
  const [configured, setConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/playlist?refresh=1', {
        headers: adminToken ? { Authorization: `Bearer ${adminToken}` } : {},
      });
      const data = (await res.json()) as {
        ok: boolean;
        playlistConfigured: boolean;
        tracks: PlaylistTrack[];
      };
      setConfigured(Boolean(data.playlistConfigured));
      setTracks(Array.isArray(data.tracks) ? data.tracks : []);
    } catch {
      setError('Could not read playlist.');
    } finally {
      setLoading(false);
    }
  }, [adminToken]);

  useEffect(() => {
    void load();
  }, [load]);

  const add = async (id: string) => {
    setBusyId(id);
    try {
      await onAddPlaylistTrack(id);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section
      aria-label="Connected local playlist"
      className="rounded-xl border border-white/[0.08] bg-[#121216] p-4 sm:p-5"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-white">Local Playlist (USB / offline)</h3>
        <button
          type="button"
          onClick={() => void load()}
          className="rounded px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/[0.06]"
        >
          Refresh
        </button>
      </div>
      <p className="mt-1 text-[11px] text-zinc-400">
        {configured
          ? `Source: PLAYLIST_DIR · ${tracks.length} track${tracks.length === 1 ? '' : 's'}`
          : 'Set PLAYLIST_DIR (e.g. your USB folder) on the server.'}
      </p>

      {loading ? (
        <p className="mt-3 text-xs text-zinc-400">Scanning…</p>
      ) : error ? (
        <p className="mt-3 text-xs text-red-300">{error}</p>
      ) : tracks.length === 0 ? (
        <p className="mt-3 text-xs text-zinc-400">No audio files found.</p>
      ) : (
        <ul className="mt-3 max-h-72 space-y-1 overflow-auto">
          {tracks.map((t) => (
            <li
              key={t.id}
              className="flex items-center gap-3 rounded-lg border border-white/[0.06] bg-[#0A0A0C] p-2"
            >
              {t.coverUrl ? (
                <img src={t.coverUrl} alt="" className="h-9 w-9 shrink-0 rounded object-cover" />
              ) : (
                <span className="h-9 w-9 shrink-0 rounded bg-white/[0.06]" aria-hidden="true" />
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm text-white">{t.title}</div>
                <div className="truncate text-xs text-zinc-400">{t.artist}</div>
              </div>
              <span className="shrink-0 font-mono text-[11px] text-zinc-500 tabular-nums">
                {formatDuration(t.durationSec)}
              </span>
              <button
                type="button"
                onClick={() => void add(t.id)}
                disabled={busyId === t.id}
                className="shrink-0 rounded bg-[#F5DF00] px-2.5 py-1 text-[11px] font-semibold text-[#0A0A0C] hover:bg-[#ffe81a] disabled:opacity-50"
              >
                {busyId === t.id ? 'Adding…' : 'Add'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
