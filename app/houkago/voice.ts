import { call } from "./api";

export type VoiceMode = "none" | "talk" | "hear";
export type VoicePerson = { id: string; voice: VoiceMode; epoch: string | null };
export type Signal = { from: string; fromEpoch: string; toEpoch: string; kind: "offer" | "answer"; sdp: string };
export type VoiceInfo = { mode: VoiceMode; muted: boolean; blocked: boolean; connecting: boolean };

type Peer = {
  pc: RTCPeerConnection;
  epoch: string;
  audio: HTMLAudioElement;
  startedAt: number;
  connected: boolean;
  lostAt: number | null;
};

const GATHER_MS = 1500;
const CONNECT_MS = 12_000;
const LOST_MS = 6_000;
/** これより大きければ「声を出している」とみなす（0〜1）。 */
const LOUD = 0.02;

async function iceServers(): Promise<RTCIceServer[]> {
  const stun = { urls: "stun:stun.l.google.com:19302" };
  try {
    // 直接つながらない回線（会社や一部のスマホ）のための中継。設定は既存のものを使う
    const res = await fetch("/api/turn", { cache: "no-store" });
    const json = await res.json();
    if (Array.isArray(json?.iceServers) && json.iceServers.length > 0) return [stun, ...json.iceServers];
  } catch {
    // 中継なしで続ける
  }
  return [stun];
}

/**
 * 最大5人の通話。通話に入っている人どうしを直接つなぐ（聞くだけの人どうしはつながない）。
 * 参加し直すたびに epoch が変わり、古いやり取りは無視される。
 * 2人のうち id が小さい方が声をかけ（offer）、つながらなければ、かけ直す。
 */
export class Voice {
  private peers = new Map<string, Peer>();
  private epoch = "";
  private mode: VoiceMode = "none";
  private stream: MediaStream | null = null;
  private servers: RTCIceServer[] = [];
  private muted = false;
  private blocked = false;
  private people: VoicePerson[] = [];
  private turn = 0;

  constructor(
    private room: string,
    private me: string,
    private onChange: (info: VoiceInfo) => void
  ) {}

  /** ボタンを押した流れの中で呼ぶ（マイクと再生の許可に必要）。 */
  async set(mode: VoiceMode) {
    const turn = ++this.turn;
    let stream: MediaStream | null = null;
    if (mode === "talk") {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    }
    const servers = mode === "none" ? [] : await iceServers();
    if (turn !== this.turn) {
      stream?.getTracks().forEach((t) => t.stop());
      return;
    }
    this.hangUp();
    this.mode = mode;
    this.stream = stream;
    this.servers = servers;
    this.muted = false;
    this.epoch = newId();
    this.emit();
    await call("voice", { room: this.room, mode, epoch: this.epoch });
  }

  mute(muted: boolean) {
    this.muted = muted;
    this.stream?.getAudioTracks().forEach((t) => (t.enabled = !muted));
    this.emit();
  }

  /** ブラウザに再生を止められたとき、もう一度押してもらう。 */
  unblock() {
    this.blocked = false;
    this.peers.forEach((p) => void this.play(p.audio));
    this.emit();
  }

  stop() {
    this.turn++;
    this.hangUp();
    this.mode = "none";
  }

  get waiting() {
    return this.mode !== "none" && this.targets().some((p) => !this.peers.get(p.id)?.connected);
  }

  /** 教室の状態が届くたびに呼ぶ。 */
  sync(people: VoicePerson[], signals: Signal[]) {
    this.people = people;
    if (this.mode === "none") return;
    const targets = this.targets();
    const now = Date.now();
    for (const [id, peer] of this.peers) {
      const t = targets.find((x) => x.id === id);
      const tooSlow = !peer.connected && now - peer.startedAt > CONNECT_MS;
      const lost = peer.lostAt !== null && now - peer.lostAt > LOST_MS;
      if (!t || t.epoch !== peer.epoch || tooSlow || lost) this.drop(id);
    }
    for (const s of signals) {
      if (s.toEpoch !== this.epoch) continue;
      if (s.kind === "offer") void this.reply(s).catch(() => this.drop(s.from));
      else {
        const peer = this.peers.get(s.from);
        if (peer?.epoch === s.fromEpoch && peer.pc.signalingState === "have-local-offer") {
          void peer.pc.setRemoteDescription({ type: "answer", sdp: s.sdp }).catch(() => this.drop(s.from));
        }
      }
    }
    for (const t of targets) {
      if (this.me < t.id && !this.peers.has(t.id)) void this.offer(t).catch(() => this.drop(t.id));
    }
    this.emit();
  }

  /** いま声を出している人。音の大きさを返さないブラウザでは空になる。 */
  async speaking(): Promise<string[]> {
    const ids: string[] = [];
    let mine = false;
    for (const [id, { pc, connected }] of this.peers) {
      if (!connected) continue;
      const heard = pc.getReceivers().some((r) => r.getSynchronizationSources().some((s) => (s.audioLevel ?? 0) > LOUD));
      if (heard) ids.push(id);
      if (mine || this.muted || this.mode !== "talk") continue;
      (await pc.getStats()).forEach((s) => {
        if (s.type === "media-source" && s.kind === "audio" && (s.audioLevel ?? 0) > LOUD) mine = true;
      });
    }
    return mine ? [...ids, this.me] : ids;
  }

  private targets() {
    return this.people.filter(
      (p) => p.id !== this.me && p.voice !== "none" && p.epoch && !(p.voice === "hear" && this.mode === "hear")
    );
  }

  private async offer(t: VoicePerson) {
    const peer = this.create(t.id, t.epoch as string);
    const track = this.stream?.getAudioTracks()[0];
    if (track && this.stream) peer.pc.addTrack(track, this.stream);
    else peer.pc.addTransceiver("audio", { direction: "recvonly" });
    await peer.pc.setLocalDescription(await peer.pc.createOffer());
    await this.send(t.id, peer, "offer");
  }

  private async reply(s: Signal) {
    this.drop(s.from);
    const peer = this.create(s.from, s.fromEpoch);
    await peer.pc.setRemoteDescription({ type: "offer", sdp: s.sdp });
    const track = this.stream?.getAudioTracks()[0];
    if (track && this.stream) peer.pc.addTrack(track, this.stream);
    await peer.pc.setLocalDescription(await peer.pc.createAnswer());
    await this.send(s.from, peer, "answer");
  }

  private async send(to: string, peer: Peer, kind: "offer" | "answer") {
    await gathered(peer.pc);
    if (this.peers.get(to) !== peer || !peer.pc.localDescription) return;
    const res = await call<{ ok: boolean }>("signal", {
      room: this.room, to, kind, fromEpoch: this.epoch, toEpoch: peer.epoch, sdp: peer.pc.localDescription.sdp,
    });
    // 相手が入り直していたら、次の知らせでやり直す
    if (!res.ok && this.peers.get(to) === peer) this.drop(to);
  }

  private create(id: string, epoch: string): Peer {
    const pc = new RTCPeerConnection({ iceServers: this.servers });
    const audio = new Audio();
    audio.autoplay = true;
    audio.setAttribute("playsinline", "");
    const peer: Peer = { pc, epoch, audio, startedAt: Date.now(), connected: false, lostAt: null };
    pc.ontrack = (e) => {
      audio.srcObject = e.streams[0] ?? new MediaStream([e.track]);
      void this.play(audio);
    };
    pc.onconnectionstatechange = () => {
      if (this.peers.get(id) !== peer) return;
      if (pc.connectionState === "connected") {
        peer.connected = true;
        peer.lostAt = null;
      } else if (pc.connectionState === "failed") this.drop(id);
      else if (pc.connectionState === "disconnected") peer.lostAt = Date.now();
      this.emit();
    };
    this.peers.set(id, peer);
    return peer;
  }

  private async play(audio: HTMLAudioElement) {
    try {
      await audio.play();
    } catch (e) {
      if ((e as Error).name === "NotAllowedError") {
        this.blocked = true;
        this.emit();
      }
    }
  }

  private drop(id: string) {
    const peer = this.peers.get(id);
    if (!peer) return;
    this.peers.delete(id);
    peer.pc.onconnectionstatechange = null;
    peer.pc.ontrack = null;
    peer.pc.close();
    peer.audio.pause();
    peer.audio.srcObject = null;
  }

  private hangUp() {
    for (const id of [...this.peers.keys()]) this.drop(id);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.blocked = false;
  }

  private emit() {
    this.onChange({ mode: this.mode, muted: this.muted, blocked: this.blocked, connecting: this.waiting });
  }
}

function gathered(pc: RTCPeerConnection) {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise<void>((resolve) => {
    const done = () => {
      window.clearTimeout(timer);
      pc.removeEventListener("icegatheringstatechange", check);
      resolve();
    };
    const check = () => pc.iceGatheringState === "complete" && done();
    const timer = window.setTimeout(done, GATHER_MS);
    pc.addEventListener("icegatheringstatechange", check);
  });
}

export function newId(): string {
  // randomUUID は https 以外では使えない
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const h = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
