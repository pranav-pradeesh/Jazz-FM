import { useLayoutEffect, useRef } from 'react';
import { gsap } from 'gsap';

interface LoadingScreenProps {
  /** Called when the splash intro has finished and it can be faded out. */
  onDone: () => void;
}

/**
 * Branded splash shown on open. The Jazz FM logo is a vectorized SVG
 * (`public/assets/jazzfm-logo.svg`) animated with a GSAP timeline.
 * After it completes, `onDone` fires and the parent reveals the app
 * (which still shows its skeleton until live station data arrives).
 */
export function LoadingScreen({ onDone }: LoadingScreenProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const logoRef = useRef<HTMLImageElement | null>(null);
  const ringRef = useRef<HTMLSpanElement | null>(null);
  const labelRef = useRef<HTMLParagraphElement | null>(null);
  const doneRef = useRef(false);
  // Keep latest callback in a ref so a changing `onDone` identity (parent
  // re-render) never restarts/rebuilds the timeline.
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useLayoutEffect(() => {
    const prefersReducedMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)'
    ).matches;

    const ctx = gsap.context(() => {
      const finish = () => {
        if (doneRef.current) return;
        doneRef.current = true;
        onDoneRef.current();
      };

      if (prefersReducedMotion) {
        gsap.set([logoRef.current, ringRef.current, labelRef.current], {
          opacity: 1,
          scale: 1,
          clearProps: 'transform',
        });
        const tl = gsap.timeline({ onComplete: finish });
        tl.to(rootRef.current, { opacity: 1, duration: 0.01 });
        tl.to(rootRef.current, { opacity: 1, duration: 0.4, delay: 0.3 });
        return;
      }

      const tl = gsap.timeline({ defaults: { ease: 'power3.out' } });

      tl.set(rootRef.current, { opacity: 1 });

      // Logo reveal: scale up + fade + slight rise.
      tl.fromTo(
        logoRef.current,
        { opacity: 0, scale: 0.6, y: 16, filter: 'blur(8px)' },
        { opacity: 1, scale: 1, y: 0, filter: 'blur(0px)', duration: 0.9 }
      );

      // Pulsing accent ring around the logo.
      tl.fromTo(
        ringRef.current,
        { opacity: 0, scale: 0.7 },
        { opacity: 1, scale: 1, duration: 0.5 },
        '-=0.5'
      );

      // Subtle continuous pulse while "loading".
      tl.to(
        ringRef.current,
        { scale: 1.06, opacity: 0.55, duration: 0.9, repeat: 1, yoyo: true, ease: 'sine.inOut' },
        '+=0.05'
      );

      // Wordmark.
      tl.fromTo(
        labelRef.current,
        { opacity: 0, letterSpacing: '0.4em', y: 8 },
        { opacity: 1, letterSpacing: '0.18em', y: 0, duration: 0.6 },
        '-=0.9'
      );

      // Hold, then signal parent to fade splash out to skeleton/app.
      tl.to({}, { duration: 0.45 });
      tl.add(finish);
    }, rootRef);

    return () => ctx.revert();
    // Run once; `onDone` is read from a ref to avoid restarting on parent re-renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      ref={rootRef}
      role="status"
      aria-label="Loading Jazz FM"
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-[#0A0A0C]"
      style={{ opacity: 0 }}
    >
      <div className="relative flex items-center justify-center">
        <span
          ref={ringRef}
          aria-hidden="true"
          className="pointer-events-none absolute h-44 w-44 rounded-full border-2 border-[#F5DF00]/60 sm:h-52 sm:w-52"
          style={{ opacity: 0 }}
        />
        <img
          ref={logoRef}
          src="/assets/jazzfm-logo.svg"
          alt="Jazz FM"
          width={180}
          height={180}
          className="relative h-36 w-36 select-none sm:h-44 sm:w-44"
          style={{ opacity: 0 }}
          draggable={false}
        />
      </div>
      <p
        ref={labelRef}
        className="mt-6 text-xs font-semibold uppercase tracking-[0.18em] text-[#F4F4F6]/80"
        style={{ opacity: 0 }}
      >
        Jazz FM
      </p>
    </div>
  );
}
