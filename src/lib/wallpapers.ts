export interface WallpaperPreset {
  id: string;
  label: string;
  kind: 'pattern' | 'photo';
  isDark: boolean;
  /** Render animated Matrix code rain overlay on top of the dark scrim */
  matrixRain?: boolean;
  /** Tailwind background classes for canvas or fallback when photo fails */
  surfaceClass: string;
  /** Optional subtle contrast scrim over image wallpapers */
  scrimClass?: string;
  /** URL string for generated editorial photo presets */
  imageUrl?: string;
}

export const WALLPAPER_PRESETS: readonly WallpaperPreset[] = [
  {
    id: 'default',
    label: 'Warm Linen',
    kind: 'pattern',
    isDark: false,
    surfaceClass: 'chat-canvas-pattern',
  },
  {
    id: 'matrix',
    label: 'Neon Matrix',
    kind: 'photo',
    isDark: true,
    matrixRain: true,
    surfaceClass: 'bg-[#040908]',
    scrimClass: 'bg-black/60',
    imageUrl: '/assets/aistudio/IMG_0418_f02db0f6.jpeg',
  },
  {
    id: 'sage',
    label: 'Misty Sage',
    kind: 'pattern',
    isDark: false,
    surfaceClass:
      'bg-gradient-to-br from-[#e2ece7] via-[#eaf1ed] to-[#d9e5df] dark:from-[#0e201c] dark:via-[#122622] dark:to-[#0c1a17]',
  },
  {
    id: 'sand',
    label: 'Dune Stone',
    kind: 'pattern',
    isDark: false,
    surfaceClass:
      'bg-gradient-to-br from-[#f2ebe0] via-[#eae0d0] to-[#e2d6c3] dark:from-[#1b1915] dark:via-[#211e19] dark:to-[#171511]',
  },
  {
    id: 'slate',
    label: 'Cool Slate',
    kind: 'pattern',
    isDark: false,
    surfaceClass:
      'bg-gradient-to-br from-[#e4e9ec] via-[#ecf0f2] to-[#dae1e6] dark:from-[#12191e] dark:via-[#161f25] dark:to-[#0f1519]',
  },
  {
    id: 'midnight',
    label: 'Deep Pine',
    kind: 'pattern',
    isDark: true,
    surfaceClass: 'bg-gradient-to-br from-[#0e2d29] via-[#133833] to-[#0a211e]',
  },
  {
    id: 'courtyard',
    label: 'Courtyard',
    kind: 'photo',
    isDark: false,
    surfaceClass: 'bg-[#ede5d8] dark:bg-[#161c1a]',
    scrimClass: 'bg-[#faf8f5]/42 dark:bg-[#091210]/62',
    imageUrl: '/src/assets/images/wallpaper_courtyard_linen_1796545192541.jpg',
  },
  {
    id: 'coastal',
    label: 'Coastal Mist',
    kind: 'photo',
    isDark: false,
    surfaceClass: 'bg-[#dce7e7] dark:bg-[#111c1c]',
    scrimClass: 'bg-[#faf8f5]/34 dark:bg-[#091212]/60',
    imageUrl: '/src/assets/images/wallpaper_coastal_mist_1796545194320.jpg',
  },
  {
    id: 'dusk',
    label: 'Dusk Plaster',
    kind: 'photo',
    isDark: true,
    surfaceClass: 'bg-[#1c3234]',
    scrimClass: 'bg-[#091516]/28',
    imageUrl: '/src/assets/images/wallpaper_dusk_ceramic_1796545195279.jpg',
  },
  {
    id: 'travertine',
    label: 'Teal Tile',
    kind: 'photo',
    isDark: true,
    surfaceClass: 'bg-[#0f4c45]',
    scrimClass: 'bg-[#092824]/48',
    imageUrl: '/src/assets/images/auth_studio_backdrop_1796538949706.jpg',
  },
  {
    id: 'cyberking',
    label: 'CyberKing',
    kind: 'photo',
    isDark: true,
    surfaceClass: 'bg-[#0c0a18]',
    scrimClass: 'bg-[#090814]/52',
    imageUrl: '/assets/aistudio/IMG_0239_83a4d31c.jpeg',
  },
] as const;

export const WALLPAPER_PRESET_IDS = new Set<string>(WALLPAPER_PRESETS.map((p) => p.id));

const CUSTOM_WALLPAPER_RE = /^custom:wp_[a-f0-9]{32}\.(jpg|png|webp)$/;

export function isCustomWallpaper(value: string | null | undefined): boolean {
  return typeof value === 'string' && CUSTOM_WALLPAPER_RE.test(value);
}

export function extractCustomWallpaperFilename(value: string): string | null {
  if (!isCustomWallpaper(value)) return null;
  return value.slice('custom:'.length);
}

export function isValidWallpaperValue(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  return WALLPAPER_PRESET_IDS.has(value) || CUSTOM_WALLPAPER_RE.test(value);
}

export function getWallpaperPreset(value: string | null | undefined): WallpaperPreset {
  if (value && WALLPAPER_PRESET_IDS.has(value)) {
    return WALLPAPER_PRESETS.find((p) => p.id === value) ?? WALLPAPER_PRESETS[0];
  }
  return WALLPAPER_PRESETS[0];
}
