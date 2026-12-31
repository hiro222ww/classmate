import { NextRequest, NextResponse } from "next/server";

/**
 * 以前のClassmateを開く入口。/classic で旧ホームに、/classic?off=1 で新しいホームに戻る。
 * 新しいホームからは、以前のクラスを持つ人のために小さくリンクしている。
 */
export function GET(req: NextRequest) {
  const url = req.nextUrl.clone();
  const off = url.searchParams.has("off");
  url.pathname = "/";
  url.search = "";
  const res = NextResponse.redirect(url);
  res.headers.set("X-Robots-Tag", "noindex");
  if (off) res.cookies.delete("cm_classic");
  else res.cookies.set("cm_classic", "1", { path: "/", maxAge: 60 * 60 * 24 * 30, sameSite: "lax" });
  return res;
}
