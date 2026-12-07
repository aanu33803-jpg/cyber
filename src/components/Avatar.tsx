import { Bot, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { getAvatarTone, getInitials } from '../lib/format';

export const DEFAULT_BOT_AVATAR_URL = '/assets/aistudio/IMG_0409_d9b9c67a.jpeg';

interface AvatarProps {
  seed: string;
  label: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  kind?: 'user' | 'channel' | 'group' | 'bot';
  online?: boolean;
  avatarFile?: string | null;
  token?: string | null;
  previewUrl?: string | null;
  storyRing?: 'unseen' | 'seen' | 'none';
}

const SIZE_MAP = {
  sm: 'w-8 h-8 text-xs',
  md: 'w-10 h-10 text-sm',
  lg: 'w-12 h-12 text-base',
  xl: 'w-16 h-16 text-lg',
};

const ICON_MAP = {
  sm: 'w-4 h-4',
  md: 'w-4 h-4',
  lg: 'w-5 h-5',
  xl: 'w-6 h-6',
};

const avatarBlobCache = new Map<string, string>();
const avatarPending = new Map<string, Promise<string>>();

function getCachedAvatarUrl(fileName: string, token: string): Promise<string> {
  const existing = avatarBlobCache.get(fileName);
  if (existing) return Promise.resolve(existing);
  const inflight = avatarPending.get(fileName);
  if (inflight) return inflight;

  const promise = api
    .fetchAvatarBlob(token, fileName)
    .then((blob) => {
      const url = URL.createObjectURL(blob);
      if (avatarBlobCache.size >= 200) {
        const oldestKey = avatarBlobCache.keys().next().value;
        if (oldestKey) {
          const oldUrl = avatarBlobCache.get(oldestKey);
          if (oldUrl) URL.revokeObjectURL(oldUrl);
          avatarBlobCache.delete(oldestKey);
        }
      }
      avatarBlobCache.set(fileName, url);
      return url;
    })
    .finally(() => {
      avatarPending.delete(fileName);
    });

  avatarPending.set(fileName, promise);
  return promise;
}

export function Avatar({
  seed,
  label,
  size = 'md',
  kind = 'user',
  online,
  avatarFile,
  token,
  previewUrl,
  storyRing = 'none',
}: AvatarProps) {
  const [loadedUrl, setLoadedUrl] = useState<string | null>(() =>
    avatarFile ? (avatarBlobCache.get(avatarFile) ?? null) : null,
  );
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
    if (!avatarFile || !token) {
      setLoadedUrl(null);
      return;
    }
    const cached = avatarBlobCache.get(avatarFile);
    if (cached) {
      setLoadedUrl(cached);
      return;
    }
    let cancelled = false;
    getCachedAvatarUrl(avatarFile, token)
      .then((url) => {
        if (!cancelled) setLoadedUrl(url);
      })
      .catch(() => {
        if (!cancelled) setLoadedUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [avatarFile, token]);

  const tone =
    kind === 'group' || kind === 'channel'
      ? 'bg-[#e7e2da] text-[#2c3a37] dark:bg-[#223430] dark:text-[#cfe2de]'
      : kind === 'bot'
        ? 'bg-[#0f4c45] text-[#dff1ee] dark:bg-[#134e48] dark:text-[#d7f5ef]'
        : getAvatarTone(seed);

  const activeImageSrc =
    previewUrl || loadedUrl || (kind === 'bot' ? DEFAULT_BOT_AVATAR_URL : null);
  const ringClass =
    storyRing === 'unseen'
      ? 'ring-2 ring-brand ring-offset-2 ring-offset-surface'
      : storyRing === 'seen'
        ? 'ring-2 ring-hairline-strong ring-offset-2 ring-offset-surface'
        : '';

  return (
    <div className="relative shrink-0">
      {activeImageSrc && !imgFailed ? (
        <img
          src={activeImageSrc}
          alt={`${label} profile picture`}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className={`${SIZE_MAP[size]} ${ringClass} rounded-full object-cover ${
            kind === 'bot' ? 'object-top' : 'object-center'
          } select-none bg-surface-muted border border-hairline/60 transition-shadow`}
        />
      ) : (
        <div
          className={`${SIZE_MAP[size]} ${tone} ${ringClass} rounded-full flex items-center justify-center font-medium select-none tracking-tight transition-shadow`}
          aria-hidden="true"
        >
          {kind === 'group' || kind === 'channel' ? (
            <Users className={ICON_MAP[size]} strokeWidth={1.9} />
          ) : kind === 'bot' ? (
            <Bot className={ICON_MAP[size]} strokeWidth={2} />
          ) : (
            getInitials(label)
          )}
        </div>
      )}
      {(kind === 'user' || kind === 'bot') && online === true && (
        <span
          title="Online"
          className="absolute -bottom-0.5 -right-0.5 block w-3 h-3 rounded-full bg-[#15803d] dark:bg-emerald-400 ring-2 ring-surface"
        />
      )}
    </div>
  );
}
