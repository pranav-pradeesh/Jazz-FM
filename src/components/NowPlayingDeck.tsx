import { ExternalLink, Radio, SkipForward, Users } from 'lucide-react';
import {
  formatDuration,
  getRemainingSeconds,
  Station,
} from '../shared/queueLogic';
import { ConnectionState } from '../hooks/useStationSocket';
import { CopyLinkButton } from './CopyLinkButton';
import { StatusTag } from './StatusTag';

interface NowPlayingDeckProps {
  station: Station;
  nowMs: number;
  connectionState: ConnectionState;
  isAdmin: boolean;
  onAdvanceQueue: () => void;
  onToggleRequests: () => void;
}

export function NowPlayingDeck({
  station,
  nowMs,
  connectionState,
  isAdmin,
  onAdvanceQueue,
  onToggleRequests,
}: NowPlayingDeckProps) {
  const np = station.nowPlaying;
  const remainingSec = getRemainingSeconds(np, nowMs);
  const elapsedSec = np ? Math.min(np.durationSec, Math.max(0, np.durationSec - remainingSec)) : 0;
  const progressRatio = np && np.durationSec > 0 ? Math.min(1, Math.max(0, elapsedSec / np.durationSec)) : 0;

  return (
    <section
      id="live-deck"
      aria-label="Currently Playing on Station"
      className="rounded-xl border border-white/[0.08] bg-[#121216] p-5 sm:p-6"
    >
      <div className="flex flex-col md:flex-row md:items-start gap-5 sm:gap-6">
        {/* Current song cover, falling back to station logo */}
        <div className="w-full md:w-48 lg:w-56 shrink-0">
          {(np?.coverUrl || station.logoUrl) ? (
            <div className="w-full h-36 sm:h-40 md:h-auto md:aspect-square rounded-lg bg-black border border-white/10 overflow-hidden flex items-center justify-center p-3">
              <img
                src={(np?.coverUrl || station.logoUrl) || undefined}
                alt={np?.coverUrl ? `${np.title} cover art` : `${station.name} ${station.frequency} FM official broadcast logo`}
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain"
              />
            </div>
          ) : (
            <div className="w-full h-36 sm:h-40 md:h-auto md:aspect-square rounded-lg bg-[#0A0A0C] border border-white/10 p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <Radio className="w-5 h-5" style={{ color: station.accentHex }} aria-hidden="true" />
                <span className="font-mono text-xs text-zinc-400 tabular-nums">{station.city}</span>
              </div>
              <div>
                <div
                  className="font-mono text-3xl font-semibold tracking-tight tabular-nums"
                  style={{ color: station.accentHex }}
                >
                  {station.frequency}
                </div>
                <div className="text-xs text-zinc-400 mt-1">{station.genre}</div>
              </div>
            </div>
          )}
        </div>

        {/* Live Broadcast Console Info */}
        <div className="flex-1 min-w-0 flex flex-col justify-between gap-4">
          {isAdmin && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                <span className="font-semibold text-zinc-100">{station.name}</span>
                {station.frequency && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{station.frequency} FM</span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span>{station.showName}</span>
              </div>

              <div className="flex items-center gap-4 text-xs text-zinc-400">
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <Users className="w-3.5 h-3.5 text-zinc-400" aria-hidden="true" />
                  <span>{station.listenerCount} tuned in</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      connectionState === 'connected'
                        ? 'bg-emerald-400'
                        : 'bg-amber-400 animate-pulse'
                    }`}
                    aria-hidden="true"
                  />
                  <span>{connectionState === 'connected' ? 'Live Sync' : 'Reconnecting'}</span>
                </span>
              </div>
            </div>
          )}

          {np ? (
            <>
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-3">
                  <StatusTag status="playing" />
                  {isAdmin && (
                    <span className="text-xs text-zinc-300">
                      Sent by <span className="text-white font-semibold">{np.requestedBy}</span>
                    </span>
                  )}
                </div>

                <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white break-words">
                  {np.title}
                </h1>
                <p className="text-base text-zinc-300 break-words">{np.artist}</p>

                {np.dedication && (
                  <p className="text-sm text-zinc-400 italic">“{np.dedication}”</p>
                )}
              </div>

              {/* Progress Bar + Time Remaining */}
              <div className="space-y-2 pt-1">
                <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
                  <div
                    className="h-full w-full origin-left rounded-full transition-transform duration-500 ease-out"
                    style={{
                      backgroundColor: station.accentHex,
                      transform: `scaleX(${progressRatio})`,
                    }}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-mono text-zinc-400 tabular-nums">
                  <span>
                    {formatDuration(elapsedSec)} / {formatDuration(np.durationSec)}
                  </span>
                  <span className="text-zinc-200">
                    {formatDuration(remainingSec)} remaining before next track
                  </span>
                </div>
              </div>

              {/* What's next */}
              {station.queue.length > 0 && (
                <div className="mt-3 rounded-lg border border-white/[0.08] bg-[#0A0A0C] p-3 flex items-center gap-3">
                  {station.queue[0].coverUrl ? (
                    <img
                      src={station.queue[0].coverUrl}
                      alt=""
                      className="w-9 h-9 rounded object-cover shrink-0"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <span className="w-9 h-9 rounded bg-white/[0.06] shrink-0" aria-hidden="true" />
                  )}
                  <div className="min-w-0">
                    <div className="text-[10px] uppercase tracking-wider text-zinc-400">What's next</div>
                    <div className="text-sm text-white truncate">{station.queue[0].title}</div>
                    <div className="text-xs text-zinc-400 truncate">{station.queue[0].artist}</div>
                  </div>
                </div>
              )}

              {/* Laptop Playback Link + Admin Deck Actions */}
              {isAdmin && (
                <div className="pt-3 border-t border-white/[0.08] space-y-3">
                  {np.youtubeUrl && (
                    <div className="rounded-lg border border-[#F5DF00]/25 bg-[#0A0A0C] p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="text-[11px] uppercase tracking-wider text-zinc-400">
                          Sent by <span className="text-white font-semibold normal-case tracking-normal">{np.requestedBy}</span>
                        </div>
                        <a
                          href={np.youtubeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block font-mono text-xs text-[#F5DF00] hover:underline truncate"
                        >
                          {np.youtubeUrl}
                        </a>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <CopyLinkButton url={np.youtubeUrl} label={np.title} />
                        <a
                          href={np.youtubeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded border border-white/12 text-xs font-medium text-zinc-300 hover:text-white hover:bg-white/[0.05] transition-colors whitespace-nowrap shrink-0"
                        >
                          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Open on YouTube Music</span>
                        </a>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={onToggleRequests}
                      className="px-3 py-2 min-h-[40px] rounded border border-white/15 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {station.requestsOpen ? 'Pause Requests' : 'Resume Requests'}
                    </button>
                    <button
                      type="button"
                      onClick={onAdvanceQueue}
                      disabled={station.queue.length === 0}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded bg-[#F5DF00] text-[#0A0A0C] text-xs font-semibold hover:bg-[#ffe81a] disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <SkipForward className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Play Next Track</span>
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="py-6 space-y-3">
              <h1 className="font-display text-2xl font-bold text-white">
                Nothing Playing Right Now
              </h1>
              <p className="text-sm text-zinc-400">
                Send a YouTube Music link in Request Track to queue the next song on {station.name}.
              </p>
              {isAdmin && station.queue.length > 0 && (
                <button
                  type="button"
                  onClick={onAdvanceQueue}
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded bg-[#F5DF00] text-[#0A0A0C] text-xs font-semibold hover:bg-[#ffe81a] transition-colors cursor-pointer"
                >
                  <SkipForward className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Play Top Queued Track</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
