export type GlassReefThemePackId = 'muse-warm' | 'glassreef-industrial' | 'reef-glass';
export type GlassReefTypographyPreset = 'precision' | 'editorial' | 'friendly' | 'reef';
export type GlassReefDensity = 'compact' | 'comfortable';

export interface GlassReefThemePackMeta {
  readonly id: GlassReefThemePackId;
  readonly name: string;
  readonly description: string;
  readonly defaultDarkCanvas: 'oled' | 'midnight' | 'graphite';
  readonly defaultLightCanvas: 'warm-paper' | 'white';
  readonly defaultTypography: GlassReefTypographyPreset;
  readonly defaultDensity: GlassReefDensity;
}

export const GLASSREEF_THEME_PACKS: Readonly<Record<GlassReefThemePackId, GlassReefThemePackMeta>> = {
  'reef-glass': {
    id: 'reef-glass',
    name: 'Bioluminescent Reef Glass',
    description: 'Deep abyssal ocean glass & coastal sea-glass surfaces with seafoam teal and coral accents.',
    defaultDarkCanvas: 'graphite',
    defaultLightCanvas: 'white',
    defaultTypography: 'reef',
    defaultDensity: 'comfortable',
  },
  'muse-warm': {
    id: 'muse-warm',
    name: 'Muse Warm',
    description: 'Warm 5-canvas companion palette with editorial typography and soft radii.',
    defaultDarkCanvas: 'oled',
    defaultLightCanvas: 'warm-paper',
    defaultTypography: 'editorial',
    defaultDensity: 'comfortable',
  },
  'glassreef-industrial': {
    id: 'glassreef-industrial',
    name: 'GlassReef Industrial',
    description: 'High-density obsidian & slate command palette with cyan/amber telemetry accents.',
    defaultDarkCanvas: 'graphite',
    defaultLightCanvas: 'white',
    defaultTypography: 'precision',
    defaultDensity: 'compact',
  },
};

export interface ApplyThemePackOptions {
  /**
   * Optional 6-digit hex brand accent (e.g. `"#eab308"` for Lemon Juice Labs gold).
   * Automatically generates and applies a 50..900 tint/shade scale across `--glassreef-brand-*`
   * (and `--brand-violet-*`) across all dark and light canvases. Pass `null` to clear.
   */
  readonly brandAccent?: string | null;
  /** Optional typography voice override (defaults to pack's defaultTypography). */
  readonly typographyPreset?: GlassReefTypographyPreset;
  /** Optional spacing density override (defaults to pack's defaultDensity). */
  readonly density?: GlassReefDensity;
}

const BRAND_SHADE_STEPS = ['50', '100', '200', '500', '600', '700', '900'] as const;

function parseHexRgb(hex: string): readonly [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((ch) => `${ch}${ch}`)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    return null;
  }
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
  ];
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function mixRgb(
  rgb: readonly [number, number, number],
  target: readonly [number, number, number],
  weight: number,
): string {
  const r = clampByte(rgb[0] * (1 - weight) + target[0] * weight);
  const g = clampByte(rgb[1] * (1 - weight) + target[1] * weight);
  const b = clampByte(rgb[2] * (1 - weight) + target[2] * weight);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

function srgbChannelLuminance(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(rgb: readonly [number, number, number]): number {
  return (
    0.2126 * srgbChannelLuminance(rgb[0]) +
    0.7152 * srgbChannelLuminance(rgb[1]) +
    0.0722 * srgbChannelLuminance(rgb[2])
  );
}

export interface BrandAccentScale {
  readonly '50': string;
  readonly '100': string;
  readonly '200': string;
  readonly '500': string;
  readonly '600': string;
  readonly '700': string;
  readonly '900': string;
  /** WCAG AA foreground ink on `--glassreef-brand-500` / `--glassreef-brand-600` filled buttons. */
  readonly fg: '#0b0b0d' | '#ffffff';
}

export function buildBrandAccentScale(accentHex: string): BrandAccentScale | null {
  const rgb = parseHexRgb(accentHex);
  if (!rgb) {
    return null;
  }
  const white: readonly [number, number, number] = [255, 255, 255];
  const black: readonly [number, number, number] = [0, 0, 0];
  const lum = relativeLuminance(rgb);
  const isBright = lum > 0.38;

  return {
    '50': mixRgb(rgb, white, 0.92),
    '100': mixRgb(rgb, white, 0.82),
    '200': mixRgb(rgb, white, isBright ? 0.36 : 0.58),
    '500': mixRgb(rgb, white, 0),
    '600': mixRgb(rgb, black, isBright ? 0.2 : 0.14),
    // Darken step 700 aggressively for bright hues (e.g. yellow/gold #eab308 -> #7a5d04)
    // so Light-mode active pills (`--brand-violet-200` / `--glassreef-accent-text`) meet WCAG AA >= 4.5:1.
    '700': mixRgb(rgb, black, isBright ? 0.48 : 0.28),
    '900': mixRgb(rgb, black, isBright ? 0.68 : 0.56),
    fg: isBright ? '#0b0b0d' : '#ffffff',
  };
}

export function clearBrandAccent(): void {
  if (typeof document === 'undefined') {
    return;
  }
  for (const step of BRAND_SHADE_STEPS) {
    document.documentElement.style.removeProperty(`--glassreef-brand-${step}`);
  }
  document.documentElement.style.removeProperty('--glassreef-accent-fg');
}

export function applyBrandAccent(accentHex: string): boolean {
  if (typeof document === 'undefined') {
    return false;
  }
  const scale = buildBrandAccentScale(accentHex);
  if (!scale) {
    return false;
  }
  for (const step of BRAND_SHADE_STEPS) {
    document.documentElement.style.setProperty(`--glassreef-brand-${step}`, scale[step]);
  }
  document.documentElement.style.setProperty('--glassreef-accent-fg', scale.fg);
  return true;
}

export function applyThemePack(
  packId: GlassReefThemePackId,
  options?: ApplyThemePackOptions,
): void {
  if (typeof document === 'undefined') {
    return;
  }
  const meta = GLASSREEF_THEME_PACKS[packId];
  document.documentElement.dataset.themePack = packId;
  document.documentElement.dataset.typography =
    options?.typographyPreset ?? meta.defaultTypography;
  document.documentElement.dataset.density = options?.density ?? meta.defaultDensity;
  if (options?.brandAccent === null) {
    clearBrandAccent();
  } else if (typeof options?.brandAccent === 'string' && options.brandAccent.trim()) {
    applyBrandAccent(options.brandAccent);
  }
}
