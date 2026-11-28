import { FormEvent, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Clock,
  ExternalLink,
  History,
  Link2,
  LogOut,
  PauseCircle,
  Play,
  Plus,
  Radio,
  ShieldCheck,
  SkipForward,
  Square,
  Trash2,
  Users,
  Vote,
} from 'lucide-react';
import {
  computeTrackQueueTimings,
  extractYouTubeVideoId,
  filterQueue,
  formatDuration,
  formatTimeAgo,
  formatWaitTime,
  getRemainingSeconds,
  QueueFilterMode,
  RECENTLY_PLAYED_LIMIT,
  SongRequestInput,
  Station,
} from '../shared/queueLogic';
import { SubmitRequestResponse } from '../hooks/useStationSocket';
import { CopyLinkButton } from './CopyLinkButton';
import { StatusTag } from './StatusTag';

interface AdminStudioPanelProps {
  station: Station;
  clientId: string;
  nowMs: number;
  onLogoutAdmin: () => void;
  onToggleVoting: () => void;
  onToggleRequests: () => void;
  onAdvanceQueue: (trackId?: string) => void;
  onStopPlaying: () => void;
  onClearQueue: () => void;
  onApprove: (trackId: string, status: 'pending' | 'approved') => void;
  onRemove: (trackId: string) => void;
  onSubmitRequest: (input: SongRequestInput) => Promise<SubmitRequestResponse>;
}

export function AdminStudioPanel({
  station,
  clientId,
  nowMs,
  onLogoutAdmin,
  onToggleVoting,
  onToggleRequests,
  onAdvanceQueue,
  onStopPlaying,
  onClearQueue,
  onApprove,
  onRemove,
  onSubmitRequest,
}: AdminStudioPanelProps) {
  const [filterMode, setFilterMode] = useState<QueueFilterMode>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  // Direct Admin Add state
  const [directUrl, setDirectUrl] = useState('');
  const [directSender, setDirectSender] = useState('Jazz FM Studio');
  const [directTitle, setDirectTitle] = useState('');
  const [directDurationSec, setDirectDurationSec] = useState<number | null>(null);
  const [directAdding, setDirectAdding] = useState(false);
  const [directError, setDirectError] = useState<string | null>(null);

  useEffect(() => {
    if (station.queue.length === 0) {
      setConfirmClear(false);
    }
  }, [station.queue.length]);

  useEffect(() => {
    const vid = extractYouTubeVideoId(directUrl);
    if (!vid) {
      setDirectDurationSec(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/youtube-metadata?url=${encodeURIComponent(directUrl.trim())}`);
        if (!res.ok || cancelled) return;
        const payload = (await res.json()) as {
          metadata?: { durationSec?: number | null; title?: string | null };
        };
        if (cancelled) return;
        setDirectDurationSec(payload.metadata?.durationSec ?? null);
        if (payload.metadata?.title) {
          setDirectTitle((prev) => (prev.trim() ? prev : payload.metadata!.title!));
        }
      } catch {
        // Ignore preview error; server detects on submit
      }
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [directUrl]);

  const timings = useMemo(
    () => computeTrackQueueTimings(station, nowMs),
    [station, nowMs]
  );

  const visibleTracks = useMemo(
    () => filterQueue(station.queue, searchQuery, filterMode, clientId),
    [station.queue, searchQuery, filterMode, clientId]
  );

  const pendingCount = station.queue.filter((t) => t.status === 'pending').length;
  const approvedCount = station.queue.filter((t) => t.status === 'approved').length;
  const np = station.nowPlaying;
  const remainingSec = getRemainingSeconds(np, nowMs);

  const handleDirectAdd = async (e: FormEvent) => {
    e.preventDefault();
    setDirectError(null);
    setDirectAdding(true);
    const res = await onSubmitRequest({
      youtubeUrl: directUrl,
      requestedBy: directSender.trim() || 'Jazz FM Studio',
      title: directTitle.trim() || undefined,
      durationSec: directDurationSec ?? undefined,
    });
    setDirectAdding(false);
    if (!res.ok) {
      setDirectError(res.error || 'Enter a valid YouTube or YouTube Music link.');
      return;
    }
    setDirectUrl('');
    setDirectTitle('');
    setDirectDurationSec(null);
  };

  return (
    <section
      id="admin-panel"
      aria-label="Jazz FM Admin Studio Panel"
      className="rounded-xl border border-[#F5DF00]/40 bg-[#121216] p-5 sm:p-6 space-y-6"
    >
      {/* Top Admin Header & Broadcast Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-white/[0.08]">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#F5DF00]/15 border border-[#F5DF00]/40 text-[#F5DF00] text-xs font-semibold">
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Admin Studio Panel</span>
            </span>
            <span className="text-xs text-zinc-400">
              Access anytime at <span className="font-mono text-zinc-200">/admin</span> or{' '}
              <span className="font-mono text-zinc-200">Ctrl+Shift+A</span>
            </span>
          </div>
          <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
            Jazz FM Broadcast &amp; Link Console
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onAdvanceQueue()}
            disabled={station.queue.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg bg-[#F5DF00] text-[#0A0A0C] text-xs font-semibold hover:bg-[#ffe81a] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <SkipForward className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{np ? 'Play Next Track' : 'Play Top Track'}</span>
          </button>

          {np && (
            <button
              type="button"
              onClick={onStopPlaying}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-white/15 bg-[#0A0A0C] text-xs font-medium text-zinc-200 hover:bg-white/[0.06] transition-colors cursor-pointer"
            >
              <Square className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Stop Playing</span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleRequests}
            aria-pressed={!station.requestsOpen}
            className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
              station.requestsOpen
                ? 'border-white/15 bg-[#0A0A0C] text-zinc-200 hover:bg-white/[0.06]'
                : 'border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
            }`}
          >
            <PauseCircle className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{station.requestsOpen ? 'Pause Requests' : 'Resume Requests'}</span>
          </button>

          <button
            type="button"
            onClick={onToggleVoting}
            aria-pressed={station.votingEnabled}
            className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
              station.votingEnabled
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                : 'border-white/15 bg-[#0A0A0C] text-zinc-200 hover:border-[#F5DF00]/50 hover:text-[#F5DF00]'
            }`}
          >
            <Vote className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{station.votingEnabled ? 'Disable Voting' : 'Enable Voting'}</span>
          </button>

          {station.queue.length > 0 && (
            confirmClear ? (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onClearQueue();
                    setConfirmClear(false);
                  }}
                  className="px-3 py-2 min-h-[40px] rounded-lg bg-red-500/20 border border-red-500/50 text-red-200 text-xs font-semibold hover:bg-red-500/30 transition-colors cursor-pointer"
                >
                  Confirm Clear ({station.queue.length})
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="px-2.5 py-2 min-h-[40px] rounded-lg border border-white/12 text-xs text-zinc-400 hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-red-500/30 bg-[#0A0A0C] text-xs font-medium text-red-300 hover:bg-red-500/15 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Clear Queue</span>
              </button>
            )
          )}

          <button
            type="button"
            onClick={onLogoutAdmin}
            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-white/12 bg-[#0A0A0C] text-xs font-medium text-zinc-300 hover:text-white hover:border-white/25 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>

      {/* Live Metrics Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-lg border border-white/[0.08] bg-[#0A0A0C] p-3.5">
          <div className="text-xs text-zinc-400 flex items-center gap-1.5">
            <Radio className="w-3.5 h-3.5 text-[#F5DF00]" aria-hidden="true" />
            <span>Broadcast</span>
          </div>
          <div className="mt-1 font-mono text-sm font-semibold text-white truncate">
            {np ? `Playing (${formatDuration(remainingSec)} left)` : 'Deck Idle'}
          </div>
        </div>

        <div className="rounded-lg border border-white/[0.08] bg-[#0A0A0C] p-3.5">
          <div className="text-xs text-zinc-400 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-[#F5DF00]" aria-hidden="true" />
            <span>Queue</span>
          </div>
          <div className="mt-1 font-mono text-sm font-semibold text-white tabular-nums">
            {station.queue.length} total ({pendingCount} pending)
          </div>
        </div>

        <div className="rounded-lg border border-white/[0.08] bg-[#0A0A0C] p-3.5">
          <div className="text-xs text-zinc-400 flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-[#F5DF00]" aria-hidden="true" />
            <span>Listeners</span>
          </div>
          <div className="mt-1 font-mono text-sm font-semibold text-white tabular-nums">
            {station.listenerCount} connected
          </div>
        </div>

        <div className="rounded-lg border border-white/[0.08] bg-[#0A0A0C] p-3.5">
          <div className="text-xs text-zinc-400 flex items-center gap-1.5">
            <Vote className="w-3.5 h-3.5 text-[#F5DF00]" aria-hidden="true" />
            <span>Controls</span>
          </div>
          <div className="mt-1 font-mono text-sm font-semibold text-white">
            {station.requestsOpen ? 'Requests Open' : 'Requests Paused'} · {station.votingEnabled ? 'Vote On' : 'Vote Off'}
          </div>
        </div>
      </div>

      {/* Currently Playing Laptop Link */}
      <div className="rounded-lg border border-white/[0.08] bg-[#0A0A0C] p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Now Playing on Laptop
          </span>
          {np && <StatusTag status="playing" />}
        </div>

        {np ? (
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="text-base font-semibold text-white break-words">
                {np.title} <span className="text-zinc-400 font-normal">— {np.artist}</span>
              </div>
              <div className="text-xs text-zinc-300">
                Sent by <strong className="text-white font-semibold">{np.requestedBy}</strong>
                <span className="mx-1.5" aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{formatDuration(np.durationSec)}</span>
                <span className="mx-1.5" aria-hidden="true">·</span>
                <span className="font-mono text-[#F5DF00] tabular-nums">{formatDuration(remainingSec)} left</span>
              </div>
              {np.youtubeUrl && (
                <a
                  href={np.youtubeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block font-mono text-xs text-[#F5DF00] hover:underline break-all"
                >
                  {np.youtubeUrl}
                </a>
              )}
            </div>

            {np.youtubeUrl && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <CopyLinkButton url={np.youtubeUrl} label={np.title} />
                <a
                  href={np.youtubeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded border border-white/15 text-xs font-medium text-zinc-200 hover:text-white hover:bg-white/[0.06] transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Open Link</span>
                </a>
              </div>
            )}
          </div>
        ) : (
          <p className="text-xs text-zinc-400">
            Nothing is playing right now. Click <strong className="text-zinc-200">Play Now</strong> on a queued request to start on-air playback.
          </p>
        )}
      </div>

      {/* Direct Admin Track Entry */}
      <form
        onSubmit={handleDirectAdd}
        className="rounded-lg border border-white/[0.08] bg-[#0A0A0C] p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
            <Plus className="w-4 h-4 text-[#F5DF00]" aria-hidden="true" />
            <span>Add Track Directly as Admin</span>
          </div>
          {directDurationSec && (
            <span className="font-mono text-xs text-emerald-300 tabular-nums">
              Detected length: {formatDuration(directDurationSec)}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <div className="sm:col-span-5 relative">
            <Link2
              className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              inputMode="url"
              required
              value={directUrl}
              onChange={(e) => setDirectUrl(e.target.value)}
              placeholder="Paste YouTube / YouTube Music link"
              aria-label="Admin YouTube Music Link"
              className="w-full pl-9 pr-3 py-2 min-h-[40px] rounded-lg border border-white/12 bg-[#121216] font-mono text-sm sm:text-xs text-white placeholder:text-zinc-500 focus:border-[#F5DF00] focus:outline-none"
            />
          </div>

          <div className="sm:col-span-3">
            <input
              type="text"
              value={directSender}
              onChange={(e) => setDirectSender(e.target.value)}
              placeholder="Sender name"
              aria-label="Admin Sender Name"
              className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-white/12 bg-[#121216] text-sm sm:text-xs text-white placeholder:text-zinc-500 focus:border-[#F5DF00] focus:outline-none"
            />
          </div>

          <div className="sm:col-span-2">
            <input
              type="text"
              value={directTitle}
              onChange={(e) => setDirectTitle(e.target.value)}
              placeholder="Song title (auto)"
              aria-label="Admin Song Title"
              className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-white/12 bg-[#121216] text-sm sm:text-xs text-white placeholder:text-zinc-500 focus:border-[#F5DF00] focus:outline-none"
            />
          </div>

          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={directAdding || !directUrl.trim()}
              className="w-full px-3 py-2 min-h-[40px] rounded-lg bg-[#F5DF00] text-[#0A0A0C] text-xs font-semibold hover:bg-[#ffe81a] disabled:opacity-40 cursor-pointer"
            >
              {directAdding ? 'Adding...' : 'Add to Queue'}
            </button>
          </div>
        </div>

        {directError && <p className="text-xs text-red-400">{directError}</p>}
      </form>

      {/* Queued Links & Requests Table */}
      <div className="space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-base font-semibold text-white mr-2">
              Incoming Requests &amp; Links ({station.queue.length})
            </h3>
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#0A0A0C] border border-white/[0.06]">
              {(
                [
                  { id: 'all', label: `All (${station.queue.length})` },
                  { id: 'pending', label: `Pending (${pendingCount})` },
                  { id: 'approved', label: `Approved (${approvedCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterMode(tab.id)}
                  className={`px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
                    filterMode === tab.id
                      ? 'bg-[#1F1F26] text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by song or sender..."
            aria-label="Search admin queue"
            className="w-full md:w-64 px-3 py-2 min-h-[38px] rounded-lg border border-white/12 bg-[#0A0A0C] text-base sm:text-xs text-white placeholder:text-zinc-500 focus:border-[#F5DF00] focus:outline-none"
          />
        </div>

        {visibleTracks.length === 0 ? (
          <div className="rounded-lg border border-white/[0.06] bg-[#0A0A0C] py-8 px-4 text-center text-xs text-zinc-400">
            {station.queue.length === 0
              ? 'No incoming requests waiting in the queue yet.'
              : 'No requests match your search or status filter.'}
          </div>
        ) : (
          <ol className="space-y-2.5">
            {visibleTracks.map((track) => {
              const timing = timings[track.id];
              return (
                <li
                  key={track.id}
                  className="rounded-lg border border-white/[0.08] bg-[#0A0A0C] p-3.5 space-y-2.5"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-zinc-400 tabular-nums">
                          #{timing?.position ?? '—'}
                        </span>
                        <span className="font-medium text-sm text-white break-words">
                          {track.title}
                        </span>
                        <StatusTag status={track.status} />
                      </div>
                      <div className="text-xs text-zinc-400 flex flex-wrap items-center gap-1.5">
                        <span className="text-zinc-200">{track.artist}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{formatDuration(track.durationSec)}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          Sent by <strong className="text-white font-semibold">{track.requestedBy}</strong>
                        </span>
                        {timing && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-[#F5DF00] tabular-nums">
                              {timing.waitSeconds === 0 ? 'Next up' : `In ~${formatWaitTime(timing.waitSeconds)}`}
                            </span>
                          </>
                        )}
                      </div>
                      {track.dedication && (
                        <p className="text-xs text-zinc-400 italic">“{track.dedication}”</p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {track.status === 'pending' ? (
                        <button
                          type="button"
                          onClick={() => onApprove(track.id, 'approved')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 text-xs font-medium hover:bg-emerald-500/20 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Approve</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onApprove(track.id, 'pending')}
                          className="px-2.5 py-1.5 min-h-[34px] rounded border border-white/12 text-zinc-300 text-xs hover:bg-white/[0.06] cursor-pointer"
                        >
                          Set Pending
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onAdvanceQueue(track.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded bg-[#F5DF00] text-[#0A0A0C] text-xs font-semibold hover:bg-[#ffe81a] cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Play Now</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onRemove(track.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded border border-red-500/30 text-red-300 text-xs hover:bg-red-500/15 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Remove</span>
                      </button>
                    </div>
                  </div>

                  {track.youtubeUrl && (
                    <div className="rounded-md border border-[#F5DF00]/25 bg-[#121216] px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <a
                        href={track.youtubeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-mono text-xs text-[#F5DF00] hover:underline break-all sm:truncate flex-1"
                      >
                        {track.youtubeUrl}
                      </a>
                      <div className="flex items-center gap-2 shrink-0">
                        <CopyLinkButton url={track.youtubeUrl} label={track.title} compact />
                        <a
                          href={track.youtubeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open ${track.title} on YouTube Music`}
                          className="p-1.5 rounded border border-white/10 text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                        >
                          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                        </a>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </div>

      {/* Recently Played Log inside Admin Panel */}
      <div className="pt-4 border-t border-white/[0.08] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <History className="w-4 h-4 text-[#F5DF00]" aria-hidden="true" />
            <span>Recently Played (Last {RECENTLY_PLAYED_LIMIT})</span>
          </div>
          <span className="font-mono text-xs text-zinc-400 tabular-nums">
            {Math.min(RECENTLY_PLAYED_LIMIT, station.history.length)} / {RECENTLY_PLAYED_LIMIT}
          </span>
        </div>

        {station.history.length === 0 ? (
          <p className="text-xs text-zinc-400">
            No tracks played or removed yet.
          </p>
        ) : (
          <ol className="divide-y divide-white/[0.06] rounded-lg border border-white/[0.08] bg-[#0A0A0C] px-3.5">
            {station.history.slice(0, RECENTLY_PLAYED_LIMIT).map((item, idx) => (
              <li
                key={`${item.id}-${item.playedAt}`}
                className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="text-xs font-medium text-white break-words">
                    <span className="font-mono text-zinc-500 mr-2">{idx + 1}.</span>
                    {item.title} <span className="text-zinc-400 font-normal">— {item.artist}</span>
                  </div>
                  <div className="text-[11px] text-zinc-400 flex flex-wrap items-center gap-1.5">
                    <span>
                      Sent by <strong className="text-zinc-200">{item.requestedBy}</strong>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{formatDuration(item.durationSec)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatTimeAgo(item.playedAt, nowMs)}</span>
                  </div>
                  {item.youtubeUrl && (
                    <a
                      href={item.youtubeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block font-mono text-[11px] text-[#F5DF00] hover:underline break-all"
                    >
                      {item.youtubeUrl}
                    </a>
                  )}
                </div>
                {item.youtubeUrl && (
                  <CopyLinkButton url={item.youtubeUrl} label={item.title} compact />
                )}
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}
