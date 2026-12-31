/** 戸の音。録音は使わず、その場で合成する。 */
type Kind = "close" | "open" | "come";
let ctx: AudioContext | null = null;
let muted: boolean | null = null;

export function isMuted() {
  if (muted === null) {
    try {
      muted = localStorage.getItem("cm-mute") === "1";
    } catch {
      muted = false;
    }
  }
  return muted;
}
export function setMuted(next: boolean) {
  muted = next;
  try {
    localStorage.setItem("cm-mute", next ? "1" : "0");
  } catch {
    // 保存できなくても、開いている間は効く
  }
}

export function play(kind: Kind) {
  if (isMuted()) return;
  try {
    ctx ??= new AudioContext();
    void ctx.resume();
    render(kind, ctx, ctx.currentTime + 0.01);
  } catch {
    // 音が出せない環境では、動きだけにする
  }
}

function render(kind: Kind, c: AudioContext, t: number) {
  const out = c.createGain();
  out.gain.value = { close: 0.9, open: 0.7, come: 0.32 }[kind];
  out.connect(c.destination);
  const noise = c.createBuffer(1, c.sampleRate, c.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

  const hit = (at: number, freq: number, q: number, vol: number, len: number) => {
    const src = c.createBufferSource();
    const band = c.createBiquadFilter();
    const env = c.createGain();
    src.buffer = noise;
    band.type = "bandpass";
    band.frequency.value = freq;
    band.Q.value = q;
    env.gain.setValueAtTime(vol, at);
    env.gain.exponentialRampToValueAtTime(0.001, at + len);
    src.connect(band).connect(env).connect(out);
    src.start(at, Math.random() * 0.5);
    src.stop(at + len);
  };
  const thud = (at: number, vol: number) => {
    const osc = c.createOscillator();
    const env = c.createGain();
    osc.frequency.setValueAtTime(130, at);
    osc.frequency.exponentialRampToValueAtTime(48, at + 0.14);
    env.gain.setValueAtTime(vol, at);
    env.gain.exponentialRampToValueAtTime(0.001, at + 0.24);
    osc.connect(env).connect(out);
    osc.start(at);
    osc.stop(at + 0.25);
    hit(at, 1500, 0.8, vol * 0.7, 0.05);
  };

  const len = { close: 0.58, open: 0.5, come: 0.26 }[kind];
  for (let x = 0; x < len; x += 0.036 + Math.random() * 0.012) {
    const p = x / len;
    const vol = kind === "close" ? 0.35 + 0.65 * p : 1 - 0.7 * p;
    hit(t + x, 620 + Math.random() * 420, 2.2, vol, 0.05);
    hit(t + x, 210, 1.2, vol * 0.8, 0.06);
  }
  if (kind === "close") {
    thud(t + 0.61, 1);
    thud(t + 0.74, 0.28);
  } else {
    thud(t + len + 0.02, kind === "open" ? 0.45 : 0.3);
  }
}
