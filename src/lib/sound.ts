let sharedCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedCtx) {
    sharedCtx = new Ctor();
  }
  if (sharedCtx.state === 'suspended') {
    void sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

export function playNotificationTone(kind: 'message' | 'call' = 'message'): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const notes =
      kind === 'call'
        ? [
            { freq: 587.33, start: 0, dur: 0.16, peak: 0.08 },
            { freq: 783.99, start: 0.19, dur: 0.2, peak: 0.08 },
            { freq: 587.33, start: 0.44, dur: 0.16, peak: 0.07 },
            { freq: 783.99, start: 0.63, dur: 0.22, peak: 0.07 },
          ]
        : [
            { freq: 659.25, start: 0, dur: 0.09, peak: 0.06 },
            { freq: 880, start: 0.09, dur: 0.16, peak: 0.05 },
          ];

    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, now + n.start);
      gain.gain.setValueAtTime(0.0001, now + n.start);
      gain.gain.exponentialRampToValueAtTime(n.peak, now + n.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.02);
    }
  } catch {
    // Browser autoplay guard or unsupported audio context — fail silently
  }
}
