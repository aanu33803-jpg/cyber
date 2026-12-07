import { Loader2, Pause, Play } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { api } from '../lib/api';
import { formatDurationMs, formatDurationSec } from '../lib/format';

interface VoicemailPlayerProps {
  token: string;
  messageId: string;
  durationMs: number | null;
  label?: string;
  transcriptNode?: ReactNode;
  isOwn: boolean;
  isBot?: boolean;
  /** Optional local blob URL used for pre-send recording preview */
  previewUrl?: string;
}

function isGenericAudioLabel(text: string | undefined): boolean {
  if (!text) return true;
  const trimmed = text.trim();
  if (!trimmed) return true;
  return /^(?:voicemail|voice message)(?:\s*\([^)]*\))?$/i.test(trimmed);
}

const BAR_COUNT = 28;
const SPEEDS = [1, 1.5, 2] as const;

function buildWaveform(seed: string): number[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < BAR_COUNT; i += 1) {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    const raw = (h >>> 0) % 100;
    // Shape softly so edges taper like speech cadence
    const envelope = Math.sin(((i + 1) / (BAR_COUNT + 1)) * Math.PI);
    const height = Math.round(24 + (raw / 100) * 60 * (0.45 + 0.55 * envelope));
    bars.push(Math.min(100, Math.max(20, height)));
  }
  return bars;
}

export function VoicemailPlayer({
  token,
  messageId,
  durationMs,
  label,
  transcriptNode,
  isOwn,
  isBot = false,
  previewUrl,
}: VoicemailPlayerProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(previewUrl ?? null);
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentSec, setCurrentSec] = useState(0);
  const [totalSec, setTotalSec] = useState<number>(
    durationMs && durationMs > 0 ? durationMs / 1000 : 0,
  );
  const [speedIdx, setSpeedIdx] = useState(0);
  const [error, setError] = useState('');

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ownedUrlRef = useRef<string | null>(null);

  const bars = useMemo(() => buildWaveform(messageId), [messageId]);

  useEffect(() => {
    if (previewUrl) {
      setObjectUrl(previewUrl);
    }
  }, [previewUrl]);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = '';
      }
      if (ownedUrlRef.current) {
        URL.revokeObjectURL(ownedUrlRef.current);
        ownedUrlRef.current = null;
      }
    };
  }, []);

  async function ensureLoaded(): Promise<string | null> {
    if (objectUrl) return objectUrl;
    setLoading(true);
    setError('');
    try {
      const blob = await api.fetchVoicemailBlob(token, messageId);
      const url = URL.createObjectURL(blob);
      ownedUrlRef.current = url;
      setObjectUrl(url);
      return url;
    } catch {
      setError('Could not load audio.');
      return null;
    } finally {
      setLoading(false);
    }
  }

  async function togglePlay() {
    if (loading) return;
    if (playing && audioRef.current) {
      audioRef.current.pause();
      return;
    }

    const url = await ensureLoaded();
    if (!url) return;

    const audio = audioRef.current ?? new Audio();
    if (!audioRef.current) {
      audioRef.current = audio;
      audio.onloadedmetadata = () => {
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          setTotalSec(audio.duration);
        }
      };
      audio.ontimeupdate = () => {
        setCurrentSec(audio.currentTime);
      };
      audio.onplay = () => setPlaying(true);
      audio.onpause = () => setPlaying(false);
      audio.onended = () => {
        setPlaying(false);
        setCurrentSec(0);
      };
      audio.onerror = () => {
        setPlaying(false);
        setError('Playback failed.');
      };
    }

    if (audio.src !== url) {
      audio.src = url;
    }
    audio.playbackRate = SPEEDS[speedIdx];
    try {
      await audio.play();
    } catch {
      setError('Audio playback was blocked.');
    }
  }

  function handleSeek(ratio: number) {
    const audio = audioRef.current;
    const clamped = Math.min(1, Math.max(0, ratio));
    const dur =
      audio && Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : totalSec;
    if (!dur) return;
    setCurrentSec(clamped * dur);
    if (audio && Number.isFinite(audio.duration) && audio.duration > 0) {
      audio.currentTime = clamped * audio.duration;
    }
  }

  function cycleSpeed() {
    const next = (speedIdx + 1) % SPEEDS.length;
    setSpeedIdx(next);
    if (audioRef.current) {
      audioRef.current.playbackRate = SPEEDS[next];
    }
  }

  const progress = totalSec > 0 ? Math.min(1, currentSec / totalSec) : 0;
  const activeBars = Math.round(progress * BAR_COUNT);
  const displayTime =
    playing || currentSec > 0
      ? formatDurationSec(currentSec)
      : totalSec > 0
        ? formatDurationSec(Math.max(1, Math.round(totalSec)))
        : formatDurationMs(durationMs);

  const hasTranscript = !isGenericAudioLabel(label);
  const kindLabel = isBot ? 'Audio reply' : 'Voice message';

  return (
    <div className="min-w-[230px] sm:min-w-[264px]">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => void togglePlay()}
          aria-label={playing ? `Pause ${kindLabel.toLowerCase()}` : `Play ${kindLabel.toLowerCase()}`}
          className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-colors ${
            isOwn
              ? 'bg-brand hover:bg-brand-strong text-white'
              : 'bg-brand-tint hover:bg-brand-tint-hover text-brand-deep'
          }`}
        >
          {loading ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : playing ? (
            <Pause className="w-4 h-4 fill-current" />
          ) : (
            <Play className="w-4 h-4 fill-current translate-x-[1px]" />
          )}
        </button>

        <div className="flex-1 min-w-0">
          <div
            role="slider"
            tabIndex={0}
            aria-label={`${kindLabel} playback position`}
            aria-valuemin={0}
            aria-valuemax={Math.round(totalSec || 1)}
            aria-valuenow={Math.round(currentSec)}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              handleSeek((e.clientX - rect.left) / rect.width);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') handleSeek(progress + 0.1);
              if (e.key === 'ArrowLeft') handleSeek(progress - 0.1);
            }}
            className="h-7 flex items-center gap-[2px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded"
          >
            {bars.map((height, idx) => {
              const filled = idx < activeBars;
              return (
                <span
                  key={idx}
                  style={{ height: `${height}%` }}
                  className={`flex-1 rounded-[1px] transition-colors ${
                    filled
                      ? 'bg-brand dark:bg-[#5fd3c2]'
                      : isOwn
                        ? 'bg-[#8fbdb5] dark:bg-[#31685f]'
                        : 'bg-[#cdc5ba] dark:bg-[#384a46]'
                  }`}
                />
              );
            })}
          </div>

          <div className="mt-1 flex items-center justify-between text-[11px] font-mono tabular-nums">
            <span className={isOwn ? 'text-[#315852] dark:text-[#9fd6cd]' : 'text-ink-muted'}>
              {kindLabel} · {displayTime}
            </span>
            <button
              type="button"
              onClick={cycleSpeed}
              aria-label="Change playback speed"
              className={`px-1 rounded text-[11px] font-medium transition-colors ${
                isOwn
                  ? 'text-brand-deep hover:bg-brand-tint-hover'
                  : 'text-ink-secondary hover:bg-canvas'
              }`}
            >
              {SPEEDS[speedIdx]}x
            </button>
          </div>
        </div>
      </div>

      {hasTranscript && (
        <p
          className={`mt-2 pt-2 border-t whitespace-pre-wrap text-[0.94em] leading-relaxed ${
            isOwn
              ? 'border-[#b2d6cf] dark:border-[#245f57]'
              : 'border-hairline-subtle'
          }`}
        >
          {transcriptNode ?? label}
        </p>
      )}

      {error && <p className="mt-1.5 text-[11px] text-rose-700 dark:text-rose-300">{error}</p>}
    </div>
  );
}
