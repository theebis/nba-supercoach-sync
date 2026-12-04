// Waits until GitHub Pages serves THIS checkout's version of the site, so the live click check tests the new code
// (not the old copy, and not a half-published one). Replaces a fixed "sleep 150", which raced slow or queued deploys.
//   node scripts/wait-for-deploy.mjs [url]       (default $SCHOOPS_URL)
// Compares index.html and every local file it loads (?v= scripts and styles) with what the live site returns,
// ignoring caches. Exits 0 once they all match. If they still differ after SCHOOPS_DEPLOY_WAIT seconds (default 600)
// it prints a GitHub warning and exits 0 anyway: the click check then tests whatever is live, which is still the
// real site. A Pages deploy that truly fails emails the owner from GitHub's own "pages build and deployment" run.
import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BASE = (process.argv[2] || process.env.SCHOOPS_URL || "").replace(/\/?$/, "/");
const LIMIT_S = Number(process.env.SCHOOPS_DEPLOY_WAIT || 600);
if (!/^https?:\/\//.test(BASE)) { console.error("Give the live site address (argument or SCHOOPS_URL)."); process.exit(2); }

const norm = (t) => t.replace(/\r\n/g, "\n");
const html = norm(await readFile(resolve(ROOT, "index.html"), "utf8"));
// Local files the page loads: <script src="x.js?v=N"> and <link href="x.css?v=N"> (not https:// ones)
const files = ["index.html", ...new Set([...html.matchAll(/<(?:script|link)[^>]+(?:src|href)="([^"]+)"/g)]
  .map((m) => m[1].split("?")[0])
  .filter((f) => f && !/^(https?:|data:|\/\/)/.test(f) && /\.(js|css)$/.test(f)))];
const want = new Map();
for (const f of files) want.set(f, norm(await readFile(resolve(ROOT, f), "utf8")));

async function differing() {
  const bust = `cb=${Date.now()}`;
  const out = [];
  await Promise.all(files.map(async (f) => {
    try {
      const url = `${BASE}${f === "index.html" ? "" : f}?${bust}`;
      const res = await fetch(url, { cache: "no-store", headers: { "Cache-Control": "no-cache", Pragma: "no-cache" }, signal: AbortSignal.timeout(20000) });
      if (!res.ok) { out.push(`${f} (HTTP ${res.status})`); return; }
      if (norm(await res.text()) !== want.get(f)) out.push(f);
    } catch (err) { out.push(`${f} (${err.name === "TimeoutError" ? "timed out" : err.message})`); }
  }));
  return out.sort();
}

const start = Date.now();
let last = [];
for (let n = 1; ; n++) {
  last = await differing();
  const secs = Math.round((Date.now() - start) / 1000);
  if (!last.length) { console.log(`Live site matches this version (${files.length} files) after ${secs}s.`); process.exit(0); }
  if (secs >= LIMIT_S) break;
  if (n === 1 || n % 4 === 0) console.log(`Waiting for GitHub Pages (${secs}s): ${last.length} file(s) not live yet: ${last.slice(0, 4).join(", ")}${last.length > 4 ? ", ..." : ""}`);
  await new Promise((r) => setTimeout(r, 15000));
}
console.log(`::warning::GitHub Pages still serves an older copy after ${LIMIT_S}s (${last.slice(0, 4).join(", ")}). Checking the live site as it is.`);
process.exit(0);
