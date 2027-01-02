import { lookText, parseLook } from "@/lib/school/look";
import { createHash, randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { schoolHours, topicOfDay } from "@/lib/school/config";
import { checkText, MESSAGE_MAX, NAME_MAX, TOPIC_MAX } from "@/lib/school/moderation";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * 本人の印。JavaScriptから読めないCookieにする。
 * Safariは、スクリプトで保存したデータを7日で消すことがあり、残したクラスまで失われるため。
 */
const COOKIE = "cm_school";
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const MESSAGES: Record<string, string> = {
  hello: "入り直してください。",
  restricted: "通報が続いたため、今は入れません。",
  busy: "同じ回線からの入室が続いています。10分ほどあけてください。",
  closed: "この教室はもうありません。",
  shut: "この教室は、いま戸が閉まっています。",
  full: "この教室は、いま入れません。",
  slots: "残せるクラスが3つとも埋まっています。1つ抜けると残せます。",
  alone: "まだ、ほかに誰もいません。",
  too_fast: "少し間をあけて送ってください。",
  night: "いまは開いていない時間です。",
  invalid: "うまくいきませんでした。ページを開き直してください。",
  server: "通信がうまくいきませんでした。もう一度お試しください。",
};

function fail(error: string, status = 400, message = MESSAGES[error]) {
  return NextResponse.json({ ok: false, error, message }, { status });
}
const sha = (v: string) => createHash("sha256").update(v).digest("hex");

export async function POST(req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  // 他のサイトからCookie付きで操作されないようにする
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return fail("invalid", 403);

  const { action } = await ctx.params;
  const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const saved = req.cookies.get(COOKIE)?.value ?? "";
  const token = UUID.test(saved) ? saved : "";
  const p_token = sha(token || "none");

  async function call(fn: string, args: Record<string, unknown> = {}) {
    const { data, error } = await supabaseAdmin.rpc(`school_${fn}`, { p_token, ...args });
    if (error) {
      const known = /school:(\w+)/.exec(error.message)?.[1];
      if (known) return fail(known, known === "hello" ? 401 : 403);
      console.error(`[school] ${fn}`, error.message);
      return fail("server", 500);
    }
    const code = (data as { error?: string } | null)?.error;
    return code ? fail(code, 409) : NextResponse.json({ ok: true, data });
  }

  const now = new Date();
  const hours = schoolHours(process.env.SCHOOL_HOURS, now);

  if (action === "hello") {
    if (body.adult !== true) return fail("invalid");
    const name = checkText(body.name, NAME_MAX);
    if (!name.ok) return fail("text", 422, name.message);
    const fresh = token || randomUUID();
    const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
    const res = await call("hello", {
      p_token: sha(fresh),
      p_name: name.text,
      // IPそのものは保存しない
      p_ip: sha(`${process.env.SUPABASE_SERVICE_ROLE_KEY ?? ""}:${ip}`),
    });
    if (res.ok) {
      res.cookies.set(COOKIE, fresh, {
        httpOnly: true, sameSite: "lax", secure: req.nextUrl.protocol === "https:",
        path: "/", maxAge: 60 * 60 * 24 * 400,
      });
    }
    return res;
  }
  if (action === "hall") {
    const res = await call("hall");
    if (!res.ok) return res;
    const json = await res.json();
    return NextResponse.json({ ok: true, data: { ...json.data, hours } });
  }
  if (action === "book") return call("book");
  if (!token) return fail("hello", 401);
  if (action === "look") {
    const look = parseLook(body.look);
    if (!look) return fail("invalid");
    const { error } = await supabaseAdmin.from("school_people").update({ look: lookText(look) }).eq("token_hash", sha(token));
    if (error) console.error("[school] look", error.message);
    return error ? fail("server", 500) : NextResponse.json({ ok: true, data: {} });
  }
  if (action === "leave") return call("leave");
  if (action === "away") return call("away");
  if (action === "sit") return hours.open ? call("sit", { p_topic: topicOfDay(now) }) : fail("night", 409);
  if (action === "open") {
    if (!hours.open) return fail("night", 409);
    const topic = checkText(body.topic, TOPIC_MAX);
    if (!topic.ok) return fail("text", 422, topic.message);
    const cap = Number(body.cap);
    if (![2, 3, 4, 5].includes(cap)) return fail("invalid");
    return call("open", { p_topic: topic.text, p_cap: cap });
  }
  if (action === "answer") {
    if (!UUID.test(String(body.id))) return fail("invalid");
    return call("answer", { p_proposal: body.id, p_yes: body.yes === true });
  }
  if (action === "quit") {
    if (!UUID.test(String(body.id))) return fail("invalid");
    return call("quit", { p_class: body.id });
  }

  const p_room = String(body.room ?? "");
  if (!UUID.test(p_room)) return fail("invalid");
  switch (action) {
    // Xで人を呼びに行く間、席を4分ほど残す（90秒応答がないと帰ったとみなすため、先の時刻を書く）
    case "calling": {
      const { error } = await supabaseAdmin
        .from("school_people")
        .update({ last_seen_at: new Date(now.getTime() + 150_000).toISOString() })
        .eq("token_hash", p_token)
        .eq("room_id", p_room);
      if (error) console.error("[school] calling", error.message);
      return error ? fail("server", 500) : NextResponse.json({ ok: true, data: {} });
    }
    case "join":
      return call("join", { p_room });
    case "state":
      return call("state", { p_room, p_after: Math.max(0, Math.floor(Number(body.after)) || 0) });
    case "say": {
      const text = checkText(body.text, MESSAGE_MAX);
      return text.ok ? call("say", { p_room, p_body: text.text }) : fail("text", 422, text.message);
    }
    case "door":
      return call("door", { p_room, p_shut: body.shut === true });
    case "propose": {
      const name = checkText(body.name, TOPIC_MAX);
      return name.ok ? call("propose", { p_room, p_name: name.text }) : fail("text", 422, name.message);
    }
    case "voice": {
      const mode = String(body.mode);
      if (!["none", "talk", "hear"].includes(mode) || !UUID.test(String(body.epoch))) return fail("invalid");
      return call("voice", { p_room, p_mode: mode, p_epoch: body.epoch });
    }
    case "signal": {
      const kind = String(body.kind);
      const sdp = String(body.sdp ?? "");
      if (!["offer", "answer"].includes(kind) || !sdp || sdp.length > 20_000) return fail("invalid");
      if (![body.to, body.fromEpoch, body.toEpoch].every((v) => UUID.test(String(v)))) return fail("invalid");
      return call("signal", {
        p_room, p_to: body.to, p_kind: kind, p_from_epoch: body.fromEpoch, p_to_epoch: body.toEpoch, p_sdp: sdp,
      });
    }
    case "report":
    case "kick":
      if (!UUID.test(String(body.target))) return fail("invalid");
      return call(action, { p_room, p_target: body.target });
  }
  return fail("invalid", 404);
}
