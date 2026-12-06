import { chromium } from "playwright";
import fs from "node:fs";

const BASE = "http://127.0.0.1:3000";
const CLASS = fs.readFileSync("/tmp/yt_class_id.txt", "utf8").trim();
const SESS = fs.readFileSync("/tmp/yt_session_id.txt", "utf8").trim();
const VIDEO_ID = "jNQXAC9IVRw";
const outDir = "/opt/cursor/artifacts";
fs.mkdirSync(outDir, { recursive: true });

const url = `${BASE}/call?classId=${encodeURIComponent(CLASS)}&sessionId=${encodeURIComponent(SESS)}&dev=501&invite=1`;

const browser = await chromium.launch({
  headless: true,
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
});
const context = await browser.newContext({
  permissions: ["microphone"],
  viewport: { width: 420, height: 900 },
});
const page = await context.newPage();
await page.goto(url, { waitUntil: "domcontentloaded" });
await page.getByRole("tab", { name: "動画" }).click();
await page.getByPlaceholder("YouTubeのURLを貼る").waitFor({ state: "visible" });
await page
  .getByPlaceholder("YouTubeのURLを貼る")
  .fill(`https://youtube.com/shorts/${VIDEO_ID}?si=ManualShot`);
await page.getByRole("button", { name: "共有", exact: true }).click();
await page.waitForSelector(`iframe[src*="/embed/${VIDEO_ID}"]`, { state: "attached" });
// ensure youtube panel active
await page.getByRole("tab", { name: "動画" }).click();
await page.waitForTimeout(1500);
await page.screenshot({
  path: `${outDir}/youtube-watch-party-player.png`,
  fullPage: true,
});

// Probe iframe document for player chrome (may be cross-origin blocked)
let playbackProbe = { crossOrigin: true };
try {
  const frame = page.frameLocator('iframe[title="YouTube Watch Party"]');
  const play = frame.locator("button[aria-label*='Play'], .ytp-large-play-button");
  const count = await play.count();
  playbackProbe = { crossOrigin: false, playButtonCount: count };
  if (count > 0) {
    await play.first().click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(2000);
    await page.screenshot({
      path: `${outDir}/youtube-watch-party-after-play-click.png`,
      fullPage: true,
    });
  }
} catch (e) {
  playbackProbe = { crossOrigin: true, error: String(e) };
}

fs.writeFileSync(
  `${outDir}/youtube-watch-party-probe.json`,
  JSON.stringify({ url, playbackProbe, videoId: VIDEO_ID }, null, 2)
);
console.log(JSON.stringify(playbackProbe));
await browser.close();
