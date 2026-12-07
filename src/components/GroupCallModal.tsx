import {
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Users,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatDurationSec } from '../lib/format';
import type {
  ActiveGroupCallSummary,
  CallPeerInfo,
  GroupCallParticipant,
  ServerWsEvent,
  UserSelf,
} from '../types';
import { Avatar } from './Avatar';

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }],
};

interface IncomingGroupCallBannerProps {
  call: ActiveGroupCallSummary;
  caller: CallPeerInfo;
  onJoin: (conversationId: string, video: boolean) => void;
  onDismiss: () => void;
}

export function IncomingGroupCallModal({
  call,
  caller,
  onJoin,
  onDismiss,
}: IncomingGroupCallBannerProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0f1716]/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="incoming-group-call-title"
    >
      <div className="w-full max-w-sm bg-surface border border-hairline rounded-xl p-6 text-center shadow-xl">
        <div className="flex justify-center">
          <Avatar seed={call.conversationId} label={call.conversationName} size="lg" kind="group" />
        </div>
        <p className="mt-4 text-xs font-medium text-brand-deep">
          {call.video ? 'Incoming group video call' : 'Incoming group voice call'}
        </p>
        <h2
          id="incoming-group-call-title"
          className="mt-1 font-display text-xl font-bold text-ink truncate"
        >
          {call.conversationName}
        </h2>
        <p className="mt-0.5 text-xs text-ink-muted">
          Started by {caller.displayName} · {call.participants.length} in call
        </p>

        <div className="mt-6 grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={onDismiss}
            className="h-11 px-4 rounded-lg bg-surface-muted hover:bg-hairline text-ink text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors"
          >
            <X className="w-4 h-4" />
            Dismiss
          </button>
          <button
            type="button"
            onClick={() => onJoin(call.conversationId, call.video)}
            className="h-11 px-4 rounded-lg bg-brand hover:bg-brand-strong text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors"
          >
            {call.video ? <Video className="w-4 h-4" /> : <Phone className="w-4 h-4" />}
            Join
          </button>
        </div>
      </div>
    </div>
  );
}

interface RemoteTileProps {
  participant: GroupCallParticipant;
  stream: MediaStream | undefined;
  isSelf: boolean;
  isCallVideo: boolean;
  localStream: MediaStream | null;
}

function ParticipantTile({
  participant,
  stream,
  isSelf,
  isCallVideo,
  localStream,
}: RemoteTileProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const activeStream = isSelf ? localStream : stream;
  const hasLiveVideo =
    isCallVideo &&
    !participant.camOff &&
    Boolean(activeStream && activeStream.getVideoTracks().some((t) => t.readyState === 'live'));

  useEffect(() => {
    if (videoRef.current && activeStream) {
      if (videoRef.current.srcObject !== activeStream) {
        videoRef.current.srcObject = activeStream;
      }
    }
  }, [activeStream]);

  return (
    <div className="relative rounded-xl overflow-hidden bg-[#142422] border border-white/10 flex items-center justify-center min-h-[180px]">
      {activeStream && (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted={isSelf}
          className={`w-full h-full object-cover ${isSelf ? 'scale-x-[-1]' : ''} ${
            hasLiveVideo ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        />
      )}

      {!hasLiveVideo && (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center">
          <div className="relative flex items-center justify-center">
            {!participant.micMuted && !isCallVideo && (
              <span className="absolute w-20 h-20 rounded-full border border-brand/40" />
            )}
            <Avatar seed={participant.uid} label={participant.displayName} size="lg" />
          </div>
          <p className="mt-3 text-sm font-semibold text-white truncate max-w-full">
            {participant.displayName}
            {isSelf ? ' (You)' : ''}
          </p>
        </div>
      )}

      <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 pointer-events-none">
        <span className="px-2 py-0.5 rounded bg-black/60 text-[11px] font-medium text-white truncate">
          {participant.displayName}
          {isSelf ? ' (You)' : ''}
        </span>
        {participant.micMuted && (
          <span className="w-6 h-6 rounded bg-rose-600/90 text-white flex items-center justify-center shrink-0">
            <MicOff className="w-3.5 h-3.5" />
          </span>
        )}
      </div>
    </div>
  );
}

interface GroupCallModalProps {
  call: ActiveGroupCallSummary;
  currentUser: UserSelf;
  canEndForAll: boolean;
  subscribeWs: (listener: (event: ServerWsEvent) => void) => () => void;
  onSendWs: (payload: Record<string, unknown>) => void;
  onLeave: (callId: string) => void;
  onEndForAll: (callId: string) => void;
}

export function GroupCallModal({
  call,
  currentUser,
  canEndForAll,
  subscribeWs,
  onSendWs,
  onLeave,
  onEndForAll,
}: GroupCallModalProps) {
  const [micMuted, setMicMuted] = useState(false);
  const [camOff, setCamOff] = useState(!call.video);
  const [hasLocalVideo, setHasLocalVideo] = useState(false);
  const [localStreamState, setLocalStreamState] = useState<MediaStream | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const [mediaNotice, setMediaNotice] = useState('');
  const [elapsedSec, setElapsedSec] = useState(() =>
    Math.max(0, Math.floor((Date.now() - call.startedAt) / 1000)),
  );

  const localStreamRef = useRef<MediaStream | null>(null);
  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const offerSentRef = useRef<Set<string>>(new Set());

  function closePeer(peerUid: string) {
    const pc = pcsRef.current.get(peerUid);
    if (pc) {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.close();
      pcsRef.current.delete(peerUid);
    }
    pendingIceRef.current.delete(peerUid);
    offerSentRef.current.delete(peerUid);
    setRemoteStreams((prev) => {
      if (!(peerUid in prev)) return prev;
      const next = { ...prev };
      delete next[peerUid];
      return next;
    });
  }

  function closeAll() {
    for (const uid of Array.from(pcsRef.current.keys())) {
      closePeer(uid);
    }
    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) {
        track.stop();
      }
      localStreamRef.current = null;
    }
    setLocalStreamState(null);
  }

  // Acquire local audio/video once for this call
  useEffect(() => {
    let cancelled = false;
    async function initMedia() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setMediaNotice('Microphone/camera access is unavailable in this browser context.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: call.video ? { width: { ideal: 960 }, height: { ideal: 540 } } : false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        localStreamRef.current = stream;
        setLocalStreamState(stream);
        const videoAvailable = stream.getVideoTracks().length > 0;
        setHasLocalVideo(videoAvailable);
        setCamOff(!videoAvailable);
        setMicMuted(false);
        // Attach tracks to any already-created PCs
        for (const pc of pcsRef.current.values()) {
          const existingTrackIds = new Set(pc.getSenders().map((s) => s.track?.id).filter(Boolean));
          for (const track of stream.getTracks()) {
            if (!existingTrackIds.has(track.id)) {
              pc.addTrack(track, stream);
            }
          }
        }
      } catch {
        try {
          const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
          if (cancelled) {
            audioOnly.getTracks().forEach((t) => t.stop());
            return;
          }
          localStreamRef.current = audioOnly;
          setLocalStreamState(audioOnly);
          setHasLocalVideo(false);
          setCamOff(true);
          setMicMuted(false);
          if (call.video) {
            setMediaNotice('Camera unavailable — joined with audio only.');
          }
          onSendWs({
            type: 'group-call:media-state',
            callId: call.callId,
            micMuted: false,
            camOff: true,
          });
        } catch {
          setHasLocalVideo(false);
          setCamOff(true);
          setMicMuted(true);
          setMediaNotice('Joined in listen-only mode (mic/camera permission denied).');
          onSendWs({
            type: 'group-call:media-state',
            callId: call.callId,
            micMuted: true,
            camOff: true,
          });
        }
      }
    }
    void initMedia();
    return () => {
      cancelled = true;
      closeAll();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [call.callId]);

  function getOrCreatePeer(peerUid: string): RTCPeerConnection {
    const existing = pcsRef.current.get(peerUid);
    if (existing) return existing;

    const pc = new RTCPeerConnection(RTC_CONFIG);
    pcsRef.current.set(peerUid, pc);

    const stream = localStreamRef.current;
    if (stream) {
      for (const track of stream.getTracks()) {
        pc.addTrack(track, stream);
      }
    } else {
      pc.addTransceiver('audio', { direction: 'recvonly' });
      if (call.video) {
        pc.addTransceiver('video', { direction: 'recvonly' });
      }
    }

    const remoteStream = new MediaStream();
    pc.ontrack = (ev) => {
      const target = ev.streams[0] ?? remoteStream;
      if (!ev.streams[0]) {
        remoteStream.addTrack(ev.track);
      }
      setRemoteStreams((prev) => ({ ...prev, [peerUid]: target }));
    };

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        onSendWs({
          type: 'group-call:signal',
          callId: call.callId,
          targetUid: peerUid,
          signal: { kind: 'ice', candidate: ev.candidate.toJSON() },
        });
      }
    };

    return pc;
  }

  // Sync mesh peers whenever participant list changes
  const participantKey = call.participants
    .map((p) => p.uid)
    .sort()
    .join(',');

  useEffect(() => {
    const activePeerUids = new Set(
      call.participants.map((p) => p.uid).filter((u) => u !== currentUser.uid),
    );
    // Clean up departed peers
    for (const uid of Array.from(pcsRef.current.keys())) {
      if (!activePeerUids.has(uid)) {
        closePeer(uid);
      }
    }
    // Establish connections with deterministic offerer (lexicographically smaller uid creates offer)
    for (const peerUid of activePeerUids) {
      const isOfferer = currentUser.uid < peerUid;
      if (isOfferer && !offerSentRef.current.has(peerUid)) {
        offerSentRef.current.add(peerUid);
        const pc = getOrCreatePeer(peerUid);
        void (async () => {
          try {
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            onSendWs({
              type: 'group-call:signal',
              callId: call.callId,
              targetUid: peerUid,
              signal: { kind: 'offer', sdp: offer },
            });
          } catch {
            offerSentRef.current.delete(peerUid);
          }
        })();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [participantKey, call.callId, currentUser.uid, localStreamState]);

  // Handle incoming group-call WebRTC signaling
  useEffect(() => {
    return subscribeWs((event) => {
      if (event.type !== 'group-call:signal' || event.callId !== call.callId) return;
      const peerUid = event.fromUid;
      void (async () => {
        try {
          const pc = getOrCreatePeer(peerUid);
          if (event.signal.kind === 'offer') {
            await pc.setRemoteDescription(new RTCSessionDescription(event.signal.sdp));
            const queued = pendingIceRef.current.get(peerUid) ?? [];
            pendingIceRef.current.delete(peerUid);
            for (const c of queued) {
              await pc.addIceCandidate(new RTCIceCandidate(c));
            }
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            onSendWs({
              type: 'group-call:signal',
              callId: call.callId,
              targetUid: peerUid,
              signal: { kind: 'answer', sdp: answer },
            });
          } else if (event.signal.kind === 'answer') {
            await pc.setRemoteDescription(new RTCSessionDescription(event.signal.sdp));
            const queued = pendingIceRef.current.get(peerUid) ?? [];
            pendingIceRef.current.delete(peerUid);
            for (const c of queued) {
              await pc.addIceCandidate(new RTCIceCandidate(c));
            }
          } else if (event.signal.kind === 'ice') {
            if (pc.remoteDescription) {
              await pc.addIceCandidate(new RTCIceCandidate(event.signal.candidate));
            } else {
              const list = pendingIceRef.current.get(peerUid) ?? [];
              list.push(event.signal.candidate);
              pendingIceRef.current.set(peerUid, list);
            }
          }
        } catch {
          // Ignore stale renegotiation frame
        }
      })();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [call.callId, subscribeWs, onSendWs]);

  // Live duration timer
  useEffect(() => {
    const timer = setInterval(() => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - call.startedAt) / 1000)));
    }, 1000);
    return () => clearInterval(timer);
  }, [call.startedAt]);

  function toggleMic() {
    const stream = localStreamRef.current;
    if (!stream) return;
    const next = !micMuted;
    for (const track of stream.getAudioTracks()) {
      track.enabled = !next;
    }
    setMicMuted(next);
    onSendWs({
      type: 'group-call:media-state',
      callId: call.callId,
      micMuted: next,
      camOff,
    });
  }

  function toggleCam() {
    const stream = localStreamRef.current;
    if (!stream) return;
    const tracks = stream.getVideoTracks();
    if (tracks.length === 0) return;
    const next = !camOff;
    for (const track of tracks) {
      track.enabled = !next;
    }
    setCamOff(next);
    onSendWs({
      type: 'group-call:media-state',
      callId: call.callId,
      micMuted,
      camOff: next,
    });
  }

  const count = call.participants.length;
  const gridCols =
    count <= 1
      ? 'grid-cols-1 max-w-2xl'
      : count === 2
        ? 'grid-cols-1 sm:grid-cols-2 max-w-5xl'
        : count <= 4
          ? 'grid-cols-2 max-w-5xl'
          : count <= 6
            ? 'grid-cols-2 md:grid-cols-3 max-w-6xl'
            : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 max-w-7xl';

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#0e1918] text-white"
      role="dialog"
      aria-modal="true"
      aria-label={`${call.video ? 'Group video' : 'Group voice'} call in ${call.conversationName}`}
    >
      <header className="h-16 px-5 sm:px-6 flex items-center justify-between border-b border-white/10 shrink-0 gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Avatar seed={call.conversationId} label={call.conversationName} size="sm" kind="group" />
          <div className="min-w-0">
            <h2 className="font-display text-base font-bold text-white truncate">
              {call.conversationName}
            </h2>
            <p className="text-xs text-white/70 font-mono tabular-nums truncate">
              {call.video ? 'Group video' : 'Group voice'} · {formatDurationSec(elapsedSec)}
            </p>
          </div>
        </div>
        <div className="inline-flex items-center gap-1.5 text-xs text-white/80 font-mono tabular-nums shrink-0">
          <Users className="w-4 h-4 text-brand" />
          {count}/{call.maxParticipants}
        </div>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 flex flex-col items-center justify-center relative">
        {mediaNotice && (
          <div className="mb-3 px-3.5 py-2 rounded-lg bg-black/65 border border-white/15 text-xs text-white/90 text-center max-w-md">
            {mediaNotice}
          </div>
        )}

        <div className={`w-full flex-1 grid gap-3 auto-rows-fr ${gridCols}`}>
          {call.participants.map((p) => (
            <ParticipantTile
              key={p.uid}
              participant={
                p.uid === currentUser.uid ? { ...p, micMuted, camOff } : p
              }
              stream={remoteStreams[p.uid]}
              isSelf={p.uid === currentUser.uid}
              isCallVideo={call.video}
              localStream={localStreamState}
            />
          ))}
        </div>

        {count === 1 && (
          <p className="mt-4 text-xs text-white/60 text-center">
            Waiting for other group members to join...
          </p>
        )}
      </div>

      <footer className="py-5 px-4 sm:px-6 border-t border-white/10 flex items-center justify-center flex-wrap gap-3 shrink-0">
        <button
          type="button"
          onClick={toggleMic}
          disabled={!localStreamState}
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

        {call.video && (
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
            closeAll();
            onLeave(call.callId);
          }}
          className="h-12 px-5 rounded-lg bg-[#dc2626] hover:bg-[#b91c1c] text-white text-sm font-medium inline-flex items-center gap-2 transition-colors"
        >
          <PhoneOff className="w-4 h-4" />
          Leave
        </button>

        {canEndForAll && count > 1 && (
          <button
            type="button"
            onClick={() => {
              closeAll();
              onEndForAll(call.callId);
            }}
            className="h-12 px-4 rounded-lg border border-rose-400/50 bg-rose-950/60 hover:bg-rose-900/70 text-rose-100 text-sm font-medium transition-colors"
          >
            End for all
          </button>
        )}
      </footer>
    </div>
  );
}
