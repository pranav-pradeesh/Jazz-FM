import { ChangeEvent, CSSProperties, memo, useCallback, useEffect, useRef, useState } from 'react';
import { Radio, Volume2, VolumeX } from 'lucide-react';

interface LiveStreamPlayerProps {
  /** Station display name shown in the player. */
  stationName?: string;
  /** Accent color for the equalizer. */
  accentHex?: string;
}

interface StreamStatusResponse {
  live?: boolean;
  streamUrl?: string;
  checkedAt?: number;
}

/** Same-origin audio proxy (server fetches the upstream live stream). */
const AUDIO_SRC = '/api/stream-proxy';

/** Number of bars in the audio visualizer. */
const EQ_BAR_COUNT = 28;
const STATUS_POLL_MS = 15000;
const RECONNECT_DELAY_MS = 3000;

/**
 * Deterministic pseudo-random bar shapes used by the *fallback* repeating
 * animation (shown when live but no audio samples are readable yet).
 */
const FALLBACK_BARS = Array.from({ length: EQ_BAR_COUNT }, (_, i) => {
  const scale = 0.35 + (((i * 37) % 11) / 10) * 0.5; // 0.35 – 0.85
  const duration = 0.7 + ((i * 53) % 7) / 10; // 0.7s – 1.3s
  const delay = -((i % 8) * 0.13); // staggered negative delays, looping
  return { scale, duration, delay };
});

/** Map FFT frequency bins onto N bars (slight low-end emphasis). */
function mapBars(data: Uint8Array, count: number): number[] {
  const out = new Array<number>(count).fill(0);
  const binCount = data.length;
  for (let i = 0; i < count; i++) {
    const start = Math.floor(Math.pow(i / count, 1.4) * binCount);
    const end = Math.max(start + 1, Math.floor(Math.pow((i + 1) / count, 1.4) * binCount));
    let sum = 0;
    let n = 0;
    for (let j = start; j < end && j < binCount; j++) {
      sum += data[j];
      n++;
    }
    out[i] = n ? sum / n / 255 : 0;
  }
  return out;
}

/**
 * Live FM stream player.
 *
 * Connects an <audio> element to the same-origin `/api/stream-proxy` (which
 * streams our external live FM source) and renders a REAL, audio-reactive
 * equalizer driven by the Web Audio API `AnalyserNode` — bar heights follow
 * actual frequency bands and react to the beat. No play/pause button; it
 * plays automatically on startup. A repeating CSS animation is the fallback
 * when the stream is live but no audio samples are readable.
 */
export const LiveStreamPlayer = memo(function LiveStreamPlayer({
  stationName = 'Jazz FM',
  accentHex = '#F5DF00',
}: LiveStreamPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const wantsPlayRef = useRef(true);
  const isLiveRef = useRef(false);
  const autoMutedRef = useRef(false);
  const armUnmuteRef = useRef<(() => void) | null>(null);

  // Web Audio graph
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const dataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const rafRef = useRef<number | null>(null);
  const bassAvgRef = useRef(0);
  const beatPulseRef = useRef(0);

  const [isLive, setIsLive] = useState(false);
  const [statusChecked, setStatusChecked] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const isPlayingRef = useRef(false);
  const [volume, setVolume] = useState(0.85);
  const [muted, setMuted] = useState(false);

  // Visualizer output. `realAudio` toggles a class; per-frame bar heights are
  // written straight to the DOM (no React state) to avoid 60fps re-renders.
  const [realAudio, setRealAudio] = useState(false);
  const eqRef = useRef<HTMLDivElement | null>(null);
  const barElsRef = useRef<(HTMLSpanElement | null)[]>([]);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  // --- Liveness polling -----------------------------------------------------
  const refreshLiveStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/stream-status', { cache: 'no-store' });
      if (!res.ok) throw new Error(`stream-status ${res.status}`);
      const data = (await res.json()) as StreamStatusResponse;
      setIsLive(Boolean(data.live));
    } catch {
      setIsLive(false);
    } finally {
      setStatusChecked(true);
    }
  }, []);

  useEffect(() => {
    void refreshLiveStatus();
    const id = window.setInterval(() => void refreshLiveStatus(), STATUS_POLL_MS);
    return () => window.clearInterval(id);
  }, [refreshLiveStatus]);

  // --- On a user gesture anywhere, lift the automatic muted-autoplay fallback.
  const armUnmuteOnGesture = useCallback(() => {
    if (armUnmuteRef.current) return;
    const handler = (e: Event) => {
      // Ignore gestures on our own controls (mute/volume) to avoid fighting them.
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-no-unmute]')) return;
      const audio = audioRef.current;
      if (audio && autoMutedRef.current) {
        autoMutedRef.current = false;
        audio.muted = false;
        setMuted(false);
        void audio.play().catch(() => {});
      }
      void audioCtxRef.current?.resume().catch(() => {});
      armUnmuteRef.current?.();
      armUnmuteRef.current = null;
    };
    armUnmuteRef.current = () => {
      window.removeEventListener('pointerdown', handler);
      window.removeEventListener('keydown', handler);
      window.removeEventListener('touchstart', handler);
    };
    window.addEventListener('pointerdown', handler);
    window.addEventListener('keydown', handler);
    window.addEventListener('touchstart', handler);
  }, []);

  // Automatically play the live stream. No user gesture required for muted
  // autoplay; audible autoplay is attempted first, then we fall back to muted.
  const tryPlay = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio) return;
    wantsPlayRef.current = true;
    try {
      await audio.play();
    } catch (err: unknown) {
      const name = (err as { name?: string } | null)?.name;
      if (name === 'NotAllowedError') {
        try {
          autoMutedRef.current = true;
          audio.muted = true;
          setMuted(true);
          await audio.play();
          armUnmuteOnGesture();
        } catch {
          /* still can't autoplay; nothing more to do */
        }
      }
    }
  }, [armUnmuteOnGesture]);

  // --- Web Audio graph + metering -------------------------------------------
  const ensureAudioGraph = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || sourceRef.current) return;
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    try {
      const ctx = new Ctx();
      const source = ctx.createMediaElementSource(audio);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.8;
      source.connect(analyser);
      analyser.connect(ctx.destination); // keep audio audible!
      audioCtxRef.current = ctx;
      sourceRef.current = source;
      analyserRef.current = analyser;
      dataRef.current = new Uint8Array(analyser.frequencyBinCount);
      void ctx.resume().catch(() => {});
    } catch {
      /* tainted or unsupported; fall back to repeating animation */
    }
  }, []);

  const stopMeter = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const startMeter = useCallback(() => {
    if (rafRef.current !== null) return;
    const tick = () => {
      const analyser = analyserRef.current;
      const data = dataRef.current;
      if (analyser && data) {
        analyser.getByteFrequencyData(data);
        const next = mapBars(data, EQ_BAR_COUNT);

        // Beat detection from low-frequency energy vs. running average.
        const bassBins = Math.max(1, Math.floor(data.length * 0.1));
        let bassSum = 0;
        for (let i = 0; i < bassBins; i++) bassSum += data[i];
        const bass = bassSum / bassBins / 255;
        const avg = bassAvgRef.current;
        bassAvgRef.current = avg * 0.94 + bass * 0.06;
        const isBeat = bass > 0.12 && bass > avg * 1.3;
        beatPulseRef.current = isBeat ? 1 : beatPulseRef.current * 0.88;

        const hasEnergy = next.some((v) => v > 0.02);
        const activeNow = isLiveRef.current || isPlayingRef.current;
        const reactiveNow = activeNow && hasEnergy;

        // Drive bar heights directly on the DOM nodes (no React re-render).
        const bars = barElsRef.current;
        if (reactiveNow) {
          for (let i = 0; i < EQ_BAR_COUNT; i++) {
            const el = bars[i];
            if (!el) continue;
            const level = next[i] ?? 0;
            const scaleY = Math.max(
              0.06,
              Math.min(1.15, level * 1.1 + level * beatPulseRef.current * 0.5 + 0.06)
            );
            el.style.transform = `scaleY(${scaleY})`;
          }
        } else {
          for (let i = 0; i < EQ_BAR_COUNT; i++) {
            const el = bars[i];
            if (el) el.style.transform = '';
          }
        }
        eqRef.current?.style.setProperty('--eq-beat', beatPulseRef.current.toFixed(3));

        // Only trigger a React update when the reactive state actually flips.
        setRealAudio((prev) => (prev === hasEnergy ? prev : hasEnergy));
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, []);

  // --- Live stream reconnection --------------------------------------------
  const scheduleReconnect = useCallback(() => {
    if (!isLiveRef.current) return;
    clearReconnectTimer();
    reconnectTimerRef.current = window.setTimeout(() => {
      const audio = audioRef.current;
      if (!audio) return;
      audio.load();
      void audioCtxRef.current?.resume().catch(() => {});
      void tryPlay();
    }, RECONNECT_DELAY_MS);
  }, [clearReconnectTimer, tryPlay]);

  useEffect(() => {
    isLiveRef.current = isLive;
  }, [isLive]);

  // --- Audio element wiring -------------------------------------------------
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const onPlaying = () => {
      isPlayingRef.current = true;
      setIsPlaying(true);
      clearReconnectTimer();
      ensureAudioGraph();
      void audioCtxRef.current?.resume().catch(() => {});
      startMeter();
    };
    const onPause = () => { isPlayingRef.current = false; setIsPlaying(false); };
    const onCanPlay = () => void tryPlay();
    const onEnded = () => {
      isPlayingRef.current = false;
      setIsPlaying(false);
      scheduleReconnect(); // live streams shouldn't end; re-attach if we're still live
    };
    const onError = () => {
      isPlayingRef.current = false;
      setIsPlaying(false);
      setRealAudio(false);
      scheduleReconnect();
      void refreshLiveStatus();
    };

    audio.addEventListener('playing', onPlaying);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('canplay', onCanPlay);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    return () => {
      audio.removeEventListener('playing', onPlaying);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('canplay', onCanPlay);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
    };
  }, [scheduleReconnect, refreshLiveStatus, clearReconnectTimer, tryPlay, ensureAudioGraph, startMeter]);

  // Keep volume/mute applied to the element.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = volume;
    audio.muted = muted;
  }, [volume, muted]);

  // Automatically play in startup, and (re)try when the stream is live.
  useEffect(() => {
    void tryPlay();
  }, [tryPlay]);

  useEffect(() => {
    if (isLive) void tryPlay();
  }, [isLive, tryPlay]);

  // Cleanup on unmount.
  useEffect(() => {
    return () => {
      clearReconnectTimer();
      stopMeter();
      armUnmuteRef.current?.();
      armUnmuteRef.current = null;
      const audio = audioRef.current;
      if (audio) {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      }
      void audioCtxRef.current?.close().catch(() => {});
      audioCtxRef.current = null;
      analyserRef.current = null;
      sourceRef.current = null;
      dataRef.current = null;
    };
  }, [clearReconnectTimer, stopMeter]);

  // --- Controls -------------------------------------------------------------
  const toggleMuted = () => {
    autoMutedRef.current = false;
    setMuted((prev) => !prev);
  };

  const onVolumeChange = (e: ChangeEvent<HTMLInputElement>) => {
    const next = Number(e.target.value);
    setVolume(next);
    if (next > 0 && muted) setMuted(false);
  };

  // --- Visualizer -----------------------------------------------------------
  // A repeating animation when live; real frequency/beat-reactive when we can
  // read audio samples.
  const streamingLive = isLive || isPlaying;
  const active = streamingLive;
  const reactive = active && realAudio;
  const statusLabel = !statusChecked
    ? 'Syncing'
    : streamingLive
      ? 'Live'
      : 'Offline';

  return (
    <section
      id="live-deck"
      aria-label="Live streaming"
      className="rounded-xl border border-white/[0.08] bg-[#121216] p-5 sm:p-6"
    >
      <div className="flex flex-col lg:flex-row lg:items-center gap-5 sm:gap-6">
        {/* Identity + live status */}
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-zinc-400">
              <Radio className="w-3.5 h-3.5" style={{ color: accentHex }} aria-hidden="true" />
              Live Stream
            </span>
            <span
              role="status"
              aria-live="polite"
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider ${
                streamingLive
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                  : 'border-white/10 bg-white/[0.04] text-zinc-400'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  streamingLive ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-500'
                }`}
                aria-hidden="true"
              />
              {statusLabel}
            </span>
          </div>

          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white break-words">
            {stationName}
          </h1>
          <p className="text-sm text-zinc-400">
            {streamingLive
              ? 'Audio is streaming live right now.'
              : statusChecked
                ? 'The live stream is offline. Check back soon.'
                : 'Syncing…'}
          </p>
        </div>

        {/* Audio visualizer — bar heights driven directly on the DOM in RAF */}
        <div
          ref={eqRef}
          className={`live-eq ${active ? 'live-eq--active' : ''} ${reactive ? 'live-eq--reactive' : ''}`}
          style={{ '--eq-color': accentHex } as CSSProperties}
          aria-hidden="true"
        >
          {FALLBACK_BARS.map((fb, i) => (
            <span
              key={i}
              className="live-eq__bar"
              ref={(el) => { barElsRef.current[i] = el; }}
              style={
                {
                  '--eq-scale': fb.scale,
                  '--eq-duration': `${fb.duration}s`,
                  '--eq-delay': `${fb.delay}s`,
                } as CSSProperties
              }
            />
          ))}
        </div>

        {/* No play/pause button — plays automatically. Mute + volume only. */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            data-no-unmute
            onClick={toggleMuted}
            aria-label={muted ? 'Unmute' : 'Mute'}
            aria-pressed={muted}
            className="inline-flex items-center justify-center w-10 h-10 rounded-lg border border-white/12 text-zinc-300 hover:text-white hover:bg-white/[0.05] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F5DF00]"
          >
            {muted || volume === 0 ? (
              <VolumeX className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Volume2 className="w-4 h-4" aria-hidden="true" />
            )}
          </button>

          <label className="hidden sm:flex items-center gap-2 text-zinc-400">
            <span className="sr-only">Volume</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={muted ? 0 : volume}
              onChange={onVolumeChange}
              data-no-unmute
              aria-label="Volume"
              className="w-20 accent-[#F5DF00] cursor-pointer"
            />
          </label>
        </div>
      </div>

      {/* Actual audio element — same-origin proxy so Web Audio can read samples. */}
      <audio
        ref={audioRef}
        src={AUDIO_SRC}
        preload="auto"
        aria-hidden="true"
        className="hidden"
      />
    </section>
  );
});
