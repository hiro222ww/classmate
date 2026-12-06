/**
 * Local smoke: two browser contexts share YouTube URLs in the same call room.
 * Usage: node scripts/youtube-watch-party-smoke.mjs
 */
import { chromium } from "playwright";
import fs from "node:fs";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000";
const CLASS = fs.readFileSync("/tmp/yt_class_id.txt", "utf8").trim();
const SESS = fs.readFileSync("/tmp/yt_session_id.txt", "utf8").trim();
const VIDEO_ID = "jNQXAC9IVRw";

const URLS = [
  `https://youtube.com/shorts/${VIDEO_ID}`,
  `https://www.youtube.com/watch?v=${VIDEO_ID}`,
  `https://youtu.be/${VIDEO_ID}`,
  `https://www.youtube.com/shorts/${VIDEO_ID}?si=AbCdEfGhIjKlMnOp`,
];

function callUrl(dev) {
  return `${BASE}/call?classId=${encodeURIComponent(CLASS)}&sessionId=${encodeURIComponent(SESS)}&dev=${dev}&invite=1`;
}

async function openYoutubeTab(page) {
  const tab = page.getByRole("tab", { name: "動画" });
  await tab.waitFor({ timeout: 60_000 });
  await tab.click();
  await page
    .getByPlaceholder("YouTubeのURLを貼る")
    .waitFor({ state: "visible", timeout: 15_000 });
}

async function shareUrl(page, url, expectId = VIDEO_ID) {
  const input = page.getByPlaceholder("YouTubeのURLを貼る");
  await input.fill(url);
  await page.getByRole("button", { name: "共有", exact: true }).click();
  await page.waitForSelector(`iframe[src*="/embed/${expectId}"]`, {
    timeout: 20_000,
  });
}

async function main() {
  if (!CLASS || !SESS) throw new Error("missing class/session ids");

  const browser = await chromium.launch({
    headless: true,
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
  });

  const contextA = await browser.newContext({
    permissions: ["microphone"],
  });
  const contextB = await browser.newContext({
    permissions: ["microphone"],
  });
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();

  const consoleA = [];
  const consoleB = [];
  pageA.on("console", (m) => consoleA.push(`[A] ${m.type()}: ${m.text()}`));
  pageB.on("console", (m) => consoleB.push(`[B] ${m.type()}: ${m.text()}`));

  await pageA.goto(callUrl(501), { waitUntil: "domcontentloaded" });
  await pageB.goto(callUrl(502), { waitUntil: "domcontentloaded" });

  // Dismiss mic gates if present
  for (const page of [pageA, pageB]) {
    const enter = page.getByRole("button", { name: /通話に入る|マイクを許可|入室/ });
    try {
      if (await enter.first().isVisible({ timeout: 3000 })) {
        await enter.first().click({ timeout: 3000 }).catch(() => {});
      }
    } catch {
      /* optional */
    }
  }

  await openYoutubeTab(pageA);
  await openYoutubeTab(pageB);

  const results = [];
  for (const url of URLS) {
    await shareUrl(pageA, url);
    // B should receive via broadcast or already show after remount
    await pageB.waitForSelector(`iframe[src*="/embed/${VIDEO_ID}"]`, {
      timeout: 20_000,
    });
    const srcA = await pageA.locator("iframe[title='YouTube Watch Party']").getAttribute("src");
    const srcB = await pageB.locator("iframe[title='YouTube Watch Party']").getAttribute("src");
    results.push({
      url,
      srcA,
      srcB,
      bothHaveEmbed: Boolean(srcA?.includes(VIDEO_ID) && srcB?.includes(VIDEO_ID)),
    });
    console.log("OK format", url, "A", srcA, "B", srcB);
  }

  // Switch to a different video and verify B updates
  const OTHER = "dQw4w9WgXcQ";
  await shareUrl(pageA, `https://youtu.be/${OTHER}`, OTHER);
  await pageB.waitForSelector(`iframe[src*="/embed/${OTHER}"]`, { timeout: 20_000 });
  results.push({ switchedTo: OTHER, ok: true });

  // Late joiner simulation: B reloads and should load from session_youtube_state
  await pageB.reload({ waitUntil: "domcontentloaded" });
  await openYoutubeTab(pageB);
  await pageB.waitForFunction(
    (id) => {
      const iframe = document.querySelector(
        `iframe[title="YouTube Watch Party"][src*="/embed/${id}"]`
      );
      if (!iframe) return false;
      const style = window.getComputedStyle(iframe);
      return style.display !== "none" && style.visibility !== "hidden";
    },
    OTHER,
    { timeout: 30_000 }
  );
  results.push({ lateReloadShowsVideo: true, videoId: OTHER });

  fs.writeFileSync(
    "/tmp/yt_smoke_result.json",
    JSON.stringify(
      { results, consoleA: consoleA.slice(-40), consoleB: consoleB.slice(-40) },
      null,
      2
    )
  );

  console.log("smoke done", results.length);
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
