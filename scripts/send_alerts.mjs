// Phone notifications: late-out alerts (owner, 1 Dec 2026). Run by the data sync (.github/workflows/weekly-sync.yml)
// right after each ESPN injury refresh (every 15-30 min around tip-offs), only when the SUPABASE_SERVICE_KEY secret
// exists. For every signed-in user who turned notifications on (public.push_subscriptions), it reads their synced
// lineup (public.user_data -> schoops_terminal_v3: court.slots, captain) and sends one push per player per round when
// a STARTER who hasn't played yet this round (his team's first tip-off is still to come) is ruled Out or listed
// Doubtful, naming the best bench player who hasn't played to swap in. Sent alerts are remembered in
// public.alerts_sent, so nobody gets the same alert twice (no table = no alerts: we never risk repeats).
// The push signing keys (VAPID) are derived from the service key, so there's only one secret; the PUBLIC half is
// written to push_key.json for the site (public by design). This log is public: it prints counts only.
//   node scripts/send_alerts.mjs            (needs: npm i web-push@3.6.7)
import crypto from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const SB = "https://zbhvwaunbnwggqsfxxtk.supabase.co";
const SITE = "https://theebis.github.io/nba-supercoach-sync/";
const KEY = process.env.SUPABASE_SERVICE_KEY || "";
const b64url = (buf) => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export function vapidFrom(secret) {
  const n = BigInt("0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551"); // P-256 group order
  const seed = Buffer.from(crypto.hkdfSync("sha256", secret, "schoops-vapid-v1", "p256 private key", 48));
  const d = (BigInt(`0x${seed.toString("hex")}`) % (n - 1n)) + 1n;
  const priv = Buffer.from(d.toString(16).padStart(64, "0"), "hex");
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.setPrivateKey(priv);
  return { publicKey: b64url(ecdh.getPublicKey()), privateKey: b64url(priv) };
}

async function rest(path, opts = {}) {
  const res = await fetch(`${SB}/rest/v1/${path}`, { ...opts, headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json", ...(opts.headers || {}) } });
  if (!res.ok) { const t = await res.text(); const e = new Error(`${res.status} on ${path.split("?")[0]}: ${(t.match(/"message":"([^"]{0,140})/) || [])[1] || t.slice(0, 140)}`); e.status = res.status; throw e; }
  return res.status === 204 ? null : res.json().catch(() => null);
}

export function posOf(p) {
  return String((p && p.pos) || "").split("/").map((x) => x.trim()).filter(Boolean);
}

export function canFillSlot(player, slotKey) {
  if (!player || !slotKey) return false;
  const need = String(slotKey).replace(/^B_/, "").replace(/\d+$/, "");
  if (need === "FLX") return true;
  return posOf(player).includes(need);
}

// Official 15-minute NBA injury report overrides ESPN for the player's next game:
// - Official "Out" / "Doubtful" triggers a late-out alert even if ESPN hasn't caught up yet.
// - Official "Available" / "Probable" / "Questionable" clears a stale ESPN "Out".
// - Falls back to ESPN only when the player isn't on the official NBA report.
export function lateOutStatus(p) {
  if (!p) return null;
  const off = String(p.injury_official || "").trim().toLowerCase();
  if (off) {
    if (off === "out") return "out";
    if (off === "doubtful") return "doubtful";
    return null;
  }
  const st = String(p.injury_status || "").toLowerCase();
  const note = String(p.injury_note || "").toLowerCase();
  // Stale blurb / cleared note only applies to Day-To-Day players (Out players often carry "past" or "cleared for
  // basketball activities" rehab notes while still ruled Out for weeks).
  if (!st.startsWith("out") && (note === "clear" || note === "past")) return null;
  // Skip players still expected to play essentially their whole schedule (e.g. returning immediately)
  const sched = Number(p.games) || 0;
  if (sched > 0 && p.exp_games !== null && p.exp_games !== undefined && Number(p.exp_games) > sched - 0.5) return null;
  const det = String(p.injury_detail || p.injury || "");
  if (st.startsWith("out") || /^susp/i.test(st)) return "out";
  if (/doubtful/i.test(det)) return "doubtful";
  return null;
}

// Best legal unlocked bench swap: bench player must fit starterSlot AND starter must fit benchSlot
export function bestBenchSwap(starterSlot, starter, benchEntries, isUnlocked, statusFn = lateOutStatus) {
  const cands = (benchEntries || [])
    .filter(([bSlot, b]) => b && isUnlocked(b) && !statusFn(b) && canFillSlot(b, starterSlot) && canFillSlot(starter, bSlot))
    .sort(([, a], [, b]) => (Number(b.proj_v2 ?? b.proj) || 0) - (Number(a.proj_v2 ?? a.proj) || 0));
  return cands.length ? { slot: cands[0][0], player: cands[0][1] } : null;
}

export async function main() {
  if (!KEY) { console.log("Phone alerts: SUPABASE_SERVICE_KEY not set, skipped."); return; }
  const keys = vapidFrom(KEY);
  // Publish the public key for the site (the workflow commits push_key.json when it changes)
  const kf = resolve(ROOT, "push_key.json");
  const cur = existsSync(kf) ? JSON.parse(readFileSync(kf, "utf8")).publicKey : null;
  if (cur !== keys.publicKey) { writeFileSync(kf, JSON.stringify({ publicKey: keys.publicKey }, null, 1) + "\n"); console.log("Phone alerts: public key written."); }

  const subs = await rest("push_subscriptions?select=id,user_id,endpoint,subscription");
  if (!subs || !subs.length) { console.log("Phone alerts: no subscriptions."); return; }
  let sent;
  try { sent = await rest(`alerts_sent?select=user_id,key&sent_at=gte.${new Date(Date.now() - 21 * 864e5).toISOString()}`); }
  catch (e) { console.log("Phone alerts: alerts_sent table missing, nothing sent (run the setup SQL)."); return; }
  const done = new Set((sent || []).map((x) => `${x.user_id}|${x.key}`));
  const userIds = [...new Set(subs.map((s) => s.user_id))];
  const rows = await rest(`user_data?select=user_id,data&user_id=in.(${userIds.join(",")})`);

  const data = JSON.parse(readFileSync(resolve(ROOT, "supercoach_data.json"), "utf8"));
  const round = Number(data.round);
  const byId = Object.fromEntries((data.players || []).map((p) => [String(p.id), p]));
  const firstTip = {}, nextTip = {};
  const now = Date.now();
  ((data.fixtures || {})[String(round)] || []).forEach((g) => {
    const t = Date.parse(g.t);
    [g.home, g.away].forEach((team) => {
      if (!firstTip[team] || t < firstTip[team]) firstTip[team] = t;
      if (t > now && (!nextTip[team] || t < nextTip[team])) nextTip[team] = t;
    });
  });
  const when = (t) => new Date(t).toLocaleString("en-AU", { timeZone: "Australia/Sydney", weekday: "short", hour: "numeric", minute: "2-digit" });

  const webpush = (await import("web-push")).default;
  webpush.setVapidDetails("mailto:alerts@schoops.invalid", keys.publicKey, keys.privateKey);
  let nAlerts = 0, nSent = 0, nGone = 0;
  const record = [];
  for (const row of rows || []) {
    let prefs;
    try { prefs = JSON.parse((row.data || {}).schoops_terminal_v3 || "null"); } catch (e) { prefs = null; }
    const court = prefs && prefs.court;
    const slots = court && court.slots;
    if (!slots) continue;
    const starters = Object.entries(slots).filter(([k, id]) => id && !k.startsWith("B_"));
    const benchEntries = Object.entries(slots).filter(([k, id]) => id && k.startsWith("B_")).map(([k, id]) => [k, byId[String(id)]]).filter(([, p]) => Boolean(p));
    for (const [slot, id] of starters) {
      const p = byId[String(id)];
      if (!p) continue;
      const tip = firstTip[p.team];
      if (!tip || tip <= now) continue; // already locked for this round (or no game)
      const st = lateOutStatus(p);
      if (!st) continue;
      const key = `late:${round}:${p.id}:${st}`;
      if (done.has(`${row.user_id}|${key}`)) continue;
      // Best legal bench player who hasn't played yet and can swap directly with this starter
      const best = bestBenchSwap(slot, p, benchEntries, (b) => firstTip[b.team] > now);
      const sw = best ? best.player : null;
      const isCap = String(court.captainId) === String(p.id);
      const offNote = p.injury_official_reason ? ` (NBA official: ${p.injury_official_reason})` : "";
      const body = `${st === "out" ? "Ruled out" : "Listed doubtful"}${offNote}${nextTip[p.team] ? ` for ${p.team}'s game ${when(nextTip[p.team])}` : ""}. `
        + (sw ? `Swap in ${sw.name} (${Math.round(Number(sw.proj_v2 ?? sw.proj) || 0)} projected) from your bench before ${p.name.split(" ").slice(-1)[0]} plays.` : "No bench player who hasn't played can take his spot.")
        + (isCap ? " He's your captain: pick a new one, or your vice-captain doubles." : "");
      const payload = JSON.stringify({ title: `${st === "out" ? "Late out" : "Doubtful"}: ${p.name}`, body, url: `${SITE}#court`, tag: key });
      nAlerts++;
      let sentOk = 0;
      for (const s of subs.filter((x) => x.user_id === row.user_id)) {
        try { await webpush.sendNotification(s.subscription, payload, { TTL: 6 * 3600 }); nSent++; sentOk++; }
        catch (e) {
          if (e.statusCode === 404 || e.statusCode === 410) { nGone++; await rest(`push_subscriptions?id=eq.${s.id}`, { method: "DELETE" }).catch(() => {}); }
        }
      }
      // Only mark sent if at least one push succeeded (a transient failure can retry on the next run)
      if (sentOk > 0) record.push({ user_id: row.user_id, key, sent_at: new Date().toISOString() });
    }
  }
  if (record.length) await rest("alerts_sent", { method: "POST", body: JSON.stringify(record), headers: { Prefer: "resolution=ignore-duplicates" } }).catch(() => {});
  console.log(`Phone alerts: ${nAlerts} alert(s), ${nSent} push(es) sent, ${nGone} old subscription(s) removed, ${subs.length} subscription(s).`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  main().catch((e) => { console.log(`Phone alerts failed: ${String(e.message || e).slice(0, 80)}`); });
}
