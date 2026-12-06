import { chromium } from "playwright";
import fs from "node:fs";

const BASE = "http://127.0.0.1:3000";
const CLASS = fs.readFileSync("/tmp/yt_class_id.txt", "utf8").trim();
const SESS = fs.readFileSync("/tmp/yt_session_id.txt", "utf8").trim();
const VIDEO_ID = "jNQXAC9IVRw";
const outDir = "/opt/cursor/artifacts";

function callUrl(dev) {
  return `${BASE}/call?classId=${encodeURIComponent(CLASS)}&sessionId=${encodeURIComponent(SESS)}&dev=${dev}&invite=1`;
}

const browser = await chromium.launch({
  headless: true,
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
});

const mk = async (dev) => {
  const ctx = await browser.newContext({
    permissions: ["microphone"],
    viewport: { width: 390, height: 844 },
  });
  const page = await ctx.newPage();
  await page.goto(callUrl(dev), { waitUntil: "domcontentloaded" });
  await page.getByRole("tab", { name: "動画" }).click();
  await page.getByPlaceholder("YouTubeのURLを貼る").waitFor({ state: "visible" });
  return { ctx, page };
};

const a = await mk(501);
const b = await mk(502);

await a.page
  .getByPlaceholder("YouTubeのURLを貼る")
  .fill(`https://youtube.com/shorts/${VIDEO_ID}?si=TwoClientProof`);
await a.page.getByRole("button", { name: "共有", exact: true }).click();
await a.page.waitForSelector(`iframe[src*="/embed/${VIDEO_ID}"]`);
await b.page.waitForSelector(`iframe[src*="/embed/${VIDEO_ID}"]`);
await b.page.getByRole("tab", { name: "動画" }).click();
await a.page.waitForTimeout(1000);

await a.page.screenshot({ path: `${outDir}/youtube-client-a-shared.png` });
await b.page.screenshot({ path: `${outDir}/youtube-client-b-received.png` });

console.log("wrote two-client screenshots");
await browser.close();
