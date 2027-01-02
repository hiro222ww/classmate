import type { MetadataRoute } from "next";
import { SITE_ORIGIN } from "@/lib/seo";
import { schoolHome } from "@/lib/school/config";

/**
 * Public marketing / legal pages only.
 * Home is priority 1 so it stays the representative URL in Search Console.
 */
const PUBLIC_PATHS: Array<{
  path: string;
  changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"];
  priority: number;
}> = [
  { path: "/", changeFrequency: "weekly", priority: 1 },
  { path: "/houkago", changeFrequency: "daily", priority: 0.9 },
  { path: "/about", changeFrequency: "monthly", priority: 0.7 },
  { path: "/terms", changeFrequency: "yearly", priority: 0.3 },
  { path: "/privacy", changeFrequency: "yearly", priority: 0.3 },
  { path: "/guidelines", changeFrequency: "yearly", priority: 0.3 },
];

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date();

  // トップが新しい教室のときは、以前のホームと紹介ページを検索に出さない
  const paths =
    schoolHome()
      ? PUBLIC_PATHS.filter((p) => p.path !== "/" && p.path !== "/about")
      : PUBLIC_PATHS;

  return paths.map(({ path, changeFrequency, priority }) => ({
    url: path === "/" ? `${SITE_ORIGIN}/` : `${SITE_ORIGIN}${path}`,
    lastModified,
    changeFrequency,
    priority,
  }));
}
