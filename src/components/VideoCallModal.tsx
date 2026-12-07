import {
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Video,
  VideoOff,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatDurationSec } from '../lib/format';
import type { CallPeerInfo, ServerWsEvent } from '../types';
import { Avatar } from './Avatar';

export interface ActiveCallSession {
  callId: string;
  conversationId: string;
  direction: 'outgoing' | 'incoming';
  status: 'ringing' | 'active' | 'ended';
  peer: CallPeerInfo;
  video: boolean;
  endReason?: 'declined' | 'busy' | 'offline' | 'timeout' | 'cancelled' | 'ended';
}

interface VideoCallModalProps {
  session: ActiveCallSession | null;
  subscribeWs: (listener: (event: ServerWsEvent) => void) => () => void;
  onSendWs: (payload: Record<string, unknown>) => void;
  onAccept: (callId: string) => void;
  onDecline: (callId: string) => void;
  onCancel: (callId: string) => void;
  onEnd: (callId: string) => void;
  onDismiss: () => void;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }],
};

export function VideoCallModal({
  session,
  subscribeWs,
  onSendWs,
  onAccept,
  onDecline,
  onCancel,
  onEnd,
  onDismiss,
}: VideoCallModalProps) {
  const [micMuted, setMicMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [mediaNotice, setMediaNotice] = useState('');
  const [connState, setConnState] = useState<'connecting' | 'connected' | 'preview' | 'failed'>(
    'connecting',
  );
  const [hasLocalVideo, setHasLocalVideo] = useState(false);
  const [hasRemoteVideo, setHasRemoteVideo] = useState(false);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const pendingOfferRef = useRef<RTCSessionDescriptionInit | null>(null);
  const offerSentRef = useRef(false);

  function stopAllMedia() {
    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.ontrack = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.close();
      pcRef.current = null;
    }
    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) {
        track.stop();
      }
      localStreamRef.current = null;
    }
    if (remoteStreamRef.current) {
      for (const track of remoteStreamRef.current.getTracks()) {
        track.stop();
      }
      remoteStreamRef.current = null;
    }
    pendingIceRef.current = [];
    pendingOfferRef.current = null;
    offerSentRef.current = false;
    setHasLocalVideo(false);
    setHasRemoteVideo(false);
  }

  // Acquire local media and manage call lifecycle
  useEffect(() => {
    if (!session || session.status === 'ended') {
      stopAllMedia();
      return;
    }

    // Do not turn on the callee's camera before they click Accept
    if (session.direction === 'incoming' && session.status === 'ringing') {
      return;
    }

    let cancelled = false;
    setMediaNotice('');

    async function acquireMedia(): Promise<MediaStream | null> {
      if (localStreamRef.current) return localStreamRef.current;
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setMediaNotice('Camera and microphone access is unavailable in this browser context.');
        return null;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: session?.video !== false ? { width: { ideal: 1280 }, height: { ideal: 720 } } : false,
          audio: true,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return null;
        }
        localStreamRef.current = stream;
        setHasLocalVideo(stream.getVideoTracks().length > 0);
        setCamOff(stream.getVideoTracks().length === 0);
        setMicMuted(false);
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = stream;
        }
        return stream;
      } catch {
        // Fallback: try audio-only if camera failed or is absent
        try {
          const audioStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
          if (cancelled) {
            audioStream.getTracks().forEach((t) => t.stop());
            return null;
          }
          localStreamRef.current = audioStream;
          setHasLocalVideo(false);
          setCamOff(true);
          setMicMuted(false);
          setMediaNotice('Camera unavailable — joined with audio only.');
          return audioStream;
        } catch {
          setHasLocalVideo(false);
          setCamOff(true);
          setMicMuted(true);
          setMediaNotice(
            session?.video === false
              ? 'Microphone access was denied or not found.'
              : 'Camera and microphone permissions were denied or not found.',
          );
          return null;
        }
      }
    }

    async function setupActiveCall() {
      const stream = await acquireMedia();
      if (cancelled || !session) return;

      if (session.status !== 'active') return;

      // Echo Bot local mirror test mode
      if (session.peer.isBot) {
        setConnState('preview');
        if (remoteVideoRef.current && stream) {
          remoteVideoRef.current.srcObject = stream;
          setHasRemoteVideo(session.video && stream.getVideoTracks().length > 0);
        }
        return;
      }

      // Real peer-to-peer WebRTC connection
      setConnState('connecting');
      let pc = pcRef.current;
      if (!pc) {
        pc = new RTCPeerConnection(RTC_CONFIG);
        pcRef.current = pc;

        const remoteStream = new MediaStream();
        remoteStreamRef.current = remoteStream;
        if (remoteVideoRef.current) {
          remoteVideoRef.current.srcObject = remoteStream;
        }

        if (stream) {
          for (const track of stream.getTracks()) {
            pc.addTrack(track, stream);
          }
        } else {
          // Still receive peer's media even without local mic/cam
          if (session.video) {
            pc.addTransceiver('video', { direction: 'recvonly' });
          }
          pc.addTransceiver('audio', { direction: 'recvonly' });
        }

        pc.ontrack = (ev) => {
          const targetStream = ev.streams[0] ?? remoteStream;
          if (!ev.streams[0]) {
            remoteStream.addTrack(ev.track);
          }
          if (remoteVideoRef.current) {
            remoteVideoRef.current.srcObject = targetStream;
          }
          if (ev.track.kind === 'video') {
            setHasRemoteVideo(true);
          }
        };

        pc.onicecandidate = (ev) => {
          if (ev.candidate) {
            onSendWs({
              type: 'call:signal',
              callId: session.callId,
              signal: { kind: 'ice', candidate: ev.candidate.toJSON() },
            });
          }
        };

        pc.onconnectionstatechange = () => {
          if (!pc) return;
          if (pc.connectionState === 'connected') {
            setConnState('connected');
          } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
            setConnState('failed');
          }
        };
      }

      if (session.direction === 'outgoing' && !offerSentRef.current) {
        offerSentRef.current = true;
        const offer = await pc.createOffer();
        if (cancelled) return;
        await pc.setLocalDescription(offer);
        onSendWs({
          type: 'call:signal',
          callId: session.callId,
          signal: { kind: 'offer', sdp: offer },
        });
      } else if (session.direction === 'incoming' && pendingOfferRef.current) {
        const queuedOffer = pendingOfferRef.current;
        pendingOfferRef.current = null;
        await pc.setRemoteDescription(new RTCSessionDescription(queuedOffer));
        for (const cand of pendingIceRef.current.splice(0)) {
          await pc.addIceCandidate(new RTCIceCandidate(cand));
        }
        const answer = await pc.createAnswer();
        if (cancelled) return;
        await pc.setLocalDescription(answer);
        onSendWs({
          type: 'call:signal',
          callId: session.callId,
          signal: { kind: 'answer', sdp: answer },
        });
      }
    }

    void setupActiveCall();

    return () => {
      cancelled = true;
    };
  }, [session?.callId, session?.status, session?.direction, session?.peer.isBot, session?.video, onSendWs]);

  // Attach streams if <video> nodes mount after stream acquisition
  useEffect(() => {
    if (localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
    }
    if (remoteVideoRef.current) {
      if (session?.peer.isBot && localStreamRef.current) {
        remoteVideoRef.current.srcObject = localStreamRef.current;
      } else if (remoteStreamRef.current) {
        remoteVideoRef.current.srcObject = remoteStreamRef.current;
      }
    }
  });

  // Handle incoming WebRTC signaling messages
  useEffect(() => {
    if (!session || session.peer.isBot || session.status === 'ended') return;

    return subscribeWs((event) => {
      if (event.type !== 'call:signal' || event.callId !== session.callId) return;

      void (async () => {
        const pc = pcRef.current;
        if (!pc) {
          if (event.signal.kind === 'offer') {
            pendingOfferRef.current = event.signal.sdp;
          } else if (event.signal.kind === 'ice') {
            pendingIceRef.current.push(event.signal.candidate);
          }
          return;
        }
        try {
          if (event.signal.kind === 'offer') {
            await pc.setRemoteDescription(new RTCSessionDescription(event.signal.sdp));
            for (const cand of pendingIceRef.current.splice(0)) {
              await pc.addIceCandidate(new RTCIceCandidate(cand));
            }
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            onSendWs({
              type: 'call:signal',
              callId: session.callId,
              signal: { kind: 'answer', sdp: answer },
            });
          } else if (event.signal.kind === 'answer') {
            await pc.setRemoteDescription(new RTCSessionDescription(event.signal.sdp));
            for (const cand of pendingIceRef.current.splice(0)) {
              await pc.addIceCandidate(new RTCIceCandidate(cand));
            }
          } else if (event.signal.kind === 'ice') {
            if (pc.remoteDescription) {
              await pc.addIceCandidate(new RTCIceCandidate(event.signal.candidate));
            } else {
              pendingIceRef.current.push(event.signal.candidate);
            }
          }
        } catch {
          // Ignore stale renegotiation frame
        }
      })();
    });
  }, [session?.callId, session?.peer.isBot, session?.status, subscribeWs, onSendWs]);

  // Call duration timer
  useEffect(() => {
    if (!session || session.status !== 'active') {
      setElapsedSec(0);
      return;
    }
    const start = Date.now();
    const timer = setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - start) / 1000));
    }, 500);
    return () => clearInterval(timer);
  }, [session?.callId, session?.status]);

  // Ensure tracks are always stopped when unmounting
  useEffect(() => () => stopAllMedia(), []);

  if (!session) return null;

  function toggleMic() {
    const stream = localStreamRef.current;
    if (!stream) return;
    const next = !micMuted;
    for (const track of stream.getAudioTracks()) {
      track.enabled = !next;
    }
    setMicMuted(next);
  }

  function toggleCam() {
    const stream = localStreamRef.current;
    if (!stream) return;
    const videoTracks = stream.getVideoTracks();
    if (videoTracks.length === 0) return;
    const next = !camOff;
    for (const track of videoTracks) {
      track.enabled = !next;
    }
    setCamOff(next);
  }

  // Compact incoming call modal
  if (session.direction === 'incoming' && session.status === 'ringing') {
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0f1716]/55 backdrop-blur-[2px]"
        role="dialog"
        aria-modal="true"
        aria-labelledby="incoming-call-title"
      >
        <div className="w-full max-w-sm bg-surface border border-hairline rounded-xl p-7 text-center shadow-xl">
          <div className="flex justify-center">
            <Avatar seed={session.peer.uid} label={session.peer.displayName} size="lg" online />
          </div>
          <p className="mt-4 text-xs font-medium text-brand-deep">
            {session.video ? 'Incoming video call' : 'Incoming voice call'}
          </p>
          <h2
            id="incoming-call-title"
            className="mt-1 font-display text-xl font-bold text-ink"
          >
            {session.peer.displayName}
          </h2>
          <p className="mt-0.5 text-sm font-mono text-ink-muted">@{session.peer.userId}</p>

          <div className="mt-7 grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => onDecline(session.callId)}
              className="h-11 px-4 rounded-lg bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-950/70 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors"
            >
              <PhoneOff className="w-4 h-4" />
              Decline
            </button>
            <button
              type="button"
              onClick={() => onAccept(session.callId)}
              className="h-11 px-4 rounded-lg bg-brand hover:bg-brand-strong text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Phone className="w-4 h-4" />
              Accept
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Ended / Unavailable state with voicemail handoff
  if (session.status === 'ended') {
    const reasonCopy =
      session.endReason === 'offline'
        ? `${session.peer.displayName} is currently offline.`
        : session.endReason === 'busy'
          ? `${session.peer.displayName} is already on another call.`
          : session.endReason === 'declined'
            ? `${session.peer.displayName} declined the call.`
            : session.endReason === 'timeout'
              ? 'No answer.'
              : session.endReason === 'cancelled'
                ? 'Call cancelled.'
                : 'Call ended.';

    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0f1716]/55 backdrop-blur-[2px]"
        role="dialog"
        aria-modal="true"
      >
        <div className="w-full max-w-sm bg-surface border border-hairline rounded-xl p-7 text-center shadow-xl">
          <div className="flex justify-center">
            <Avatar
              seed={session.peer.uid}
              label={session.peer.displayName}
              size="lg"
              kind={session.peer.isBot ? 'bot' : 'user'}
            />
          </div>
          <h2 className="mt-4 font-display text-lg font-bold text-ink">
            {session.peer.displayName}
          </h2>
          <p className="mt-1 text-sm text-ink-secondary">{reasonCopy}</p>

          <div className="mt-6 flex justify-center">
            <button
              type="button"
              onClick={onDismiss}
              className="h-10 px-5 rounded-lg border border-hairline-strong bg-surface hover:bg-surface-muted text-sm font-medium text-ink"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Ringing (outgoing) or Active WebRTC Video Call stage
  const statusLine =
    session.status === 'ringing'
      ? 'Calling...'
      : session.peer.isBot
        ? `Mirror preview · ${formatDurationSec(elapsedSec)}`
        : connState === 'connected'
          ? `Connected · ${formatDurationSec(elapsedSec)}`
          : connState === 'failed'
            ? `Reconnecting · ${formatDurationSec(elapsedSec)}`
            : `Connecting... · ${formatDurationSec(elapsedSec)}`;

  const isVoiceOnly = !session.video;
  const showRemoteVideo =
    !isVoiceOnly &&
    session.status === 'active' &&
    ((session.peer.isBot && hasLocalVideo && !camOff) || (!session.peer.isBot && hasRemoteVideo));

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#0e1918] text-white"
      role="dialog"
      aria-modal="true"
      aria-label={`${isVoiceOnly ? 'Voice' : 'Video'} call with ${session.peer.displayName}`}
    >
      {/* Top call bar */}
      <header className="h-16 px-6 flex items-center justify-between border-b border-white/10 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <Avatar
            seed={session.peer.uid}
            label={session.peer.displayName}
            size="sm"
            kind={session.peer.isBot ? 'bot' : 'user'}
            online
          />
          <div className="min-w-0">
            <h2 className="font-display text-base font-bold text-white truncate">
              {session.peer.displayName}
            </h2>
            <p className="text-xs text-white/70 font-mono tabular-nums truncate">
              @{session.peer.userId} · {isVoiceOnly ? 'Voice' : 'Video'} · {statusLine}
            </p>
          </div>
        </div>
      </header>

      {/* Main call stage */}
      <div className="flex-1 relative min-h-0 flex items-center justify-center overflow-hidden p-4 sm:p-6">
        <div className="relative w-full h-full max-w-5xl rounded-xl overflow-hidden bg-[#142422] border border-white/10 flex items-center justify-center">
          {/* Keep video element mounted even for voice-only so remote audio plays cleanly */}
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            muted={session.peer.isBot}
            className={`w-full h-full object-cover ${
              session.peer.isBot ? 'scale-x-[-1]' : ''
            } ${showRemoteVideo ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
          />

          {/* Centered avatar stage for voice-only calls or when waiting/camera off */}
          {!showRemoteVideo && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-6">
              <div className="relative flex items-center justify-center">
                {isVoiceOnly && (
                  <>
                    <span className="absolute w-36 h-36 rounded-full bg-brand/15 animate-ping" />
                    <span className="absolute w-28 h-28 rounded-full border border-brand/40" />
                  </>
                )}
                <Avatar
                  seed={session.peer.uid}
                  label={session.peer.displayName}
                  size="xl"
                  kind={session.peer.isBot ? 'bot' : 'user'}
                />
              </div>
              <p className="mt-6 font-display text-2xl font-bold text-white">
                {session.peer.displayName}
              </p>
              <p className="mt-1.5 text-sm text-white/70 tabular-nums">
                {session.status === 'ringing'
                  ? 'Ringing... waiting for answer'
                  : isVoiceOnly
                    ? connState === 'connected'
                      ? `Voice connected · ${formatDurationSec(elapsedSec)}`
                      : session.peer.isBot
                        ? `Audio check · ${formatDurationSec(elapsedSec)}`
                        : `Connecting audio... · ${formatDurationSec(elapsedSec)}`
                    : session.peer.isBot
                      ? 'Camera is off or unavailable'
                      : 'Waiting for peer video stream'}
              </p>
            </div>
          )}

          {mediaNotice && (
            <div className="absolute top-4 left-1/2 -translate-x-1/2 px-3.5 py-2 rounded-lg bg-black/70 border border-white/15 text-xs text-white/90 text-center max-w-md">
              {mediaNotice}
            </div>
          )}

          {/* Local PiP preview for human-to-human video calls */}
          {!isVoiceOnly && !session.peer.isBot && (
            <div className="absolute bottom-4 right-4 w-32 sm:w-44 aspect-video rounded-lg overflow-hidden bg-[#0c1615] border border-white/20 flex items-center justify-center">
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                className={`w-full h-full object-cover scale-x-[-1] ${
                  hasLocalVideo && !camOff ? 'opacity-100' : 'opacity-0'
                }`}
              />
              {(!hasLocalVideo || camOff) && (
                <span className="absolute text-[11px] text-white/65">Camera off</span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Bottom controls */}
      <footer className="py-5 px-6 border-t border-white/10 flex items-center justify-center gap-3 shrink-0">
        <button
          type="button"
          onClick={toggleMic}
          disabled={!localStreamRef.current}
          aria-label={micMuted ? 'Unmute microphone' : 'Mute microphone'}
          aria-pressed={micMuted}
          className={`h-12 px-4 rounded-lg inline-flex items-center gap-2 text-sm font-medium transition-colors disabled:opacity-40 ${
            micMuted
              ? 'bg-white text-[#172220] hover:bg-white/90'
              : 'bg-white/12 hover:bg-white/20 text-white'
          }`}
        >
          {micMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          <span className="hidden sm:inline">{micMuted ? 'Unmute' : 'Mute'}</span>
        </button>

        {!isVoiceOnly && (
          <button
            type="button"
            onClick={toggleCam}
            disabled={!hasLocalVideo}
            aria-label={camOff ? 'Turn camera on' : 'Turn camera off'}
            aria-pressed={camOff}
            className={`h-12 px-4 rounded-lg inline-flex items-center gap-2 text-sm font-medium transition-colors disabled:opacity-40 ${
              camOff
                ? 'bg-white text-[#172220] hover:bg-white/90'
                : 'bg-white/12 hover:bg-white/20 text-white'
            }`}
          >
            {camOff ? <VideoOff className="w-4 h-4" /> : <Video className="w-4 h-4" />}
            <span className="hidden sm:inline">{camOff ? 'Camera on' : 'Camera off'}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            if (session.status === 'ringing') {
              onCancel(session.callId);
            } else {
              onEnd(session.callId);
            }
          }}
          className="h-12 px-6 rounded-lg bg-[#dc2626] hover:bg-[#b91c1c] text-white text-sm font-medium inline-flex items-center gap-2 transition-colors"
        >
          <PhoneOff className="w-4 h-4" />
          {session.status === 'ringing' ? 'Cancel' : 'End call'}
        </button>
      </footer>
    </div>
  );
}
