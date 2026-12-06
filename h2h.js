/* SCHOOPS: H2H Matchups (My Squad: "My team | H2H Matchups | Rivals | Season"), owner's spec 1 Dec 2026.
   SuperCoach leagues are head-to-head: each round you play one opponent in each league. Here you keep one matchup per
   league (default names "League 1", "Opponent 1"; both renamable), import this round's opponent from a screenshot
   (their lineup, captain and vice-captain as the screenshot shows them, never re-optimised), and see:
     - both teams, every player: projected before games; once games start, like the Live page (score so far,
       on court / on the bench / done / games left, out);
     - the chance you win (simulation of both teams, updating live; shared players score the same for both);
     - games left for each side, not counting players who are out (hover: who's out and how many games that costs);
     - who to watch (quietly, one line).
   Leagues fold open and shut; the first is open by default. Saved in this browser only (localStorage "schoops_h2h_v1").
   The maths is shared with Rivals (rivals.js: teamStats, winChance, deciders, playerOutlook). */
(function () {
  const KEY = "schoops_h2h_v1";
  let leagues = [];
  let pinnedId = null;

  const S = () => window.SCHOOPS;
  const R = () => window.SchoopsRivals;
  const esc = (t) => S().escapeHtml(t);

  // Allow-list (Batch 3A): anything from a link, a backup file or another device is rebuilt field by field, with
  // ids checked and numbers coerced, never spread in as it came
  const idOf = (x) => { const s = String(x ?? ""); return /^[A-Za-z0-9_-]{1,24}$/.test(s) ? s : null; };
  const idList = (a, max = 15) => (Array.isArray(a) ? [...new Set(a.map(idOf).filter(Boolean))].slice(0, max) : []);
  const numOf = (x, lim) => { const n = Number(x); return x !== null && x !== "" && Number.isFinite(n) && Math.abs(n) <= lim ? n : undefined; };
  const txtOf = (x, max) => (typeof x === "string" ? x.slice(0, max) : "");
  function cleanSide(o) {
    if (!o || typeof o !== "object") return null;
    const ids = idList(o.ids);
    if (!ids.length) return null;
    const c = idOf(o.c), v = idOf(o.v);
    const bench = Array.isArray(o.bench) ? idList(o.bench, 6).filter((id) => ids.includes(id)) : null;
    const out = { ids, c: c && ids.includes(c) ? c : null, v: v && ids.includes(v) ? v : null, bench: bench && bench.length ? bench : null };
    const rd = numOf(o.round, 100); if (rd !== undefined) out.round = Math.round(rd);
    return out;
  }
  function cleanLeague(l) {
    const id = l && idOf(l.id);
    if (!id) return null;
    const out = { id, name: txtOf(l.name, 24) || "League", open: !!l.open, opp: cleanSide(l.opp), oppName: txtOf(l.oppName, 24) || "Opponent" };
    if (l.kind === "watch") { out.kind = "watch"; out.a = cleanSide(l.a); out.aName = txtOf(l.aName, 24) || "Team A"; }
    if (l.cvEdit) out.cvEdit = true;
    return out;
  }
  function load() {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || "{}") || {};
      leagues = (raw.leagues || []).map(cleanLeague).filter(Boolean);
      pinnedId = idOf(raw.pinnedId);
    } catch (e) { leagues = []; pinnedId = null; }
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify({ leagues, pinnedId })); } catch (e) {} }
  function pinLeague(id) {
    const clean = idOf(id);
    if (!clean || !leagues.some((x) => x.id === clean && !isWatch(x) && x.opp)) return;
    pinnedId = pinnedId === clean ? null : clean;
    save();
    S().render();
  }
  function cyclePinned(dir = 1) {
    const list = leagues.filter((x) => !isWatch(x) && x.opp);
    if (list.length < 2) return;
    const cur = list.findIndex((x) => x.id === pinnedId);
    const base = cur >= 0 ? cur : Math.max(0, list.findIndex((x) => x.open));
    const next = list[(base + (dir < 0 ? -1 : 1) + list.length) % list.length];
    pinnedId = next.id;
    save();
    S().render();
  }
  const uid = () => `l${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  function addLeague(kind) {
    const n = leagues.length + 1;
    const l = kind === "watch"
      ? { id: uid(), kind: "watch", name: `Friends ${leagues.filter((x) => x.kind === "watch").length + 1}`, open: true, a: null, aName: "Team A", opp: null, oppName: "Team B" }
      : { id: uid(), name: `League ${n}`, open: true, opp: null, oppName: `Opponent ${n}` };
    leagues.push(l);
    save();
    return l;
  }

  // ---------- one player's line ----------
  const isOut = (p) => (S() && S().isOutNow ? S().isOutNow(p) : /^(out|susp)/i.test(String(p.injuryStatus || "")));
  function injuryPillOf(cur, lp) {
    if (lp && lp.liveOut) return { cls: "out", txt: "OUT", tip: lp.absentReason || cur.injuryOfficialReason || cur.injury || "Out tonight" };
    if (lp && lp.inGame) return null; // actively playing tonight
    const off = String(cur.injuryOfficial || "").toLowerCase();
    if (off === "available") return null;
    const tip = [off ? `NBA official: ${cur.injuryOfficial}${cur.injuryOfficialReason ? ` (${cur.injuryOfficialReason})` : ""}` : "", cur.injury, cur.injuryDetail].filter(Boolean).join(", ") || cur.injuryStatus || cur.injuryOfficial || "";
    if (off === "out") return { cls: "out", txt: "OUT", tip };
    if (off === "doubtful") return { cls: "out", txt: "DOUBT", tip };
    if (off === "questionable") return { cls: "q", txt: "Q", tip };
    if (off === "probable") return { cls: "prob", txt: "PROB", tip };
    const s = String(cur.injuryStatus || "").toLowerCase();
    if (!s || cur.injuryNote === "clear") return null;
    if (s.startsWith("susp")) return { cls: "out", txt: "SUSP", tip };
    if (s.startsWith("out")) return { cls: "out", txt: "OUT", tip };
    const det = `${s} ${String(cur.injuryDetail || "").toLowerCase()}`;
    if (cur.injuryNote === "doubtful" || cur.injuryNote === "out" || /doubtful|ruled out|not expected/.test(det)) return { cls: "out", txt: "DOUBT", tip };
    if (cur.injuryNote === "probable" || /probable|expected to play/.test(det)) return { cls: "prob", txt: "PROB", tip };
    if (cur.injuryNote === "questionable" || /questionable|game-time/.test(det)) return { cls: "q", txt: "Q", tip };
    return { cls: "q", txt: "DTD", tip };
  }
  function status(p, t) {
    const lp = t.live && t.live[p.id];
    const f = t.byId[p.id] || p;
    const cur = S().getState().computedById[p.id] || f;
    const L = window.SchoopsLive;
    const clk = lp ? (lp.shortClock || (lp.clock && L && L.shortClock ? L.shortClock(lp.clock) : lp.clock) || "") : "";
    const inj = injuryPillOf(cur, lp);
    if (lp && (lp.liveOut || (lp.now && !lp.inGame && isOut(cur)))) return { cls: "out", pill: { cls: "out", txt: "OUT", tip: (lp && lp.absentReason) || cur.injuryOfficialReason || cur.injury || "Out tonight" }, txt: (lp && lp.absentReason) || "", clock: clk };
    // game clock in red beside it, as on the Live page
    if (lp && lp.inGame) return lp.onCourt
      ? { cls: "on", pill: { cls: "on", txt: "● On court" }, txt: "", clock: clk }
      : { cls: "inbench", pill: { cls: "bn", txt: "Bench" }, txt: "", clock: clk };
    if (lp && lp.now && clk) return { cls: "inbench", pill: { cls: "bn", txt: "Bench" }, txt: "yet to check in", clock: clk };
    if (lp && lp.left === 0 && lp.played > 0 && !lp.now) return { cls: "done", txt: "Done" };
    if (isOut(cur) && (f.proj || 0) <= 0) return { cls: "out", pill: inj || { cls: "out", txt: "OUT" }, txt: "", next: nextGame(f.team) };
    const nx = nextGame(f.team);
    if (lp && lp.total) return { cls: "", pill: inj, txt: `${lp.left} left`, next: lp.left > 0 ? nx : "" };
    const g = Number(f.games) || 0;
    return { cls: "", pill: inj, txt: `${g} game${g === 1 ? "" : "s"}`, next: g > 0 ? nx : "" };
  }
  // His team's next game this round, e.g. "Thu 11am v LAL" / "@ BOS" (from the saved fixture list), "" if none left
  function nextGame(team) {
    const st = S().getState();
    const now = Date.now();
    const g = (((st.fixtures || {})[String(st.round)]) || []).filter((x) => (x.home === team || x.away === team) && Date.parse(x.t) > now)
      .sort((a, b) => Date.parse(a.t) - Date.parse(b.t))[0];
    if (!g) return "";
    const d = new Date(g.t);
    const day = d.toLocaleDateString(undefined, { weekday: "short" });
    const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: d.getMinutes() ? "2-digit" : undefined }).replace(/\s?([AP])M/i, (m, x) => x.toLowerCase() + "m");
    return { day, rest: `${time} ${g.home === team ? "v" : "@"} ${g.home === team ? g.away : g.home}` };
  }
  // One player's cell. side "a" = left column (photo first), "b" = right column (mirrored, photo last). Approved 3 Dec:
  // the board is mirrored around the centre, so names sit on the outside edges and scores / THIS GAME tiles meet in the
  // middle. Status line: team · ● On court | Q4 6:12 / ○ Bench | Q4 1:39 / OUT + quiet clock / next game · games left.
  function cell(p, t, side, ctx) {
    if (!p) return `<span class="hh-cell ${side} empty"></span>`;
    const f = t.byId[p.id] || p;
    const st = status(p, t);
    const cap = t.captain && t.captain.id === p.id, vc = t.vice && t.vice.id === p.id;
    const badge = cap ? `<i class="hh-c">C</i>` : vc ? `<i class="hh-vc">VC</i>` : "";
    // C / VC buttons on teams you set yourself (opponents, friends). Desktop: in the gutter beside the row, shown on row
    // hover / keyboard focus (or all at once with "Set C/VC"); phones: beside the photo with "Set C/VC" on.
    const locked = S().roundLock && S().roundLock.isLocked ? S().roundLock.isLocked(f) : false;
    const capLocked = t.captain && S().roundLock && S().roundLock.isLocked(t.byId[t.captain.id] || t.captain);
    const vcLocked = t.vice && S().roundLock && S().roundLock.isLocked(t.byId[t.vice.id] || t.vice);
    // Always clickable (owner, 2 Dec): a screenshot can be misread, so their real captain can be set even after tip-off
    const fixTip = locked || capLocked || vcLocked ? "Set their real captain / vice-captain (e.g. if the screenshot was read wrong)" : "Make captain / vice-captain";
    const cv = ctx.editable && ctx.starter ? `<span class="hh-cv" role="group" aria-label="Captain or vice-captain">
        <button type="button" class="${cap ? "on c" : ""}" data-${ctx.attr || "hh"}-setc="${esc(`${ctx.lid}:${ctx.key}:${p.id}`)}" aria-pressed="${cap}" aria-label="Make ${esc(p.name)} captain" title="${fixTip}">C</button>
        <button type="button" class="${vc ? "on v" : ""}" data-${ctx.attr || "hh"}-setv="${esc(`${ctx.lid}:${ctx.key}:${p.id}`)}" aria-pressed="${vc}" aria-label="Make ${esc(p.name)} vice-captain" title="${fixTip}">VC</button>
      </span>` : ctx.editable ? `<span class="hh-cv ghost" aria-hidden="true"></span>` : "";
    const items = subItems(p, t, st, ctx);
    const sub = (side === "b" ? items.reverse() : items).join(`<span class="hh-dot"> </span>`);
    const name = `<span class="hh-pn"><span class="hh-nm"><button type="button" class="hh-nmb" data-hh-player="${esc(p.id)}" title="Open ${esc(p.name)}'s profile"><span class="hh-full">${esc(p.name)}</span><span class="hh-short">${esc(short(p.name))}</span></button>${badge}</span>
        <small class="hh-subline">${sub}</small></span>`;
    const av = `<button type="button" class="hh-av" data-hh-player="${esc(p.id)}" aria-label="${esc(p.name)}">${S().renderAvatar(p, 30)}</button>`;
    const ls = liveStateOf(p, t);
    return `<span class="hh-cell ${side} ${ls} ${cap ? "is-cap" : ""} ${st.cls === "out" ? "is-out" : ""}">${side === "a" ? cv + av + name : name + av + cv}</span>`;
  }
  function liveStateOf(p, t) {
    const lp = p && t && t.started && t.live && t.live[p.id];
    if (!lp) return "";
    const cur = S().getState().computedById[p.id] || (t.byId && t.byId[p.id]) || p;
    if (lp.liveOut || (lp.now && !lp.inGame && isOut(cur))) return "is-liveout";
    if (lp.inGame && lp.onCourt) return "is-on";
    if (lp.inGame || lp.now) return "is-bn";
    return "";
  }
  // The status line's pieces, left to right for side "a" (side "b" shows them mirrored)
  function subItems(p, t, st, ctx) {
    const L = window.SchoopsLive;
    const lp = t.live && t.live[p.id];
    const items = [`<span class="hh-team">${esc(p.team)}</span>`];
    const pill = st.pill ? `<span class="hh-pill ${st.pill.cls}"${st.pill.tip ? ` title="${esc(st.pill.tip)}"` : ""}>${esc(st.pill.txt)}</span>` : "";
    if (st.cls === "on" || st.cls === "inbench") {
      items.push(L && L.statusChip ? L.statusChip(lp, lp.clock || st.clock || "") : `<span class="sc-ock">${esc(st.clock || "")}</span>`);
      if (st.txt) items.push(`<span class="hh-st">${esc(st.txt)}</span>`);
    } else if (st.cls === "out" && st.clock) {
      // out of tonight's game: the red pill, then the game clock kept quiet
      items.push(pill, `<span class="sc-ock" title="${esc((lp && lp.clock) || "")}">${esc(st.clock)}</span>`);
    } else {
      if (pill) items.push(pill);
      if (st.next) items.push(`<span class="hh-next">${typeof st.next === "object" ? `<span class="hh-day">${esc(st.next.day)} </span>${esc(st.next.rest)}` : esc(st.next)}</span>`);
      if (st.txt) items.push(`<span class="hh-st ${st.cls} ${st.next ? "has-next" : ""}">${esc(st.txt)}</span>`);
    }
    if (ctx.drop) items.push(`<span>lowest</span>`);
    const emg = subNote(p, t);
    if (emg) items.push(emg);
    return items;
  }
  // Emergencies (rivals.js teamStats -> court.js applyEmergencies): who came in for a starter who won't play
  function subNote(p, t) {
    const sub = (t.subs || []).find((x) => x.in.id === p.id || x.out.id === p.id);
    if (!sub) return "";
    const last = (n) => esc(String(n).split(" ").slice(-1)[0]);
    return sub.in.id === p.id
      ? `<span class="hh-emg" title="Emergency for ${esc(sub.out.name)}">sub for ${last(sub.out.name)}</span>`
      : `<span class="hh-emg" title="No games, ${esc(sub.in.name)} in">${last(sub.in.name)} in</span>`;
  }
  // THIS GAME tile, beside the round total: Option 1 (green on court, warm amber on bench) + Option 3 coral-red when OUT during an ongoing game
  function gamePillOf(p, t, side) {
    if (!p || !t.started || !t.live) return `<span class="hh-gcol ${side}"></span>`;
    const lp = t.live[p.id];
    const ls = liveStateOf(p, t);
    if (!lp) return `<span class="hh-gcol ${side}"></span>`;
    if (ls === "is-liveout") {
      const L = window.SchoopsLive;
      const cur = S().getState().computedById[p.id] || (t.byId && t.byId[p.id]) || p;
      const clk = lp.shortClock || (lp.clock && L && L.shortClock ? L.shortClock(lp.clock) : lp.clock) || "";
      const tip = lp.absentReason || cur.injuryOfficialReason || cur.injury || "Out tonight during an ongoing game";
      return `<span class="hh-gcol ${side} ${ls}"><span class="sc-tile out" title="${esc(tip)}"><b>OUT</b><small>${esc(clk || "this game")}</small></span></span>`;
    }
    if (lp.gameSc === null || lp.gameSc === undefined) {
      if (lp.now) return `<span class="hh-gcol ${side} ${ls}"><span class="sc-tile bn" title="Game in progress, yet to check in"><b>–</b><small>this game</small></span></span>`;
      return `<span class="hh-gcol ${side}"></span>`;
    }
    const isCap = !!(t.captain && t.captain.id === p.id);
    const mult = isCap ? 2 : 1;
    const tip = `Scored in this game${isCap ? " (×2 as captain)" : ""}. The middle score is the round total so far.`;
    return `<span class="hh-gcol ${side} ${ls}"><span class="sc-tile ${lp.onCourt ? "on" : "bn"}" title="${esc(tip)}"><b>${lp.gameSc * mult}</b><small>this game</small></span></span>`;
  }
  function scoreOf(p, t, side) {
    if (!p) return `<span class="hh-sc ${side} empty"></span>`;
    const f = t.byId[p.id] || p;
    const lp = t.started && t.live && t.live[p.id];
    const ls = liveStateOf(p, t);
    const mult = t.captain && t.captain.id === p.id ? 2 : 1;
    const fp = Math.round((f.proj || 0) * mult), fin = lp ? lp.finish * mult : 0;
    const begun = lp && (lp.played > 0 || lp.now || lp.inGame);
    const vc = lp ? S().vsCls(fp, fin, begun) : "";
    return lp
      ? `<span class="hh-sc ${side} ${ls} ${lp.inGame ? "live" : ""}"><b>${lp.sc * mult}</b><small class="${vc}" title="${esc(S().vsTitle(fp, fin, begun))}">→ ${fin}</small></span>`
      : `<span class="hh-sc ${side} pre"><b>${fp}</b><small>proj</small></span>`;
  }
  const short = (n) => { const w = String(n || "").split(" "); return w.length > 1 ? `${w[0][0]}. ${w.slice(1).join(" ")}` : String(n || ""); };

  // Games still to come for a side's starters, leaving out players who are out (and how many that costs)
  function gamesInfo(t) {
    const st = S().getState();
    let left = 0, lost = 0;
    const outs = [];
    t.ev.starters.forEach((p) => {
      const f = t.byId[p.id] || p;
      const cur = st.computedById[p.id] || f;
      const lp = t.live && t.live[p.id];
      const sched = lp ? lp.left + (lp.now ? 1 : 0) : Number(f.games) || 0;
      // Expected to play: his projection's expected games (injuries, return dates) as a share of his schedule
      const share = (f.games || 0) > 0 && f.expGames !== null && f.expGames !== undefined ? Math.min(1, f.expGames / f.games) : 1;
      const out = isOut(cur) && share < 0.999;
      const exp = out ? Math.round(sched * share * 10) / 10 : sched;
      left += exp;
      if (out && sched - exp > 0) { lost += sched - exp; outs.push({ p: cur, lose: sched - exp, ret: cur.injuryReturn }); }
    });
    const total = (t.ev && t.ev.starters ? t.ev.starters : []).reduce((s2, p) => { const lp = t.live && t.live[p.id]; return s2 + (lp && lp.total ? lp.total : Number((st.computedById[p.id] || p).games) || 0); }, 0);
    return { left: Math.round(left * 10) / 10, lost: Math.round(lost * 10) / 10, outs, total };
  }
  const fmtG = (g) => (Number.isInteger(g) ? String(g) : g.toFixed(1));
  const fmtDate = (d) => { try { return new Date(`${d}T12:00:00+11:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" }); } catch (e) { return d; } };
  function gamesHtml(t, label) {
    const gi = gamesInfo(t);
    const tip = gi.outs.length
      ? `<div class="tip-h">${esc(label)}: ${fmtG(gi.left)} games left</div>${gi.outs.map((o) => `<div class="tip-row"><span>${esc(o.p.name)} out${o.ret ? `, back about ${esc(fmtDate(o.ret))}` : ""}</span><b>−${fmtG(o.lose)}</b></div>`).join("")}<div class="tip-dim" style="margin-top:4px">Starters' games still to play. Players who are out don't count (a return date counts the games after it).</div>`
      : `<div class="tip-h">${esc(label)}: ${fmtG(gi.left)} games left</div><div class="tip-dim">Starters' games still to play. Nobody in this lineup is out.</div>`;
    return `<span class="hh-games" data-tip="${esc(tip)}"><b>${fmtG(gi.left)}</b>${gi.total ? `<span class="hh-of">/${fmtG(gi.total)}</span>` : ""} <span class="hh-gw">games </span>left${gi.lost ? ` <span class="hh-lost"> ${gi.outs.length} out</span>` : ""}</span>`;
  }

  // ---------- a league ----------
  // Two kinds (owner, 1 Dec): "mine" = you vs this round's opponent; "watch" = two friends playing each other (both
  // teams imported, or taken from saved Rivals). Shown like SuperCoach's matchup screen: the two teams side by side in
  // Unique / Common / Not counting sections, scores in the middle.
  const isWatch = (l) => l.kind === "watch";
  const sideStats = (o) => o && R().teamStats(o.ids, { c: o.c, v: o.v, bench: o.bench });
  // scoring players (best 9 of 10: the lowest non-captain starter doesn't count) and the rest
  function split(t) {
    const cap = t.captain && t.captain.id;
    const val = (p) => (t.started && t.live && t.live[p.id] ? t.live[p.id].finish : (t.byId[p.id] || p).proj || 0);
    const st = t.ev.starters.slice();
    const drop = st.length === 10 ? (st.filter((p) => p.id !== cap).sort((a, b) => val(a) - val(b))[0] || {}).id : null;
    const byVal = (a, b) => val(b) - val(a);
    return { val, drop, scoring: st.filter((p) => p.id !== drop).sort(byVal),
      non: t.players.filter((p) => !t.starterIds.has(p.id)).sort(byVal).concat(drop ? [t.byId[drop] || st.find((p) => p.id === drop)] : []) };
  }
  // Section band, mirrored: labels on the outside edges, "N live  played/total games" meeting in the middle
  function band(label, n, a, b, A, B) {
    const st = S().getState();
    const cnt = (t, list) => {
      if (!list.length) return "";
      let on = 0, played = 0, total = 0;
      list.forEach((p) => {
        const lp = t.live && t.live[p.id];
        if (lp && lp.inGame) on++;
        const tot = lp && lp.total ? lp.total : (Number((st.computedById[p.id] || p).games) || 0);
        const doneG = lp ? Math.max(0, tot - (lp.left || 0) - (lp.now ? 1 : 0)) : 0;
        played += doneG;
        total += tot;
      });
      if (!total) return "";
      return `${on ? `<b>${on} live</b> ` : ""}${played}/${total} games`;
    };
    return `<div class="hh-band" role="presentation"><span class="hh-bl a">${esc(label)}<i>${n}</i></span><span class="hh-bc a">${cnt(A, a)}</span><span class="hh-bc b">${cnt(B, b)}</span><span class="hh-bl b">${esc(label)}<i>${n}</i></span></div>`;
  }
  // [A player][A this game][A score] | [B score][B this game][B player]
  function rows(listA, listB, A, B, ctxA, ctxB) {
    const n = Math.max(listA.length, listB.length);
    let h = "";
    for (let k = 0; k < n; k++) {
      const pa = listA[k], pb = listB[k];
      h += `<div class="hh-row">${cell(pa, A, "a", { ...ctxA, drop: pa && pa.id === ctxA.dropId, starter: pa && A.starterIds.has(pa.id) })}${gamePillOf(pa, A, "a")}${scoreOf(pa, A, "a")}<span class="hh-spine" aria-hidden="true"></span>${scoreOf(pb, B, "b")}${gamePillOf(pb, B, "b")}${cell(pb, B, "b", { ...ctxB, drop: pb && pb.id === ctxB.dropId, starter: pb && B.starterIds.has(pb.id) })}</div>`;
    }
    return h;
  }
  // How far a team's players who have started are running over / under their projections frozen at tip-off
  // Owner, 2 Dec: the "+24 vs projected (6 started)" text was clunky. The heading-for number itself turns green / red
  // when the players who have started are running over / under their projections; the hover gives the numbers.
  function headFor(t) {
    const d = overUnderN(t);
    const cls = !d ? "" : d.d >= 5 ? "pos-text" : d.d <= -5 ? "neg-text" : "";
    const tip = d ? `Projected ${t.proj} before tip-off. The ${d.n} player${d.n === 1 ? "" : "s"} who have started are heading for ${d.d >= 0 ? "+" : "−"}${Math.abs(d.d)} vs their projections (captain counted double).` : `Projected ${t.proj} before tip-off.`;
    return `<b class="${cls}" title="${esc(tip)}">${t.finish}</b>`;
  }
  function overUnderN(t) {
    if (!t.live) return null;
    const sp = split(t);
    let d = 0, n = 0;
    sp.scoring.forEach((p) => {
      const lp = t.live[p.id];
      if (!lp || !(lp.played > 0 || lp.now || lp.inGame)) return;
      const mult = t.captain && t.captain.id === p.id ? 2 : 1;
      d += (lp.finish - Math.round((t.byId[p.id] || p).proj || 0)) * mult; n++;
    });
    return n ? { d, n } : null;
  }

  // Both teams player by player: Unique / Common / Not counting (also used by Tracked, rivals.js)
  // opts: { lid, editA, editB, attr ("hh" | "rv": which click handler owns the C/VC buttons), colHead (false: H2H's own
  // scoreboard already names both sides) }
  function gridHtml(A, B, aName, bName, opts) {
    const o = opts || {};
    const sa = split(A), sb = split(B);
    const inB = new Set(sb.scoring.map((p) => p.id)), inA = new Set(sa.scoring.map((p) => p.id));
    const common = sa.scoring.filter((p) => inB.has(p.id));
    const uA = sa.scoring.filter((p) => !inB.has(p.id)), uB = sb.scoring.filter((p) => !inA.has(p.id));
    const commonB = common.map((p) => B.byId[p.id] || p);
    const ctxA = { lid: o.lid, key: "a", editable: !!o.editA, dropId: sa.drop, attr: o.attr }, ctxB = { lid: o.lid, key: "b", editable: !!o.editB, dropId: sb.drop, attr: o.attr };
    return `<div class="hh-grid ${o.editA ? "ed-a" : ""} ${o.editB ? "ed-b" : ""}" aria-label="${esc(aName)} and ${esc(bName)}, player by player">
        ${o.colHead === false ? "" : `<div class="hh-colh"><span class="a">${esc(aName)}</span><span class="b">${esc(bName)}</span></div>`}
        ${band("Unique", Math.max(uA.length, uB.length), uA, uB, A, B)}${rows(uA, uB, A, B, ctxA, ctxB)}
        ${common.length ? band("Common", common.length, common, commonB, A, B) + rows(common, commonB, A, B, ctxA, ctxB) : ""}
        ${band("Not counting", Math.max(sa.non.length, sb.non.length), sa.non, sb.non, A, B)}${rows(sa.non, sb.non, A, B, ctxA, ctxB)}
      </div>`;
  }

  function leagueHtml(me, l, i) {
    const rv = R();
    const round = S().getState().round;
    const watch = isWatch(l);
    const A = watch ? sideStats(l.a) : me, B = sideStats(l.opp);
    const aName = watch ? (l.aName || "Team A") : "You", bName = l.oppName || (watch ? "Team B" : "Opponent");
    let sim = null, summary = "";
    if (A && B) {
      sim = rv.winChance(A, B);
      const started = A.started || B.started;
      const a = started ? A.finish : A.proj, b = started ? B.finish : B.proj;
      summary = `<span class="hh-sum"><span>${a}</span><span class="hh-sum-v">–</span><span>${b}</span><span class="hh-sum-p ${sim.p >= 0.6 ? "win" : sim.p <= 0.4 ? "lose" : "even"}">${Math.min(99, Math.max(1, Math.round(sim.p * 100)))}%</span></span>`;
    }
    const head = `<div class="hh-head">
      <button type="button" class="hh-fold" data-hh-fold="${esc(l.id)}" aria-expanded="${!!l.open}">
        <svg class="hh-chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
        <span class="hh-ln">${esc(l.name)}</span><span class="hh-vs">${watch ? `${esc(aName)} vs ${esc(bName)}` : `vs ${esc(l.opp ? bName : "no opponent yet")}`}</span>
      </button>${summary}</div>`;
    if (!l.open) return `<section class="hh-league closed">${head}</section>`;
    if (!watch && !me) return `<section class="hh-league">${head}<div class="hh-empty">Add your own squad in My team first.</div></section>`;
    const sideBtns = (key, o, label) => `<span class="hh-sbtn">${watch ? `<span class="hh-sbl">${esc(label)}</span>` : ""}
        <button type="button" class="${o ? "ghost-btn" : "lc-import-btn"}" data-hh-import="${esc(`${l.id}:${key}`)}">${o ? "New screenshot" : "Import screenshot"}</button>
        ${o ? `<button type="button" class="ghost-btn" data-hh-lineup="${esc(`${l.id}:${key}`)}">Edit lineup</button>` : ""}
        ${!o && rv.list().length ? `<select class="hh-pick" data-hh-rival="${esc(`${l.id}:${key}`)}" aria-label="Use a saved rival"><option value="">or a saved rival…</option>${rv.list().map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join("")}</select>` : ""}
      </span>`;
    const names = `<div class="hh-names">
      <label>League <input data-hh-lname="${esc(l.id)}" value="${esc(l.name)}" maxlength="24" /></label>
      ${watch ? `<label>Team A <input data-hh-aname="${esc(l.id)}" value="${esc(aName)}" maxlength="24" /></label>` : ""}
      <label>${watch ? "Team B" : "Opponent"} <input data-hh-oname="${esc(l.id)}" value="${esc(bName)}" maxlength="24" /></label>
      <span class="hh-acts">
        ${watch ? sideBtns("a", l.a, aName) : ""}${sideBtns("b", l.opp, bName)}
        ${leagues.length > 1 ? `<button type="button" class="ghost-btn hh-del" data-hh-del="${esc(l.id)}">Remove</button>` : ""}
      </span></div>`;
    if (!A || !B) {
      const need = watch ? [!A && aName, !B && bName].filter(Boolean).join(" and ") : "this round's opponent";
      return `<section class="hh-league edit-on">${head}${names}<div class="hh-empty">
        <b>Import ${esc(need)}.</b> Once the round locks, open the team in the SuperCoach app or website, screenshot it and import it here${rv.list().length ? ", or pick a saved rival" : ""}. The lineup, captain and bench are read from the screenshot.</div></section>`;
    }
    const started = A.started || B.started;
    const pct = Math.min(99, Math.max(1, Math.round(sim.p * 100))); // never claim certainty while games are left
    const gl = [gamesInfo(A), gamesInfo(B)];
    const over = started && gl[0].left === 0 && gl[1].left === 0;
    const tone = over ? (A.finish > B.finish ? "win" : A.finish < B.finish ? "lose" : "even") : pct >= 60 ? "win" : pct <= 40 ? "lose" : "even";
    const oldA = watch && l.a && l.a.round && l.a.round !== round, oldB = l.opp && l.opp.round && l.opp.round !== round;
    const whoWins = watch ? `${aName} wins` : "you win";
    const tip = `<div class="tip-h">Chance ${esc(whoWins)}: ${pct}%</div><div class="tip-dim">Both teams simulated 2,000 times: every player's likely range (${started ? "his score so far plus the rest of his games" : "projected, frozen at his tip-off"}), each team's lineup as it is, best 9 of 10 + captain x2. A player both teams have scores the same for both, so only the differences decide it.</div>`;
    // Scoreboard (approved 3 Dec): names + games left on the outside edges, totals back to back around a centre dash
    const who = (label, t, side) => `<div class="hh-who ${side}"><span class="hh-whon">${esc(label)}</span>${gamesHtml(t, label)}</div>`;
    const tot = (t, side) => `<div class="hh-tot ${side}"><b>${started ? t.soFar : t.proj}</b><small>${started ? `heading for ${headFor(t)}` : "projected"}</small></div>`;
    const warn = [oldA && `${esc(aName)} is from Round ${l.a.round}.`, oldB && `${esc(bName)} is from Round ${l.opp.round}.`].filter(Boolean);
    const cogSvg = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`;
    const pinSvg = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>`;
    const isPinned = !watch && pinnedId === l.id;
    const pinBtn = !watch ? `<button type="button" class="ghost-btn hh-pin ${isPinned ? "on" : ""}" data-hh-pin="${esc(l.id)}" aria-pressed="${isPinned}" title="${isPinned ? "Pinned to Live My team (click to unpin)" : "Pin this matchup to Live My team"}">${pinSvg}<span>${isPinned ? "Pinned on Live" : "Pin to Live"}</span></button>` : "";
    const tools = `<div class="hh-tools"><button type="button" class="ghost-btn hh-cvset ${l.cvEdit ? "on" : ""}" data-hh-cvmode="${esc(l.id)}" aria-pressed="${!!l.cvEdit}" title="${l.cvEdit ? "Hide the C / VC buttons again" : `Show the C / VC buttons on every ${watch ? "row" : `${esc(bName)} row`}`}">${l.cvEdit ? "Done" : "Set C/VC"}</button>${pinBtn}<button type="button" class="ghost-btn hh-cog ${l.edit ? "on" : ""}" data-hh-editmode="${esc(l.id)}" aria-expanded="${!!l.edit}" aria-label="Matchup settings" title="Edit league, team names & screenshots">${cogSvg}</button></div>`;
    return `<section class="hh-league ${l.cvEdit ? "cv-on" : ""} ${l.edit ? "edit-on" : ""}">${head}${tools}${names}
      ${warn.length ? `<div class="hh-old" role="status">${warn.join(" ")} Import this round's team${warn.length > 1 ? "s" : ""} to see Round ${round}.</div>` : ""}
      ${B.assumed || (watch && A.assumed) ? `<div class="hh-old" role="status">A lineup is assumed (the screenshot didn't show the bench). Use Edit lineup to set it.</div>` : ""}
      <div class="hh-board">
        <div class="hh-chance"><div class="hh-mid ${tone}" data-tip="${esc(tip)}">
          <span class="hh-pct">${over ? (tone === "win" ? (watch ? `${esc(aName)} won` : "Won") : tone === "lose" ? (watch ? `${esc(bName)} won` : "Lost") : "Draw") : `${pct}%`}</span>
          <span class="hh-pl">${over ? "final" : `chance ${esc(whoWins)}`}</span>
          <span class="hh-bar" aria-hidden="true"><i style="transform:scaleX(${(pct / 100).toFixed(3)})"></i></span>
        </div></div>
        <div class="hh-sbr">${who(aName, A, "a")}${tot(A, "a")}<span class="hh-dash" aria-hidden="true">–</span>${tot(B, "b")}${who(bName, B, "b")}</div>
      </div>
      ${gridHtml(A, B, aName, bName, { lid: l.id, editA: watch, editB: true, colHead: false })}
      <p class="hh-foot">${watch ? "" : "Your lineup and captain come from My team. "}${esc(watch ? "Captains" : `${bName}'s captain`)} can still change for players who haven't played: use the C / VC buttons beside their rows${l.cvEdit ? "" : " (or Set C/VC to show them all)"}. Not counting = the bench plus each team's lowest starter (best 9 of 10).</p>
    </section>`;
  }

  function render(root, headerActions) {
    const rv = R();
    if (!rv) return;
    // First visit: one empty league, ready for an opponent. A rival marked "my opponent this round" before this tab
    // existed becomes League 1's opponent.
    if (!leagues.length) {
      const l = addLeague();
      const st = S().getState();
      const was = rv.list().find((r) => r.oppRound === st.round);
      if (was) { l.opp = { ids: was.ids, c: was.c, v: was.v, bench: was.bench || null, round: st.round }; l.oppName = was.name; if (was.league) l.name = was.league; save(); }
    }
    if (headerActions) headerActions.innerHTML = `<button type="button" class="ghost-btn" data-hh-addwatch>+ Watch two friends</button><button type="button" class="lc-import-btn" data-hh-add>+ Add a league</button>`;
    const me = rv.mine();
    root.innerHTML = `${rv.switchHtml()}<div class="hh-wrap">${leagues.map((l, i) => leagueHtml(me, l, i)).join("")}</div>`; // owner, 2 Dec: the header's "+ Watch two friends" / "+ Add a league" are enough (phones too)
  }

  // ---------- events ----------
  const find = (id) => leagues.find((l) => l.id === id);
  // key "a" = team A (watch two friends), "b" = the opponent / team B
  const sideOf = (l, key) => (key === "a" ? l.a : l.opp);
  function setSide(l, key, v) { if (key === "a") l.a = v; else l.opp = v; }
  function openImporter(l, key, lineupOnly) {
    const I = window.SchoopsImporter;
    if (!I || !l) return;
    const o = sideOf(l, key);
    const st = S().getState();
    const label = key === "a" ? (l.aName || "Team A") : (l.oppName || "your opponent");
    const opts = lineupOnly && o ? { presetIds: o.ids, presetBench: o.bench || (() => { const t = R().teamStats(o.ids, { c: o.c, v: o.v }); return t ? t.players.filter((p) => !t.starterIds.has(p.id)).map((p) => p.id) : []; })() } : {};
    // Opponent import: a whole SuperCoach matchup screenshot works too (both teams read, the one that isn't you kept)
    I.open({ target: "rival", title: lineupOnly ? `${label}'s lineup` : `${l.name}: import ${label}'s team`, saveLabel: lineupOnly ? "Save lineup" : "Save team", ...opts,
      matchup: !lineupOnly && key !== "a" && l.kind !== "watch",
      onSave(ids, roles) {
        const prev = o || {};
        setSide(l, key, { ids: ids.slice(0, 15), c: (roles && roles.c) || (lineupOnly ? prev.c : null) || null, v: (roles && roles.v) || (lineupOnly ? prev.v : null) || null,
          bench: roles && Array.isArray(roles.bench) ? roles.bench : (lineupOnly ? prev.bench : null) || null, round: lineupOnly ? prev.round || st.round : st.round });
        l.open = true;
        l.edit = false;
        save();
        R().setView("h2h");
      } });
  }
  function onClick(e) {
    const t = e.target;
    if (!t.closest || !document.querySelector(".hh-wrap, .hh-grid") && !t.closest("[data-hh-add], [data-hh-addwatch]")) return;
    if (t.closest("[data-hh-add]")) { addLeague(); S().render(); return; }
    if (t.closest("[data-hh-addwatch]")) { addLeague("watch"); S().render(); return; }
    const edm = t.closest("[data-hh-editmode]");
    if (edm) { const l = find(edm.dataset.hhEditmode); if (l) { l.edit = !l.edit; S().render(); } return; }
    const pin = t.closest("[data-hh-pin]");
    if (pin) { pinLeague(pin.dataset.hhPin); return; }
    const cvm = t.closest("[data-hh-cvmode]");
    if (cvm) { const l = find(cvm.dataset.hhCvmode); if (l) { l.cvEdit = !l.cvEdit; S().render(); } return; }
    const setc = t.closest("[data-hh-setc], [data-hh-setv]");
    if (setc && !setc.disabled) {
      const isC = !!setc.dataset.hhSetc;
      const [id, key, pid] = (setc.dataset.hhSetc || setc.dataset.hhSetv).split(":");
      const l = find(id), o = l && sideOf(l, key);
      if (o) {
        if (isC) { if (o.v === pid) o.v = o.c || null; o.c = pid; } else { if (o.c === pid) o.c = o.v || null; o.v = pid; }
        save(); S().render();
      }
      return;
    }
    const fold = t.closest("[data-hh-fold]");
    if (fold) { const l = find(fold.dataset.hhFold); if (l) { l.open = !l.open; save(); S().render(); } return; }
    const imp = t.closest("[data-hh-import]");
    if (imp) { const [id, key] = imp.dataset.hhImport.split(":"); openImporter(find(id), key || "b", false); return; }
    const lu = t.closest("[data-hh-lineup]");
    if (lu) { const [id, key] = lu.dataset.hhLineup.split(":"); openImporter(find(id), key || "b", true); return; }
    const del = t.closest("[data-hh-del]");
    if (del) { const l = find(del.dataset.hhDel); if (l && window.confirm(`Remove ${l.name}? This can't be undone.`)) { leagues = leagues.filter((x) => x !== l); if (pinnedId === l.id) pinnedId = null; save(); S().render(); } return; }
    const pl = t.closest("[data-hh-player]");
    if (pl) { S().openInspector(pl.dataset.hhPlayer); }
  }
  function onChange(e) {
    const ln = e.target.closest && e.target.closest("[data-hh-lname]");
    if (ln) { const l = find(ln.dataset.hhLname); if (l) { l.name = ln.value.trim() || l.name; save(); S().render(); } return; }
    const cp = e.target.closest && e.target.closest("[data-hh-cap], [data-hh-vc]");
    if (cp) {
      const l = find(cp.dataset.hhCap || cp.dataset.hhVc);
      if (l && l.opp) {
        if (cp.dataset.hhCap) { l.opp.c = cp.value; if (l.opp.v === cp.value) l.opp.v = null; } else { l.opp.v = cp.value; if (l.opp.c === cp.value) l.opp.c = null; }
        save(); S().render();
      }
      return;
    }
    const pk = e.target.closest && e.target.closest("[data-hh-rival]");
    if (pk && pk.value) {
      const [id, key] = pk.dataset.hhRival.split(":");
      const l = find(id), r = R().list().find((x) => x.id === pk.value);
      if (l && r) {
        setSide(l, key, { ids: r.ids.slice(0, 15), c: r.c || null, v: r.v || null, bench: r.bench || null, round: S().getState().round });
        if (key === "a") l.aName = r.name; else l.oppName = r.name;
        save(); S().render();
      }
      return;
    }
    const an = e.target.closest && e.target.closest("[data-hh-aname]");
    if (an) { const l = find(an.dataset.hhAname); if (l) { l.aName = an.value.trim() || l.aName; save(); S().render(); } return; }
    const on = e.target.closest && e.target.closest("[data-hh-oname]");
    if (on) { const l = find(on.dataset.hhOname); if (l) { l.oppName = on.value.trim() || l.oppName; save(); S().render(); } }
  }
  function onKey(e) {
    if (e.key === "Enter" && e.target.matches && e.target.matches("[data-hh-lname], [data-hh-oname], [data-hh-aname]")) e.target.blur();
  }

  function css() {
    const s = document.createElement("style");
    s.textContent = `
      .hh-wrap { display: flex; flex-direction: column; gap: 12px; padding: 14px 18px 24px; }
      /* Wide screens: the board stays a readable width, centred (approved 3 Dec, ~1460px) */
      .hh-league { width: 100%; max-width: 1460px; margin-inline: auto; box-sizing: border-box; background: var(--th-well, #0D0D10); border: 1px solid var(--border-subtle); border-radius: 12px; padding: 6px 16px 16px; min-width: 0; }
      .hh-league.closed { padding-bottom: 6px; }
      .hh-head { display: flex; align-items: center; gap: 10px; min-height: 44px; }
      .hh-fold { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; height: 44px; padding: 0; border: none; background: none; color: var(--text-primary); font-family: var(--sans); text-align: left; cursor: pointer; }
      .hh-chev { flex-shrink: 0; color: var(--text-tertiary); transition: transform 160ms cubic-bezier(0.2, 0, 0, 1); }
      .hh-fold[aria-expanded="true"] .hh-chev { transform: rotate(90deg); }
      .hh-fold:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 6px; }
      .hh-ln { font-size: 15px; font-weight: 650; white-space: nowrap; }
      .hh-vs { font-size: 13px; color: var(--text-tertiary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .hh-sum { display: inline-flex; align-items: baseline; gap: 6px; font-family: var(--mono); font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
      .hh-sum-v { color: var(--text-tertiary); }
      .hh-sum-p { margin-left: 6px; font-size: 12px; padding: 2px 7px; border-radius: 99px; background: rgba(var(--th-ink, 255, 255, 255), 0.05); }
      .hh-sum-p.win, .hh-mid.win { color: var(--pos-bright); } .hh-sum-p.lose, .hh-mid.lose { color: var(--neg-soft); } .hh-sum-p.even, .hh-mid.even { color: var(--warn-bright); }
      .hh-names { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; margin: 2px 0 12px; font-size: 12px; color: var(--text-tertiary); }
      .hh-names label { display: inline-flex; align-items: center; gap: 6px; }
      .hh-names input { width: 140px; height: 28px; padding: 0 8px; border-radius: 7px; border: 1px solid var(--border-subtle); background: var(--bg-input); color: var(--text-primary); font: 12.5px var(--sans); }
      .hh-names input:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      .hh-acts { margin-left: auto; display: inline-flex; gap: 6px; flex-wrap: wrap; }
      .hh-acts .ghost-btn, .hh-acts .lc-import-btn { height: 30px; font-size: 12px; }
      .hh-del:hover { color: var(--neg-soft); }
      .hh-empty { padding: 14px; border-radius: 10px; border: 1px dashed var(--border-default); font-size: 13px; line-height: 1.55; color: var(--text-secondary); text-wrap: pretty; }
      .hh-empty b { color: var(--text-primary); }
      .hh-old { margin: 0 0 10px; padding: 9px 12px; border-radius: 10px; background: var(--warn-bg); border: 1px solid rgba(var(--th-gold-rgb, 255, 196, 0), 0.3); color: var(--warn-bright); font-size: 12.5px; font-weight: 500; line-height: 1.5; }

      /* One column set for the scoreboard, the bands and every row, mirrored around the centre:
         [A player][A THIS GAME][A score][spine][B score][B THIS GAME][B player]. Side gutters hold the C / VC buttons. */
      .hh-league, .hh-grid { --hh-cols: minmax(0, 1fr) 64px 76px 44px 76px 64px minmax(0, 1fr); --hh-hair: rgba(var(--th-ink, 255, 255, 255), 0.068); }
      .hh-board, .hh-grid { padding: 0 34px; }
      .hh-board { padding-top: 2px; }
      .hh-chance { display: flex; justify-content: center; margin: 0 0 4px; }
      .hh-mid { display: flex; flex-direction: column; align-items: center; gap: 4px; min-width: 136px; padding: 8px 24px 9px; border-radius: 10px; box-sizing: border-box;
        background: rgba(var(--th-ink, 255, 255, 255), 0.025); border: 1px solid var(--hh-hair); cursor: help; }
      .hh-pct { font: 700 28px/1 var(--mono); font-variant-numeric: tabular-nums; }
      .hh-pl { font-size: 11px; color: var(--text-tertiary); white-space: nowrap; }
      .hh-bar { width: 100px; height: 3px; border-radius: 2px; background: rgba(var(--th-ink, 255, 255, 255), 0.08); overflow: hidden; margin-top: 2px; }
      .hh-bar i { display: block; height: 100%; background: currentColor; border-radius: 2px; transform-origin: left; transition: transform 300ms cubic-bezier(0.2, 0, 0, 1); }
      .hh-sbr { display: grid; grid-template-columns: var(--hh-cols); align-items: end; padding: 2px 0 12px; border-bottom: 1px solid var(--hh-hair); }
      .hh-who { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
      .hh-who.a { grid-column: 1; grid-row: 1; }
      .hh-who.b { grid-column: 7; grid-row: 1; align-items: flex-end; text-align: right; }
      .hh-whon { font-size: 13px; font-weight: 650; max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .hh-who.a .hh-whon { color: var(--th-accent-ink, #A5AEFF); }
      .hh-games { font-size: 12.5px; color: var(--text-secondary); cursor: help; }
      .hh-games b { font: 600 13.5px var(--mono); color: var(--text-primary); }
      .hh-of { font-family: var(--mono); font-size: 12px; color: var(--text-tertiary); }
      .hh-lost { color: var(--neg-soft); }
      .hh-tot { display: flex; flex-direction: column; gap: 3px; grid-row: 1; min-width: 0; }
      .hh-tot.a { grid-column: 2 / 4; align-items: flex-end; text-align: right; padding-right: 4px; }
      .hh-tot.b { grid-column: 5 / 7; align-items: flex-start; padding-left: 4px; }
      .hh-tot > b { font: 700 32px/1 var(--mono); font-variant-numeric: tabular-nums; color: var(--text-primary); }
      .hh-tot small { font-size: 12.5px; color: var(--text-secondary); white-space: nowrap; }
      .hh-tot small b { font: 650 14px var(--mono); color: var(--text-primary); }
      .hh-tot small b.pos-text { color: var(--pos); } .hh-tot small b.neg-text { color: var(--neg-soft); }
      .hh-dash { grid-column: 4; grid-row: 1; align-self: start; height: 32px; display: flex; align-items: center; justify-content: center; color: var(--text-tertiary); font: 300 24px/1 var(--sans); }

      /* Player by player */
      .hh-grid { display: flex; flex-direction: column; margin-top: 4px; }
      .hh-colh { display: flex; justify-content: space-between; gap: 12px; font-size: 11.5px; font-weight: 650; padding: 0 0 2px; }
      .hh-colh .a { color: var(--th-accent-ink, #A5AEFF); } .hh-colh .b { color: var(--warn-bright); text-align: right; }
      .hh-band { display: grid; grid-template-columns: var(--hh-cols); align-items: center; margin-top: 16px; padding: 0 0 7px; border-bottom: 1px solid var(--hh-hair); font-size: 11.5px; color: var(--text-tertiary); }
      .hh-bl { font-size: 11px; font-weight: 650; letter-spacing: 0.08em; text-transform: uppercase; color: var(--text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .hh-bl i { font-style: normal; font-weight: 500; color: var(--text-tertiary); margin-left: 5px; letter-spacing: 0; }
      .hh-bl.a { grid-column: 1; grid-row: 1; } .hh-bl.b { grid-column: 7; grid-row: 1; text-align: right; }
      .hh-bc { white-space: nowrap; grid-row: 1; }
      .hh-bc.a { grid-column: 2 / 4; text-align: right; padding-right: 4px; } .hh-bc.b { grid-column: 5 / 7; padding-left: 4px; }
      .hh-bc b { color: var(--pos-bright); font-weight: 600; }
      .hh-row { position: relative; display: grid; grid-template-columns: var(--hh-cols); align-items: stretch; min-height: 52px; border-bottom: 1px solid rgba(var(--th-ink, 255, 255, 255), 0.045); }
      @media (hover: hover) { .hh-row:hover { background: rgba(var(--th-ink, 255, 255, 255), 0.018); } }
      .hh-cell { display: flex; align-items: center; gap: 10px; min-width: 0; padding: 4px 0; }
      .hh-cell.b { justify-content: flex-end; text-align: right; }
      .hh-cell.is-cap .hh-av { box-shadow: 0 0 0 1.5px rgba(var(--th-gold-rgb, 229, 160, 50), 0.55); }
      .hh-av { flex-shrink: 0; display: inline-flex; padding: 0; border: none; background: none; cursor: pointer; border-radius: 50%; }
      .hh-av .sc-avatar { box-shadow: inset 0 0 0 1px var(--hh-hair); }
      .hh-av:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
      .hh-pn { min-width: 0; display: flex; flex-direction: column; gap: 3px; }
      .hh-cell.b .hh-pn { align-items: flex-end; }
      .hh-nm { display: flex; align-items: center; gap: 6px; font-size: 14px; font-weight: 560; white-space: nowrap; min-width: 0; max-width: 100%; }
      .hh-cell.is-out .hh-nmb { color: var(--text-secondary); }
      .hh-full, .hh-short { overflow: hidden; text-overflow: ellipsis; }
      .hh-short { display: none; }
      .hh-subline { display: flex; align-items: center; gap: 6px; min-height: 20px; max-width: 100%; font-size: 12px; color: var(--text-tertiary); white-space: nowrap; overflow: hidden; }
      /* mirrored side: a long line gives way on its inner edge, so the team and status at the outer edge stay readable */
      .hh-cell.b .hh-subline { justify-content: flex-end; }
      .hh-subline > * { flex-shrink: 0; }
      .hh-dot { color: var(--text-tertiary); opacity: 0.6; }
      .hh-next { color: var(--text-secondary); }
      .hh-emg { color: var(--warn-bright); font-weight: 600; }
      .hh-st.done { color: var(--text-secondary); }
      .hh-pill { display: inline-flex; align-items: center; height: 17px; box-sizing: border-box; font-size: 10px; font-weight: 700; padding: 0 5px; border-radius: 4px; letter-spacing: 0.04em; line-height: 1; flex-shrink: 0; }
      .hh-pill.out { background: rgba(var(--th-red-rgb, 248, 113, 113), 0.16); color: var(--th-neg-ink, #FCA5A5); border: 1px solid rgba(var(--th-red-rgb, 248, 113, 113), 0.36); }
      .hh-pill.q { background: rgba(var(--th-gold-rgb, 255, 196, 0), 0.12); color: var(--warn-bright); border: 1px solid rgba(var(--th-gold-rgb, 255, 196, 0), 0.28); }
      .hh-pill.prob { background: rgba(var(--th-ink, 255, 255, 255), 0.06); color: var(--text-secondary); border: 1px solid rgba(var(--th-ink, 255, 255, 255), 0.09); }
      .hh-c, .hh-vc { flex-shrink: 0; font-style: normal; font-size: 9.5px; font-weight: 800; padding: 0 4px; border-radius: 4px; line-height: 15px; }
      .hh-c { background: var(--warn); color: var(--th-on-signal, #161004); } .hh-vc { background: var(--accent); color: #fff; }
      .hh-gcol { display: flex; align-items: center; justify-content: center; }
      .hh-sc { display: flex; flex-direction: column; justify-content: center; font-family: var(--mono); font-variant-numeric: tabular-nums; line-height: 1.15; background: rgba(var(--th-ink, 255, 255, 255), 0.018); }
      .hh-sc.a { align-items: flex-end; padding-right: 12px; } .hh-sc.b { align-items: flex-start; padding-left: 12px; }
      .hh-sc b { font-size: 18px; font-weight: 700; color: var(--text-primary); }
      .hh-sc small { font-size: 12px; font-weight: 500; color: var(--text-secondary); white-space: nowrap; }
      .hh-sc.pre b { font-size: 15px; color: var(--text-secondary); font-weight: 600; }
      .hh-sc.pre small { font-size: 10.5px; color: var(--text-tertiary); }
      .hh-sc.empty { background: rgba(var(--th-ink, 255, 255, 255), 0.018); }
      .hh-spine { background: linear-gradient(rgba(var(--th-ink, 255, 255, 255), 0.018), rgba(var(--th-ink, 255, 255, 255), 0.018)), linear-gradient(var(--hh-hair), var(--hh-hair)) center / 1px 100% no-repeat; }
      .hh-cell.empty { background: transparent; }
      /* C / VC: desktop = in the side gutter, shown on row hover / keyboard focus, or all at once with "Set C/VC" */
      .hh-cv { display: inline-flex; flex-direction: column; justify-content: center; gap: 3px; flex-shrink: 0; }
      .hh-cv button { width: 26px; height: 18px; padding: 0; border-radius: 5px; border: 1px solid var(--border-strong); background: rgba(var(--th-ink, 255, 255, 255), 0.03); color: var(--text-secondary); font: 800 9.5px var(--sans); cursor: pointer; transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease; }
      .hh-cv button.on.c { background: var(--warn); border-color: var(--warn); color: var(--th-on-signal, #161004); }
      .hh-cv button.on.v { background: var(--accent); border-color: var(--accent); color: #fff; }
      @media (hover: hover) { .hh-cv button:not(.on):hover { border-color: rgba(var(--th-ink, 255, 255, 255), 0.3); color: var(--text-primary); } }
      .hh-cv button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      @media (min-width: 761px) {
        .hh-cv { position: absolute; top: 0; bottom: 0; opacity: 0; transition: opacity 140ms ease; }
        .hh-cell.b .hh-cv { right: -32px; } .hh-cell.a .hh-cv { left: -32px; }
        .hh-cv.ghost { display: none; }
        .hh-row:hover .hh-cv, .hh-cv:focus-within, .hh-league.cv-on .hh-cv { opacity: 1; }
      }
      @media (min-width: 761px) and (hover: none) { .hh-cv { opacity: 1; } }
      /* League tools: Set C/VC, Pin to Live, settings cog. The league/team edit panel hides behind the cog. */
      .hh-names { display: none; }
      .hh-league.edit-on .hh-names { display: flex; padding: 10px 12px; border-radius: 10px; background: rgba(var(--th-ink, 255, 255, 255), 0.025); border: 1px solid var(--border-subtle); }
      .hh-tools { display: flex; justify-content: flex-end; align-items: center; gap: 6px; margin: -2px 0 4px; }
      .hh-tools button { height: 26px; padding: 0 10px; font-size: 11.5px; display: inline-flex; align-items: center; }
      .hh-tools .hh-cog { width: 28px; padding: 0; justify-content: center; color: var(--text-tertiary); }
      .hh-tools .hh-cog.on, .hh-tools .hh-pin.on, .hh-tools .hh-cvset.on { color: var(--th-on-tint, #fff); border-color: rgba(var(--th-indigo-rgb, 110, 123, 242), 0.55); background: rgba(var(--th-indigo-rgb, 110, 123, 242), 0.22); }
      .hh-tools .hh-pin { gap: 5px; color: var(--text-secondary); }
      .hh-tools .hh-cvset { color: var(--text-secondary); }
      .hh-nmb { padding: 0; border: 0; background: none; color: inherit; font: inherit; cursor: pointer; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: inherit; }
      @media (hover: hover) { .hh-nmb:hover { text-decoration: underline; text-underline-offset: 2px; text-decoration-color: var(--text-tertiary); } }
      .hh-nmb:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 3px; }
      .hh-foot { margin: 10px 4px 0; font-size: 11.5px; color: var(--text-tertiary); line-height: 1.5; text-wrap: pretty; }
      .hh-sbtn { display: inline-flex; align-items: center; gap: 6px; }
      .hh-sbl { font-size: 11.5px; color: var(--text-tertiary); }
      .hh-pick { height: 30px; max-width: 160px; border-radius: 7px; background: var(--bg-elevated); color: var(--text-secondary); border: 1px solid var(--border-default); font: 12px var(--sans); }
      /* Mid-width screens: a little tighter in the middle */
      @media (min-width: 761px) and (max-width: 1100px) {
        .hh-league, .hh-grid { --hh-cols: minmax(0, 1fr) 58px 66px 28px 66px 58px minmax(0, 1fr); }
        .hh-board, .hh-grid { padding: 0 30px; }
        .hh-cell { gap: 8px; }
        .hh-nm { font-size: 13px; }
        .hh-subline { font-size: 11px; gap: 5px; }
        .hh-subline .sc-chip { height: 19px; padding: 0 5px; gap: 5px; font-size: 11px; }
        .hh-subline .sc-chip .ck { font-size: 11px; padding-left: 5px; }
        .hh-gcol .sc-tile { min-width: 46px; padding: 4px 4px 3px; }
      }
      @media (max-width: 760px) {
        .hh-wrap { padding: 10px; gap: 10px; }
        .hh-league { padding: 4px 10px 12px; }
        .hh-board, .hh-grid { padding: 0; }
        /* scoreboard: names + games left on the outside, totals around the dash underneath */
        .hh-sbr { grid-template-columns: minmax(0, 1fr) 16px minmax(0, 1fr); row-gap: 6px; padding-bottom: 10px; }
        .hh-who.a { grid-column: 1; grid-row: 1; } .hh-who.b { grid-column: 3; grid-row: 1; }
        .hh-tot.a { grid-column: 1; grid-row: 2; } .hh-tot.b { grid-column: 3; grid-row: 2; }
        .hh-dash { grid-column: 2; grid-row: 2; height: 24px; font-size: 18px; }
        .hh-tot > b { font-size: 24px; } .hh-tot small { font-size: 11.5px; } .hh-tot small b { font-size: 13px; }
        .hh-games { font-size: 11.5px; } .hh-games b { font-size: 12.5px; }
        .hh-mid { min-width: 110px; padding: 6px 16px 7px; } .hh-pct { font-size: 22px; } .hh-bar { width: 72px; }
        /* rows: the THIS GAME tiles step aside, scores keep the middle */
        .hh-row { grid-template-columns: minmax(0, 1fr) 50px 1px 50px minmax(0, 1fr); min-height: 46px; }
        .hh-gcol { display: none; }
        .hh-sc.a { padding-right: 7px; } .hh-sc.b { padding-left: 7px; }
        .hh-sc b { font-size: 15px; } .hh-sc small { font-size: 10.5px; } .hh-sc.pre b { font-size: 13px; }
        .hh-spine { background: var(--hh-hair); }
        /* bands: counts at the edges, the label once in the middle */
        .hh-band { grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); gap: 4px; margin-top: 12px; font-size: 10px; }
        .hh-bc.a { grid-column: 1; text-align: left; padding: 0; } .hh-bl.a { grid-column: 2; } .hh-bc.b { grid-column: 3; text-align: right; padding: 0; }
        .hh-bl.b { display: none; }
        .hh-bl { font-size: 10px; }
        .hh-cell { gap: 6px; padding: 4px 0; }
        .hh-av img, .hh-av > * { width: 24px !important; height: 24px !important; }
        .hh-full { display: none; } .hh-short { display: inline; }
        .hh-nm { font-size: 12px; gap: 4px; }
        .hh-pn { gap: 2px; }
        .hh-subline { font-size: 10px; gap: 4px; min-height: 16px; }
        .hh-pill { height: 14px; font-size: 8.5px; padding: 0 3px; }
        .hh-subline .sc-chip { height: 16px; padding: 0 4px; gap: 4px; font-size: 9.5px; }
        .hh-subline .sc-chip .lb { display: none; }
        .hh-subline .sc-chip .ck { font-size: 9.5px; padding-left: 0; margin-left: 0; border-left: none; }
        .hh-subline .sc-chip .dot { width: 5px; height: 5px; }
        .hh-subline .sc-ock { font-size: 9.5px; }
        /* C / VC beside the photo, only with "Set C/VC" on */
        .hh-cv { display: none; }
        .hh-league.cv-on .hh-cv { display: inline-flex; }
        .hh-league.cv-on .hh-subline, .hh-league.cv-on .hh-nm .hh-c, .hh-league.cv-on .hh-nm .hh-vc { display: none; }
        .hh-cv.ghost { width: 28px; }
        .hh-cv button { width: 28px; height: 22px; }
        .hh-names { display: none !important; }
        .hh-league.edit-on .hh-names { display: grid !important; grid-template-columns: 1fr 1fr; gap: 8px; }
        .hh-tools { justify-content: flex-end; margin: 0 0 6px; }
        .hh-tools button { height: 32px; font-size: 12px; }
        .hh-tools .hh-cog { width: 36px; height: 32px; }
        .hh-names label { flex-direction: column; align-items: stretch; gap: 3px; font-size: 11px; }
        .hh-names input { width: 100%; }
        .hh-acts { grid-column: 1 / -1; margin-left: 0; }
        .hh-gw { display: none; }
        .hh-st.has-next, .hh-dot:has(+ .hh-st.has-next), .hh-cell.b .hh-st.has-next + .hh-dot { display: none; } /* phones: the next game says more than "2 left" in the space */
        .hh-sum { font-size: 12.5px; }
      }`;
    document.head.appendChild(s);
  }

  function primarySummary() {
    const rv = R();
    if (!rv) return null;
    const me = rv.mine();
    if (!me) return null;
    const mineList = leagues.filter((x) => !isWatch(x) && x.opp);
    if (!mineList.length) return null;
    const ordered = [
      ...mineList.filter((x) => x.id === pinnedId),
      ...mineList.filter((x) => x.id !== pinnedId && x.open),
      ...mineList.filter((x) => x.id !== pinnedId && !x.open)
    ];
    let l = null, B = null;
    for (const cand of ordered) {
      const stats = sideStats(cand.opp);
      if (stats) { l = cand; B = stats; break; }
    }
    if (!l || !B) return null;
    const sim = rv.winChance(me, B);
    const started = !!(me.started || B.started);
    const gl = [gamesInfo(me), gamesInfo(B)];
    const over = started && gl[0].left === 0 && gl[1].left === 0;
    const pct = Math.min(99, Math.max(1, Math.round(sim.p * 100)));
    const tone = over ? (me.finish > B.finish ? "win" : me.finish < B.finish ? "lose" : "even") : pct >= 60 ? "win" : pct <= 40 ? "lose" : "even";
    const result = me.finish > B.finish ? "Won" : me.finish < B.finish ? "Lost" : "Draw";
    return { id: l.id, leagueName: l.name, oppName: l.oppName || "Opponent",
      count: mineList.length, idx: mineList.indexOf(l) + 1, pinned: l.id === pinnedId,
      mySoFar: me.soFar, myFinish: me.finish, myProj: me.proj,
      oppSoFar: B.soFar, oppFinish: B.finish, oppProj: B.proj,
      started, over, pct, tone, result };
  }

  function init() {
    if (!window.SCHOOPS) return;
    load();
    css();
    document.addEventListener("click", onClick);
    document.addEventListener("change", onChange);
    document.addEventListener("keydown", onKey);
    window.SchoopsH2H = { render, gridHtml, primarySummary, pinnedId: () => pinnedId, pin: pinLeague, cyclePin: cyclePinned, count: () => leagues.filter((l) => !isWatch(l) && l.opp).length, leagues: () => leagues.slice() };
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
