import type { VoiceMode } from "./voice";

const COLORS = ["#e2574c", "#2f7fc1", "#c98f10", "#7a5ea8", "#3a8f7b"];
/** 人ごとの色。自分はいつも紺。 */
export function colorOf(id: string, mine: boolean) {
  if (mine) return "#17407f";
  let n = 0;
  for (const c of id) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  return COLORS[n % COLORS.length];
}

export function Windows() {
  return (
    <svg className="win" viewBox="0 0 480 190" role="img" aria-label="夕焼けの見える廊下の窓">
      <defs>
        <linearGradient id="hk-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#6d7fc0" />
          <stop offset=".45" stopColor="#f3a183" />
          <stop offset="1" stopColor="#ffd27a" />
        </linearGradient>
      </defs>
      <path fill="url(#hk-sky)" d="M0 0h480v190H0z" />
      <circle cx="338" cy="112" r="34" fill="#fff0b8" />
      <path fill="#ffc9a0" opacity=".8" d="M40 52q30-14 62-4 26-12 54 3 22 0 26 9H22q4-8 18-8zM250 34q26-10 50-2 24-6 38 6H236q4-4 14-4z" />
      <path fill="#c9798a" d="M0 132h34v-22h30v14h40V96h34v30h52v-14h44v20h60v-26h30v20h48v-12h40v18h68v50H0z" />
      <path fill="#6b4d80" d="M0 152h58v-18h38v24h70v-14h46v18h84v-24h36v18h60v-12h42v20h46v26H0z" />
      <g fill="#7d4a22">
        <path d="M0 0h480v9H0zM0 172h480v18H0z" />
        <path d="M0 0h9v180H0zM114 0h12v180h-12zM234 0h12v180h-12zM354 0h12v180h-12zM471 0h9v180h-9z" />
        <path d="M0 84h480v5H0z" opacity=".75" />
      </g>
      <path fill="#a9692f" d="M0 172h480v5H0z" />
    </svg>
  );
}

export function Door({ people, lit }: { people: number; lit: boolean }) {
  return (
    <svg className="door" viewBox="0 0 160 190" aria-hidden="true">
      <path fill="#7d4a22" d="M0 0h160v190H0z" />
      <path fill={lit ? "#ffd77c" : "#5d5347"} d="M8 8h144v182H8z" />
      <g className="slide">
        <path fill="#b8763c" d="M12 10h136v180H12z" />
        <path fill="#c98a4e" d="M12 10h6v180h-6z" />
        <path fill={lit ? "#ffe59a" : "#8c8272"} d="M28 26h104v71H28z" />
        <g fill="#17407f" opacity={lit ? 0.85 : 0.45}>
          {Array.from({ length: people }, (_, i) => {
            const x = 80 + (i - (people - 1) / 2) * Math.min(25, 92 / people);
            return (
              <g key={i}>
                <circle cx={x} cy="66" r="9" />
                <path d={`M${x - 13} 97q0-21 13-21t13 21z`} />
              </g>
            );
          })}
        </g>
        <path fill="none" stroke="#7d4a22" strokeWidth="4" d="M28 26h104v71H28zM80 26v71" />
        <path fill="#a5672f" d="M28 112h104v64H28z" />
        <rect x="134" y="104" width="7" height="30" rx="3" fill="#4d2c12" />
      </g>
    </svg>
  );
}

export function Seat({ color, voice }: { color: string | null; voice: VoiceMode }) {
  return (
    <svg viewBox="0 0 80 74" aria-hidden="true">
      {color ? (
        <g className="per">
          <circle cx="40" cy="20" r="13" fill={color} />
          <path fill={color} d="M18 52q0-19 22-19t22 19z" />
          {voice === "talk" ? <path d="M58 44L68 12" stroke={color} strokeWidth="9" strokeLinecap="round" /> : null}
          {voice === "hear" ? (
            <>
              <path d="M25 22v-3a15 15 0 0130 0v3" fill="none" stroke="#1d2a44" strokeWidth="4" />
              <path d="M21 18h7v12h-7zM52 18h7v12h-7z" fill="#1d2a44" />
            </>
          ) : null}
        </g>
      ) : null}
      <path fill="#c98a4e" d="M6 48h68v9H6z" />
      <path fill="#8a5427" d="M11 57h5v17h-5zM64 57h5v17h-5z" />
    </svg>
  );
}
