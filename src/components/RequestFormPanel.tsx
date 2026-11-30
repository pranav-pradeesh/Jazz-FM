import { FormEvent, RefObject, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Clock, Link2 } from 'lucide-react';
import {
  computeTotalQueueWaitSeconds,
  computeTrackQueueTimings,
  extractYouTubeVideoId,
  formatDuration,
  formatWaitTime,
  RequestValidationErrors,
  SongRequestInput,
  Station,
  validateSongRequest,
} from '../shared/queueLogic';
import { SubmitRequestResponse } from '../hooks/useStationSocket';
import { StatusTag } from './StatusTag';
import { CopyLinkButton } from './CopyLinkButton';

interface RequestFormPanelProps {
  station: Station;
  clientId: string;
  nowMs: number;
  isAdmin: boolean;
  titleInputRef: RefObject<HTMLInputElement | null>;
  onSubmitRequest: (input: SongRequestInput) => Promise<SubmitRequestResponse>;
}

interface DetectedTrackInfo {
  videoId: string;
  durationSec: number | null;
  title: string | null;
  artist: string | null;
}

export function RequestFormPanel({
  station,
  clientId,
  nowMs,
  isAdmin,
  titleInputRef,
  onSubmitRequest,
}: RequestFormPanelProps) {
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [requestedBy, setRequestedBy] = useState('');
  const [dedication, setDedication] = useState('');
  const [detectedDurationSec, setDetectedDurationSec] = useState<number | null>(null);
  const [detectedInfo, setDetectedInfo] = useState<DetectedTrackInfo | null>(null);
  const [detectingMeta, setDetectingMeta] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<RequestValidationErrors>({});
  const [formBannerError, setFormBannerError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [showAheadList, setShowAheadList] = useState(false);

  useEffect(() => {
    const videoId = extractYouTubeVideoId(youtubeUrl);
    if (!videoId) {
      setDetectedDurationSec(null);
      setDetectedInfo(null);
      setDetectingMeta(false);
      return;
    }

    let cancelled = false;
    setDetectingMeta(true);

    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/youtube-metadata?url=${encodeURIComponent(youtubeUrl.trim())}`);
        if (!res.ok || cancelled) {
          if (!cancelled) setDetectingMeta(false);
          return;
        }
        const payload = (await res.json()) as {
          ok?: boolean;
          metadata?: DetectedTrackInfo;
        };
        if (cancelled) return;
        const meta = payload.metadata ?? null;
        setDetectedInfo(meta);
        setDetectedDurationSec(meta?.durationSec ?? null);
        if (meta?.title) {
          setTitle((prev) => (prev.trim() ? prev : meta.title!));
        }
        if (meta?.artist) {
          setArtist((prev) => (prev.trim() ? prev : meta.artist!));
        }
      } catch {
        // Server still detects duration authoritatively on submit
      } finally {
        if (!cancelled) {
          setDetectingMeta(false);
        }
      }
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [youtubeUrl]);

  const waitSummary = useMemo(
    () => computeTotalQueueWaitSeconds(station, nowMs),
    [station, nowMs]
  );

  const timings = useMemo(
    () => computeTrackQueueTimings(station, nowMs),
    [station, nowMs]
  );

  // Track requests submitted by this browser session (either currently playing or waiting in queue)
  const myRequests = useMemo(() => {
    const items: Array<{
      id: string;
      title: string;
      artist: string;
      requestedBy: string;
      youtubeUrl?: string;
      status: 'pending' | 'approved' | 'playing';
      positionLabel: string;
      waitLabel: string;
      songsBeforeInQueue: number;
    }> = [];

    if (station.nowPlaying && station.nowPlaying.requesterId === clientId) {
      items.push({
        id: station.nowPlaying.id,
        title: station.nowPlaying.title,
        artist: station.nowPlaying.artist,
        requestedBy: station.nowPlaying.requestedBy,
        youtubeUrl: station.nowPlaying.youtubeUrl,
        status: 'playing',
        positionLabel: 'On Air Now',
        waitLabel: 'Playing live',
        songsBeforeInQueue: 0,
      });
    }

    for (const track of station.queue) {
      if (track.requesterId === clientId) {
        const t = timings[track.id];
        const songsBeforeInQueue = Math.max(0, (t?.position ?? 1) - 1);
        items.push({
          id: track.id,
          title: track.title,
          artist: track.artist,
          requestedBy: track.requestedBy,
          youtubeUrl: track.youtubeUrl,
          status: track.status,
          positionLabel: t ? `#${t.position} in Up Next` : 'In queue',
          waitLabel: t ? (t.waitSeconds === 0 ? 'Next up' : `~${formatWaitTime(t.waitSeconds)}`) : 'Queued',
          songsBeforeInQueue,
        });
      }
    }

    return items;
  }, [station.nowPlaying, station.queue, timings, clientId]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormBannerError(null);
    setSuccessMessage(null);
    setFieldErrors({});

    const localValidation = validateSongRequest({
      title,
      artist,
      youtubeUrl,
      requestedBy,
      dedication,
      durationSec: detectedDurationSec ?? undefined,
    });

    if (!localValidation.ok) {
      setFieldErrors(localValidation.errors);
      setFormBannerError('Please fix the highlighted request fields.');
      return;
    }

    setSubmitting(true);

    const res = await onSubmitRequest({
      title,
      artist,
      youtubeUrl,
      requestedBy,
      dedication,
      durationSec: detectedDurationSec ?? undefined,
    });

    setSubmitting(false);

    if (!res.ok) {
      if (res.errors) {
        setFieldErrors(res.errors as RequestValidationErrors);
      }
      setFormBannerError(res.error || 'Please review the highlighted fields.');
      return;
    }

    setSuccessMessage(
      `Added "${res.track?.title ?? title}" to the request list.`
    );
    setTitle('');
    setArtist('');
    setYoutubeUrl('');
    setDedication('');
    setDetectedDurationSec(null);
    setDetectedInfo(null);
  };

  const songsAheadCount = station.queue.length;

  return (
    <section
      id="request-dashboard"
      aria-label="Request a Track"
      className="rounded-xl border border-white/[0.08] bg-[#121216] p-5 sm:p-6 space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-white/[0.08]">
        <div>
          <h2 className="font-display text-xl font-bold text-white">
            Request Track
          </h2>
          <p className="text-sm text-zinc-400 mt-1">
            Add your name and YouTube Music link to join the queue.
          </p>
        </div>

        {isAdmin && (
          <div className="sm:text-right shrink-0">
            <div className="text-xs text-zinc-400">Songs Before Yours</div>
            <div className="font-mono text-base font-semibold text-[#F5DF00] tabular-nums">
              {songsAheadCount === 0
                ? 'Next up'
                : `${songsAheadCount} ${songsAheadCount === 1 ? 'song' : 'songs'}`}
            </div>
          </div>
        )}
      </div>

      {/* How Many Songs Are Before Your Song (admins only — listeners don't see what's next) */}
      {isAdmin && (
      <div className="rounded-lg border border-white/[0.08] bg-[#0A0A0C] p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 text-xs text-zinc-300">
            <Clock className="w-4 h-4 text-[#F5DF00] shrink-0" aria-hidden="true" />
            <span>
              {songsAheadCount === 0 ? (
                station.nowPlaying ? (
                  <span>
                    <strong className="font-semibold text-white">0 songs</strong> in queue — plays after the current song
                  </span>
                ) : (
                  <span>
                    <strong className="font-semibold text-white">0 songs</strong> ahead — plays next
                  </span>
                )
              ) : (
                <span>
                  <strong className="font-semibold text-white tabular-nums">
                    {songsAheadCount}
                  </strong>{' '}
                  {songsAheadCount === 1 ? 'song' : 'songs'} in queue before a new request
                  {waitSummary.totalSeconds > 0 && (
                    <span className="text-zinc-400 tabular-nums">
                      {' '}(~{formatWaitTime(waitSummary.totalSeconds)})
                    </span>
                  )}
                </span>
              )}
            </span>
          </div>

          {waitSummary.aheadList.length > 0 && (
            <button
              type="button"
              onClick={() => setShowAheadList((v) => !v)}
              aria-expanded={showAheadList}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#F5DF00] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>{showAheadList ? 'Hide songs ahead' : 'View songs ahead'}</span>
              {showAheadList ? (
                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>
          )}
        </div>

        {showAheadList && waitSummary.aheadList.length > 0 && (
          <ol className="mt-3 pt-3 border-t border-white/[0.08] space-y-2 text-xs">
            {waitSummary.aheadList.map((item, idx) => (
              <li
                key={item.id}
                className="flex items-center justify-between gap-3 text-zinc-300"
              >
                <div className="min-w-0 flex items-center gap-2">
                  <span className="font-mono text-zinc-500 tabular-nums w-8 shrink-0">
                    {item.isNowPlaying ? 'NOW' : `#${idx}`}
                  </span>
                  <span className="truncate font-medium text-zinc-100">{item.title}</span>
                  <span className="text-zinc-500 truncate hidden sm:inline">
                    — {item.artist}
                  </span>
                </div>
                <span className="font-mono text-zinc-400 tabular-nums shrink-0">
                  {item.isNowPlaying
                    ? `${formatDuration(item.waitContributionSec)} left`
                    : formatDuration(item.waitContributionSec)}
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>
      )}

      {!station.requestsOpen && (
        <div
          role="status"
          className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200"
        >
          Requests are currently paused.
        </div>
      )}

      {/* Request Submission Form */}
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        <div>
          <label htmlFor="req-by" className="block text-xs font-medium text-zinc-300 mb-1.5">
            Your Name <span className="text-zinc-500 font-normal">(optional)</span>
          </label>
          <input
            ref={titleInputRef}
            id="req-by"
            type="text"
            value={requestedBy}
            onChange={(e) => {
              setRequestedBy(e.target.value);
              if (fieldErrors.requestedBy) setFieldErrors((p) => ({ ...p, requestedBy: undefined }));
            }}
            placeholder="Enter your name (optional)"
            aria-invalid={Boolean(fieldErrors.requestedBy)}
            className="w-full px-3.5 py-2.5 min-h-[42px] rounded-lg border border-white/12 bg-[#0A0A0C] text-base sm:text-sm text-white placeholder:text-zinc-500 focus:border-[#F5DF00] focus:outline-none"
          />
          {fieldErrors.requestedBy && (
            <p className="mt-1 text-xs text-red-400">{fieldErrors.requestedBy}</p>
          )}
        </div>

        <div>
          <label htmlFor="req-youtube-url" className="block text-xs font-medium text-zinc-300 mb-1.5">
            YouTube Music Link <span className="text-[#F5DF00]">*</span>
          </label>
          <div className="relative">
            <Link2
              className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              id="req-youtube-url"
              type="text"
              inputMode="url"
              required
              value={youtubeUrl}
              onChange={(e) => {
                setYoutubeUrl(e.target.value);
                if (fieldErrors.youtubeUrl) setFieldErrors((p) => ({ ...p, youtubeUrl: undefined }));
              }}
              placeholder="https://music.youtube.com/watch?v=..."
              aria-invalid={Boolean(fieldErrors.youtubeUrl)}
              className="w-full pl-10 pr-3.5 py-2.5 min-h-[42px] rounded-lg border border-white/12 bg-[#0A0A0C] font-mono text-sm sm:text-xs text-white placeholder:text-zinc-500 focus:border-[#F5DF00] focus:outline-none"
            />
          </div>
          {fieldErrors.youtubeUrl ? (
            <p className="mt-1 text-xs text-red-400">{fieldErrors.youtubeUrl}</p>
          ) : detectingMeta ? (
            <p className="mt-1 text-xs text-zinc-400">
              Detecting track length from YouTube link...
            </p>
          ) : detectedInfo?.durationSec ? (
            <p className="mt-1 text-xs text-emerald-300 font-mono tabular-nums">
              Detected track length: {formatDuration(detectedInfo.durationSec)}
            </p>
          ) : (
            <p className="mt-1 text-xs text-zinc-500">
              Track length is detected automatically from your YouTube or YouTube Music link.
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="req-title" className="block text-xs font-medium text-zinc-300 mb-1.5">
              Song Name (Optional)
            </label>
            <input
              id="req-title"
              type="text"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (fieldErrors.title) setFieldErrors((p) => ({ ...p, title: undefined }));
              }}
              placeholder="Auto-detected if blank"
              aria-invalid={Boolean(fieldErrors.title)}
              className="w-full px-3.5 py-2.5 min-h-[42px] rounded-lg border border-white/12 bg-[#0A0A0C] text-base sm:text-sm text-white placeholder:text-zinc-500 focus:border-[#F5DF00] focus:outline-none"
            />
            {fieldErrors.title && (
              <p className="mt-1 text-xs text-red-400">{fieldErrors.title}</p>
            )}
          </div>

          <div>
            <label htmlFor="req-artist" className="block text-xs font-medium text-zinc-300 mb-1.5">
              Artist / Channel (Optional)
            </label>
            <input
              id="req-artist"
              type="text"
              value={artist}
              onChange={(e) => {
                setArtist(e.target.value);
                if (fieldErrors.artist) setFieldErrors((p) => ({ ...p, artist: undefined }));
              }}
              placeholder="Auto-detected if blank"
              aria-invalid={Boolean(fieldErrors.artist)}
              className="w-full px-3.5 py-2.5 min-h-[42px] rounded-lg border border-white/12 bg-[#0A0A0C] text-base sm:text-sm text-white placeholder:text-zinc-500 focus:border-[#F5DF00] focus:outline-none"
            />
            {fieldErrors.artist && (
              <p className="mt-1 text-xs text-red-400">{fieldErrors.artist}</p>
            )}
          </div>
        </div>

        <div>
          <label htmlFor="req-note" className="block text-xs font-medium text-zinc-300 mb-1.5">
            Dedication / Note (Optional)
          </label>
          <input
            id="req-note"
            type="text"
            value={dedication}
            onChange={(e) => setDedication(e.target.value)}
            placeholder="Optional note"
            className="w-full px-3.5 py-2.5 min-h-[42px] rounded-lg border border-white/12 bg-[#0A0A0C] text-base sm:text-sm text-white placeholder:text-zinc-500 focus:border-[#F5DF00] focus:outline-none"
          />
        </div>

        {formBannerError && (
          <div
            role="alert"
            className="rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300"
          >
            {formBannerError}
          </div>
        )}

        {successMessage && (
          <div
            role="status"
            className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300"
          >
            {successMessage}
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3 pt-1">
          <button
            type="submit"
            disabled={submitting || !station.requestsOpen}
            className="w-full sm:w-auto px-5 py-2.5 min-h-[44px] rounded-lg bg-[#F5DF00] text-[#0A0A0C] text-sm font-semibold hover:bg-[#ffe81a] disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            {submitting ? 'Sending...' : 'Submit Request'}
          </button>

          {station.votingEnabled && (
            <span className="text-xs text-zinc-400">
              {station.autoApproveVotes}+ votes auto-approve
            </span>
          )}
        </div>
      </form>

      {/* Listener's Active Request Status Tracker */}
      {myRequests.length > 0 && (
        <div
          aria-label="Your Submitted Request Status"
          className="pt-4 border-t border-white/[0.08] space-y-2.5"
        >
          <h3 className="font-display text-sm font-semibold text-white">
            Your Request Status
          </h3>
          <div className="space-y-2">
            {myRequests.map((item) => (
              <div
                key={item.id}
                className="rounded-lg border border-white/[0.08] bg-[#0A0A0C] p-3 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-sm text-white break-words">{item.title}</span>
                    <StatusTag status={item.status} />
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                    {item.status === 'playing' ? (
                      <span className="font-mono text-[#F5DF00]">Playing now</span>
                    ) : isAdmin ? (
                      <>
                        <span className="font-mono font-semibold text-[#F5DF00] tabular-nums">
                          {item.songsBeforeInQueue === 0
                            ? '0 songs before your song (next up)'
                            : `${item.songsBeforeInQueue} ${item.songsBeforeInQueue === 1 ? 'song' : 'songs'} before your song`}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-zinc-300 tabular-nums">{item.positionLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-zinc-400 tabular-nums">{item.waitLabel}</span>
                      </>
                    ) : null}
                    {isAdmin && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          Sent by <strong className="text-zinc-200 font-medium">{item.requestedBy}</strong>
                        </span>
                      </>
                    )}
                  </div>
                  {isAdmin && item.youtubeUrl && (
                    <a
                      href={item.youtubeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1 block font-mono text-xs text-[#F5DF00] hover:underline truncate"
                    >
                      {item.youtubeUrl}
                    </a>
                  )}
                </div>
                {isAdmin && item.youtubeUrl && (
                  <CopyLinkButton url={item.youtubeUrl} label={item.title} compact />
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
