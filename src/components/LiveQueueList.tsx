import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  LogOut,
  Play,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  computeTrackQueueTimings,
  filterQueue,
  formatDuration,
  formatTimeAgo,
  formatWaitTime,
  getUserVote,
  QueueFilterMode,
  RECENTLY_PLAYED_LIMIT,
  Station,
  VoteDirection,
} from '../shared/queueLogic';
import { CopyLinkButton } from './CopyLinkButton';
import { StatusTag } from './StatusTag';

interface LiveQueueListProps {
  station: Station;
  clientId: string;
  nowMs: number;
  isAdmin: boolean;
  onLogoutAdmin: () => void;
  onToggleVoting: () => void;
  onVote: (trackId: string, direction: VoteDirection) => void;
  onDjApprove: (trackId: string, status: 'pending' | 'approved') => void;
  onDjPlayNow: (trackId: string) => void;
  onDjRemove: (trackId: string) => void;
  onFocusRequestForm: () => void;
}

export function LiveQueueList({
  station,
  clientId,
  nowMs,
  isAdmin,
  onLogoutAdmin,
  onToggleVoting,
  onVote,
  onDjApprove,
  onDjPlayNow,
  onDjRemove,
  onFocusRequestForm,
}: LiveQueueListProps) {
  const [filterMode, setFilterMode] = useState<QueueFilterMode>('all');
  const [filterQuery, setFilterQuery] = useState('');
  const [expandedTrackId, setExpandedTrackId] = useState<string | null>(null);

  const timings = useMemo(
    () => computeTrackQueueTimings(station, nowMs),
    [station, nowMs]
  );

  const visibleTracks = useMemo(
    () =>
      isAdmin
        ? filterQueue(station.queue, filterQuery, filterMode, clientId)
        : filterQueue(station.queue, '', 'all', clientId),
    [isAdmin, station.queue, filterQuery, filterMode, clientId]
  );

  const approvedCount = station.queue.filter((t) => t.status === 'approved').length;
  const pendingCount = station.queue.filter((t) => t.status === 'pending').length;
  const showVoteControls = station.votingEnabled || isAdmin;

  return (
    <div className="space-y-6">
      <section
        id="vote-queue"
        aria-label="Up Next Queue"
        className="rounded-xl border border-white/[0.08] bg-[#121216] p-5 sm:p-6 space-y-5"
      >
        {/* Header + Admin Workspace Toolbar */}
        <div
          className={`flex flex-col gap-3.5 pb-4 border-b border-white/[0.08] ${
            isAdmin ? '' : 'sm:flex-row sm:items-center sm:justify-between'
          }`}
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 className="font-display text-xl font-bold text-white">
                Up Next
              </h2>
              <span className="font-mono text-xs text-zinc-400 tabular-nums">
                {isAdmin
                  ? `${station.queue.length} queued · ${approvedCount} approved · ${pendingCount} pending`
                  : `${station.queue.length} ${station.queue.length === 1 ? 'song' : 'songs'} in queue`}
              </span>
            </div>
            {(station.votingEnabled || isAdmin) && (
              <p className="text-sm text-zinc-400 mt-1">
                {station.votingEnabled
                  ? 'Vote on upcoming requests. Higher-voted tracks move up the queue.'
                  : 'Listener voting is currently disabled. Requests play in queue order.'}
              </p>
            )}
          </div>

          {isAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onToggleVoting}
                aria-pressed={station.votingEnabled}
                className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F5DF00] ${
                  station.votingEnabled
                    ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-300 hover:bg-emerald-500/20'
                    : 'border-[#F5DF00]/50 bg-[#F5DF00] text-[#0A0A0C] hover:bg-[#ffe81a]'
                }`}
              >
                <span>{station.votingEnabled ? 'Disable Voting' : 'Enable Voting'}</span>
              </button>
              <span className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-[#F5DF00]/50 bg-[#F5DF00]/12 text-[#F5DF00] text-xs font-medium whitespace-nowrap shrink-0">
                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Admin Unlocked</span>
              </span>
              <button
                type="button"
                onClick={onLogoutAdmin}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-white/12 bg-[#0A0A0C] text-xs font-medium text-zinc-300 hover:text-white hover:border-white/25 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Sign Out</span>
              </button>
            </div>
          )}
        </div>

        {/* Filter Tabs & Queue Filter Input (Admin Only) */}
        {isAdmin && (
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div
              role="tablist"
              aria-label="Filter queue by status"
              className="flex flex-wrap sm:inline-flex items-center gap-1 p-1 rounded-lg bg-[#0A0A0C] border border-white/[0.06] w-full sm:w-auto"
            >
              {(
                [
                  { id: 'all', label: `All (${station.queue.length})` },
                  { id: 'approved', label: `Approved (${approvedCount})` },
                  { id: 'pending', label: `Pending (${pendingCount})` },
                  { id: 'mine', label: 'My Votes' },
                ] as const
              ).map((tab) => {
                const active = filterMode === tab.id;
                return (
                  <button
                    key={tab.id}
                    role="tab"
                    type="button"
                    aria-selected={active}
                    onClick={() => setFilterMode(tab.id)}
                    className={`flex-1 sm:flex-initial text-center px-2.5 sm:px-3 py-1.5 min-h-[34px] rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-[#1F1F26] text-white'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="w-full md:w-52">
              <label htmlFor="queue-filter-input" className="sr-only">
                Filter tracks in queue
              </label>
              <input
                id="queue-filter-input"
                type="search"
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
                placeholder="Filter queue..."
                className="w-full px-3 py-2 min-h-[38px] rounded-lg border border-white/12 bg-[#0A0A0C] text-base sm:text-sm text-white placeholder:text-zinc-500 focus:border-[#F5DF00] focus:outline-none"
              />
            </div>
          </div>
        )}

        {/* Queue Rows */}
        {visibleTracks.length === 0 ? (
          <div className="rounded-lg border border-white/[0.06] bg-[#0A0A0C] py-10 px-6 text-center space-y-3">
            <p className="text-sm font-medium text-zinc-200">
              {station.queue.length === 0
                ? 'No songs waiting up next right now.'
                : 'No queued songs match your current filter.'}
            </p>
            <p className="text-xs text-zinc-400">
              {station.queue.length === 0
                ? 'Send a track request to be next in line.'
                : 'Clear the search filter or switch tabs to see all queued requests.'}
            </p>
            {station.queue.length === 0 ? (
              <button
                type="button"
                onClick={onFocusRequestForm}
                className="px-4 py-2 min-h-[40px] rounded-lg bg-[#F5DF00] text-[#0A0A0C] text-xs font-semibold hover:bg-[#ffe81a] transition-colors cursor-pointer"
              >
                Request First Track
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setFilterMode('all');
                  setFilterQuery('');
                }}
                className="px-4 py-2 min-h-[40px] rounded-lg border border-white/12 text-xs font-medium text-zinc-200 hover:bg-white/[0.05] transition-colors cursor-pointer"
              >
                Show All Queued Tracks
              </button>
            )}
          </div>
        ) : (
          <ol className="space-y-3" data-testid="queue-list">
            {visibleTracks.map((track) => {
              const userVote = getUserVote(track, clientId);
              const timing = timings[track.id];
              const isExpanded = expandedTrackId === track.id;
              const isOwnRequest = track.requesterId === clientId;
              const songsAheadInQueue = Math.max(0, (timing?.position ?? 1) - 1);

              return (
                <li
                  key={track.id}
                  data-track-id={track.id}
                  className="rounded-lg border border-white/[0.08] bg-[#0A0A0C] p-4 transition-colors hover:border-white/[0.16]"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start gap-3.5 sm:gap-4">
                    {/* Rank + Optional Vote Controls */}
                    <div className="flex items-center gap-3 shrink-0 sm:pt-0.5">
                      <span className="font-mono text-sm font-semibold text-zinc-400 tabular-nums w-7 text-center">
                        #{timing?.position ?? '—'}
                      </span>

                      {showVoteControls && (
                        <div
                          className={`inline-flex items-center rounded-lg border border-white/10 bg-[#121216] overflow-hidden ${
                            !station.votingEnabled ? 'opacity-50' : ''
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => onVote(track.id, 'up')}
                            disabled={!station.votingEnabled}
                            aria-label={
                              station.votingEnabled
                                ? `Upvote ${track.title}`
                                : `Voting disabled for ${track.title}`
                            }
                            aria-pressed={userVote === 'up'}
                            title={station.votingEnabled ? 'Upvote track' : 'Voting is currently disabled'}
                            className={`p-2 min-w-[38px] min-h-[38px] flex items-center justify-center transition-colors focus-visible:outline-2 focus-visible:outline-[#F5DF00] ${
                              !station.votingEnabled
                                ? 'text-zinc-500 cursor-not-allowed'
                                : userVote === 'up'
                                ? 'bg-[#F5DF00] text-[#0A0A0C] cursor-pointer'
                                : 'text-zinc-300 hover:bg-white/[0.06] hover:text-white cursor-pointer'
                            }`}
                          >
                            <ArrowUp className="w-4 h-4" aria-hidden="true" />
                          </button>

                          <span
                            aria-label={`${track.votes} votes`}
                            className="px-2.5 font-mono text-sm font-semibold text-white tabular-nums min-w-[36px] text-center"
                          >
                            {track.votes}
                          </span>

                          <button
                            type="button"
                            onClick={() => onVote(track.id, 'down')}
                            disabled={!station.votingEnabled}
                            aria-label={
                              station.votingEnabled
                                ? `Downvote ${track.title}`
                                : `Voting disabled for ${track.title}`
                            }
                            aria-pressed={userVote === 'down'}
                            title={station.votingEnabled ? 'Downvote track' : 'Voting is currently disabled'}
                            className={`p-2 min-w-[38px] min-h-[38px] flex items-center justify-center transition-colors focus-visible:outline-2 focus-visible:outline-[#F5DF00] ${
                              !station.votingEnabled
                                ? 'text-zinc-500 cursor-not-allowed'
                                : userVote === 'down'
                                ? 'bg-red-500/25 text-red-300 cursor-pointer'
                                : 'text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200 cursor-pointer'
                            }`}
                          >
                            <ArrowDown className="w-4 h-4" aria-hidden="true" />
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Track Metadata & Songs Before This */}
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-display text-base font-semibold text-white break-words">
                              {track.title}
                            </h3>
                            <StatusTag status={track.status} />
                            {isOwnRequest && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-[#F5DF00]/15 text-[#F5DF00] border border-[#F5DF00]/30">
                                Your Request
                              </span>
                            )}
                          </div>

                          <p className="text-xs text-zinc-400">
                            <span className="text-zinc-200 font-medium">{track.artist}</span>
                            {isAdmin && (
                              <>
                                <span className="mx-1.5" aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">{formatDuration(track.durationSec)}</span>
                                <span className="mx-1.5" aria-hidden="true">·</span>
                                <span>
                                  Sent by <strong className="text-white font-semibold">{track.requestedBy}</strong>
                                </span>
                              </>
                            )}
                          </p>
                        </div>
                      </div>

                      {isAdmin && track.youtubeUrl && (
                        <div className="rounded-md border border-[#F5DF00]/25 bg-[#121216] px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="text-[11px] text-zinc-400">
                              Sent by <span className="text-white font-medium">{track.requestedBy}</span>
                            </div>
                            <a
                              href={track.youtubeUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="block font-mono text-xs text-[#F5DF00] hover:underline break-all sm:truncate"
                            >
                              {track.youtubeUrl}
                            </a>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <CopyLinkButton url={track.youtubeUrl} label={track.title} compact />
                            <a
                              href={track.youtubeUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={`Open ${track.title} on YouTube Music`}
                              className="p-2 min-w-[34px] min-h-[34px] rounded border border-white/10 text-zinc-400 hover:text-white hover:bg-white/[0.06] transition-colors inline-flex items-center justify-center"
                            >
                              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                            </a>
                          </div>
                        </div>
                      )}

                      {track.dedication && isAdmin && (
                        <p className="text-xs text-zinc-400 italic">“{track.dedication}”</p>
                      )}

                      {timing && (
                        <div className="flex flex-wrap items-center gap-3 pt-0.5 text-xs">
                          <span className="inline-flex items-center gap-1 font-mono text-[#F5DF00] tabular-nums">
                            <Clock className="w-3 h-3" aria-hidden="true" />
                            {songsAheadInQueue === 0
                              ? 'Up next (0 songs before this)'
                              : `${songsAheadInQueue} ${songsAheadInQueue === 1 ? 'song' : 'songs'} before this`}
                          </span>

                          {timing.tracksAhead.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedTrackId((prev) => (prev === track.id ? null : track.id))
                              }
                              aria-expanded={isExpanded}
                              className="inline-flex items-center gap-1 text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
                            >
                              <span>
                                {isExpanded
                                  ? 'Hide songs ahead'
                                  : `~${formatWaitTime(timing.waitSeconds)} wait`}
                              </span>
                              {isExpanded ? (
                                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                              )}
                            </button>
                          )}
                        </div>
                      )}

                      {isAdmin && (
                        <div className="flex flex-wrap items-center gap-2 pt-2.5 mt-2 border-t border-white/[0.06]">
                          <span className="text-[11px] font-medium text-zinc-500 mr-1">
                            Admin Controls:
                          </span>
                          {track.status === 'pending' ? (
                            <button
                              type="button"
                              onClick={() => onDjApprove(track.id, 'approved')}
                              aria-label={`Approve ${track.title}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 text-xs font-medium hover:bg-emerald-500/20 transition-colors cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Approve</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onDjApprove(track.id, 'pending')}
                              aria-label={`Set ${track.title} to pending`}
                              className="px-2.5 py-1.5 min-h-[34px] rounded border border-white/12 text-zinc-300 text-xs hover:bg-white/[0.06] transition-colors cursor-pointer"
                            >
                              Set Pending
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => onDjPlayNow(track.id)}
                            aria-label={`Play ${track.title} now`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded bg-[#F5DF00] text-[#0A0A0C] text-xs font-semibold hover:bg-[#ffe81a] transition-colors cursor-pointer"
                          >
                            <Play className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Play Now</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => onDjRemove(track.id)}
                            aria-label={`Remove ${track.title} from queue`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded border border-red-500/30 text-red-300 text-xs hover:bg-red-500/15 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Remove</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Expandable "What plays before this track" breakdown */}
                  {isExpanded && timing && timing.tracksAhead.length > 0 && (
                    <div className="mt-3 pt-3 border-t border-white/[0.08]">
                      <div className="text-xs font-medium text-zinc-400 mb-2">
                        Playing before “{track.title}” (~{formatWaitTime(timing.waitSeconds)}):
                      </div>
                      <ol className="space-y-1.5 text-xs">
                        {timing.tracksAhead.map((ahead, idx) => (
                          <li
                            key={ahead.id}
                            className="flex items-center justify-between gap-3 text-zinc-300"
                          >
                            <div className="min-w-0 flex items-center gap-2">
                              <span className="font-mono text-zinc-500 tabular-nums w-8 shrink-0">
                                {ahead.isNowPlaying ? 'NOW' : `#${idx}`}
                              </span>
                              <span className="truncate text-zinc-100">{ahead.title}</span>
                              <span className="text-zinc-500 truncate hidden sm:inline">
                                — {ahead.artist}
                              </span>
                            </div>
                            <span className="font-mono text-zinc-400 tabular-nums shrink-0">
                              {ahead.isNowPlaying
                                ? `${formatDuration(ahead.waitContributionSec)} left`
                                : formatDuration(ahead.waitContributionSec)}
                            </span>
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </section>

      {/* Recently Played Section (Admin Studio Log) */}
      {isAdmin && (
        <section
          id="recently-played"
          aria-label="Recently Played"
          className="rounded-xl border border-white/[0.08] bg-[#121216] p-5 sm:p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-white/[0.08]">
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                Recently Played
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Last {RECENTLY_PLAYED_LIMIT} songs played on air or removed from the queue.
              </p>
            </div>
            <span className="font-mono text-xs text-zinc-400 tabular-nums">
              {Math.min(RECENTLY_PLAYED_LIMIT, station.history.length)} / {RECENTLY_PLAYED_LIMIT} songs
            </span>
          </div>

          {station.history.length === 0 ? (
            <p className="text-xs text-zinc-400 py-2">
              Songs removed from the queue or played earlier will appear here.
            </p>
          ) : (
            <ol className="divide-y divide-white/[0.06]" data-testid="recently-played-list">
              {station.history.slice(0, RECENTLY_PLAYED_LIMIT).map((item, idx) => (
                <li
                  key={`${item.id}-${item.playedAt}`}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex items-start gap-3 flex-1">
                    <span className="font-mono text-xs text-zinc-500 tabular-nums w-5 shrink-0 pt-0.5">
                      {idx + 1}.
                    </span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-sm font-medium text-zinc-100 break-words">
                        {item.title}
                      </div>
                      <div className="text-xs text-zinc-400 flex flex-wrap items-center gap-1.5">
                        <span>{item.artist}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          Sent by <strong className="text-zinc-200 font-medium">{item.requestedBy}</strong>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{formatDuration(item.durationSec)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="text-zinc-300 tabular-nums">
                          {formatTimeAgo(item.playedAt, nowMs)}
                        </span>
                      </div>
                      {item.youtubeUrl && (
                        <a
                          href={item.youtubeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block font-mono text-xs text-[#F5DF00] hover:underline break-all sm:truncate"
                        >
                          {item.youtubeUrl}
                        </a>
                      )}
                    </div>
                  </div>
                  {item.youtubeUrl && (
                    <div className="self-start sm:self-center shrink-0">
                      <CopyLinkButton url={item.youtubeUrl} label={item.title} compact />
                    </div>
                  )}
                </li>
              ))}
            </ol>
          )}
        </section>
      )}
    </div>
  );
}
