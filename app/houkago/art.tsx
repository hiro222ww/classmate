import { COLORS, type Icon, type Look } from "@/lib/school/look";
import type { VoiceMode } from "./voice";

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

const LINE = "#3b2a20";
const SKIN = "#ffe0c2";

/** 頭の絵。中心は (40, 24)、半径は15くらい。 */
function Head({ icon }: { icon: Icon }) {
  switch (icon) {
    case "cat":
      return (
        <g fill="#f0a24f">
          <path d="M26 18V4l12 7zM54 18V4l-12 7z" />
          <circle cx="40" cy="24" r="15.5" />
          <path d="M40 9.5v5M33.5 10.5l2 4M46.5 10.5l-2 4" stroke="#c9772a" strokeWidth="2.4" fill="none" strokeLinecap="round" />
          <path d="M23 26h6M23 30l6-1M57 26h-6M57 30l-6-1" stroke={LINE} strokeWidth="1" />
        </g>
      );
    case "dog":
      return (
        <g fill="#f4dfc0">
          <circle cx="40" cy="24" r="15.5" />
          <path d="M30 10q-11-1-11 12 0 9 5 9 5-3 6-21zM50 10q11-1 11 12 0 9-5 9-5-3-6-21z" fill="#8a5a34" />
          <ellipse cx="40" cy="30" rx="7.5" ry="6" fill="#fff8ec" />
        </g>
      );
    case "bear":
      return (
        <g fill="#9a6a43">
          <circle cx="28" cy="12" r="6" /><circle cx="52" cy="12" r="6" />
          <circle cx="28" cy="12" r="3" fill="#d9a77c" /><circle cx="52" cy="12" r="3" fill="#d9a77c" />
          <circle cx="40" cy="24" r="15.5" />
          <ellipse cx="40" cy="30" rx="7.5" ry="6" fill="#efd2b0" />
        </g>
      );
    case "rabbit":
      return (
        <g fill="#fbf4f1" stroke="#d9c4bd" strokeWidth="1">
          <path d="M34 14Q24-2 31-7q7 2 7 19zM46 14Q56-2 49-7q-7 2-7 19z" />
          <path d="M34 8q-4-8-2-11 3 3 4 11zM46 8q4-8 2-11-3 3-4 11z" fill="#f5b5b0" stroke="none" />
          <circle cx="40" cy="24" r="15" />
        </g>
      );
    case "chick":
      return (
        <g fill="#ffd34d">
          <path d="M38 10q-4-7 0-8 2 2 2 5 2-5 5-3 1 3-3 6z" />
          <circle cx="40" cy="24" r="15.5" />
        </g>
      );
    case "penguin":
      return (
        <g>
          <circle cx="40" cy="24" r="15.5" fill="#2c3a55" />
          <path d="M40 18q4-6 9-2 5 5 1 13-4 7-10 7t-10-7q-4-8 1-13 5-4 9 2z" fill="#fff" />
        </g>
      );
    case "short":
      return (
        <g>
          <circle cx="40" cy="25" r="14.5" fill={SKIN} />
          <path d="M25 25Q22 7 40 7t15 18q-2-7-6-9-10 4-18 0-4 2-6 9z" fill="#3a2b28" />
        </g>
      );
    case "long":
      return (
        <g>
          <path d="M24 38Q20 7 40 7t16 31q-8 3-16 3t-16-3z" fill="#5a3a2c" />
          <circle cx="40" cy="25" r="13.5" fill={SKIN} />
          <path d="M25.5 24Q25 8 40 8t14.5 16q-2-6-7-8-9 3-15 0-5 2-7 8z" fill="#5a3a2c" />
        </g>
      );
  }
}

export function Face({ look, loud = false }: { look: Look; loud?: boolean }) {
  const beak = look.icon === "chick" || look.icon === "penguin";
  return (
    <g className={loud ? "face loud" : "face"}>
      <Head icon={look.icon} />
      <circle cx="34" cy="23" r="1.9" fill={LINE} /><circle cx="46" cy="23" r="1.9" fill={LINE} />
      <path d="M28.5 28h3M48.5 28h3" stroke="#f08a7c" strokeWidth="2.6" strokeLinecap="round" opacity=".7" />
      {beak ? (
        <g fill="#f08a24"><path d="M35.5 28h9l-4.5 3.6z" />{loud ? <path className="mouth" d="M36.5 31h7L40 35.5z" fill="#c4601a" /> : null}</g>
      ) : loud ? (
        <ellipse className="mouth" cx="40" cy="31" rx="3.4" ry="3.6" fill="#a8362c" />
      ) : (
        <path d="M36.5 29.5q3.5 3.2 7 0" fill="none" stroke={LINE} strokeWidth="1.6" strokeLinecap="round" />
      )}
    </g>
  );
}

export function Seat({ look, voice, loud = false }: { look: Look | null; voice: VoiceMode; loud?: boolean }) {
  return (
    <svg viewBox="0 -8 80 84" aria-hidden="true">
      {look ? (
        <g className="per">
          <path fill={COLORS[look.color]} d="M17 56q0-20 23-20t23 20z" />
          <path fill="#fff" d="M33 37.5h14l-7 8z" opacity=".9" />
          <Face look={look} loud={loud} />
          {loud ? (
            <g className="waves" fill="none" stroke="#e8792b" strokeWidth="2.8" strokeLinecap="round">
              <path d="M61 17q4 7 0 14M19 17q-4 7 0 14" />
              <path d="M67 12q7 12 0 24M13 12q-7 12 0 24" />
            </g>
          ) : null}
        </g>
      ) : null}
      <path fill="#c98a4e" d="M6 50h68v9H6z" />
      <path fill="#8a5427" d="M11 59h5v17h-5zM64 59h5v17h-5z" />
      {look && voice !== "none" ? (
        <g className="per">
          <circle cx="62" cy="48" r="9" fill={voice === "talk" ? "#e8792b" : "#4b5870"} stroke="#fff" strokeWidth="2" />
          {voice === "talk" ? (
            <path d="M62 43v4.5M58.5 47.5a3.5 3.5 0 007 0M62 51v2" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
          ) : (
            <path d="M58 50v-2a4 4 0 018 0v2M58 49.5v2M66 49.5v2" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
          )}
        </g>
      ) : null}
    </svg>
  );
}
