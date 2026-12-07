import type { Level } from './coloring.ts';

// Palette de coloration (charte : couleurs dérivées des tokens, contraste WCAG AA vérifié en
// clair et en sombre par palette.test.ts). Chaque palier est un aplat de l'orange signal mêlé
// au fond ; le numéro du jour y est écrit en encre, ou en « on-signal » sur les plus vifs.

export interface LevelStyle {
  /** Part d'orange dans l'aplat, en %. */
  readonly mix: number;
  /** Token de la couleur du texte posé dessus. */
  readonly text: 'ink' | 'on-signal';
}

export const LEVELS: Record<Level, LevelStyle> = {
  1: { mix: 18, text: 'ink' },
  2: { mix: 36, text: 'ink' },
  3: { mix: 54, text: 'ink' },
  4: { mix: 85, text: 'on-signal' },
  5: { mix: 100, text: 'on-signal' },
};

/** Style CSS d'une case colorée (CSP : les styles en ligne sont permis, pas les scripts). */
export function levelStyle(level: Level): string {
  const { mix, text } = LEVELS[level];
  return `background: color-mix(in srgb, var(--er-signal) ${mix}%, var(--er-bg)); color: var(--er-${text});`;
}

// Contraste WCAG 2 (luminance relative), pour les tests et pour vérifier la palette.

type Rgb = readonly [number, number, number];

export function parseHex(hex: string): Rgb {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error(`couleur hexadécimale attendue : ${hex}`);
  const at = (i: number): number => parseInt(hex.slice(i, i + 2), 16);
  return [at(1), at(3), at(5)];
}

/** `color-mix(in srgb, a p%, b)` : interpolation des composantes sRGB. */
export function mix(a: Rgb, b: Rgb, percent: number): Rgb {
  const channel = (x: number, y: number): number =>
    Math.round((x * percent + y * (100 - percent)) / 100);
  return [channel(a[0], b[0]), channel(a[1], b[1]), channel(a[2], b[2])];
}

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.039_28 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
