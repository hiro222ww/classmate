"use client";

import { FormEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ApiError, call } from "./api";
import { COLORS, COLOR_LABEL, GROUPS, lookOf, lookText, type Look } from "@/lib/school/look";
import { Face, Seat } from "./art";
import { isMuted, play, setMuted } from "./sound";
import { callingUrl } from "@/lib/school/share";
import { Voice, type Signal, type VoiceInfo, type VoiceMode } from "./voice";

type Person = { id: string; name: string; look?: string | null; voice: VoiceMode; epoch: string | null };
type Message = { id: number; who: string | null; name: string; body: string };
export type RoomState = {
  room: string; topic: string; cap: number; shut: boolean; mine: boolean;
  classId: string | null; pair: boolean | null; me: string; people: Person[];
  messages: Message[]; signals: Signal[]; full: boolean;
  ask: { id: string; name: string; pair: boolean; by: string | null } | null;
  joined: { id: string; name: string; pair: boolean; classId: string | null; names: string[] } | null;
};

export type Talk = { topic: string | null; minutes: number };

const LABEL: Record<VoiceMode, string> = { talk: "通話中", hear: "聞いています", none: "文字だけ" };
const CHOICE: Record<VoiceMode, string> = { talk: "話す", hear: "聞く", none: "入らない" };
const SILENT: VoiceInfo = { mode: "none", muted: false, blocked: false, connecting: false };

export default function Room(props: {
  id: string;
  onLeave: (message?: string, talk?: Talk) => void;
  onBook: () => void;
  onToast: (message: string) => void;
}) {
  const { id, onLeave, onBook, onToast } = props;
  const [state, setState] = useState<RoomState | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [sheet, setSheet] = useState<"keep" | "invite" | "settings" | { person: Person } | null>(null);
  const [door, setDoor] = useState<"open" | "close" | null>(null);
  const [voice, setVoice] = useState<VoiceInfo>(SILENT);
  const [loud, setLoud] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [sound, setSound] = useState(() => !isMuted());

  const last = useRef(0);
  const prev = useRef<RoomState | null>(null);
  const mesh = useRef<Voice | null>(null);
  const arrivals = useRef(new Map<string, number>());
  const active = useRef(0);
  const leaving = useRef(false);
  /** Xを開きに行った時刻。戻るまで席を残す。 */
  const calling = useRef(0);
  /** 誰かと一緒にいた時間。帰るときに出す。 */
  const together = useRef({ ms: 0, at: 0 });

  const apply = useCallback(
    (s: RoomState) => {
      const before = prev.current;
      prev.current = s;
      const now = Date.now();
      if (before && before.people.length > 1) together.current.ms += now - together.current.at;
      together.current.at = now;
      const fresh = s.messages.filter((m) => m.id > last.current);
      if (fresh.length > 0) {
        last.current = fresh[fresh.length - 1].id;
        active.current = Date.now();
        setMessages((list) => [...list, ...fresh].slice(-300));
      }
      if (!before) {
        setDoor("open");
        play("open");
      } else {
        const came = s.people.filter((p) => !before.people.some((q) => q.id === p.id));
        for (const p of came) arrivals.current.set(p.id, performance.now());
        if (came.length > 0) {
          play("come");
          if (document.hidden) document.title = `${came[0].name}さんが来ました`;
        }
        if (before.shut !== s.shut) {
          setDoor(s.shut ? "close" : "open");
          play(s.shut ? "close" : "open");
        }
        // クラスができたら知らせる
        if (s.joined?.classId && !before.joined?.classId) setSheet("keep");
      }
      mesh.current?.sync(s.people, s.signals);
      setState(s);
    },
    []
  );

  const refresh = useCallback(async () => {
    const s = await call<RoomState | { gone: true }>("state", { room: id, after: last.current });
    if (leaving.current) return;
    if ("gone" in s) {
      leaving.current = true;
      onLeave("教室を出ました。しばらく離れていたか、席がなくなっています。");
      return;
    }
    if (!mesh.current) mesh.current = new Voice(id, s.me, setVoice);
    apply(s);
  }, [id, apply, onLeave]);

  useEffect(() => {
    let stop = false;
    let timer = 0;
    leaving.current = false;
    const tick = async () => {
      try {
        await refresh();
        if (!stop) setNote((n) => (n?.startsWith("通信が切れ") ? null : n));
      } catch (e) {
        if (!stop) setNote((e as Error).message);
      }
      if (stop || leaving.current) return;
      const quiet = Date.now() - active.current > 60_000;
      // 通話がつながる途中だけ、短い間隔でやり取りする
      const wait = mesh.current?.waiting ? 500 : quiet ? 2500 : 1300;
      timer = window.setTimeout(tick, wait);
    };
    active.current = Date.now();
    void tick();
    const onHide = () => {
      if (leaving.current || Date.now() - calling.current < 10_000) return;
      navigator.sendBeacon("/api/school/away", new Blob(["{}"], { type: "application/json" }));
    };
    const title = document.title;
    const onShow = () => {
      if (!document.hidden) document.title = title;
      else if (!leaving.current && Date.now() - calling.current < 10_000) {
        navigator.sendBeacon("/api/school/calling", new Blob([JSON.stringify({ room: id })], { type: "application/json" }));
      }
    };
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onShow);
    return () => {
      stop = true;
      window.clearTimeout(timer);
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onShow);
      document.title = title;
      mesh.current?.stop();
      mesh.current = null;
    };
  }, [refresh, id]);

  // 声を出している人の口を動かす
  const inCall = voice.mode !== "none";
  useEffect(() => {
    if (!inCall) return;
    const until = new Map<string, number>();
    let shown = "";
    const timer = window.setInterval(async () => {
      const ids = (await mesh.current?.speaking().catch(() => [])) ?? [];
      const now = performance.now();
      for (const p of ids) until.set(p, now + 450);
      const list = [...until].filter(([, t]) => t > now).map(([p]) => p).sort();
      if (list.join() !== shown) {
        shown = list.join();
        setLoud(list);
      }
    }, 150);
    return () => {
      window.clearInterval(timer);
      setLoud([]);
    };
  }, [inCall]);

  useEffect(() => {
    if (!door) return;
    const t = window.setTimeout(() => setDoor(null), door === "close" ? 1700 : 1100);
    return () => window.clearTimeout(t);
  }, [door]);

  const log = useRef<HTMLUListElement>(null);
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [messages.length, state?.ask]);

  // 来た人は、黒板の横の戸から歩いてきて席に着く
  const seats = useRef<HTMLUListElement>(null);
  const gate = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (!state || !seats.current || !gate.current) return;
    state.people.forEach((p, i) => {
      const at = arrivals.current.get(p.id);
      const svg = seats.current?.children[i]?.querySelector("svg");
      const body = svg?.querySelector<SVGGElement>(".per");
      if (at === undefined || !svg || !body || !gate.current) return;
      arrivals.current.delete(p.id);
      const from = gate.current.getBoundingClientRect();
      const to = svg.getBoundingClientRect();
      const k = 80 / to.width;
      body.style.setProperty("--x", `${(from.x + from.width * 0.4 - to.x - to.width / 2) * k}px`);
      body.style.setProperty("--y", `${(from.bottom - to.y - to.height * 0.6) * k}px`);
      body.classList.add("come");
      body.addEventListener("animationend", () => body.classList.remove("come"), { once: true });
    });
  }, [state]);

  async function act(work: () => Promise<unknown>) {
    if (busy) return false;
    setBusy(true);
    setNote(null);
    try {
      await work();
      if (!leaving.current) await refresh();
      return true;
    } catch (e) {
      setNote((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function leave() {
    leaving.current = true;
    mesh.current?.stop();
    try {
      await call("leave");
    } catch {
      // 届かなくても、90秒で席は空く
    }
    const minutes = Math.floor(together.current.ms / 60_000);
    const s = prev.current;
    onLeave(undefined, s && minutes >= 1 ? { topic: s.classId ? null : s.topic, minutes } : undefined);
  }

  async function send(e: FormEvent) {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    setText("");
    active.current = Date.now();
    const ok = await act(() => call("say", { room: id, text: body }));
    if (!ok) setText((now) => now || body);
  }

  async function choose(mode: VoiceMode) {
    if (mode === voice.mode || busy) return;
    await act(async () => {
      try {
        await mesh.current?.set(mode);
      } catch (e) {
        if (e instanceof ApiError) throw e;
        throw new Error("マイクを使えませんでした。ブラウザの設定でマイクを許可するか、「聞く」を選んでください。");
      }
    });
  }

  if (!state) {
    return (
      <section className="room">
        <div className="head"><div className="board"><p>{note ?? "教室に入っています…"}</p></div></div>
      </section>
    );
  }

  const others = state.people.filter((p) => p.id !== state.me);
  const isClass = state.classId !== null;
  const pairRoom = isClass && state.pair === true;
  const waitingReply = state.joined !== null && state.joined.classId === null;
  const canKeep = !isClass && others.length > 0 && !state.joined?.classId;
  const link = typeof window === "undefined" ? "" : `${window.location.origin}/houkago?r=${id}`;

  return (
    <>
      <section className="room">
        <div className="head">
          <div className="board">
            <div className="bar">
              <button type="button" onClick={() => void leave()}>教室を出る</button>
              <button type="button" onClick={() => setSheet("settings")}>設定</button>
            </div>
            <h2 className="chalk">{pairRoom ? `${others[0]?.name ?? "ふたり"}${others[0] ? "さんと" : "の教室"}` : state.topic}</h2>
            <p>
              {state.people.length}人／{isClass ? "" : "定員"}{state.cap}人{state.shut ? "、募集は止めています" : ""}
            </p>
          </div>
          <button
            type="button"
            className={`gatebtn ${state.shut || isClass ? "off" : ""}`}
            disabled={!state.mine || busy}
            onClick={() => void act(() => call("door", { room: id, shut: !state.shut }))}
          >
            <span>
              {isClass ? (
                <><b>クラス</b>だけの教室</>
              ) : state.mine ? (
                state.shut ? <><b>戸を開ける</b>募集する</> : <><b>戸を閉める</b>募集を止める</>
              ) : state.shut ? (
                <><b>募集停止</b>入れません</>
              ) : (
                <><b>募集中</b>入れます</>
              )}
            </span>
            <span className="gate" ref={gate} aria-hidden="true"><span className="leaf" /></span>
          </button>
        </div>

        <ul className="seats" ref={seats}>
          {Array.from({ length: Math.max(state.cap, state.people.length) }, (_, i) => {
            const p = state.people[i];
            if (!p) return <li key={`empty-${i}`} className="empty"><Seat look={null} voice="none" />空席</li>;
            const mine = p.id === state.me;
            const body = (
              <>
                <Seat look={lookOf(p.id, p.look)} voice={p.voice} loud={loud.includes(p.id) && p.voice === "talk"} />
                <b>{mine ? "あなた" : p.name}</b>
                {LABEL[p.voice]}
              </>
            );
            return (
              <li key={p.id}>
                {mine ? body : (
                  <button type="button" aria-label={`${p.name}さん。${LABEL[p.voice]}。押すと通報などができます`} onClick={() => setSheet({ person: p })}>
                    {body}
                  </button>
                )}
              </li>
            );
          })}
        </ul>

        <div className="call" role="group" aria-label="通話への参加">
          {(["talk", "hear", "none"] as const).map((m) => (
            <button key={m} type="button" aria-pressed={voice.mode === m} disabled={busy} onClick={() => void choose(m)}>
              {CHOICE[m]}
              <small>{{ talk: "声で参加", hear: "マイクなし", none: "文字だけ" }[m]}</small>
            </button>
          ))}
        </div>
        {voice.mode !== "none" ? (
          <div className="voicebar">
            {voice.mode === "talk" ? (
              <button type="button" aria-pressed={voice.muted} onClick={() => mesh.current?.mute(!voice.muted)}>
                {voice.muted ? "ミュート中。押すと話せます" : "ミュートにする"}
              </button>
            ) : null}
            {voice.blocked ? (
              <button type="button" onClick={() => mesh.current?.unblock()}>音が出ないときはここを押す</button>
            ) : voice.connecting ? (
              <span className="hush">つないでいます…</span>
            ) : !others.some((p) => p.voice !== "none") ? (
              <span className="hush">まだ、ほかに通話している人はいません</span>
            ) : null}
          </div>
        ) : null}

        <ul className="log" ref={log} aria-live="polite">
          {messages.map((m) =>
            m.who === null ? (
              <li key={m.id} className="sys">{m.body}</li>
            ) : (
              <li key={m.id} className={m.who === state.me ? "me" : ""}>
                {m.who === state.me ? null : <b>{m.name}</b>}
                <span>{m.body}</span>
              </li>
            )
          )}
          {others.length === 0 && !state.shut ? (
            <li className="wait">
              {isClass ? (
                <p>いまは、あなただけです。書いておくと、次に来た人が読めます。</p>
              ) : (
                <>
                  <p>誰か来るのを待っています。{sound ? "この画面を開いたままにすると、来たときに音で知らせます。" : "この画面を開いたまま、お待ちください。"}</p>
                  <a className="go" href={callingUrl(state.topic, link)} target="_blank" rel="noopener noreferrer" onClick={() => { calling.current = Date.now(); }}>Xで呼ぶ</a>
                  <button type="button" className="ln" onClick={() => setSheet("invite")}>ほかの方法で呼ぶ</button>
                </>
              )}
            </li>
          ) : null}
        </ul>

        {note ? <p className="err" role="alert" style={{ padding: "6px 14px", background: "#fff8ee" }}>{note}</p> : null}
        {state.ask ? (
          <div className="ask">
            {state.ask.pair
              ? `${state.ask.by ?? "相手"}さんが、クラスメイトになりたいと言っています`
              : `${state.ask.by ?? "だれか"}さんが、この顔ぶれをクラス「${state.ask.name}」にしようと言っています`}
            <div>
              <button type="button" className="p" disabled={busy} onClick={() => void act(() => call("answer", { id: state.ask?.id, yes: true }))}>
                {state.ask.pair ? "クラスメイトになる" : "入る"}
              </button>
              <button type="button" disabled={busy} onClick={() => void act(() => call("answer", { id: state.ask?.id, yes: false }))}>
                今回はいい
              </button>
            </div>
          </div>
        ) : null}

        <form className="say" onSubmit={send}>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              // 変換を確定するEnterでは送らない
              if (e.key === "Enter" && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault();
            }}
            maxLength={200}
            autoComplete="off"
            enterKeyHint="send"
            placeholder={pairRoom ? "メッセージ" : "教室のみんなへ"}
            aria-label="メッセージ"
          />
          <button type="submit" disabled={!text.trim()}>送る</button>
        </form>
        <div className="home">
          {canKeep ? (
            <button type="button" className="ln" onClick={() => setSheet("keep")}>
              {waitingReply ? "返事を待っています" : others.length > 1 ? "この顔ぶれをクラスにする" : `${others[0].name}さんとクラスメイトになる`}
            </button>
          ) : null}
          {!isClass && others.length > 0 && !state.shut && state.people.length < state.cap ? (
            <button type="button" className="ln" onClick={() => setSheet("invite")}>人を呼ぶ</button>
          ) : null}
        </div>
      </section>

      <div className={`dv ${door ?? ""}`} aria-hidden="true"><i /><i /><p>募集を止めました</p></div>

      {sheet === "keep" ? (
        <Keep
          state={state}
          others={others}
          busy={busy}
          note={note}
          onClose={() => setSheet(null)}
          onBook={() => {
            void leave().then(onBook);
          }}
          onPropose={(name) => void act(() => call("propose", { room: id, name }))}
        />
      ) : null}

      {sheet === "invite" ? (
        <div className="veil" role="dialog" aria-modal="true" aria-label="人を呼ぶ">
          <div className="sheet">
            <h2>人を呼ぶ</h2>
            <p>リンクを開いた人は、登録なしでこの教室に入れます。</p>
            <button
              type="button"
              className="go"
              onClick={() => {
                calling.current = Date.now();
                window.open(callingUrl(state.topic, link), "_blank", "noopener");
              }}
            >
              Xに書く
            </button>
            <button
              type="button"
              className="go sub"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(link);
                  onToast("リンクをコピーしました");
                  setSheet(null);
                } catch {
                  setNote(`コピーできませんでした。このリンクを送ってください： ${link}`);
                  setSheet(null);
                }
              }}
            >
              リンクをコピー
            </button>
            <button type="button" className="ln" onClick={() => setSheet(null)}>閉じる</button>
          </div>
        </div>
      ) : null}

      {sheet === "settings" ? (
        <div className="veil" role="dialog" aria-modal="true" aria-label="設定">
          <div className="sheet">
            <h2>設定</h2>
            <LookPicker
              look={lookOf(state.me, state.people.find((p) => p.id === state.me)?.look)}
              busy={busy}
              onPick={(l) => void act(() => call("look", { look: lookText(l) }))}
            />
            {note ? <p className="err" role="alert">{note}</p> : null}
            <button
              type="button"
              className="set"
              role="switch"
              aria-checked={sound}
              onClick={() => {
                setMuted(sound);
                setSound(!sound);
                if (!sound) play("come");
              }}
            >
              <span><b>教室の音</b>戸の音と、人が来たときの音。通話の声は変わりません。</span>
              <i aria-hidden="true">{sound ? "あり" : "なし"}</i>
            </button>
            <button type="button" className="ln" onClick={() => setSheet(null)}>閉じる</button>
          </div>
        </div>
      ) : null}

      {sheet !== null && typeof sheet === "object" ? (
        <PersonSheet
          person={sheet.person}
          canKick={state.mine && !isClass}
          mine={state.mine}
          onClose={() => setSheet(null)}
          onKick={() => {
            const target = sheet.person.id;
            setSheet(null);
            void act(() => call("kick", { room: id, target }));
          }}
          onReport={async () => {
            const target = sheet.person.id;
            setSheet(null);
            await act(async () => {
              const res = await call<{ left: boolean }>("report", { room: id, target });
              if (res.left) {
                leaving.current = true;
                onLeave("通報を受け取りました。この人とは、もう同じ教室になりません。");
              } else onToast("通報を受け取りました。この人とは、もう同じ教室になりません。");
            });
          }}
        />
      ) : null}
    </>
  );
}

function Keep(props: {
  state: RoomState;
  others: Person[];
  busy: boolean;
  note: string | null;
  onClose: () => void;
  onBook: () => void;
  onPropose: (name: string) => void;
}) {
  const { state, others, busy, note, onClose, onBook, onPropose } = props;
  const [name, setName] = useState(state.topic);
  const joined = state.joined;
  const pair = joined ? joined.pair : others.length === 1;

  let body;
  if (joined?.classId) {
    body = (
      <>
        <h2>{pair ? `${joined.names[0] ?? "相手"}さんと、クラスメイトになりました` : `「${joined.name}」ができました`}</h2>
        {pair ? null : <ul className="names"><li>あなた</li>{joined.names.map((n, i) => <li key={i}>{n}</li>)}</ul>}
        <p>「あなたのクラス」から、いつでもまた話せます。このブラウザに残ります。</p>
        <button type="button" className="go" onClick={onClose}>このまま話を続ける</button>
        <button type="button" className="ln" onClick={onBook}>教室を出て、あなたのクラスを見る</button>
      </>
    );
  } else if (joined) {
    body = (
      <>
        <h2>返事を待っています</h2>
        <p>{pair ? "相手も選ぶと、クラスメイトになります。" : "だれか1人でも入ると、クラスができます。"}待つ間も、そのまま話せます。</p>
        <button type="button" className="go" onClick={onClose}>話に戻る</button>
      </>
    );
  } else if (!pair && state.full) {
    body = (
      <>
        <h2>残せるクラスが3つとも埋まっています</h2>
        <p>「あなたのクラス」で1つ抜けると、この顔ぶれを残せます。4つ以上残せる有料の枠は、準備中です。</p>
        <button type="button" className="go" onClick={onClose}>話に戻る</button>
      </>
    );
  } else {
    body = (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onPropose(pair ? "ふたりの教室" : name.trim() || state.topic);
        }}
        style={{ display: "grid", gap: 12 }}
      >
        <h2>{pair ? `${others[0]?.name ?? "相手"}さんと、クラスメイトになりますか？` : "この顔ぶれを、クラスにしますか？"}</h2>
        {pair ? null : <ul className="names">{others.map((p) => <li key={p.id}>{p.name}</li>)}</ul>}
        {pair ? (
          <p>教室を出た後も、2人だけの教室でいつでも話せます。相手も選ぶと決まります。人数の制限はありません。</p>
        ) : (
          <>
            <label htmlFor="hk-class">クラスの名前</label>
            <input id="hk-class" value={name} maxLength={24} onChange={(e) => setName(e.target.value)} />
          </>
        )}
        {note ? <p className="err" role="alert">{note}</p> : null}
        <button type="submit" className="go" disabled={busy}>{pair ? "クラスメイトになる" : "クラスにしようと言ってみる"}</button>
        {pair ? null : <p className="small">入るかどうかは一人ずつ選びます。入らなかった人の名前は、誰にも出ません。</p>}
        <button type="button" className="ln" onClick={onClose}>まだいい</button>
      </form>
    );
  }
  return (
    <div className="veil" role="dialog" aria-modal="true" aria-label="クラスにする">
      <div className="sheet">{body}</div>
    </div>
  );
}

function PersonSheet(props: {
  person: Person; canKick: boolean; mine: boolean;
  onClose: () => void; onKick: () => void; onReport: () => void;
}) {
  const { person, canKick, mine, onClose, onKick, onReport } = props;
  return (
    <div className="veil" role="dialog" aria-modal="true" aria-label={`${person.name}さん`}>
      <div className="sheet">
        <h2>{person.name}さん</h2>
        <p>
          通報すると、あなたが見た会話を運営が確認します。{mine ? "相手は教室を出て、" : "あなたは教室を出て、"}
          もう同じ教室になりません。誰が通報したかは伝えません。
        </p>
        <button type="button" className="go danger" onClick={onReport}>通報して、もう会わないようにする</button>
        {canKick ? <button type="button" className="go sub" onClick={onKick}>通報せずに、教室を出てもらう</button> : null}
        <button type="button" className="ln" onClick={onClose}>閉じる</button>
      </div>
    </div>
  );
}

function LookPicker({ look, busy, onPick }: { look: Look; busy: boolean; onPick: (l: Look) => void }) {
  const [tab, setTab] = useState(() => Math.max(0, GROUPS.findIndex((g) => g.icons.some((i) => i.id === look.icon))));
  return (
    <div className="looks">
      <b>アイコン</b>
      <div className="tabs" role="group" aria-label="アイコンの種類">
        {GROUPS.map((g, i) => (
          <button key={g.name} type="button" aria-pressed={i === tab} onClick={() => setTab(i)}>{g.name}</button>
        ))}
      </div>
      <div className="icons" role="group" aria-label="絵">
        {GROUPS[tab].icons.map(({ id, label }) => (
          <button key={id} type="button" aria-label={label} aria-pressed={id === look.icon} disabled={busy} onClick={() => onPick({ ...look, icon: id })}>
            <svg viewBox="8 -13 64 62" aria-hidden="true"><Face look={{ ...look, icon: id }} /></svg>
          </button>
        ))}
      </div>
      <b>服の色</b>
      <div className="colors" role="group" aria-label="服の色">
        {COLORS.map((c, i) => (
          <button key={c} type="button" aria-label={COLOR_LABEL[i]} aria-pressed={i === look.color} disabled={busy} style={{ background: c }} onClick={() => onPick({ ...look, color: i })} />
        ))}
      </div>
    </div>
  );
}
