import { Check, ImagePlus, Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import authStudioBackdrop from '../assets/images/auth_studio_backdrop_1796538949706.jpg';
import wallpaperCoastal from '../assets/images/wallpaper_coastal_mist_1796545194320.jpg';
import wallpaperCourtyard from '../assets/images/wallpaper_courtyard_linen_1796545192541.jpg';
import wallpaperDusk from '../assets/images/wallpaper_dusk_ceramic_1796545195279.jpg';
import { api } from '../lib/api';
import {
  extractCustomWallpaperFilename,
  getWallpaperPreset,
  isCustomWallpaper,
  WALLPAPER_PRESETS,
} from '../lib/wallpapers';
import { MatrixRainCanvas } from './MatrixRainCanvas';

const HACK_BACKDROP_URL = '/assets/aistudio/IMG_0418_f02db0f6.jpeg';
const CYBERKING_BACKDROP_URL = '/assets/aistudio/IMG_0239_83a4d31c.jpeg';

const BUNDLED_PRESET_IMAGES: Record<string, string> = {
  matrix: HACK_BACKDROP_URL,
  courtyard: wallpaperCourtyard,
  coastal: wallpaperCoastal,
  dusk: wallpaperDusk,
  travertine: authStudioBackdrop,
  cyberking: CYBERKING_BACKDROP_URL,
};

const customWallpaperUrlCache = new Map<string, string>();
const customWallpaperInFlight = new Map<string, Promise<string>>();

function loadAuthenticatedWallpaper(token: string, fileName: string): Promise<string> {
  const existing = customWallpaperUrlCache.get(fileName);
  if (existing) return Promise.resolve(existing);
  const inflight = customWallpaperInFlight.get(fileName);
  if (inflight) return inflight;
  const promise = api
    .fetchWallpaperBlob(token, fileName)
    .then((blob) => {
      const url = URL.createObjectURL(blob);
      customWallpaperUrlCache.set(fileName, url);
      return url;
    })
    .finally(() => {
      customWallpaperInFlight.delete(fileName);
    });
  customWallpaperInFlight.set(fileName, promise);
  return promise;
}

export function isWallpaperDark(
  value: string | null | undefined,
  neonTheme = false,
): boolean {
  if (neonTheme) return true;
  if (isCustomWallpaper(value)) return true;
  return getWallpaperPreset(value).isDark;
}

interface WallpaperBackdropProps {
  wallpaper: string | null | undefined;
  token?: string | null;
  /** Stronger contrast scrim for profile banners with overlaid text */
  variant?: 'chat' | 'banner';
  /** When true (Neon Matrix theme), default chat backdrops show the hacking photo + live Matrix rain */
  neonTheme?: boolean;
}

export function WallpaperBackdrop({
  wallpaper,
  token,
  variant = 'chat',
  neonTheme = false,
}: WallpaperBackdropProps) {
  const customFile = wallpaper ? extractCustomWallpaperFilename(wallpaper) : null;
  const preset = getWallpaperPreset(wallpaper);
  const useNeonDefault = neonTheme && !customFile && preset.id === 'default';
  const showMatrixRain =
    Boolean(preset.matrixRain) ||
    useNeonDefault ||
    (neonTheme && !customFile && preset.id === 'cyberking');
  const bundledUrl = useNeonDefault
    ? HACK_BACKDROP_URL
    : preset.kind === 'photo'
      ? BUNDLED_PRESET_IMAGES[preset.id]
      : undefined;

  const [customUrl, setCustomUrl] = useState<string | null>(() =>
    customFile ? (customWallpaperUrlCache.get(customFile) ?? null) : null,
  );
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
    if (!customFile || !token) {
      setCustomUrl(null);
      return;
    }
    const cached = customWallpaperUrlCache.get(customFile);
    if (cached) {
      setCustomUrl(cached);
      return;
    }
    let active = true;
    void loadAuthenticatedWallpaper(token, customFile)
      .then((url) => {
        if (active) setCustomUrl(url);
      })
      .catch(() => {
        if (active) setImgFailed(true);
      });
    return () => {
      active = false;
    };
  }, [customFile, token]);

  const activeImageUrl = customFile ? customUrl : bundledUrl;
  const scrimClass = customFile
    ? variant === 'banner'
      ? 'bg-[#0b1917]/40'
      : neonTheme
        ? 'bg-black/48'
        : 'bg-[#0b1917]/22'
    : useNeonDefault
      ? variant === 'banner'
        ? 'bg-black/58'
        : 'bg-black/60'
      : variant === 'banner'
        ? preset.isDark
          ? 'bg-[#091816]/35'
          : 'bg-[#faf8f5]/20 dark:bg-[#091412]/50'
        : (preset.scrimClass ?? '');

  return (
    <div
      aria-hidden="true"
      className={`absolute inset-0 pointer-events-none select-none overflow-hidden ${
        customFile
          ? 'bg-[#1b2d2a]'
          : useNeonDefault
            ? 'bg-[#040908]'
            : preset.surfaceClass
      }`}
    >
      {activeImageUrl && !imgFailed && (
        <img
          src={activeImageUrl}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="absolute inset-0 w-full h-full object-cover"
        />
      )}
      {scrimClass && <div className={`absolute inset-0 ${scrimClass}`} />}
      {showMatrixRain && (
        <MatrixRainCanvas
          fontSize={variant === 'banner' ? 12 : 14}
          opacityClass={variant === 'banner' ? 'opacity-45' : 'opacity-50'}
        />
      )}
    </div>
  );
}

interface WallpaperPickerProps {
  value: string;
  token?: string | null;
  disabled?: boolean;
  uploading?: boolean;
  onSelect: (presetId: string) => void;
  onUploadFile?: (file: File) => void;
  compact?: boolean;
}

export function WallpaperPicker({
  value,
  token,
  disabled = false,
  uploading = false,
  onSelect,
  onUploadFile,
  compact = false,
}: WallpaperPickerProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const hasCustom = isCustomWallpaper(value);

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onUploadFile) return;
    onUploadFile(file);
  }

  return (
    <div>
      {onUploadFile && (
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
          onChange={handleFileChange}
          className="hidden"
        />
      )}

      <div className={`grid gap-2 ${compact ? 'grid-cols-3' : 'grid-cols-3 sm:grid-cols-5'}`}>
        {WALLPAPER_PRESETS.map((preset) => {
          const selected = value === preset.id || (!value && preset.id === 'default');
          const imgUrl = preset.kind === 'photo' ? BUNDLED_PRESET_IMAGES[preset.id] : undefined;
          return (
            <button
              key={preset.id}
              type="button"
              disabled={disabled || uploading}
              onClick={() => onSelect(preset.id)}
              aria-pressed={selected}
              title={preset.label}
              className={`group relative overflow-hidden rounded-lg border text-left transition-all ${
                compact ? 'h-14' : 'h-16'
              } ${
                selected
                  ? 'border-brand ring-2 ring-brand/35'
                  : 'border-hairline hover:border-brand/60'
              } disabled:opacity-60`}
            >
              <div className={`absolute inset-0 ${preset.surfaceClass}`} />
              {imgUrl && (
                <img
                  src={imgUrl}
                  alt={preset.label}
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 w-full h-full object-cover"
                />
              )}
              {preset.matrixRain && (
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-black/58 font-mono text-[8px] leading-[1.1] tracking-widest text-[#00ffcc]/80 p-1 overflow-hidden select-none"
                >
                  01A9F01C
                  <br />
                  10E4B109
                  <br />
                  0101FF0A
                  <br />
                  9C01A710
                </div>
              )}
              <div
                className={`absolute inset-x-0 bottom-0 px-1.5 py-0.5 text-[10px] font-medium truncate ${
                  preset.isDark
                    ? 'bg-gradient-to-t from-black/65 to-transparent text-white'
                    : 'bg-gradient-to-t from-white/85 dark:from-black/70 to-transparent text-[#172220] dark:text-white'
                }`}
              >
                {preset.label}
              </div>
              {selected && (
                <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-brand text-white flex items-center justify-center">
                  <Check className="w-2.5 h-2.5" />
                </span>
              )}
            </button>
          );
        })}

        {hasCustom && (
          <div
            className={`relative overflow-hidden rounded-lg border border-brand ring-2 ring-brand/35 ${
              compact ? 'h-14' : 'h-16'
            }`}
            title="Current custom wallpaper"
          >
            <WallpaperBackdrop wallpaper={value} token={token} variant="banner" />
            <div className="absolute inset-x-0 bottom-0 px-1.5 py-0.5 text-[10px] font-medium bg-gradient-to-t from-black/70 to-transparent text-white truncate">
              Custom
            </div>
            <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-brand text-white flex items-center justify-center">
              <Check className="w-2.5 h-2.5" />
            </span>
          </div>
        )}

        {onUploadFile && (
          <button
            type="button"
            disabled={disabled || uploading}
            onClick={() => inputRef.current?.click()}
            aria-label="Upload wallpaper from device gallery"
            title="Upload custom wallpaper from device gallery"
            className={`rounded-lg border border-dashed border-hairline-strong hover:border-brand hover:bg-canvas flex flex-col items-center justify-center gap-1 text-[10px] font-medium text-ink-secondary transition-colors disabled:opacity-60 ${
              compact ? 'h-14' : 'h-16'
            }`}
          >
            {uploading ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin text-brand" />
                <span>Uploading</span>
              </>
            ) : (
              <>
                <ImagePlus className="w-3.5 h-3.5 text-brand" />
                <span>From gallery</span>
              </>
            )}
          </button>
        )}
      </div>
    </div>
  );
}
