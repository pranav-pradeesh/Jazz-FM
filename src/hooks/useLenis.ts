import { useEffect } from 'react';
import Lenis from 'lenis';
import { gsap } from 'gsap';

/**
 * Smooth scrolling via Lenis, synced to GSAP's ticker.
 * Respects `prefers-reduced-motion`.
 */
export function useLenis(): void {
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const lenis = new Lenis({
      smoothWheel: !reducedMotion,
      syncTouch: false,
      duration: reducedMotion ? 0 : 1.1,
      easing: (t: number) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      orientation: 'vertical',
      gestureOrientation: 'vertical',
      touchMultiplier: 1.5,
    });

    const raf = (time: number) => {
      // GSAP ticker time is in SECONDS; Lenis expects milliseconds.
      lenis.raf(time * 1000);
    };

    // Drive Lenis from GSAP's ticker for a single RAF loop.
    gsap.ticker.add(raf);
    gsap.ticker.lagSmoothing(0);

    return () => {
      gsap.ticker.remove(raf);
      lenis.destroy();
    };
  }, []);
}
