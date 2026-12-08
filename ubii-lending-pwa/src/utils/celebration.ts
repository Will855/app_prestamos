/**
 * Celebracion visual (confeti) respetando `prefers-reduced-motion`.
 *
 * El confeti se dispara tras confirmar un desembolso, una transferencia o un
 * ascenso de nivel. Es decorativo: si la persona pidio menos movimiento, no
 * se lanza.
 */
import confetti from 'canvas-confetti';

const BRAND_COLORS = ['#0B5D4B', '#102A24', '#B47B14', '#0D6E52'];

export const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export const fireConfetti = (options: { particleCount?: number; spread?: number } = {}): void => {
  if (prefersReducedMotion()) return;
  confetti({
    particleCount: options.particleCount ?? 70,
    spread: options.spread ?? 60,
    origin: { y: 0.6 },
    colors: BRAND_COLORS,
  });
};
