/**
 * Lumiaki motion system — the single source of truth for timed interactions.
 *
 * `MOTION` is consumed by the client orchestrator (src/scripts/site-motion.ts),
 * while `motionRootStyle()` mirrors the same tokens as CSS custom properties for
 * keyframes, view transitions and reduced-motion fallbacks.
 *
 * Keep values restrained: short fades, small vertical travel and no springs or
 * looping decorative motion. Content, colour, spacing and typography are owned
 * by the existing design system.
 */
export type CubicBezier = [number, number, number, number];

export const MOTION = {
  duration: {
    /** Cross-page body exit and entry. */
    pageExit: 0.2,
    pageEnter: 0.4,
    /** Above-the-fold intro, list reveal and modal choreography. */
    intro: 0.56,
    hero: 0.64,
    reveal: 0.52,
    micro: 0.22,
    press: 0.16,
    modal: 0.32,
    /** Circular clip reveal when switching light/dark theme. */
    theme: 0.56,
  },
  distance: {
    intro: 12,
    card: 12,
    hero: 18,
    tooltip: 3,
    leave: 6,
  },
  stagger: {
    /** Seconds between two revealed siblings. */
    item: 0.06,
    group: 0.07,
    maxIndex: 8,
  },
  ease: {
    /** Apple/Linear-like deceleration for entrances. */
    standard: [0.22, 1, 0.36, 1] as CubicBezier,
    /** Soft, continuous feel for hover and scroll feedback. */
    soft: [0.16, 1, 0.3, 1] as CubicBezier,
    /** Deliberate, quiet leave transition. */
    leave: [0.4, 0, 1, 1] as CubicBezier,
  },
} as const;

export function cubicBezierCss(value: readonly number[]): string {
  return `cubic-bezier(${value.join(', ')})`;
}

export function motionRootStyle(): string {
  const variables: Record<string, string | number> = {
    '--motion-duration-page-enter': `${MOTION.duration.pageEnter}s`,
    '--motion-duration-page-exit': `${MOTION.duration.pageExit}s`,
    '--motion-duration-intro': `${MOTION.duration.intro}s`,
    '--motion-duration-hero': `${MOTION.duration.hero}s`,
    '--motion-duration-reveal': `${MOTION.duration.reveal}s`,
    '--motion-duration-micro': `${MOTION.duration.micro}s`,
    '--motion-duration-press': `${MOTION.duration.press}s`,
    '--motion-duration-modal': `${MOTION.duration.modal}s`,
    '--motion-duration-theme': `${MOTION.duration.theme}s`,
    '--motion-distance-intro': `${MOTION.distance.intro}px`,
    '--motion-distance-card': `${MOTION.distance.card}px`,
    '--motion-distance-hero': `${MOTION.distance.hero}px`,
    '--motion-distance-leave': `${MOTION.distance.leave}px`,
    '--motion-stagger': `${MOTION.stagger.item * 1000}ms`,
    '--motion-stagger-group': `${MOTION.stagger.group * 1000}ms`,
    '--motion-ease-standard': cubicBezierCss(MOTION.ease.standard),
    '--motion-ease-soft': cubicBezierCss(MOTION.ease.soft),
    '--motion-ease-leave': cubicBezierCss(MOTION.ease.leave),
  };
  return `:root{${Object.entries(variables)
    .map(([name, value]) => `${name}:${value}`)
    .join(';')}}`;
}
