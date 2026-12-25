/**
 * Measures every sound, because a test cannot listen: `node tests/browser/sound.ts [url of the development server] [browser]`.
 * Fails if one is silent, distorted, broken or longer than it says.
 */
import { chromium, firefox, webkit } from "playwright-core";

const [url = "http://localhost:5173/", name = "chrome"] = process.argv.slice(2);
const browser = await (name === "firefox" ? firefox.launch() : name === "webkit" ? webkit.launch() : chromium.launch({ channel: "chrome" })), page = await browser.newPage();
await page.goto(url);
const rows = await page.evaluate(async () => {
  const { render } = await import(/* @vite-ignore */ new URL("/sound.ts", location.href).href) as typeof import("../../web/sound.ts");
  const names = ["move", "hit", "shell", "destroyed", "order", "construct", "scrap", "boost", "research", "ready", "warning", "out", "blizzard", "coldsnap", "clear", "turn", "no", "victory", "defeat", "over"] as const;
  return Promise.all(names.map(async (sound) => {
    const ctx = new OfflineAudioContext(1, 44100 * 5, 44100), says = render(ctx, ctx.destination, { sound, gain: 1, wait: 0, steps: 3 }, 0), d = (await ctx.startRendering()).getChannelData(0);
    let peak = 0, last = 0, sum = 0, loudest = 0; const w = 2205;
    for (let i = 0; i < d.length; i++) { const v = Math.abs(d[i]); if (!(v <= 9)) return { sound, says, peak: NaN, lasts: 0, loudest: 0 }; if (v > peak) peak = v; if (v > 0.002) last = i; sum += v * v; if (i % w === w - 1) { loudest = Math.max(loudest, Math.sqrt(sum / w)); sum = 0; } }
    return { sound, says, peak, lasts: last / 44100, loudest };
  }));
});
await browser.close();
const bad = rows.filter((r) => !(r.peak > 0.02 && r.peak < 1 && r.lasts > 0.05 && r.lasts <= r.says + 0.05));
for (const r of rows) console.log(`${r.sound.padEnd(10)} ${r.says.toFixed(2)} s, heard for ${r.lasts.toFixed(2)} s, peak ${r.peak.toFixed(2)}, loudest 50 ms ${(20 * Math.log10(r.loudest)).toFixed(0)} dB${bad.includes(r) ? "  <-- problem" : ""}`);
if (bad.length) { console.error(`${name}: ${bad.length} sounds have a problem`); process.exit(1); }
console.log(`${name}: ${rows.length} sounds, all audible and undistorted`);
