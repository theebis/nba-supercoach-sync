/* SCHOOPS: Season (inside My Squad: "My team | Rivals | Season").
   Your squad, round by round, with what it scored, the cash it made, its Team Value and your bank.

   - Saved automatically: until a round locks (first tip-off), the round's entry follows your current squad
     (players, lineup, C/VC). After lockout it's kept as it was.
   - Past rounds can be filled in: copy a neighbouring round and edit it (like listing your trades), or use a
     screenshot / pasted names (the importer, in "hand me the players" mode, so your own squad isn't touched).
   - Prices, scores and price changes come from the league snapshots the data sync saves each round
     (history/round_N.json), so Team Value matches SuperCoach's to the dollar.
   - Bank: only trades move it (sell price in, buy price out, at that round's prices). From any known point
     (the starting budget with your Round 1 squad, or a bank you remember) the rest is calculated both ways.
     Two known points that disagree are flagged.
   - Stored in this browser only (localStorage "schoops_season_v1"); Download / Restore backup; a #season=
     link adds rounds on another device (nothing is uploaded: the link carries the data). */
(function () {
  const KEY = "schoops_season_v1";
  const DEFAULT_BUDGET = 164961000; // SuperCoach NBA 2026-27 starting budget (owner, 30 Nov; fixed since 1 Dec)
  const S = () => window.SCHOOPS;
  const esc = (t) => S().escapeHtml(t);
  const M = (v) => `$${(v / 1e6).toFixed(2)}M`;
  const signedM = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}$${(Math.abs(v) / 1e6).toFixed(2)}M`;
  const cls = (v) => (v > 0 ? "pos-text" : v < 0 ? "neg-text" : "");

  let data = { budget: DEFAULT_BUDGET, rounds: {} };
  let openRound = null;
  const snaps = {};
  const loading = {};

  // Allow-list (Batch 3A): anything from a link, a backup file or another device is rebuilt field by field, with
  // ids checked and numbers coerced, never spread in as it came
  const idOf = (x) => { const s = String(x ?? ""); return /^[A-Za-z0-9_-]{1,24}$/.test(s) ? s : null; };
  const idList = (a, max = 15) => (Array.isArray(a) ? [...new Set(a.map(idOf).filter(Boolean))].slice(0, max) : []);
  const numOf = (x, lim) => { const n = Number(x); return x !== null && x !== "" && Number.isFinite(n) && Math.abs(n) <= lim ? n : undefined; };
  const txtOf = (x, max) => (typeof x === "string" ? x.slice(0, max) : "");
  function cleanRound(e) {
    if (!e || typeof e !== "object") return null;
    const ids = idList(e.ids).sort();
    if (!ids.length) return null;
    const c = idOf(e.c), v = idOf(e.v);
    const out = { ids, c: c && ids.includes(c) ? c : null, v: v && ids.includes(v) ? v : null, src: e.src === "auto" ? "auto" : "you" };
    if (e.slots && typeof e.slots === "object" && !Array.isArray(e.slots)) {
      const sl = {};
      Object.entries(e.slots).slice(0, 15).forEach(([k, id]) => { const i = idOf(id); if (/^(?:B_)?[A-Z]{1,3}\d?$/.test(k) && i && ids.includes(i)) sl[k] = i; });
      out.slots = sl;
    }
    const pts = numOf(e.pts, 100000); if (pts !== undefined) out.pts = Math.round(pts);
    const bank = numOf(e.bank, 1e9); if (bank !== undefined) out.bank = bank;
    if (typeof e.at === "string" && !Number.isNaN(Date.parse(e.at))) out.at = new Date(e.at).toISOString();
    return out;
  }
  function cleanRounds(rounds) {
    const out = {};
    if (!rounds || typeof rounds !== "object") return out;
    Object.keys(rounds).forEach((k) => { const n = Number(k); if (Number.isInteger(n) && n > 0 && n <= 40) { const e = cleanRound(rounds[k]); if (e) out[n] = e; } });
    return out;
  }
  function load() {
    try {
      const d = JSON.parse(localStorage.getItem(KEY) || "null");
      // The starting budget is fixed (owner, 1 Dec: confirmed, everything adds up); an old edited value is ignored
      if (d && typeof d === "object" && d.rounds) data = { budget: DEFAULT_BUDGET, rounds: cleanRounds(d.rounds) };
    } catch (e) {}
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) {} }

  const failedAt = {};
  // ---------- league snapshots ----------
  function snap(r) {
    if (snaps[r]) return snaps[r];
    if (failedAt[r] && Date.now() - failedAt[r] < 60000) return null;
    if (!loading[r]) {
      loading[r] = fetch(S().historyUrl(r)).then((res) => (res.ok ? res.json() : Promise.reject(res.status))).then((d) => {
        const byId = {};
        (d.players || []).forEach((p) => { byId[String(p.id)] = p; });
        const withAfter = (d.players || []).filter((p) => p.price_after !== undefined && p.price_after !== null).length;
        // The live round's file carries price_after = today's price (nothing has moved yet): not final until prices
        // really change (Batch 3A: Round 7 showed $0.00M cash gen while it was being played)
        const moved = (d.players || []).some((p) => Number(p.actual_price_change));
        const liveR = Number(S().getState().liveRound);
        snaps[r] = { byId, final: withAfter > (d.players || []).length / 2 && (r !== liveR || moved) };
        delete loading[r];
        delete failedAt[r];
        S().render();
      }).catch(() => { delete loading[r]; failedAt[r] = Date.now(); });
    }
    return null;
  }

  // ---------- auto-save the current round until it locks ----------
  function currentEntry() {
    const st = S().getState();
    const squad = S().getSquadPlayers();
    if (squad.length < 10) return null;
    const slots = {};
    Object.entries((st.court && st.court.slots) || {}).forEach(([k, id]) => { if (id) slots[k] = String(id); });
    return { ids: squad.map((p) => String(p.id)).sort(), c: st.court && st.court.captainId ? String(st.court.captainId) : null,
      v: st.court && st.court.viceCaptainId ? String(st.court.viceCaptainId) : null, slots };
  }
  function autosave() {
    const st = S().getState();
    if (!st || !st.liveRound || !S().tradeWindow) return;
    const tw = S().tradeWindow();
    const r = tw.open ? tw.round : st.liveRound;
    const old = data.rounds[r];
    if (!tw.open && !(tw.openTeams > 0) && old) return; // locked: keep the squad as it was at lockout (still updates while unlocked teams can trade mid-round)
    if (old && old.src === "you") return; // filled in by hand: never overwrite
    const cur = currentEntry();
    if (!cur) return;
    const next = { ...(old || {}), ...cur, src: "auto" };
    if (JSON.stringify({ ...next, at: 0 }) === JSON.stringify({ ...(old || {}), at: 0 })) return;
    next.at = new Date().toISOString();
    data.rounds[r] = next;
    save();
  }

  // ---------- the maths ----------
  function roundStats(r) {
    const e = data.rounds[r];
    if (!e || !e.ids || !e.ids.length) return { r, e: null };
    const s = snap(r);
    if (!s) return { r, e, loading: true };
    const ps = e.ids.map((id) => s.byId[id]).filter(Boolean);
    const missing = e.ids.length - ps.length;
    const start = ps.reduce((t, p) => t + (p.price || 0), 0);
    const end = s.final ? ps.reduce((t, p) => t + (p.price_after ?? p.price ?? 0), 0) : null;
    let pts = null, ptsSrc = null;
    if (typeof e.pts === "number") { pts = e.pts; ptsSrc = "official"; }
    else if (e.slots && Object.keys(e.slots).length) {
      const est = lineupScore(e, s);
      if (est !== null) { pts = est; ptsSrc = s.final ? "lineup" : "so far"; }
    }
    return { r, e, s, ps, missing, start, end, cash: end === null ? null : end - start, final: s.final, pts, ptsSrc };
  }
  // SuperCoach scoring from the saved lineup: emergencies + VC fallback apply once the round is final
  function lineupScore(e, s) {
    const SOL = window.SCHOOPS_SOLVER;
    if (!SOL || !s || !Object.keys(s.byId || {}).length) return null;
    let slots = { ...(e.slots || {}) };
    if (s.final && SOL.applyEmergencies) {
      slots = SOL.applyEmergencies(slots, s.byId, (p) => Number(p.games_played) <= 0, e.c).slots;
    }
    const starters = SOL.STARTER_SLOTS.map((k) => slots[k.key]).filter(Boolean).map((id) => s.byId[id]).filter(Boolean);
    if (starters.length < 9) return null;
    const pts = (p) => Number(p.actual_points) || 0;
    const cap = e.c && s.byId[e.c], vc = e.v && s.byId[e.v];
    const capPlayed = !!(cap && starters.includes(cap) && Number(cap.games_played) > 0);
    const doubled = capPlayed ? cap : (s.final && vc && starters.includes(vc) && Number(vc.games_played) > 0 ? vc : null);
    const sorted = [...starters].sort((a, b) => pts(b) - pts(a));
    const counted = sorted.slice(0, 9);
    if (doubled && !counted.includes(doubled)) { counted.pop(); counted.push(doubled); }
    let total = counted.reduce((t, p) => t + pts(p), 0);
    if (doubled) total += pts(doubled);
    return Math.round(total);
  }
  // Money the round's trades moved into (+) or out of (−) the bank, at that round's prices
  function trades(r) {
    const a = data.rounds[r - 1], b = data.rounds[r];
    if (!a || !b || !a.ids || !b.ids) return null;
    const s = snap(r);
    if (!s || !Object.keys(s.byId || {}).length) return null;
    const A = new Set(a.ids), B = new Set(b.ids);
    const outIds = a.ids.filter((id) => !B.has(id)), inIds = b.ids.filter((id) => !A.has(id));
    const out = outIds.map((id) => s.byId[id]).filter(Boolean);
    const inn = inIds.map((id) => s.byId[id]).filter(Boolean);
    if (out.length !== outIds.length || inn.length !== inIds.length) return null;
    return { out, inn, cash: out.reduce((t, p) => t + p.price, 0) - inn.reduce((t, p) => t + p.price, 0) };
  }
  // Bank after each round's trades: known points (yours, or the budget with a Round 1 squad), then calculated
  function banks(maxR) {
    const bank = {}, src = {}, conflict = {};
    for (let r = 1; r <= maxR; r++) {
      const e = data.rounds[r];
      if (e && typeof e.bank === "number") { bank[r] = e.bank; src[r] = "you"; }
    }
    const r1 = data.rounds[1];
    const s1 = r1 && r1.ids ? snap(1) : null;
    const r1Ok = !!(s1 && r1.ids.length && r1.ids.every((id) => s1.byId[id] && typeof s1.byId[id].price === "number"));
    if (bank[1] === undefined && r1Ok && data.budget) {
      bank[1] = data.budget - r1.ids.reduce((t, id) => t + s1.byId[id].price, 0); src[1] = "budget";
    }
    for (let pass = 0; pass < 3; pass++) {
      for (let r = 2; r <= maxR; r++) {
        const t = trades(r);
        if (!t || bank[r - 1] === undefined) continue;
        const v = bank[r - 1] + t.cash;
        if (bank[r] === undefined) { bank[r] = v; src[r] = "calc"; }
        else if (Math.abs(bank[r] - v) > 15000 && src[r] === "you") conflict[r] = v;
      }
      for (let r = maxR; r >= 2; r--) {
        const t = trades(r);
        if (!t || bank[r] === undefined || bank[r - 1] !== undefined) continue;
        bank[r - 1] = bank[r] - t.cash; src[r - 1] = "calc";
      }
    }
    if (src[1] === "you" && r1Ok && data.budget) {
      const viaBudget = data.budget - r1.ids.reduce((t, id) => t + s1.byId[id].price, 0);
      if (Math.abs(viaBudget - bank[1]) > 15000) conflict[1] = viaBudget;
    }
    return { bank, src, conflict };
  }

  // ---------- view ----------
  // ---------- a tracked coach's season (owner, 2 Dec: "Season should also have a Tracked button") ----------
  let who = "me";
  function whoSwitch() {
    const RV = window.SchoopsRivals;
    const list = RV && RV.list ? RV.list() : [];
    if (!list.length) return "";
    if (who !== "me" && !list.some((r) => r.id === who)) who = "me";
    return `<div class="se-who" role="tablist" aria-label="Whose season">
      <button type="button" role="tab" aria-selected="${who === "me"}" class="${who === "me" ? "on" : ""}" data-ss-who="me">You</button>
      ${list.map((r) => `<button type="button" role="tab" aria-selected="${who === r.id}" class="${who === r.id ? "on" : ""}" data-ss-who="${esc(r.id)}">${esc(r.name)}</button>`).join("")}
    </div>`;
  }
  // Their points from the saved lineup: starters = the 15 minus their bench; emergencies + best 9 of 10 + captain doubled
  function rivalPoints(h, s) {
    if (!h.bench || !h.bench.length || !s || !Object.keys(s.byId || {}).length) return null;
    const SOL = window.SCHOOPS_SOLVER;
    const bench = new Set(h.bench.map(String));
    const allPs = h.ids.map(String).map((id) => s.byId[id]).filter(Boolean);
    let starters;
    if (s.final && SOL && SOL.lineupFrom && SOL.applyEmergencies) {
      const lu = SOL.lineupFrom(allPs, [...bench]);
      if (lu) {
        const em = SOL.applyEmergencies(lu, s.byId, (p) => Number(p.games_played) <= 0, h.c ? String(h.c) : null).slots;
        starters = SOL.STARTER_SLOTS.map((k) => em[k.key]).filter(Boolean).map((id) => s.byId[id]).filter(Boolean);
      }
    }
    if (!starters) starters = h.ids.map(String).filter((id) => !bench.has(id)).map((id) => s.byId[id]).filter(Boolean);
    if (starters.length < 9) return null;
    const pts = (p) => Number(p.actual_points) || 0;
    const cap = h.c && s.byId[String(h.c)], vc = h.v && s.byId[String(h.v)];
    const capPlayed = !!(cap && starters.includes(cap) && Number(cap.games_played) > 0);
    const doubled = capPlayed ? cap : (s.final && vc && starters.includes(vc) && Number(vc.games_played) > 0 ? vc : null);
    const counted = [...starters].sort((a, b) => pts(b) - pts(a)).slice(0, 9);
    if (doubled && !counted.includes(doubled)) { counted.pop(); counted.push(doubled); }
    let total = counted.reduce((t, p) => t + pts(p), 0);
    if (doubled) total += pts(doubled);
    return Math.round(total);
  }
  function rivalHtml(id) {
    const RV = window.SchoopsRivals;
    const se = RV && RV.seasonOf ? RV.seasonOf(id) : null;
    if (!se) return "";
    const nm = (pid) => { const p = S().getState().computedById[pid]; return p ? p.name : "?"; };
    const byRound = {};
    se.rows.forEach((h) => { byRound[h.round] = h; });
    const maxR = Math.max(se.now || 1, ...se.rows.map((h) => h.round));
    const allRounds = [];
    for (let k = 1; k <= maxR; k++) allRounds.push(k);
    const rows = allRounds.map((k) => {
      const h = byRound[k];
      const isLive = k === se.now;
      if (!h) {
        return `<div class="se-tr se-rrow se-rmiss" role="row">
          <span>R${k}${isLive ? ` <em class="se-now">now</em>` : ""}</span>
          <span class="se-dim">–</span><span class="se-dim">–</span><span class="se-dim">–</span><span class="se-dim">Not imported</span>
          <span class="se-ract"><button type="button" class="se-rbtn" data-ss-rreplace="${esc(id)}" data-round="${k}">Import</button></span>
        </div>`;
      }
      const s = snap(h.round);
      if (!s) return `<div class="se-tr se-rrow" role="row"><span>R${h.round}</span><span class="se-dim">loading…</span><span></span><span></span><span></span><span></span></div>`;
      const ps = h.ids.map((pid) => s.byId[String(pid)]).filter(Boolean);
      const tv = ps.reduce((t, p) => t + (p.price || 0), 0);
      const pts = rivalPoints(h, s);
      const b = h.bank;
      const bank = b && b.amount !== undefined ? M(b.amount) : b && b.gap ? `<small class="se-dim">needs R${b.gap}</small>` : `<small class="se-dim">–</small>`;
      const t = Array.isArray(h.trades) ? h.trades : null;
      const tlist = t && t.length ? `<span class="se-rtrades">${t.map((x) => `${esc(x.out ? nm(x.out) : "–")} → ${esc(x.in ? nm(x.in) : "–")}`).join("<br>")}</span>` : "";
      return `<div class="se-tr se-rrow" role="row">
        <span>R${h.round}${isLive ? ` <em class="se-now">now</em>` : ""}</span>
        <span class="mono">${pts !== null ? `${pts.toLocaleString()}${isLive ? "<small> so far</small>" : ""}` : `<small class="se-dim" title="Needs their bench (import a screenshot that shows it)">–</small>`}</span>
        <span class="mono">${M(tv)}</span>
        <span class="mono">${bank}</span>
        <span class="mono">${t ? t.length : `<small class="se-dim" title="Needs their squad from the round before">–</small>`}${tlist}</span>
        <span class="se-ract"><button type="button" class="se-rbtn" data-ss-rreplace="${esc(id)}" data-round="${h.round}" title="Import or replace ${esc(se.name)}'s Round ${h.round} screenshot">Re-import</button></span>
      </div>`;
    }).join("");
    return `<section class="se-card se-main">
      <div class="se-h"><h3>${esc(se.name)}'s season</h3><span class="se-dim">From the screenshots you've imported of their team, one per round. Trades are worked out from the difference between rounds; prices are SuperCoach's.</span></div>
      <div class="se-table se-rtable" role="table" aria-label="${esc(se.name)}'s season, round by round">
        <div class="se-tr se-th" role="row"><span>Round</span><span>Points</span><span>Team Value</span><span>Bank</span><span>Trades</span><span></span></div>
        ${rows}
      </div>
    </section>`;
  }

  function render(root, headerActions) {
    const st = S().getState();
    const RV = window.SchoopsRivals;
    if (who !== "me" && RV && RV.list && RV.list().some((r) => r.id === who)) {
      if (headerActions) headerActions.innerHTML = "";
      root.innerHTML = `${RV.switchHtml()}<div class="se-wrap se-one">${whoSwitch()}${rivalHtml(who)}</div>`;
      return;
    }
    autosave();
    const maxR = Math.max(st.liveRound || 1, ...Object.keys(data.rounds).map(Number));
    const rows = [];
    for (let r = 1; r <= maxR; r++) rows.push(roundStats(r));
    const B = banks(maxR);
    if (headerActions) {
      headerActions.innerHTML = `<button type="button" class="ghost-btn" data-se-backup>Download backup</button>
        <label class="ghost-btn se-restore">Restore backup<input type="file" accept="application/json,.json" data-se-restore hidden /></label>`;
    }
    const have = rows.filter((x) => x.e);
    const latestBank = [...rows].reverse().find((x) => B.bank[x.r] !== undefined);
    const latestTv = [...rows].reverse().find((x) => x.e && x.start);
    const conflicts = Object.keys(B.conflict).map(Number);

    // Batch 3A (Option A, no graphs): no bank chart; empty rounds in a row fold into one line
    // This round, live: the same cash gen My Squad shows (heading for, once games are on), when the saved squad is
    // the one in My Squad
    const sqCash = window.SchoopsSquadCash ? window.SchoopsSquadCash() : null;
    const myIds = S().getSquadPlayers().map((p) => String(p.id)).sort().join();
    const runs = [];
    rows.forEach((x) => {
      const last = runs[runs.length - 1];
      if (!x.e && last && last.empty && last.to === x.r - 1) last.to = x.r;
      else runs.push(x.e ? { x } : { empty: true, from: x.r, to: x.r });
    });
    const table = `<div class="se-table" role="table" aria-label="Your season, round by round">
      <div class="se-tr se-th" role="row"><span>Round</span><span>Points</span><span>Cash gen</span><span>Team Value</span><span>Bank</span><span>Trades</span></div>
      ${runs.map((run) => {
        if (run.empty) {
          const on = openRound >= run.from && openRound <= run.to;
          return run.from === run.to
            ? `<button type="button" class="se-tr se-empty ${on ? "on" : ""}" data-se-open="${run.from}"><span>R${run.from}</span><span class="se-add">+ Add your Round ${run.from} squad</span></button>`
            : `<button type="button" class="se-tr se-empty ${on ? "on" : ""}" data-se-open="${run.from}"><span>R${run.from}–R${run.to}</span><span class="se-add">+ Add Rounds ${run.from}–${run.to}</span></button>`;
        }
        const x = run.x;
        const isLive = x.r === st.liveRound;
        if (isLive && x.cash === null && !x.loading && sqCash && x.e.ids.join() === myIds) { x.cash = sqCash.total; x.cashLive = sqCash.live ? "heading" : "proj"; }
        if (x.loading) return `<div class="se-tr" role="row"><span>R${x.r}</span><span class="se-dim">loading…</span></div>`;
        const t = trades(x.r);
        const b = B.bank[x.r];
        return `<button type="button" class="se-tr ${openRound === x.r ? "on" : ""}" data-se-open="${x.r}">
          <span>R${x.r}${isLive ? ` <em class="se-now">${x.final ? "" : "now"}</em>` : ""}</span>
          <span class="mono">${x.pts !== null ? `${x.pts.toLocaleString()}${x.ptsSrc !== "official" ? `<small>${x.ptsSrc === "so far" ? " so far" : " est"}</small>` : ""}` : `<small class="se-dim">add</small>`}</span>
          <span class="mono ${x.cash !== null ? cls(x.cash) : ""}">${x.cash !== null ? `${signedM(x.cash)}${x.cashLive ? `<small> ${x.cashLive === "heading" ? "heading" : "proj"}</small>` : ""}` : `<small class="se-dim">${isLive ? "in play" : "–"}</small>`}</span>
          <span class="mono">${M(x.end !== null ? x.end : x.start)}${x.end === null ? `<small> start</small>` : ""}</span>
          <span class="mono ${B.conflict[x.r] !== undefined ? "neg-text" : ""}">${b !== undefined ? `${M(b)}${B.src[x.r] === "calc" ? "<small> calc</small>" : ""}` : `<small class="se-dim">–</small>`}</span>
          <span class="mono">${t ? `${t.out.length}${t.out.length ? ` <small class="${cls(t.cash)}">${signedM(t.cash)}</small>` : ""}` : `<small class="se-dim">–</small>`}</span>
        </button>`;
      }).join("")}
    </div>`;

    const summary = `<div class="se-sum">
      <div><span class="se-l">Bank now</span><b class="mono">${latestBank ? M(B.bank[latestBank.r]) : "–"}</b><small>${latestBank ? `after Round ${latestBank.r} trades` : "add a bank you remember"}</small></div>
      <div><span class="se-l">Team Value</span><b class="mono">${latestTv ? M(latestTv.end !== null ? latestTv.end : latestTv.start) : "–"}</b><small>${latestTv ? `Round ${latestTv.r}${latestTv.end === null ? ", start" : ""}` : ""}</small></div>
      <div><span class="se-l">Rounds saved</span><b class="mono">${have.length}</b><small>of ${maxR}</small></div>
      <div class="se-budget"><span class="se-l">Starting budget</span><span class="se-fixed">$${(data.budget / 1e6).toFixed(3)}M</span><small>SuperCoach's starting budget, used with your Round 1 squad</small></div>
    </div>`;

    const warn = conflicts.length ? `<div class="se-warn">Round ${conflicts.join(", ")}: the bank you entered doesn't match what your trades add up to (${conflicts.map((r) => `calculated ${M(B.conflict[r])}`).join(", ")}). One of the squads, a bank figure or the starting budget is probably off.</div>` : "";

    // Private season trade scorecard (6 Dec 2026): net points & cash vs holding across finished rounds with trades
    let trCount = 0, trRounds = 0, trPts = 0, trCash = 0, bestTr = null;
    rows.forEach((x) => {
      if (!x.final || !x.e) return;
      const t = trades(x.r);
      if (!t || !t.out.length) return;
      const dp = t.inn.reduce((s, p) => s + (Number(p.actual_points) || 0), 0) - t.out.reduce((s, p) => s + (Number(p.actual_points) || 0), 0);
      const dc = t.inn.reduce((s, p) => s + ((p.price_after ?? p.price) - p.price), 0) - t.out.reduce((s, p) => s + ((p.price_after ?? p.price) - p.price), 0);
      trCount += t.out.length; trRounds += 1; trPts += dp; trCash += dc;
      if (!bestTr || dp > bestTr.dp) bestTr = { r: x.r, dp };
    });
    const tradeCard = trCount ? `<div class="se-trcard">
      <div class="se-trcard-h"><b>Your trades this season</b><span>${trCount} trade${trCount === 1 ? "" : "s"} across ${trRounds} finished round${trRounds === 1 ? "" : "s"} (vs holding)</span></div>
      <div class="se-trcard-m">
        <span>Points <b class="mono ${cls(trPts)}">${trPts > 0 ? "+" : trPts < 0 ? "−" : ""}${Math.abs(Math.round(trPts))}</b></span>
        <span>Cash <b class="mono ${cls(trCash)}">${signedM(trCash)}</b></span>
        ${bestTr ? `<span>Best round <b class="mono">R${bestTr.r} (${bestTr.dp >= 0 ? "+" : "−"}${Math.abs(Math.round(bestTr.dp))})</b></span>` : ""}
      </div>
    </div>` : "";

    root.innerHTML = `${RV ? RV.switchHtml() : ""}<div class="se-wrap">${whoSwitch()}
      <section class="se-card se-main">
        <div class="se-h"><h3>Your season</h3><span class="se-dim">Tap a round to see that week's squad. Prices and scores are SuperCoach's.</span></div>
        ${summary}${tradeCard}${warn}
        ${table}
      </section>
      ${openRound ? detail(openRound, rows.find((x) => x.r === openRound), B) : ""}
    </div>`;
  }

  function detail(r, x, B) {
    const st = S().getState();
    const prev = data.rounds[r - 1], next = data.rounds[r + 1];
    if (!x || !x.e) {
      return `<section class="se-card se-detail"><div class="se-h"><h3>Round ${r}</h3><button type="button" class="se-x" data-se-close aria-label="Close">×</button></div>
        <p class="se-dim">Add the squad you had in Round ${r}. Bank and Team Value are then worked out from SuperCoach's prices.</p>
        <div class="se-actions">
          ${prev ? `<button type="button" class="lc-import-btn" data-se-copy="${r}" data-se-from="${r - 1}">Copy Round ${r - 1}, then make your trades</button>` : ""}
          ${next ? `<button type="button" class="${prev ? "ghost-btn" : "lc-import-btn"}" data-se-copy="${r}" data-se-from="${r + 1}">Copy Round ${r + 1}, then undo its trades</button>` : ""}
          <button type="button" class="ghost-btn" data-se-import="${r}">Screenshot or paste names</button>
        </div></section>`;
    }
    if (x.loading) return `<section class="se-card se-detail"><p class="se-dim">Loading Round ${r}…</p></section>`;
    const t = trades(r);
    const byPrice = [...x.ps].sort((a, b) => b.price - a.price);
    const players = byPrice.map((p) => {
      const id = String(p.id);
      const chg = x.final ? (p.price_after ?? p.price) - p.price : null;
      const role = x.e.c === id ? `<b class="se-role c">C</b>` : x.e.v === id ? `<b class="se-role v">VC</b>` : "";
      const isNew = t && t.inn.some((q) => String(q.id) === id);
      return `<div class="se-p"><span class="se-pn">${esc(p.name)}${role}${isNew ? `<em class="se-new">in</em>` : ""}<small>${esc(p.team)} ${esc(p.pos || "")}</small></span>
        <span class="mono">${M(p.price)}${chg !== null ? ` <small class="${cls(chg)}">${chg ? signedM(chg).replace("M", "M") : "±0"}</small>` : ""}</span>
        <span class="mono">${p.actual_points ?? "–"}<small> ${p.games_played ?? 0}G</small></span></div>`;
    }).join("");
    const tradesHtml = t && t.out.length ? `<div class="se-sub">Trades into Round ${r}</div>
      <div class="se-trade">
        <div><span class="se-l">Out</span>${t.out.map((o) => `<span class="neg-text">${esc(o.name)} <small>${M(o.price)}</small></span>`).join("")}</div>
        <div><span class="se-l">In</span>${t.inn.map((n) => `<span class="pos-text">${esc(n.name)} <small>${M(n.price)}</small></span>`).join("")}</div>
      </div>
      <div class="se-dim se-tnote">${t.cash >= 0 ? `${M(t.cash)} moved into your bank` : `${M(-t.cash)} came out of your bank`}.</div>` : (t ? `<div class="se-dim se-tnote">No trades into Round ${r}.</div>` : "");
    const bank = B.bank[r];
    const isNow = r === st.liveRound;
    return `<section class="se-card se-detail">
      <div class="se-h"><h3>Round ${r}</h3><span class="se-dim">${x.e.src === "auto" ? "saved automatically" : "filled in by you"}</span><button type="button" class="se-x" data-se-close aria-label="Close">×</button></div>
      <div class="se-sum sm">
        <div><span class="se-l">Team Value</span><b class="mono">${M(x.end !== null ? x.end : x.start)}</b><small>${x.end !== null ? `start ${M(x.start)}` : "start of round"}</small></div>
        <div><span class="se-l">Cash gen</span><b class="mono ${x.cash !== null ? cls(x.cash) : ""}">${x.cash !== null ? signedM(x.cash) : "–"}</b><small>price changes</small></div>
        <div><span class="se-l">Points</span><span class="se-in"><input inputmode="numeric" value="${typeof x.e.pts === "number" ? x.e.pts : ""}" placeholder="${x.pts !== null ? x.pts : "SuperCoach's"}" data-se-pts="${r}" aria-label="Your official Round ${r} points" /></span><small>${typeof x.e.pts === "number" ? "official" : x.pts !== null ? "estimate type the official" : "type SuperCoach's"}</small></div>
        <div><span class="se-l">Bank after trades</span><span class="se-in">$<input inputmode="decimal" value="${typeof x.e.bank === "number" ? (x.e.bank / 1e6).toFixed(2) : ""}" placeholder="${bank !== undefined ? (bank / 1e6).toFixed(2) : "?"}" data-se-bank="${r}" aria-label="Your bank after Round ${r} trades, in millions" />M</span><small>${typeof x.e.bank === "number" ? "you entered it" : bank !== undefined ? "calculated type to correct" : "type it if you know it"}</small></div>
      </div>
      ${isNow && bank !== undefined ? `<button type="button" class="ghost-btn se-use" data-se-usebank="${bank}">Use ${M(bank)} as your bank in the Trade Advisor</button>` : ""}
      ${x.missing ? `<div class="se-warn">${x.missing} player${x.missing > 1 ? "s" : ""} from this round aren't in SuperCoach's Round ${r} list.</div>` : ""}
      ${tradesHtml}
      <div class="se-sub">Squad <small class="se-dim">price ${x.final ? "change" : "this round"} points</small></div>
      <div class="se-plist">${players}</div>
      <div class="se-actions">
        ${x.final ? `<button type="button" class="primary-btn" data-se-recap="${r}">Round ${r} recap Share</button>` : ""}
        <button type="button" class="ghost-btn" data-se-edit="${r}">Edit players</button>
        <button type="button" class="ghost-btn" data-se-import="${r}">New screenshot</button>
        <button type="button" class="ghost-btn se-del" data-se-delete="${r}">Delete round</button>
      </div>
    </section>`;
  }

  // ---------- fill-in through the importer ----------
  function openImporter(r, presetIds) {
    const I = window.SchoopsImporter;
    if (!I) return;
    I.open({
      target: "rival", title: `Your Round ${r} squad`, saveLabel: `Save Round ${r}`, presetIds: presetIds && presetIds.length ? presetIds : null, round: r,
      onSave(ids, roles) {
        const old = data.rounds[r] || {};
        data.rounds[r] = { ...old, ids: ids.map(String).sort(), c: roles && roles.c ? String(roles.c) : old.c || null,
          v: roles && roles.v ? String(roles.v) : old.v || null, src: "you", at: new Date().toISOString() };
        if (old.slots && Object.keys(old.slots).length && old.ids && old.ids.join() !== data.rounds[r].ids.join()) delete data.rounds[r].slots;
        save(); openRound = r; showSeason();
      }
    });
  }
  function showSeason() {
    try { localStorage.setItem("schoops_court_view", "season"); } catch (e) {}
    const RV = window.SchoopsRivals;
    if (RV && RV.setView) RV.setView("season"); else S().render();
  }

  // ---------- backup / link ----------
  function download() {
    const blob = new Blob([JSON.stringify({ schoopsSeason: 1, ...data }, null, 1)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `schoops-season-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  function merge(incoming, how) {
    const clean = cleanRounds(incoming && incoming.rounds);
    const rs = Object.keys(clean).map(Number).sort((a, b) => a - b);
    if (!rs.length) { window.alert("That doesn't contain any rounds."); return; }
    const clash = rs.filter((n) => data.rounds[n]);
    if (!window.confirm(`${how}: add Round${rs.length > 1 ? "s" : ""} ${rs.join(", ")} to your season?${clash.length ? ` Round${clash.length > 1 ? "s" : ""} ${clash.join(", ")} already saved here will be replaced.` : ""}`)) return;
    rs.forEach((n) => { data.rounds[n] = clean[n]; });
    const bud = numOf(incoming.budget, 1e9);
    if (bud > 0) data.budget = bud;
    save(); openRound = rs[rs.length - 1]; showSeason();
  }
  function fromHash() {
    const m = /(?:^#|&)season=([^&]+)/.exec(location.hash || "");
    if (!m) return;
    try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
    try {
      const b64 = decodeURIComponent(m[1]).replace(/-/g, "+").replace(/_/g, "/");
      const json = new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
      const inc = JSON.parse(json);
      S().setActiveNav("versus");
      setTimeout(() => merge(inc, "From your link"), 300);
    } catch (e) { window.alert("That season link looks damaged."); }
  }
  function buildLink(rounds) {
    const json = JSON.stringify({ rounds });
    const b64 = btoa(String.fromCharCode(...new TextEncoder().encode(json))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return `${location.origin}${location.pathname}#season=${b64}`;
  }

  // ---------- events ----------
  function onClick(e) {
    const t = e.target;
    if (!t.closest || !t.closest(".se-wrap, [data-se-backup], .se-restore")) return;
    const w = t.closest("[data-ss-who]");
    if (w) { who = w.dataset.ssWho; openRound = null; S().render(); return; }
    const rr = t.closest("[data-ss-rreplace]");
    if (rr) {
      const k = Number(rr.dataset.round);
      if (k && window.SchoopsRivals && window.SchoopsRivals.addRound) window.SchoopsRivals.addRound(rr.dataset.ssRreplace, k);
      return;
    }
    const o = t.closest("[data-se-open]");
    if (o) {
      const r = Number(o.dataset.seOpen);
      openRound = openRound === r ? null : r;
      S().render();
      // Phones: the round's squad opens below the table, so bring it into view
      if (openRound && window.matchMedia("(max-width: 1100px)").matches) {
        requestAnimationFrame(() => { const d = document.querySelector(".se-detail"); if (d) d.scrollIntoView({ behavior: "smooth", block: "start" }); });
      }
      return;
    }
    if (t.closest("[data-se-close]")) { openRound = null; S().render(); return; }
    const cp = t.closest("[data-se-copy]");
    if (cp) { const from = data.rounds[Number(cp.dataset.seFrom)]; openImporter(Number(cp.dataset.seCopy), from && from.ids); return; }
    const im = t.closest("[data-se-import]");
    if (im) { openImporter(Number(im.dataset.seImport), null); return; }
    const ed = t.closest("[data-se-edit]");
    if (ed) { const r = Number(ed.dataset.seEdit); openImporter(r, data.rounds[r] && data.rounds[r].ids); return; }
    const dl = t.closest("[data-se-delete]");
    if (dl) {
      const r = Number(dl.dataset.seDelete);
      if (window.confirm(`Delete your saved Round ${r} squad? This can't be undone (unless you have a backup).`)) { delete data.rounds[r]; save(); S().render(); }
      return;
    }
    const ub = t.closest("[data-se-usebank]");
    if (ub) {
      const st = S().getState();
      st.tradeLab.bankM = Math.round(Number(ub.dataset.seUsebank) / 1000) / 1000; // $1K precision (starting budget $164.961M)
      S().savePrefs(); S().render();
      return;
    }
    if (t.closest("[data-se-backup]")) { download(); return; }
  }
  function onChange(e) {
    const t = e.target;
    if (t.matches("[data-ss-raddround]")) {
      const k = Number(t.value); t.value = "";
      if (k && window.SchoopsRivals && window.SchoopsRivals.addRound) window.SchoopsRivals.addRound(t.dataset.ssRaddround, k);
      return;
    }
    if (t.matches("[data-se-restore]")) {
      const f = t.files && t.files[0];
      if (!f) return;
      f.text().then((txt) => { try { merge(JSON.parse(txt), "From your backup"); } catch (err) { window.alert("That file isn't a SC Lab season backup."); } });
      t.value = "";
      return;
    }
    const num = (v) => {
      const s = String(v).replace(/[^0-9.\-]/g, "");
      if (s === "") return null;
      const n = Number(s);
      return Number.isFinite(n) ? n : null;
    };
    if (t.matches("[data-se-bank]")) {
      const r = Number(t.dataset.seBank), v = num(t.value);
      if (data.rounds[r]) { if (v === null) delete data.rounds[r].bank; else data.rounds[r].bank = Math.round(v * 1e6); save(); S().render(); }
      return;
    }
    if (t.matches("[data-se-pts]")) {
      const r = Number(t.dataset.sePts), v = num(t.value);
      if (data.rounds[r]) { if (v === null) delete data.rounds[r].pts; else data.rounds[r].pts = Math.round(v); save(); S().render(); }
    }
  }

  // For the Trade Advisor: "R4 $5.11M · R5 $3.53M · R6 $5.31M"
  function bankHistoryHtml() {
    const st = S().getState();
    const maxR = Math.max(st.liveRound || 1, ...Object.keys(data.rounds).map(Number));
    const B = banks(maxR);
    const rs = Object.keys(B.bank).map(Number).sort((a, b) => a - b).slice(-5);
    if (rs.length < 2) return "";
    return `<div class="ta-bankhist"><span>Bank history</span>${rs.map((r) => `<span class="mono">R${r} <b>${M(B.bank[r])}</b></span>`).join("")}</div>`;
  }

  function css() {
    const s = document.createElement("style");
    s.textContent = `
      .se-wrap { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 440px); gap: 16px; padding: 14px 18px 24px; align-items: start; max-width: 1100px; }
      .se-wrap.se-one, .se-wrap:not(:has(.se-detail)) { grid-template-columns: minmax(0, 1fr); }
      .se-card { background: var(--th-well, #0D0D10); border: 1px solid var(--border-subtle); border-radius: 12px; padding: 14px 16px; min-width: 0; }
      .se-main:only-child { grid-column: 1 / -1; max-width: 980px; }
      .se-h { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
      .se-h h3 { margin: 0; font-size: 16px; }
      .se-dim { color: var(--text-tertiary); font-size: 12px; }
      .se-x { margin-left: auto; width: 28px; height: 28px; border-radius: 7px; border: 1px solid var(--border-subtle); background: transparent; color: var(--text-secondary); font-size: 16px; cursor: pointer; }
      .se-sum { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-bottom: 14px; }
      .se-sum > div { display: flex; flex-direction: column; gap: 2px; min-width: 0; padding: 10px 12px; border-radius: 9px; background: rgba(var(--th-ink, 255, 255, 255), 0.025); border: 1px solid var(--border-subtle); }
      .se-sum b { font-size: 18px; font-weight: 600; font-variant-numeric: tabular-nums; }
      .se-sum small, .se-l { font-size: 11px; color: var(--text-tertiary); }
      .se-sum.sm { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .se-sum.sm b { font-size: 15px; }
      .se-in { display: inline-flex; align-items: center; gap: 2px; font-family: var(--mono); font-size: 14px; color: var(--text-secondary); }
      .se-in input { width: 84px; height: 28px; padding: 0 6px; border-radius: 6px; border: 1px solid var(--border-subtle); background: rgba(0, 0, 0, calc(0.3 * var(--th-shadow, 1))); color: var(--text-primary); font: inherit; font-size: 14px; }
      .se-in input:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      .se-sub { margin: 14px 0 8px; font-size: 11.5px; font-weight: 600; letter-spacing: 0.02em; color: var(--text-secondary); text-transform: uppercase; }
      .se-bank { display: flex; align-items: flex-end; gap: 6px; height: 104px; padding: 0 2px 2px; overflow-x: auto; }
      .se-bar { flex: 1 0 52px; max-width: 84px; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; gap: 4px; cursor: pointer; }
      .se-bar i { width: 100%; max-width: 40px; border-radius: 5px 5px 2px 2px; background: var(--accent); opacity: 0.85; transition: opacity 120ms ease; }
      .se-bar.calc i { opacity: 0.5; }
      .se-bar.neg i { background: var(--neg, var(--neg-soft)); }
      .se-bar:hover i { opacity: 1; }
      .se-bar-v { font-family: var(--mono); font-size: 11px; color: var(--text-secondary); white-space: nowrap; }
      .se-bar-r { font-size: 11px; color: var(--text-tertiary); }
      .se-table { display: flex; flex-direction: column; margin-top: 10px; border-top: 1px solid var(--border-subtle); }
      .se-tr { display: grid; grid-template-columns: 70px repeat(5, minmax(0, 1fr)); align-items: center; gap: 8px; min-height: 40px; padding: 0 8px; border: 0; border-bottom: 1px solid var(--border-subtle);
        background: transparent; color: var(--text-primary); font: inherit; font-size: 13px; text-align: left; cursor: pointer; transition: background-color 120ms ease; }
      .se-tr:hover { background: rgba(var(--th-ink, 255, 255, 255), 0.03); }
      .se-tr.on { background: rgba(var(--th-ink, 255, 255, 255), 0.05); }
      .se-tr:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
      .se-tr small { font-size: 11px; color: var(--text-tertiary); }
      .se-th { cursor: default; min-height: 32px; font-size: 11px; color: var(--text-tertiary); }
      .se-th:hover { background: transparent; }
      .se-empty { grid-template-columns: 70px 1fr; }
      .se-wrap.se-one { grid-template-columns: minmax(0, 1fr); max-width: 1100px; }
      .se-who { grid-column: 1 / -1; display: flex; gap: 4px; flex-wrap: wrap; margin-bottom: -4px; }
      .se-who button { height: 30px; padding: 0 12px; border-radius: 8px; border: 1px solid var(--border-subtle); background: transparent; color: var(--text-secondary); font: inherit; font-size: 12.5px; font-weight: 550; cursor: pointer; }
      .se-who button.on { background: var(--bg-active); color: var(--text-primary); border-color: var(--border-default); }
      .se-who button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      .se-rtable .se-tr { grid-template-columns: 70px repeat(3, minmax(0, 1fr)) minmax(0, 2fr) auto; cursor: default; padding-top: 6px; padding-bottom: 6px; }
      .se-rtable .se-tr:hover { background: transparent; }
      .se-ract { text-align: right; }
      .se-rbtn { border: 0; background: none; padding: 2px 0; color: var(--text-tertiary); font: 500 12px/1.3 var(--sans); text-decoration: underline; text-decoration-color: var(--border-default); text-underline-offset: 3px; cursor: pointer; white-space: nowrap; }
      @media (hover: hover) { .se-rbtn:hover { color: var(--text-primary); } }
      .se-rtrades { display: block; margin-top: 2px; font-family: var(--sans); font-size: 11.5px; color: var(--text-tertiary); line-height: 1.45; }
      .se-radd { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 12px; font-size: 12.5px; color: var(--text-secondary); }
      .se-radd select { height: 30px; margin-left: 6px; border-radius: 7px; border: 1px solid var(--border-subtle); background: var(--bg-input); color: var(--text-primary); font: inherit; }
      .se-add { color: var(--accent); font-size: 12.5px; font-weight: 600; }
      .se-now { font-style: normal; font-size: 10.5px; color: var(--accent); margin-left: 4px; }
      .se-warn { margin: 0 0 12px; padding: 8px 10px; border-radius: 8px; background: rgba(var(--th-red-rgb, 248, 113, 113), 0.08); border: 1px solid rgba(var(--th-red-rgb, 248, 113, 113), 0.25); color: var(--text-secondary); font-size: 12px; }
      .se-trcard { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; margin: 0 0 12px; padding: 9px 12px; border-radius: 9px; background: rgba(var(--th-ink, 255, 255, 255), 0.025); border: 1px solid var(--border-subtle); font-size: 12.5px; }
      .se-trcard-h { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
      .se-trcard-h b { color: var(--text-primary); font-weight: 600; }
      .se-trcard-h span { font-size: 11.5px; color: var(--text-tertiary); }
      .se-trcard-m { display: flex; gap: 14px; flex-wrap: wrap; color: var(--text-secondary); }
      .se-trcard-m b { font-weight: 600; margin-left: 4px; color: var(--text-primary); }
      .se-fixed { font-family: var(--mono); font-size: 14px; font-weight: 600; color: var(--text-primary); }
      .se-budget .se-in input { width: 74px; }
      .se-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
      .se-del { margin-left: auto; color: var(--text-tertiary); }
      .se-use { margin: -4px 0 4px; }
      .se-restore { cursor: pointer; }
      .se-plist { display: flex; flex-direction: column; }
      .se-p { display: grid; grid-template-columns: minmax(0, 1fr) auto 64px; gap: 10px; align-items: center; padding: 7px 0; border-bottom: 1px solid var(--border-subtle); font-size: 13px; }
      .se-p > span:not(.se-pn) { text-align: right; white-space: nowrap; }
      .se-pn { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; min-width: 0; }
      .se-pn small, .se-p small { font-size: 11px; color: var(--text-tertiary); }
      .se-role { font-size: 10px; padding: 1px 5px; border-radius: 4px; background: #b45309; color: #fff; }
      .se-role.v { background: #4f46e5; }
      .se-new { font-style: normal; font-size: 10px; color: var(--accent); }
      .se-trade { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; font-size: 13px; }
      .se-trade > div { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
      .se-trade small { font-family: var(--mono); font-size: 11px; color: var(--text-tertiary); }
      .se-tnote { margin-top: 4px; }
      .ta-bankhist { display: flex; flex-wrap: wrap; gap: 4px 12px; padding: 0 16px 12px; font-size: 11.5px; color: var(--text-tertiary); }
      .ta-bankhist b { color: var(--text-secondary); font-weight: 600; }
      @media (max-width: 1100px) { .se-wrap { grid-template-columns: minmax(0, 1fr); } }
      @media (max-width: 760px) {
        .se-wrap { padding: 12px 12px 90px; gap: 12px; }
        .se-sum { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        .se-tr { grid-template-columns: 44px repeat(3, minmax(0, 1fr)); font-size: 12.5px; padding: 0 4px; }
        .se-tr > span:nth-child(3), .se-tr > span:nth-child(6) { display: none; }
        .se-rtable .se-tr { grid-template-columns: 44px repeat(2, minmax(0, 1fr)) auto; }
        .se-rtable .se-tr > span:nth-child(3), .se-rtable .se-tr > span:nth-child(5) { display: none; }
        .se-rtable .se-tr > span:nth-child(6) { display: block; }
        .se-empty { grid-template-columns: 44px 1fr; }
      }
    `;
    document.head.appendChild(s);
  }

  function init() {
    if (!window.SCHOOPS) return;
    load();
    css();
    document.addEventListener("click", onClick);
    document.addEventListener("change", onChange);
    window.SCHOOPS.onRender(autosave);
    document.addEventListener("visibilitychange", () => { if (document.hidden) autosave(); });
    fromHash();
    window.addEventListener("hashchange", fromHash);
  }

  // Bank during round r (rebuilt from trades): used by My Squad's "start of this round" restore point
  const bankFor = (r) => { try { const b = banks(r).bank[r]; return b === undefined ? null : b; } catch (e) { return null; } };
  const tradeCount = (r) => { try { const t = trades(r); return t ? t.out.length : null; } catch (e) { return null; } };
  window.SchoopsSeason = { render, autosave, bankHistoryHtml, buildLink, bankFor, tradeCount, data: () => data, lineupScore, rivalPoints };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
