import { gsap } from 'gsap';
import { Flip } from 'gsap/Flip';

gsap.registerPlugin(Flip);

export const ASIDE_EXPANDED_PX = 208;
export const ASIDE_COLLAPSED_PX = 68;

export function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function motionDuration(seconds: number): number {
  return prefersReducedMotion() ? 0 : seconds;
}

export function fadeIn(el: Element, duration = 0.22): void {
  const seconds = motionDuration(duration);
  if (!seconds) {
    gsap.set(el, { autoAlpha: 1, y: 0 });
    return;
  }
  gsap.set(el, { autoAlpha: 0, y: 6 });
  gsap.to(el, {
    autoAlpha: 1,
    y: 0,
    duration: seconds,
    ease: 'power2.out',
    overwrite: 'auto',
  });
}

export { gsap, Flip };
