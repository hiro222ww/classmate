import type { Metadata } from "next";
import { SITE_ORIGIN } from "@/lib/seo";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import HoukagoClient from "./HoukagoClient";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ r?: string | string[] }> };

const TITLE = "Classmate｜もう一度、放課後。大人のための学校";
const DESCRIPTION =
  "大人になっても、学生に戻りたい瞬間がある。勉強はありません。あるのは放課後だけ。教室にふらっと入って話して、気が合ったらクラスになる。登録なし、18歳以上。";
const IMAGE = `${SITE_ORIGIN}/brand/houkago-card.png`;

async function invited(params: Props["searchParams"]) {
  const { r } = await params;
  const id = String(r ?? "");
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return null;
  const { data } = await supabaseAdmin
    .from("school_rooms")
    .select("topic")
    .eq("id", id)
    .is("closed_at", null)
    .is("class_id", null)
    .maybeSingle();
  return { id, topic: (data?.topic as string | undefined) ?? null };
}

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const invite = await invited(searchParams);
  const title = invite?.topic ? `「${invite.topic}」の教室が開いています｜Classmate` : TITLE;
  return {
    title: { absolute: title },
    description: DESCRIPTION,
    alternates: { canonical: "/houkago" },
    robots: invite ? { index: false } : undefined,
    openGraph: {
      title, description: DESCRIPTION, url: `${SITE_ORIGIN}/houkago`, siteName: "Classmate", locale: "ja_JP", type: "website",
      images: [{ url: IMAGE, width: 1200, height: 630, alt: "夕焼けの廊下と教室の戸。もう一度、放課後。" }],
    },
    twitter: { card: "summary_large_image", title, description: DESCRIPTION, images: [IMAGE] },
  };
}

export default async function HoukagoPage({ searchParams }: Props) {
  return <HoukagoClient invite={await invited(searchParams)} />;
}
