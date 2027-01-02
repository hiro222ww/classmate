"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { NAMES } from "@/lib/school/config";
import { ApiError, call } from "./api";
import { Door, Windows } from "./art";
import Room, { type Talk } from "./Room";
import { talkedPost, talkedUrl } from "@/lib/school/share";
import "./houkago.css";

type HallRoom = { id: string; topic: string; cap: number; shut: boolean; n: number; voice: number };
type Hall = {
  me: { name: string; room: string | null } | null;
  rooms: HallRoom[];
  hours: { open: boolean; from: number | null };
};
type BookClass = { id: string; name: string; pair: boolean; room: string; names: string[]; here: number; unread: number };
type Book = { free: number; classes: BookClass[] };
type Pending = { action: string; body?: Record<string, unknown> };

export default function HoukagoClient({ invite }: { invite: { id: string; topic: string | null } | null }) {
  const [view, setView] = useState<"hall" | "book" | { room: string }>("hall");
  const [hall, setHall] = useState<Hall | null>(null);
  const [invited, setInvite] = useState(invite);
  const [asking, setAsking] = useState<Pending | null>(null);
  const [opening, setOpening] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [talk, setTalk] = useState<Talk | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** iPhoneはキーボードを出しても画面の高さが変わらないので、見えている高さに合わせる。 */
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const fit = () => {
      // 読み込み直後などに0と知らせてくる端末がある。そのまま使うと画面が消える
      if (vv.height < 120) return;
      root.current?.style.setProperty("--h", `${vv.height}px`);
      root.current?.style.setProperty("--top", `${vv.offsetTop}px`);
    };
    fit();
    vv.addEventListener("resize", fit);
    vv.addEventListener("scroll", fit);
    return () => {
      vv.removeEventListener("resize", fit);
      vv.removeEventListener("scroll", fit);
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(t);
  }, [toast]);

  const first = useRef(true);
  const loadHall = useCallback(async () => {
    try {
      const h = await call<Hall>("hall");
      setHall(h);
      setError((e) => (e?.startsWith("通信が切れ") ? null : e));
      // 読み込み直しても、いた教室に戻る
      if (first.current && h.me?.room) setView({ room: h.me.room });
      first.current = false;
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    if (view !== "hall") return;
    const now = window.setTimeout(loadHall, 0);
    const timer = window.setInterval(() => !document.hidden && void loadHall(), 5000);
    return () => {
      window.clearTimeout(now);
      window.clearInterval(timer);
    };
  }, [view, loadHall]);

  /** 教室に入る操作。初めての人には、先に名前と年齢の確認を出す。 */
  const go = useCallback(async (next: Pending) => {
    setBusy(true);
    setError(null);
    try {
      const res = await call<{ room: string }>(next.action, next.body);
      setOpening(false);
      setInvite(null);
      window.history.replaceState(null, "", window.location.pathname);
      setView({ room: res.room });
    } catch (e) {
      if (e instanceof ApiError && e.code === "hello") setAsking(next);
      else setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, []);

  // Room の通話は、この関数が変わるとつなぎ直しになるので固定する
  const leaveRoom = useCallback((message?: string, talked?: Talk) => {
    if (message) setToast(message);
    setTalk(talked ?? null);
    setView("hall");
  }, []);

  const enter = (next: Pending) => (hall?.me ? void go(next) : setAsking(next));

  return (
    <div className="hk" ref={root}>
      <div className="stage">
        {view === "hall" ? (
          <HallView
            hall={hall}
            invite={invited}
            busy={busy}
            error={error}
            onSit={() => enter({ action: "sit" })}
            onOpen={() => setOpening(true)}
            onJoin={(room) => enter({ action: "join", body: { room } })}
            onSkip={() => setInvite(null)}
            onBook={() => setView("book")}
          />
        ) : view === "book" ? (
          <BookView onHall={() => setView("hall")} onEnter={(room) => void go({ action: "join", body: { room } })} onToast={setToast} error={error} />
        ) : (
          <Room
            key={view.room}
            id={view.room}
            onLeave={leaveRoom}
            onBook={() => setView("book")}
            onToast={setToast}
          />
        )}

        {opening ? (
          <OpenSheet
            busy={busy}
            error={error}
            onClose={() => { setOpening(false); setError(null); }}
            onSubmit={(topic, cap) => enter({ action: "open", body: { topic, cap } })}
          />
        ) : null}
        {asking ? (
          <HelloSheet
            onClose={() => setAsking(null)}
            onDone={(name) => {
              const next = asking;
              setAsking(null);
              setHall((h) => h && { ...h, me: { name, room: null } });
              void go(next);
            }}
          />
        ) : null}
        {talk ? (
          <div className="veil" role="dialog" aria-modal="true" aria-label="帰り道">
            <div className="sheet">
              <h2>{talk.minutes}分、話しました</h2>
              <p>Xに書くと、次に話す人が来るかもしれません。</p>
              <p className="post">{talkedPost(talk)}</p>
              <p className="small">相手の名前や話した中身は入りません。投稿する前に、文を直せます。</p>
              <a className="go" href={talkedUrl(talk, window.location.origin)} target="_blank" rel="noopener noreferrer" onClick={() => setTalk(null)}>Xに書く</a>
              <button type="button" className="ln" onClick={() => setTalk(null)}>書かずに帰る</button>
            </div>
          </div>
        ) : null}
        {toast ? <p className="toast" role="status">{toast}</p> : null}
      </div>
    </div>
  );
}

function HallView(props: {
  hall: Hall | null;
  invite: { id: string; topic: string | null } | null;
  busy: boolean;
  error: string | null;
  onSit: () => void;
  onOpen: () => void;
  onJoin: (room: string) => void;
  onSkip: () => void;
  onBook: () => void;
}) {
  const { hall, invite, busy, error, onSit, onOpen, onJoin, onSkip, onBook } = props;
  const closed = hall !== null && !hall.hours.open;
  return (
    <section className="hall">
      <Windows />
      {invite ? (
        <div className="invite">
          {invite.topic ? (
            <>
              <p>教室に呼ばれています</p>
              <h2 className="chalk">{invite.topic}</h2>
              <button type="button" className="go" disabled={busy || !hall} onClick={() => onJoin(invite.id)}>この教室に入る</button>
              {error ? <p role="alert">{error}</p> : null}
            </>
          ) : (
            <>
              <h2>この教室は、もう終わりました</h2>
              <button type="button" className="go" onClick={onSkip}>ほかの教室を見る</button>
            </>
          )}
        </div>
      ) : null}
      <div className="hi">
        <h1 className="chalk">もう一度、放課後。</h1>
        <p>{closed ? `大人のための学校です。勉強はありません。今日は${hall.hours.from}時に開きます。` : "大人のための学校です。勉強はありません。声がする教室に、ふらっと入れます。"}</p>
        {error && !invite ? <p className="err" role="alert">{error}</p> : null}
        <button type="button" className="go" disabled={busy || !hall || closed} onClick={onSit}>空いている席に座る</button>
        <button type="button" className="go sub" disabled={busy || !hall || closed} onClick={onOpen}>自分で教室を開ける</button>
        <button type="button" className="ln" onClick={onBook}>あなたのクラスを見る</button>
      </div>
      {hall && hall.rooms.length > 0 ? (
        <ul className="doors">
          {hall.rooms.map((r) => {
            const can = !r.shut && r.n < r.cap;
            return (
              <li key={r.id} className={can ? "" : "shut"}>
                <button type="button" disabled={!can || busy} onClick={() => onJoin(r.id)}>
                  <span className="plate">{r.topic}</span>
                  <Door people={r.n} lit={can} />
                  <span className="cap">
                    {r.shut ? "募集を止めています" : can ? `${r.n}人、あと${r.cap - r.n}席` : "満席です"}
                    <br />
                    {r.voice > 0 ? `通話中 ${r.voice}人` : "文字だけ"}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="quiet">
          <p>
            {hall === null
              ? "廊下を歩いています…"
              : closed
                ? "いまは、みんな帰った後です。クラスの教室には、いつでも入れます。"
                : "いまは、どの教室も空です。教室を開けて、最初の1人になってみませんか。"}
          </p>
        </div>
      )}
    </section>
  );
}

function OpenSheet(props: {
  busy: boolean; error: string | null; onClose: () => void; onSubmit: (topic: string, cap: number) => void;
}) {
  const [topic, setTopic] = useState("");
  const [cap, setCap] = useState(4);
  return (
    <div className="veil" role="dialog" aria-modal="true" aria-label="教室を開ける">
      <form
        className="sheet"
        onSubmit={(e) => {
          e.preventDefault();
          if (topic.trim()) props.onSubmit(topic.trim(), cap);
        }}
      >
        <h2>教室を開ける</h2>
        <label htmlFor="hk-topic">黒板に書くこと</label>
        <input id="hk-topic" value={topic} maxLength={24} required placeholder="例：修学旅行の思い出、聞かせて" onChange={(e) => setTopic(e.target.value)} />
        <p id="hk-cap">定員（自分を入れて）</p>
        <div className="pick" role="group" aria-labelledby="hk-cap">
          {[2, 3, 4, 5].map((n) => (
            <button key={n} type="button" aria-pressed={n === cap} onClick={() => setCap(n)}>
              {n}人<small>{n === 2 ? "1対1" : "みんなで"}</small>
            </button>
          ))}
        </div>
        {props.error ? <p className="err" role="alert">{props.error}</p> : null}
        <button type="submit" className="go" disabled={props.busy || !topic.trim()}>戸を開ける</button>
        <button type="button" className="ln" onClick={props.onClose}>やめる</button>
      </form>
    </div>
  );
}

function HelloSheet({ onClose, onDone }: { onClose: () => void; onDone: (name: string) => void }) {
  const [name, setName] = useState(() => NAMES[Math.floor(Math.random() * NAMES.length)]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await call("hello", { name, adult: true });
      onDone(name.trim());
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }
  return (
    <div className="veil" role="dialog" aria-modal="true" aria-label="はじめに">
      <form className="sheet" onSubmit={submit}>
        <h2>18歳以上ですか？</h2>
        <p>大人だけの場所です。連絡先の交換と、会う約束はできません。教室の会話は、終わった後、順に消していきます。</p>
        <label htmlFor="hk-name">ここでの名前（本名は書かないでください）</label>
        <input id="hk-name" value={name} maxLength={10} required autoComplete="off" onChange={(e) => setName(e.target.value)} />
        {error ? <p className="err" role="alert">{error}</p> : null}
        <p className="small">
          <Link href="/terms" target="_blank">利用規約</Link>と<Link href="/privacy" target="_blank">プライバシーポリシー</Link>に同意して入ります。
        </p>
        <button type="submit" className="go" disabled={busy || !name.trim()}>18歳以上です。同意して入る</button>
        <button type="button" className="ln" onClick={onClose}>やめておく</button>
      </form>
    </div>
  );
}

function BookView(props: { onHall: () => void; onEnter: (room: string) => void; onToast: (m: string) => void; error: string | null }) {
  const { onHall, onEnter, onToast, error } = props;
  const [book, setBook] = useState<Book | null>(null);
  const [quitting, setQuitting] = useState<BookClass | null>(null);
  const load = useCallback(async () => {
    try {
      setBook(await call<Book>("book"));
    } catch (e) {
      onToast((e as Error).message);
    }
  }, [onToast]);
  useEffect(() => {
    const now = window.setTimeout(load, 0);
    const timer = window.setInterval(() => !document.hidden && void load(), 8000);
    return () => {
      window.clearTimeout(now);
      window.clearInterval(timer);
    };
  }, [load]);

  const classes = book?.classes.filter((c) => !c.pair) ?? [];
  const pairs = book?.classes.filter((c) => c.pair) ?? [];
  const free = book?.free ?? 3;
  const sign = (c: BookClass) =>
    c.here > 0 ? `${c.here}人が教室にいます` : c.unread > 0 ? `新しい書き込み ${c.unread}件` : null;

  return (
    <section className="book">
      <div className="cover">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/classmate-emblem.png" alt="Classmateの校章" width={72} height={72} />
        <div><h1>あなたのクラス</h1><p>また集まれる顔ぶれ</p></div>
      </div>
      <div className="page">
        {error ? <p className="err" role="alert">{error}</p> : null}
        <h2>残しているクラス<span>{classes.length}／{free}</span></h2>
        {classes.map((c) => (
          <div className="slot" key={c.id}>
            <b>{c.name}</b>
            <p>{["あなた", ...c.names].join("、")}</p>
            {sign(c) ? <span className="badge">{sign(c)}</span> : null}
            <div className="r">
              <button type="button" className="p" onClick={() => onEnter(c.room)}>教室に集まる</button>
              <button type="button" className="ln" onClick={() => setQuitting(c)}>クラスを抜ける</button>
            </div>
          </div>
        ))}
        {book ? Array.from({ length: Math.max(0, free - classes.length) }, (_, i) => (
          <div className="slot no" key={i}>空いています。教室で話しながら残せます。</div>
        )) : <p>開いています…</p>}
        {classes.length >= free ? (
          <div className="slot no"><b>もっと残したいときは</b><p>無料の{free}つが埋まりました。4つ目からの有料の枠は、準備中です。</p></div>
        ) : null}
        <h2>クラスメイト<span>{pairs.length}人</span></h2>
        {pairs.map((c) => (
          <div className="slot" key={c.id}>
            <b>{c.names[0] ? `${c.names[0]}さん` : "相手は抜けました"}</b>
            {sign(c) ? <span className="badge">{sign(c)}</span> : null}
            <div className="r">
              {c.names[0] ? <button type="button" className="p" onClick={() => onEnter(c.room)}>話しかける</button> : null}
              <button type="button" className="ln" onClick={() => setQuitting(c)}>クラスメイトをやめる</button>
            </div>
          </div>
        ))}
        {book && pairs.length === 0 ? <p className="small">2人で話しているときに「クラスメイトになる」を選ぶと、ここに並びます。いつでも1対1で話せます。</p> : null}
      </div>
      <div className="foot">
        <button type="button" className="ln out" onClick={onHall}>教室をさがす</button>
        <a className="ln out small" href="/classic">以前のClassmateのクラスはこちら</a>
      </div>
      {quitting ? (
        <div className="veil" role="dialog" aria-modal="true" aria-label="確認" style={{ position: "fixed" }}>
          <div className="sheet">
            <h2>{quitting.pair ? `${quitting.names[0] ?? "相手"}さんとクラスメイトをやめますか？` : `「${quitting.name}」を抜けますか？`}</h2>
            <p>これまでの会話は読めなくなり、自分では戻れません。</p>
            <button
              type="button"
              className="go danger"
              onClick={async () => {
                const c = quitting;
                setQuitting(null);
                try {
                  await call("quit", { id: c.id });
                  onToast(c.pair ? "クラスメイトをやめました" : `「${c.name}」を抜けました`);
                } catch (e) {
                  onToast((e as Error).message);
                }
                await load();
              }}
            >
              {quitting.pair ? "やめる" : "抜ける"}
            </button>
            <button type="button" className="ln" onClick={() => setQuitting(null)}>やめておく</button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
