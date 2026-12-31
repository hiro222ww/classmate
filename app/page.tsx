import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import HomeClient from "./HomeClient";
import { ClientErrorBoundary } from "@/components/ClientErrorBoundary";
import {
  buildHomeMetadata,
  buildOrganizationJsonLd,
  buildWebApplicationJsonLd,
  buildWebsiteJsonLd,
} from "@/lib/seo";

export const metadata: Metadata = buildHomeMetadata();

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/**
 * SCHOOL_HOME=1 のとき、トップは新しい「放課後の教室」になる。
 * 以前のホームは消えておらず、/classic を開いた人にはこれまで通り表示される。
 * 環境変数を外せば、すぐ元に戻る。
 */
async function toSchool(searchParams: Props["searchParams"]) {
  if (process.env.SCHOOL_HOME !== "1") return;
  if ((await cookies()).get("cm_classic")?.value === "1") return;
  const params = await searchParams;
  // ログインの戻り先や以前の通知リンクは、これまで通り以前のホームが受け取る
  if (["code", "error", "invite", "dev", "pushOpenClassId", "app"].some((k) => k in params)) return;
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (typeof v === "string") query.set(k, v);
  const q = query.toString();
  redirect(q ? `/houkago?${q}` : "/houkago");
}

export default async function HomePage({ searchParams }: Props) {
  await toSchool(searchParams);
  const organizationLd = buildOrganizationJsonLd();
  const websiteLd = buildWebsiteJsonLd();
  const appLd = buildWebApplicationJsonLd();

  return (
    <main
      className="cm-classroom-scope"
      style={{ padding: "16px 16px 28px", maxWidth: 960, margin: "0 auto" }}
    >
      <ClientErrorBoundary label="home">
        <Suspense fallback={<p style={{ margin: 0 }}>読み込み中...</p>}>
          <HomeClient />
        </Suspense>
      </ClientErrorBoundary>

      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(organizationLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(websiteLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(appLd) }}
      />
    </main>
  );
}
