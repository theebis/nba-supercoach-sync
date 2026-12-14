/* SCHOOPS: optional sign-in + sync across devices (owner, 25 Nov / 1 Dec 2026).
 * Everything works without signing in. Signing in (an emailed link, no password; Supabase Auth) keeps your squad and
 * settings, H2H matchups, tracked coaches, season history and Undo history on every device you sign in on.
 * Storage: one row per user in Supabase table public.user_data { user_id, data jsonb, updated_at }, readable and
 * writable only by that user (row level security). The key below is Supabase's PUBLISHABLE key: public by design,
 * it only lets a browser ask to sign in and then read/write its own row. Phone notifications (later) use
 * public.push_subscriptions the same way.
 * Sync rule: newest wins, per device. On sign-in, if both this device and the account have data and they differ, you
 * choose which to keep. After that, local changes are uploaded a few seconds after they happen, and a newer copy in
 * the account is pulled in when the page opens (with a reload so every view picks it up).
 */
(function () {
  "use strict";
  const URL_ = "https://zbhvwaunbnwggqsfxxtk.supabase.co";
  const KEY = "sb_publishable_oXmNp0gQYezY9Y74mHcHng_Ksr-g51B";
  // The real file from the package (already minified). Not ".min.js": jsDelivr generates that one on the fly, and a
  // generated file must never be pinned with SRI. SRI = the browser refuses the script if its bytes ever change.
  const LIB = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js";
  const LIB_SRI = "sha384-0w2KAL2YHP6wKOkUDzkCDGgVvfmHnj02DHeQ6XcHOgTfFsGyonKOpShMH1x6nk9o";
  const SYNC_KEYS = ["schoops_terminal_v3", "schoops_h2h_v1", "schoops_rivals_v1", "schoops_season_v1", "schoops_squad_history_v1"];
  const META = "schoops_sync_meta"; // { user, at: last synced ISO time, hash }
  const SITE = "https://theebis.github.io/nba-supercoach-sync/";

  let sb = null, user = null, status = "", busy = false, choice = null;
  // Sign-in by code (owner, 2 Dec): on iPhone the Home Screen app, Safari and the Gmail app's browser each keep their
  // own storage, so an emailed LINK signs in whichever browser opens it, not the app. The email also carries a code,
  // typed into the app that asked for it. pendingEmail = the address a code was just sent to.
  let pendingEmail = "";
  const S = () => window.SCHOOPS;
  const esc = (t) => (S() ? S().escapeHtml(t) : String(t));

  const readMeta = () => {
    try {
      const v = JSON.parse(localStorage.getItem(META) || "{}");
      return v && typeof v === "object" && !Array.isArray(v) ? v : {};
    } catch (e) { return {}; }
  };
  const writeMeta = (m) => { try { localStorage.setItem(META, JSON.stringify(m)); } catch (e) {} };
  function localData() {
    const d = {};
    SYNC_KEYS.forEach((k) => { try { const v = localStorage.getItem(k); if (v !== null) d[k] = v; } catch (e) {} });
    return d;
  }
  const strHash = (s) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return String(h); };
  // Canonical hash across SYNC_KEYS in fixed order (Postgres jsonb reorders keys by length/lex, so raw JSON.stringify
  // differs from localData() whenever 2+ keys exist). Ignores internal _ts metadata.
  function hashOf(d) {
    const canon = {};
    SYNC_KEYS.forEach((k) => { if (d && typeof d[k] === "string") canon[k] = d[k]; });
    return strHash(JSON.stringify(canon));
  }
  function keyHashes(d) {
    const out = {};
    SYNC_KEYS.forEach((k) => { if (d && typeof d[k] === "string") out[k] = strHash(d[k]); });
    return out;
  }
  const hasData = (d) => !!(d && (d.schoops_terminal_v3 || d.schoops_season_v1 || d.schoops_h2h_v1 || d.schoops_rivals_v1));

  function loadLib() {
    if (window.supabase && window.supabase.createClient) return Promise.resolve(window.supabase);
    return new Promise((ok, fail) => {
      const s = document.createElement("script");
      s.src = LIB; s.async = true; s.integrity = LIB_SRI; s.crossOrigin = "anonymous";
      s.onload = () => ok(window.supabase);
      s.onerror = () => fail(new Error("Couldn't load the sign-in library. Check your connection."));
      document.head.appendChild(s);
    });
  }
  async function client() {
    if (sb) return sb;
    const lib = await loadLib();
    sb = lib.createClient(URL_, KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "pkce" } });
    sb.auth.onAuthStateChange((evt, session) => {
      const was = user && user.id;
      user = session ? session.user : null;
      if (user && user.id !== was) firstSync();
      renderButton();
    });
    return sb;
  }

  // ---------- sync ----------
  async function pull() {
    const { data, error } = await sb.from("user_data").select("data, updated_at").eq("user_id", user.id).maybeSingle();
    if (error) throw error;
    return data || null;
  }
  function buildKeyAt(d, prevMeta, fallbackIso) {
    const curKh = keyHashes(d);
    const prevKh = (prevMeta && prevMeta.keyHash) || {};
    const prevAt = (prevMeta && prevMeta.keyAt) || {};
    const keyAt = {};
    SYNC_KEYS.forEach((k) => {
      if (d[k] === undefined) return;
      keyAt[k] = (prevKh[k] === curKh[k] && prevAt[k]) ? prevAt[k] : fallbackIso;
    });
    return { keyHash: curKh, keyAt };
  }
  async function push(forceLocal = false) {
    const local = localData();
    const meta = readMeta();
    const now = new Date().toISOString();
    const { keyHash, keyAt } = buildKeyAt(local, meta.user === user.id ? meta : null, now);
    let payload = { ...local, _ts: { ...keyAt } };
    let pulledRemote = false;

    if (!forceLocal) {
      // Pull-then-merge per key so an open tab with stale data can never overwrite newer edits from another device.
      const row = await pull();
      if (row && row.data) {
        const rData = row.data;
        const rTs = (rData._ts && typeof rData._ts === "object") ? rData._ts : {};
        const merged = {};
        const mergedTs = {};
        SYNC_KEYS.forEach((k) => {
          const hasL = typeof local[k] === "string", hasR = typeof rData[k] === "string";
          if (!hasL && !hasR) return;
          const lt = Date.parse(keyAt[k] || meta.at || 0) || 0;
          const rt = Date.parse(rTs[k] || row.updated_at || 0) || 0;
          if (hasR && (!hasL || (rData[k] !== local[k] && rt > lt))) {
            merged[k] = rData[k];
            mergedTs[k] = rTs[k] || row.updated_at || now;
            pulledRemote = true;
          } else if (hasL) {
            merged[k] = local[k];
            mergedTs[k] = keyAt[k] || now;
          }
        });
        payload = { ...merged, _ts: mergedTs };
      }
    }

    const { error } = await sb.from("user_data").upsert({ user_id: user.id, data: payload, updated_at: now });
    if (error) throw error;
    if (pulledRemote) {
      // Write merged remote keys and reload immediately so in-memory views never overwrite them on the next tick.
      SYNC_KEYS.forEach((k) => { if (typeof payload[k] === "string") { try { localStorage.setItem(k, payload[k]); } catch (e) {} } });
      const fresh = localData();
      writeMeta({ user: user.id, at: now, hash: hashOf(fresh), keyHash: keyHashes(fresh), keyAt: payload._ts || {} });
      location.reload();
      return;
    }
    writeMeta({ user: user.id, at: now, hash: hashOf(local), keyHash, keyAt: payload._ts || keyAt });
  }
  function applyRemote(row) {
    const rData = (row && row.data) || {};
    const rTs = (rData._ts && typeof rData._ts === "object") ? rData._ts : {};
    SYNC_KEYS.forEach((k) => {
      try {
        if (typeof rData[k] === "string") localStorage.setItem(k, rData[k]);
        else localStorage.removeItem(k);
      } catch (e) {}
    });
    const fresh = localData();
    const keyAt = {};
    SYNC_KEYS.forEach((k) => { if (fresh[k] !== undefined) keyAt[k] = rTs[k] || row.updated_at; });
    writeMeta({ user: user.id, at: row.updated_at, hash: hashOf(fresh), keyHash: keyHashes(fresh), keyAt });
    location.reload();
  }
  async function firstSync() {
    busy = true;
    try {
      const row = await pull();
      const meta = readMeta(), local = localData();
      if (!row || !hasData(row.data)) { if (hasData(local)) await push(true); status = "Synced"; renderButton(); return; }
      if (meta.user === user.id) {
        // This device has synced with this account before: pull-merge if local changed, else pull newer remote.
        const remoteNewer = Date.parse(row.updated_at) > Date.parse(meta.at || 0) && hashOf(row.data) !== meta.hash;
        const localChanged = hashOf(local) !== meta.hash;
        if (localChanged) { await push(false); status = "Synced"; renderButton(); return; }
        if (remoteNewer) { applyRemote(row); return; }
        status = "Synced"; renderButton(); return;
      }
      if (!hasData(local) || hashOf(local) === hashOf(row.data)) { applyRemote(row); return; }
      // Both have data and it differs: you choose
      choice = row;
      openPanel();
    } catch (e) { status = syncError(e); renderButton(); }
    finally { busy = false; }
  }
  const syncError = (e) => (/permission|42501|401/i.test(String((e && (e.code || e.message)) || e)) ? "Sync isn't set up yet (account storage permission)" : "Couldn't sync just now");
  // Upload local changes a few seconds after they happen (cheap check every 5 s; nothing is sent when nothing changed)
  setInterval(async () => {
    if (!user || busy || choice) return;
    const meta = readMeta();
    if (meta.user !== user.id) return;
    if (hashOf(localData()) === meta.hash) return;
    busy = true;
    try { await push(); status = "Synced"; } catch (e) { status = syncError(e); }
    busy = false; renderButton();
  }, 5000);

  // ---------- phone notifications (late-out alerts) ----------
  // Needs: signed in, a browser that can receive push (on iPhone: SCHOOPS added to the Home Screen and opened from the
  // icon, Apple's rule), the offline layer (sw.js, live site), and the public key the data sync publishes once the
  // owner has added the SUPABASE_SERVICE_KEY secret (push_key.json). The subscription is stored in
  // public.push_subscriptions (only you can read yours); scripts/send_alerts.mjs sends the alerts.
  let pushState = { state: "unknown" };
  const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = () => (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  async function pushKey() {
    try { const r = await fetch(`push_key.json?cb=${Date.now()}`); if (!r.ok) return null; return (await r.json()).publicKey || null; } catch (e) { return null; }
  }
  const toBytes = (b64) => { const pad = "=".repeat((4 - (b64.length % 4)) % 4); const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(raw, (c) => c.charCodeAt(0)); };
  async function checkPush() {
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      pushState = { state: isIos() && !standalone() ? "ios-home" : "unsupported" }; return pushState;
    }
    if (isIos() && !standalone()) { pushState = { state: "ios-home" }; return pushState; }
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) { pushState = { state: "no-sw" }; return pushState; }
    const sub = await reg.pushManager.getSubscription();
    pushState = { state: sub ? "on" : Notification.permission === "denied" ? "blocked" : "off" };
    return pushState;
  }
  async function turnOn() {
    const key = await pushKey();
    if (!key) { pushState = { state: "not-ready" }; return; }
    const perm = await Notification.requestPermission();
    if (perm !== "granted") { pushState = { state: perm === "denied" ? "blocked" : "off" }; return; }
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(key) });
    const json = sub.toJSON();
    const { error } = await (await client()).from("push_subscriptions").upsert({ user_id: user.id, endpoint: json.endpoint, subscription: json }, { onConflict: "endpoint" });
    if (error) { pushState = { state: "error", msg: error.message }; return; }
    pushState = { state: "on" };
    reg.showNotification("Late-out alerts are on", { body: "We'll tell you here if one of your starters is ruled out before his game.", icon: "icons/icon-192.png" }).catch(() => {});
  }
  async function turnOff() {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && (await reg.pushManager.getSubscription());
    if (sub) {
      await (await client()).from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
      await sub.unsubscribe().catch(() => {});
    }
    pushState = { state: "off" };
  }
  function pushHtml() {
    const st = pushState.state;
    const msg = {
      on: "On for this device: you'll get a notification if one of your starters is ruled out (or listed doubtful) before his game, with who to swap in.",
      off: "Get a phone notification when one of your starters is ruled out before his game, with the bench player to swap in.",
      blocked: "Notifications are blocked for SC Lab in this browser's settings. Allow them there, then try again.",
      "ios-home": "On iPhone, notifications need SC Lab on your Home Screen: in Safari tap Share, then Add to Home Screen, open SC Lab from the new icon, sign in, and turn them on here.",
      unsupported: "This browser can't receive notifications. Try Chrome or Safari (iPhone: from the Home Screen icon).",
      "no-sw": "Open SC Lab from its live address (or the Home Screen icon) to turn notifications on.",
      "not-ready": "Notifications are almost ready: they switch on once the last setting is in place. Try again later.",
      error: `Couldn't turn them on: ${pushState.msg || "try again"}.`,
      unknown: "Checking this device…"
    }[st] || "";
    const btn = st === "on" ? `<button type="button" class="ghost-btn" data-acc-push="off">Turn off on this device</button>`
      : ["off", "not-ready", "error"].includes(st) ? `<button type="button" class="lc-import-btn" data-acc-push="on">Turn on late-out alerts</button>` : "";
    return `<div class="acc-push"><h4>Phone notifications</h4><p>${esc(msg)}</p>${btn ? `<div class="acc-acts">${btn}</div>` : ""}</div>`;
  }

  // ---------- delete (Privacy page promise, owner 2 Dec) ----------
  // Deletes this user's rows (user_data + every push subscription) BEFORE signing out. If the database refuses the
  // delete (no delete permission on the row), the synced copy is overwritten with nothing instead, so no data is left
  // either way; any real error stops here and you stay signed in.
  async function deleteSynced() {
    const c = await client();
    if (!user) throw new Error("not signed in");
    try { await turnOff(); } catch (e) {}
    const subs = await c.from("push_subscriptions").delete().eq("user_id", user.id);
    if (subs.error) throw subs.error;
    const del = await c.from("user_data").delete().eq("user_id", user.id).select("user_id");
    if (del.error) throw del.error;
    const left = await pull();
    if (left) {
      const wipe = await c.from("user_data").upsert({ user_id: user.id, data: {}, updated_at: new Date().toISOString() });
      if (wipe.error) throw wipe.error;
    }
    writeMeta({});
    await c.auth.signOut();
    user = null;
  }

  // ---------- UI ----------
  function renderButton() {
    const b = document.getElementById("accountBtn");
    if (!b) return;
    b.innerHTML = user
      ? `<span class="acc-dot ${/Synced/.test(status) ? "ok" : status ? "warn" : ""}"></span><span class="acc-txt">${esc(status || "Signed in")}</span><span class="acc-mail">${esc(user.email || "")}</span>`
      : `<span class="acc-dot"></span><span class="acc-txt">Sign in to sync</span><span class="acc-mail">optional</span>`;
  }
  function closePanel() { const m = document.getElementById("accModal"); if (m) m.remove(); }
  function openPanel(msg) {
    closePanel();
    const m = document.createElement("div");
    m.id = "accModal";
    m.className = "acc-modal";
    m.innerHTML = `<div class="acc-card" role="dialog" aria-modal="true" aria-labelledby="accTitle">
      <button type="button" class="acc-x" data-acc-close aria-label="Close">×</button>
      ${choice ? `<h3 id="accTitle">Which data do you want to keep?</h3>
        <p>This device and your account both have a SC Lab team saved, and they're different.</p>
        <div class="acc-acts"><button type="button" class="lc-import-btn" data-acc-keep="account">Use my account's data</button>
        <button type="button" class="ghost-btn" data-acc-keep="device">Keep this device's data</button></div>
        <p class="acc-note">The other copy is replaced. Your account copy was saved ${esc(new Date(choice.updated_at).toLocaleString())}.</p>`
      : user ? `<h3 id="accTitle">Signed in</h3>
        <p>${esc(user.email || "")}<br>Your squad, H2H matchups, tracked coaches, season and history sync to every device you sign in on.</p>
        <p class="acc-note">${esc(status || "")}</p>
        ${pushHtml()}
        <div class="acc-acts"><button type="button" class="ghost-btn" data-acc-out>Sign out</button></div>
        <div class="acc-del"><h4>Delete my synced data</h4>
          <p>Removes your saved squad, matchups, tracked coaches, season and alert subscriptions from our database, then signs you out. What's saved in this browser stays here.</p>
          <div class="acc-acts"><button type="button" class="ghost-btn acc-danger" data-acc-delete>Delete my synced data</button></div></div>`
      : pendingEmail ? `<h3 id="accTitle">Enter your code</h3>
        <p>We emailed a sign-in code to <b>${esc(pendingEmail)}</b>. Type it here (on iPhone, this works inside the Home Screen app).</p>
        <form data-acc-code><label class="acc-l" for="accCode">Code from the email</label>
        <input id="accCode" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="12" required />
        <button type="submit" class="lc-import-btn">Sign in</button></form>
        <p class="acc-note">${msg ? esc(msg) : "The link in the email works too, but only if it opens in this same browser."}</p>
        <div class="acc-acts"><button type="button" class="ghost-btn" data-acc-resend>Send a new code</button><button type="button" class="ghost-btn" data-acc-other>Use another email</button></div>`
      : `<h3 id="accTitle">Sign in to sync (optional)</h3>
        <p>Everything in SC Lab works without an account. Sign in only if you want your squad, H2H matchups, tracked coaches and season on every device.</p>
        <form data-acc-form><label class="acc-l" for="accEmail">Email</label>
        <input id="accEmail" type="email" autocomplete="email" required placeholder="you@example.com" />
        <button type="submit" class="lc-import-btn">Email me a sign-in code</button></form>
        <p class="acc-note">${msg ? esc(msg) : "No password: we email you a code. Your email is only used to sign you in."}</p>`}
    </div>`;
    document.body.appendChild(m);
    const f = m.querySelector("#accCode") || m.querySelector("#accEmail"); if (f) f.focus();
  }
  document.addEventListener("click", async (e) => {
    const t = e.target;
    if (t.closest && t.closest("#accountBtn")) {
      e.preventDefault(); openPanel();
      try {
        const c = await client();
        if (!user) { const { data } = await c.auth.getSession(); if (data && data.session) user = data.session.user; }
        if (user) { openPanel(); await checkPush(); openPanel(); }
      } catch (err) { openPanel(err.message); }
      return;
    }
    if (!t.closest || !t.closest("#accModal")) return;
    if (t.closest("[data-acc-close]") || t.id === "accModal") { if (!choice) closePanel(); return; }
    const pb = t.closest("[data-acc-push]");
    if (pb) {
      pb.disabled = true;
      try { if (pb.dataset.accPush === "on") await turnOn(); else await turnOff(); } catch (err) { pushState = { state: "error", msg: String(err.message || err) }; }
      openPanel();
      return;
    }
    if (t.closest("[data-acc-resend]")) { try { await sendCode(pendingEmail); openPanel("New code sent. Use the newest email."); } catch (err) { openPanel(err.message); } return; }
    if (t.closest("[data-acc-other]")) { pendingEmail = ""; openPanel(); return; }
    if (t.closest("[data-acc-delete]")) {
      if (!confirm("Delete your synced SC Lab data from our database and sign out?\n\nThis removes your account's saved squad, matchups, tracked coaches, season and phone alerts. It can't be undone. The copy in this browser is kept.")) return;
      const b = t.closest("[data-acc-delete]"); b.disabled = true; b.textContent = "Deleting…";
      try { await deleteSynced(); status = ""; closePanel(); renderButton(); alert("Done: your synced data was deleted and you're signed out."); }
      catch (err) { openPanel(`Couldn't delete just now: ${String((err && err.message) || err)}. Nothing was signed out; try again.`); }
      return;
    }
    if (t.closest("[data-acc-out]")) { await turnOff().catch(() => {}); await (await client()).auth.signOut(); writeMeta({}); status = ""; closePanel(); renderButton(); return; }
    const keep = t.closest("[data-acc-keep]");
    if (keep && choice) {
      const row = choice; choice = null;
      if (keep.dataset.accKeep === "account") applyRemote(row);
      else { try { await push(true); status = "Synced"; } catch (err) { status = syncError(err); } closePanel(); renderButton(); }
    }
  });
  async function sendCode(email) {
    const c = await client();
    const here = location.hostname === "localhost" ? location.origin + location.pathname : SITE;
    const { error } = await c.auth.signInWithOtp({ email, options: { emailRedirectTo: here } });
    if (error) { pendingEmail = ""; openPanel(`Couldn't send the code: ${error.message}`); return; }
    pendingEmail = email;
    openPanel();
  }
  document.addEventListener("submit", async (e) => {
    if (!e.target.matches) return;
    if (e.target.matches("[data-acc-form]")) {
      e.preventDefault();
      const email = ((document.getElementById("accEmail") || {}).value || "").trim();
      try { await sendCode(email); } catch (err) { openPanel(err.message); }
      return;
    }
    if (e.target.matches("[data-acc-code]")) {
      e.preventDefault();
      const token = ((document.getElementById("accCode") || {}).value || "").replace(/\D/g, "");
      const btn = e.target.querySelector("button"); if (btn) { btn.disabled = true; btn.textContent = "Signing in…"; }
      try {
        const c = await client();
        const { data, error } = await c.auth.verifyOtp({ email: pendingEmail, token, type: "email" });
        if (error) { openPanel(/expired|invalid/i.test(error.message) ? "That code didn't work (wrong, or older than an hour). Check it, or send a new one." : `Couldn't sign in: ${error.message}`); return; }
        pendingEmail = "";
        if (data && data.session) { const was = user && user.id; user = data.session.user; if (user.id !== was) firstSync(); renderButton(); }
        if (!choice) { await checkPush().catch(() => {}); openPanel(); }
      } catch (err) { openPanel(err.message); }
    }
  });

  function css() {
    const s = document.createElement("style");
    s.textContent = `
      .sb-account { display: flex; align-items: center; gap: 8px; width: 100%; height: 34px; padding: 0 10px; border-radius: 7px; border: 1px solid var(--border-subtle); background: rgba(var(--th-ink, 255, 255, 255), 0.02); color: var(--text-secondary); font: 500 12px var(--sans); cursor: pointer; text-align: left; min-width: 0; }
      @media (hover: hover) { .sb-account:hover { color: var(--text-primary); border-color: var(--border-default); } }
      .acc-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--text-tertiary); flex-shrink: 0; }
      .acc-dot.ok { background: var(--pos); } .acc-dot.warn { background: var(--warn-bright); }
      .acc-txt { white-space: nowrap; }
      .acc-mail { margin-left: auto; color: var(--text-tertiary); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
      .acc-modal { position: fixed; inset: 0; z-index: 120; display: flex; align-items: center; justify-content: center; padding: 16px; background: rgba(0, 0, 0, calc(0.6 * var(--th-shadow, 1))); }
      .acc-card { position: relative; width: min(420px, 100%); padding: 22px; border-radius: 14px; background: var(--bg-elevated); border: 1px solid var(--border-default); box-shadow: var(--shadow-popover); }
      .acc-card h3 { margin: 0 0 8px; font-size: 16px; }
      .acc-card p { margin: 0 0 12px; font-size: 13px; line-height: 1.5; color: var(--text-secondary); }
      .acc-card form { display: flex; flex-direction: column; gap: 8px; margin-bottom: 10px; }
      .acc-l { font-size: 12px; color: var(--text-tertiary); }
      .acc-card input { height: 38px; padding: 0 12px; border-radius: 8px; border: 1px solid var(--border-default); background: var(--bg-input); color: var(--text-primary); font: 14px var(--sans); }
      .acc-card input:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      #accCode { font-family: var(--mono); font-size: 20px; letter-spacing: 0.25em; }
      @media (max-width: 760px) { .acc-card input { font-size: 16px; } #accCode { font-size: 20px; } } /* iPhone zooms into inputs under 16px */
      .acc-card .lc-import-btn, .acc-card .ghost-btn { height: 38px; }
      .acc-acts { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
      .acc-push { margin: 4px 0 14px; padding: 12px; border-radius: 10px; background: rgba(var(--th-ink, 255, 255, 255), 0.03); border: 1px solid var(--border-subtle); }
      .acc-push h4 { margin: 0 0 6px; font-size: 13px; }
      .acc-push p { margin: 0 0 10px !important; font-size: 12.5px !important; }
      .acc-push .acc-acts { margin-bottom: 0; }
      .acc-note { font-size: 12px !important; color: var(--text-tertiary) !important; }
      .acc-del { margin: 6px 0 0; padding-top: 12px; border-top: 1px solid var(--border-subtle); }
      .acc-del h4 { margin: 0 0 4px; font-size: 13px; }
      .acc-del p { font-size: 12px !important; color: var(--text-tertiary) !important; margin-bottom: 10px !important; }
      .acc-del .acc-acts { margin-bottom: 0; }
      .acc-card .acc-danger { color: var(--neg-soft); border-color: rgba(var(--th-red-rgb, 248, 113, 113), 0.35); }
      @media (hover: hover) { .acc-card .acc-danger:hover { background: var(--neg-bg); color: var(--neg-soft); } }
      .acc-x { position: absolute; top: 10px; right: 10px; width: 30px; height: 30px; border: none; border-radius: 7px; background: transparent; color: var(--text-tertiary); font-size: 18px; cursor: pointer; }
      @media (hover: hover) { .acc-x:hover { background: var(--bg-hover); color: var(--text-primary); } }`;
    document.head.appendChild(s);
  }

  function init() {
    css();
    renderButton();
    // Already signed in on this device (or coming back from the emailed link): start the client straight away.
    // Otherwise nothing is loaded until you press "Sign in to sync".
    let had = false;
    try { had = Object.keys(localStorage).some((k) => k.startsWith("sb-") && k.endsWith("-auth-token")) || /[?&#](code|access_token)=/.test(location.href); } catch (e) {}
    if (had) client().catch(() => {});
  }
  window.SchoopsAccount = { user: () => user, client };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
