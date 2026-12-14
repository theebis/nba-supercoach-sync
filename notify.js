/* SCHOOPS: in-app notifications
 * A bell (sidebar top on desktop, header on phones) with an unread count and a panel of alerts.
 * Two sources, both worked out in this browser (no accounts, no server):
 *  1. Since your last visit: compares your squad + watchlist against what you saw last time
 *     (injury changes, big projection moves), and notices when a new round has started.
 *  2. Live, while the site is open: big games, notable final scores and DNPs for your squad,
 *     from the Live tracker. Live alerts also pop up briefly in the corner.
 * No spam: only your players (watchlist too for injuries), one alert per player per game per kind,
 * only clearly notable results, at most 40 kept, and live alerts can be switched off.
 */
(function () {
  "use strict";

  const KEY = "schoops_notify_v1";
  const MAX_ITEMS = 40;
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch (err) { return null; } };
  const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (err) {} };

  // items: newest first. snap: what each tracked player looked like last time. sent: one-off keys already used.
  const rawStore = load();
  let store = (rawStore && typeof rawStore === "object" && !Array.isArray(rawStore))
    ? {
        items: Array.isArray(rawStore.items) ? rawStore.items : [],
        snap: rawStore.snap && typeof rawStore.snap === "object" ? rawStore.snap : null,
        round: rawStore.round ?? null,
        sent: rawStore.sent && typeof rawStore.sent === "object" && !Array.isArray(rawStore.sent) ? rawStore.sent : {},
        live: rawStore.live !== undefined ? !!rawStore.live : true,
        lastOpen: Number.isFinite(rawStore.lastOpen) ? rawStore.lastOpen : 0,
      }
    : { items: [], snap: null, round: null, sent: {}, live: true, lastOpen: 0 };
  let open = false;
  let liveRuns = 0;          // first live check of a visit: catch up quietly (panel only, no pop-ups)
  let firstEver = !store.snap; // brand-new visitor: start with a clean slate

  const isOut = (s) => !!s && /^(out|susp|doubt)/i.test(String(s));
  const injLabel = (s) => {
    if (!s) return "";
    const low = String(s).toLowerCase();
    if (low.startsWith("out")) return "OUT";
    if (low.startsWith("susp")) return "SUSP";
    if (low.startsWith("doubt")) return "DOUBTFUL";
    if (low.startsWith("question")) return "Questionable";
    if (low.startsWith("prob")) return "Probable";
    return low.includes("day") ? "day-to-day" : String(s);
  };
  // Official 15-min NBA injury report overrides ESPN for the player's next game
  function effectiveInj(p) {
    if (!p) return "";
    const off = String(p.injuryOfficial || "").trim();
    if (off) return /^available$/i.test(off) ? "" : off;
    return p.injuryStatus || "";
  }
  function effectiveDet(p) {
    if (!p) return "";
    const off = String(p.injuryOfficial || "").trim();
    if (off && !/^available$/i.test(off)) {
      return p.injuryOfficialReason ? `NBA official: ${p.injuryOfficialReason}` : (p.injuryDetail || p.injury || "NBA official injury report");
    }
    return p.injuryDetail || p.injury || "";
  }
  function lateOutSeverity(p) {
    if (!p) return null;
    const off = String(p.injuryOfficial || "").trim().toLowerCase();
    if (off) return off === "out" ? "out" : off === "doubtful" ? "doubtful" : null;
    const st = String(p.injuryStatus || "").toLowerCase();
    const note = String(p.injuryNote || "").toLowerCase();
    if (!st.startsWith("out") && (note === "clear" || note === "past")) return null;
    const sched = Number(p.games) || 0;
    if (sched > 0 && p.expGames !== null && p.expGames !== undefined && Number(p.expGames) > sched - 0.5) return null;
    if (st.startsWith("out") || /^susp/i.test(st)) return "out";
    if (/doubtful/i.test(String(p.injuryDetail || p.injury || ""))) return "doubtful";
    return null;
  }
  function activeLateOuts(state) {
    const S = window.SCHOOPS;
    if (!S || !state || state.isHistorical || state.round !== state.liveRound) return [];
    const RL = S.roundLock;
    const slots = state.court && state.court.slots;
    const byId = state.computedById || {};
    if (!slots) return [];
    const canFill = (player, slotKey) => {
      if (window.SchoopsCourt && window.SchoopsCourt.canFillSlot) return window.SchoopsCourt.canFillSlot(player, slotKey);
      const need = String(slotKey || "").replace(/^B_/, "").replace(/\d+$/, "");
      return need === "FLX" || String((player && player.pos) || "").split("/").includes(need);
    };
    const benchEntries = Object.entries(slots)
      .filter(([k, id]) => id && k.startsWith("B_") && byId[id])
      .map(([k, id]) => [k, byId[id]]);
    const out = [];
    Object.entries(slots).forEach(([slot, id]) => {
      if (!id || slot.startsWith("B_")) return;
      const p = byId[id];
      if (!p) return;
      if (RL && RL.isLocked && RL.isLocked(p)) return; // already locked for this round
      if (!(Number(p.games) > 0)) return;
      const sev = lateOutSeverity(p);
      if (!sev) return;
      const swap = benchEntries
        .filter(([bSlot, b]) => (!RL || !RL.isLocked || !RL.isLocked(b)) && !lateOutSeverity(b) && canFill(b, slot) && canFill(p, bSlot))
        .sort(([, a], [, b]) => (Number(b.proj) || 0) - (Number(a.proj) || 0))[0];
      // Late-Out Lifeline (6 Dec 2026): best still-unlocked 1-trade replacement when trading beats the bench swap by 5+ pts
      const tl = state.tradeLab || {};
      const noTrades = tl.tradesLeft !== undefined && tl.tradesLeft !== null && tl.tradesLeft !== "" && Number(tl.tradesLeft) === 0;
      const bank = (Number(tl.bankM) || 0) * 1e6;
      const budget = (Number(p.price) || 0) + bank;
      const bestTrade = noTrades ? null : (Object.values(byId)
        .filter((c) => c && !c.inSquad && !c.isInactive && !c.isLikelyDnp && !c.isFringeDnp && (Number(c.games) || 0) > 0
          && !lateOutSeverity(c) && (!RL || !RL.isLocked || !RL.isLocked(c)) && (Number(c.price) || 0) <= budget && canFill(c, slot))
        .sort((a, b) => (Number(b.proj) || 0) - (Number(a.proj) || 0))[0] || null);
      const swapProj = swap ? (Number(swap[1].proj) || 0) : 0;
      const h3 = (x) => {
        if (typeof x.pts3 === "number") return x.pts3;
        const h = S.horizon ? S.horizon(x) : null;
        return h ? (Number(h.r0) || 0) + (Number(h.r1) || 0) + (Number(h.r2) || 0) : null;
      };
      const d3Val = bestTrade && h3(bestTrade) !== null && h3(p) !== null ? Math.round(h3(bestTrade) - h3(p)) : null;
      const trade = bestTrade && (Number(bestTrade.proj) || 0) >= swapProj + 5 ? { player: bestTrade, d3: d3Val } : null;
      out.push({
        slot,
        player: p,
        severity: sev,
        isCap: state.court && String(state.court.captainId) === String(p.id),
        detail: effectiveDet(p),
        swap: swap ? { slot: swap[0], player: swap[1] } : null,
        trade
      });
    });
    return out;
  }

  function injectStyles() {
    const st = document.createElement("style");
    st.textContent = `
      .nt-bell { position: relative; width: 30px; height: 30px; display: inline-flex; align-items: center; justify-content: center; border-radius: 8px;
        border: 1px solid var(--border-subtle); background: transparent; color: var(--text-secondary); cursor: pointer; flex-shrink: 0;
        transition: color 120ms ease, background-color 120ms ease, border-color 120ms ease, transform 160ms var(--ease-press); }
      .nt-bell svg { width: 15px; height: 15px; }
      .nt-bell:active { transform: scale(0.95); }
      @media (hover: hover) { .nt-bell:hover { color: var(--text-primary); background: var(--bg-hover); border-color: var(--border-default); } }
      .nt-bell:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      .nt-bell.has-new { color: var(--text-primary); }
      .nt-count { position: absolute; top: -5px; right: -6px; min-width: 17px; height: 17px; padding: 0 4px; border-radius: 999px; background: var(--neg);
        color: #fff; font-size: 10px; font-weight: 700; line-height: 17px; text-align: center; font-family: var(--mono); box-shadow: 0 0 0 2px var(--bg-shell); }
      .nt-count[hidden] { display: none; }
      .nt-bell-m { display: none; }
      @media (max-width: 760px) { .nt-bell-m { display: inline-flex; margin-left: auto; } }
      .nt-bell-lab { width: 34px; height: 34px; border: 0; border-radius: 8px; color: var(--ink-2, var(--text-secondary)); }
      .nt-bell-lab svg { width: 17px; height: 17px; }
      @media (hover: hover) { .nt-bell-lab:hover { color: var(--ink, var(--text-primary)); background: var(--hov, var(--bg-hover)); border-color: transparent; } }
      .nt-bell-lab .nt-count { top: -1px; right: -3px; box-shadow: 0 0 0 2px var(--surface, var(--bg-shell)); }
      @media (max-width: 760px) { .nt-bell-lab { display: none; } }

      .nt-panel { position: fixed; z-index: 400; top: 12px; left: 12px; width: min(400px, calc(100vw - 24px)); max-height: min(640px, calc(100vh - 24px));
        display: flex; flex-direction: column; border-radius: 12px; background: var(--th-card, #16161A); box-shadow: var(--shadow-popover); overflow: hidden;
        opacity: 0; transform: translateY(-4px) scale(0.98); transform-origin: top left; pointer-events: none;
        transition: opacity 140ms ease, transform 180ms var(--ease-out); }
      .nt-panel.open { opacity: 1; transform: none; pointer-events: auto; }
      @media (prefers-reduced-motion: reduce) { .nt-panel { transition: opacity 120ms ease; transform: none; } }
      .nt-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 14px; border-bottom: 1px solid var(--border-subtle); }
      .nt-title { font-size: 13.5px; font-weight: 600; color: var(--text-primary); }
      .nt-head-btns { display: flex; align-items: center; gap: 4px; }
      .nt-link { height: 26px; padding: 0 8px; border: none; border-radius: 6px; background: transparent; color: var(--text-secondary); font-size: 11.5px; cursor: pointer; white-space: nowrap; transition: color 120ms ease, background-color 120ms ease; }
      @media (hover: hover) { .nt-link:hover { color: var(--text-primary); background: var(--bg-hover); } }
      .nt-link:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      .nt-body { overflow-y: auto; overscroll-behavior: contain; padding: 4px 0 8px; }
      .nt-sec { padding: 10px 14px 4px; font-size: 11px; font-weight: 600; color: var(--text-tertiary); }
      .nt-item { width: 100%; display: grid; grid-template-columns: 30px minmax(0, 1fr); gap: 10px; align-items: start; padding: 9px 14px; border: none;
        background: transparent; color: var(--text-primary); text-align: left; cursor: pointer; transition: background-color 100ms ease; }
      @media (hover: hover) { .nt-item:hover { background: var(--bg-hover); } }
      .nt-item:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
      .nt-item.unread { background: rgba(var(--th-indigo-rgb, 110, 123, 242), 0.06); }
      .nt-late { margin: 6px 12px 4px; padding: 10px 11px; border-radius: 9px; background: rgba(var(--th-red-rgb, 248, 113, 113), 0.09); border: 1px solid rgba(var(--th-red-rgb, 248, 113, 113), 0.28); display: flex; flex-direction: column; gap: 7px; }
      .nt-late-top { display: flex; align-items: flex-start; gap: 9px; }
      .nt-late-txt { font-size: 12px; line-height: 1.4; color: var(--text-primary); }
      .nt-late-txt b { font-weight: 650; }
      .nt-late-tag { display: inline-block; padding: 0 5px; border-radius: 4px; background: rgba(var(--th-red-rgb, 248, 113, 113), 0.2); color: var(--neg-soft); font-size: 10px; font-weight: 700; letter-spacing: 0.02em; margin-left: 4px; vertical-align: 1px; }
      .nt-late-sub { font-size: 11px; color: var(--text-secondary); margin-top: 2px; }
      .nt-late-acts { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
      .nt-swap-btn { height: 27px; padding: 0 10px; border-radius: 6px; border: 1px solid rgba(var(--th-mint-rgb, 52, 211, 153), 0.45); background: rgba(var(--th-mint-rgb, 34, 197, 139), 0.16); color: var(--pos-bright); font-size: 11.5px; font-weight: 600; cursor: pointer; transition: background-color 120ms ease, transform 140ms ease; }
      @media (hover: hover) { .nt-swap-btn:hover { background: rgba(var(--th-mint-rgb, 34, 197, 139), 0.26); } }
      .nt-swap-btn:active { transform: scale(0.97); }
      .nt-late-note { font-size: 10.5px; color: var(--text-tertiary); }
      .nt-ico { width: 30px; height: 30px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; font-size: 13px; flex-shrink: 0; position: relative; }
      .nt-ico .sc-avatar { width: 30px !important; height: 30px !important; }
      .nt-ico i { position: absolute; right: -3px; bottom: -3px; width: 14px; height: 14px; border-radius: 50%; border: 2px solid var(--th-card, #16161A); }
      .nt-k-injury i, .nt-k-dnp i { background: var(--warn-bright); }
      .nt-k-cleared i, .nt-k-hot i, .nt-k-good i, .nt-k-up i { background: var(--pos-bright); }
      .nt-k-down i, .nt-k-bad i { background: var(--neg-soft); }
      .nt-k-round { background: var(--accent-soft); color: var(--th-accent-ink, #A5AEFF); font-weight: 700; font-size: 11px; }
      .nt-k-round i { display: none; }
      .nt-text { font-size: 12.5px; line-height: 1.45; color: var(--text-primary); text-wrap: pretty; }
      .nt-text b { font-weight: 600; }
      .nt-sub { font-size: 11.5px; line-height: 1.4; color: var(--text-secondary); margin-top: 2px; text-wrap: pretty; }
      .nt-time { font-size: 10.5px; color: var(--text-tertiary); margin-top: 3px; font-family: var(--mono); }
      .nt-empty { padding: 22px 16px; font-size: 12.5px; line-height: 1.5; color: var(--text-tertiary); text-align: center; }
      .nt-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 14px; border-top: 1px solid var(--border-subtle); font-size: 11.5px; color: var(--text-secondary); }
      .nt-sw { width: 30px; height: 18px; border-radius: 999px; border: none; background: rgba(var(--th-ink, 255, 255, 255), 0.14); position: relative; cursor: pointer; flex-shrink: 0; transition: background-color 150ms ease; }
      .nt-sw::after { content: ""; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: #fff; transition: transform 160ms var(--ease-out); }
      .nt-sw.on { background: var(--pos); }
      .nt-sw.on::after { transform: translateX(12px); }
      .nt-sw:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

      .nt-toasts { position: fixed; z-index: 450; right: 16px; bottom: 16px; display: flex; flex-direction: column; gap: 8px; pointer-events: none; }
      .nt-toast { width: min(340px, calc(100vw - 32px)); display: grid; grid-template-columns: 30px minmax(0, 1fr); gap: 10px; align-items: start; padding: 11px 12px;
        border-radius: 10px; background: var(--th-raise, #1C1C22); box-shadow: var(--shadow-popover); pointer-events: auto; cursor: pointer;
        opacity: 0; transform: translateY(8px); transition: opacity 180ms ease, transform 220ms var(--ease-out); }
      .nt-toast.show { opacity: 1; transform: none; }
      @media (prefers-reduced-motion: reduce) { .nt-toast { transform: none; } }
    `;
    document.head.appendChild(st);
  }

  const BELL = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>`;

  // ---------- making notifications ----------
  function add(item, toast) {
    if (item.key) {
      if (store.sent[item.key]) return;
      store.sent[item.key] = Date.now();
    }
    store.items.unshift({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, t: Date.now(), read: false, ...item });
    store.items = store.items.slice(0, MAX_ITEMS);
    if (toast) showToast(store.items[0]);
  }

  // His team's first tip-off of the round has passed (SCHOOPS.roundLock)
  const isLocked = (p) => { const RL = window.SCHOOPS && window.SCHOOPS.roundLock; return !!(RL && RL.isLocked && RL.isLocked(p)); };

  // Players worth tracking: your squad (everything) and watchlist (injuries only)
  function tracked(state) {
    const out = {};
    Object.values(state.computedById || {}).forEach((p) => {
      if (p.inSquad || p.inWatchlist) out[p.id] = { name: p.name, inj: effectiveInj(p), det: effectiveDet(p), proj: p.proj || 0, squad: !!p.inSquad, locked: isLocked(p) };
    });
    return out;
  }

  // 1. Since your last visit (runs once the live round's data has loaded)
  function diffSinceLastVisit(state) {
    if (state.isHistorical || state.round !== state.liveRound) return;
    const now = tracked(state);
    const S = window.SCHOOPS;

    // New round
    if (store.round && state.round > store.round) {
      const w = S.tradeWindow ? S.tradeWindow() : null;
      const lock = w && w.open && w.lockMs ? ` Trades lock ${new Date(w.lockMs).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}.` : "";
      const squad = Object.values(state.computedById).filter((p) => p.inSquad);
      add({ kind: "round", key: `round-${state.round}`, label: `R${state.round}`,
        lead: `Round ${state.round}`, tail: ` has started. Prices from Round ${state.round - 1} are in.`,
        sub: squad.length ? `Your squad is now worth ${S.formatPriceM(squad.reduce((s, p) => s + p.price, 0))}.${lock}` : lock.trim() });
    }

    if (store.snap) {
      Object.entries(now).forEach(([id, cur]) => {
        const was = store.snap[id];
        if (!was) return;
        // Injury changes
        if (cur.inj !== was.inj) {
          if (cur.inj && !was.inj) add({ kind: "injury", pid: id, key: `inj-${id}-${cur.inj}-${state.round}`, lead: cur.name, tail: ` is ${injLabel(cur.inj)}.`, sub: cur.det });
          else if (!cur.inj && was.inj) add({ kind: "cleared", pid: id, key: `clr-${id}-${Math.floor(Date.now() / 864e5)}`, lead: cur.name, tail: " is off the injury report." });
          else add({ kind: isOut(cur.inj) ? "injury" : "cleared", pid: id, key: `inj-${id}-${cur.inj}-${state.round}`,
            lead: cur.name, tail: ` ${isOut(cur.inj) ? "downgraded to" : "upgraded to"} ${injLabel(cur.inj)}.`, sub: cur.det });
        }
        // Big projection moves for your squad (same round only), and only before his first tip-off. After it, his
        // projection is frozen and p.proj moves with live scores (it depends on whether ESPN has loaded yet), so
        // comparing visits gave false alarms (4 Dec: "Peterson dropped to 60 (was 75)" while heading for 72).
        // Live alerts and "heading for" cover a round in progress.
        if (cur.squad && !cur.locked && !was.locked && store.round === state.round && was.proj > 0) {
          const d = cur.proj - was.proj;
          if (Math.abs(d) >= Math.max(10, was.proj * 0.2)) {
            add({ kind: d > 0 ? "up" : "down", pid: id, key: `proj-${id}-${state.round}-${cur.proj}`,
              lead: cur.name, tail: `'s projection ${d > 0 ? "jumped" : "dropped"} to ${cur.proj} (was ${was.proj}).`,
              sub: d < 0 && cur.inj ? "Fewer games expected with his injury." : "" });
          }
        }
      });
    }
    store.snap = now;
    store.round = state.round;
    persist();
    paint();
  }

  // 2. Live, from the Live tracker
  function checkLive() {
    const L = window.SchoopsLive;
    const S = window.SCHOOPS;
    if (!L || !L.ready() || !S) return;
    const state = S.getState();
    const squad = Object.values(state.computedById || {}).filter((p) => p.inSquad);
    let changed = false;
    const pop = liveRuns > 0 && store.live;
    const silent = firstEver && liveRuns === 0;
    liveRuns++;
    squad.forEach((p) => {
      // "He was projected X a game" = as it stood at his first tip-off (the same frozen number My Squad, Live and the
      // profile compare against), not today's forecast, which can move after the round has started (4 Dec sweep)
      const RL = S.roundLock, fz = RL && RL.frozen ? RL.frozen(p) : p;
      const ppg = fz.frozen && p.lock
        ? (p.projIsOurs && p.lock.exp_ppg != null ? Number(p.lock.exp_ppg) : (fz.proj || 0) / Math.max(1, Number(fz.expGames || p.games) || 1))
        : (p.expPpg !== null && p.expPpg !== undefined) ? Number(p.expPpg) : (p.proj && (p.expGames || p.games) ? p.proj / (p.expGames || p.games) : 0);
      (L.games(p.id) || []).forEach((g) => {
        const base = `${g.eventId}-${p.id}`;
        if (g.state === "in" && g.played && ppg > 0 && g.sc >= ppg + 12 && g.sc >= ppg * 1.35) {
          if (silent) { store.sent[`hot-${base}`] = Date.now(); }
          else if (!store.sent[`hot-${base}`] && store.live) {
            add({ kind: "hot", pid: p.id, key: `hot-${base}`, lead: p.name, tail: ` is on fire: ${g.sc} SC already vs ${g.vs}.`, sub: `${g.detail} he averages about ${Math.round(ppg)} a game.` }, pop);
            changed = true;
          }
        }
        if (g.state === "post" && !store.sent[`fin-${base}`]) {
          if (silent) { store.sent[`fin-${base}`] = Date.now(); }
          else if (g.dnp) {
            add({ kind: "dnp", pid: p.id, key: `fin-${base}`, lead: p.name, tail: ` didn't play vs ${g.vs}.`, sub: g.reason || "" }, pop);
            changed = true;
          } else if (g.played && ppg > 0 && Math.abs(g.sc - ppg) >= Math.max(15, ppg * 0.4)) {
            const good = g.sc > ppg;
            add({ kind: good ? "good" : "bad", pid: p.id, key: `fin-${base}`, lead: p.name, tail: ` finished with ${g.sc} SC vs ${g.vs}.`, sub: `${good ? "Well above" : "Well below"} the ${Math.round(ppg)} he was projected per game.` }, pop);
            changed = true;
          } else {
            store.sent[`fin-${base}`] = Date.now(); // ordinary game: nothing to say, but don't check again
          }
        }
      });
    });
    // Forget one-off keys older than three weeks
    const cutoff = Date.now() - 21 * 864e5;
    Object.keys(store.sent).forEach((k) => { if (store.sent[k] < cutoff) delete store.sent[k]; });
    if (changed) { persist(); paint(); } else persist();
  }

  // ---------- drawing ----------
  // Always escape, even if SCHOOPS isn't ready yet (the old fallback returned the raw string)
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
  function ago(t) {
    const m = Math.round((Date.now() - t) / 60000);
    if (m < 1) return "just now";
    if (m < 60) return `${m}m ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h}h ago`;
    return `${Math.round(h / 24)}d ago`;
  }
  function icon(it) {
    const S = window.SCHOOPS;
    const p = it.pid && S ? S.getState().computedById[it.pid] : null;
    if (it.kind === "round") return `<span class="nt-ico nt-k-round">${esc(it.label || "R")}</span>`;
    return `<span class="nt-ico nt-k-${esc(it.kind)}">${p ? S.renderAvatar(p, 30) : ""}<i></i></span>`;
  }
  // Build safe HTML at render time from structured fields (never trust raw HTML in localStorage).
  // New items: lead/tail/sub are plain text, escaped here. Legacy items (saved before Batch 3B) stored HTML in
  // `text`/`sub` with names already escaped (De&#39;Aaron); turn that back into plain text (tags dropped, entities
  // decoded) in an inert parsed document (nothing runs or loads), then escape it once.
  const isNew = (it) => it.lead !== undefined || it.tail !== undefined;
  function plain(s) {
    const str = String(s ?? "");
    if (!/[<&]/.test(str)) return str;
    try { return new DOMParser().parseFromString(str, "text/html").body.textContent || ""; }
    catch (e) { return str.replace(/<[^>]*>/g, ""); }
  }
  function formatBody(it) {
    if (isNew(it)) return `${it.lead ? `<b>${esc(it.lead)}</b>` : ""}${esc(it.tail || "")}`;
    return esc(plain(it.text || ""));
  }
  function formatSub(it) {
    if (!it.sub) return "";
    return `<span class="nt-sub" style="display:block">${esc(isNew(it) ? it.sub : plain(it.sub))}</span>`;
  }
  function itemHtml(it) {
    return `<button type="button" class="nt-item ${it.read ? "" : "unread"}" data-nt-id="${esc(it.id)}">
      ${icon(it)}
      <span><span class="nt-text">${formatBody(it)}</span>${formatSub(it)}<span class="nt-time" style="display:block">${ago(it.t)}</span></span>
    </button>`;
  }

  function lateOutHtml(lo) {
    const S = window.SCHOOPS;
    const tag = lo.severity === "out" ? "OUT" : "DOUBT";
    const sub = [lo.detail, lo.isCap ? "He's your captain, pick a new C or VC doubles." : ""].filter(Boolean).join(" ");
    const swapBtn = lo.swap
      ? `<button type="button" class="nt-swap-btn" data-nt-swap="${esc(lo.slot)}|${esc(lo.swap.slot)}">Swap in ${esc(lo.swap.player.name)} (${Math.round(lo.swap.player.proj || 0)} proj)</button>`
      : `<span class="nt-late-note">No eligible unlocked bench player available.</span>`;
    const tradeRow = lo.trade
      ? `<div class="nt-late-acts"><span class="nt-late-note">Or trade for <b>${esc(lo.trade.player.name)}</b> (${Math.round(lo.trade.player.proj || 0)} proj${lo.trade.d3 !== null ? `, ${lo.trade.d3 >= 0 ? "+" : "−"}${Math.abs(lo.trade.d3)} over 3 rds` : ""})</span><button type="button" class="nt-link" data-nt-trade-out="${esc(lo.player.id)}">Trade Advisor →</button></div>`
      : "";
    return `<div class="nt-late">
      <div class="nt-late-top">
        <span class="nt-ico nt-k-injury">${S.renderAvatar(lo.player, 30)}<i></i></span>
        <div class="nt-late-txt"><b>${esc(lo.player.name)}</b><span class="nt-late-tag">${tag}</span> before tip-off${sub ? `<div class="nt-late-sub">${esc(sub)}</div>` : ""}</div>
      </div>
      <div class="nt-late-acts">${swapBtn}<button type="button" class="nt-link" data-nt-open-court>My Squad →</button></div>
      ${tradeRow}
    </div>`;
  }

  function paint() {
    const st = window.SCHOOPS ? window.SCHOOPS.getState() : null;
    const lateOuts = st ? activeLateOuts(st) : [];
    const unread = store.items.filter((i) => !i.read).length + lateOuts.length;
    document.querySelectorAll(".nt-count").forEach((el) => { el.hidden = !unread; el.textContent = unread > 9 ? "9+" : String(unread); });
    document.querySelectorAll(".nt-bell").forEach((b) => {
      b.classList.toggle("has-new", unread > 0);
      b.setAttribute("aria-label", unread ? `Notifications, ${unread} new` : "Notifications");
    });
    const panel = document.getElementById("ntPanel");
    if (!panel || !open) return;
    const fresh = store.items.filter((i) => i.t > store.lastOpen);
    const older = store.items.filter((i) => i.t <= store.lastOpen);
    const hasSquad = Object.values((st && st.computedById) || {}).some((p) => p.inSquad);
    panel.innerHTML = `
      <div class="nt-head">
        <span class="nt-title">Notifications</span>
        <span class="nt-head-btns">
          ${store.items.length ? `<button type="button" class="nt-link" data-nt-clear>Clear all</button>` : ""}
          <button type="button" class="nt-link" data-nt-close aria-label="Close notifications">Close</button>
        </span>
      </div>
      <div class="nt-body">
        ${lateOuts.length ? `<div class="nt-sec">Late out before tip-off</div>${lateOuts.map(lateOutHtml).join("")}` : ""}
        ${!store.items.length && !lateOuts.length ? `<div class="nt-empty">${hasSquad
          ? "Nothing yet. You'll see injury news for your players, big games while they're on, and what changed since your last visit."
          : "Add your squad in My Squad and this is where injury news, big games and round updates for your players will show up."}</div>` : ""}
        ${fresh.length ? `<div class="nt-sec">New since you last looked</div>${fresh.map(itemHtml).join("")}` : ""}
        ${older.length ? `<div class="nt-sec">Earlier</div>${older.map(itemHtml).join("")}` : ""}
      </div>
      <div class="nt-foot">
        <span>Live game alerts (big games, DNPs)</span>
        <button type="button" class="nt-sw ${store.live ? "on" : ""}" data-nt-live role="switch" aria-checked="${store.live}" aria-label="Live game alerts"></button>
      </div>`;
  }

  function placePanel(trigger) {
    const panel = document.getElementById("ntPanel");
    const r = trigger.getBoundingClientRect();
    const w = panel.offsetWidth || 400;
    let left = Math.min(window.innerWidth - w - 12, Math.max(12, r.left));
    if (r.left > window.innerWidth / 2) left = Math.max(12, r.right - w);
    panel.style.left = `${left}px`;
    panel.style.top = `${Math.min(window.innerHeight - 120, r.bottom + 8)}px`;
    panel.style.transformOrigin = r.left > window.innerWidth / 2 ? "top right" : "top left";
  }

  function toggle(trigger) {
    open = !open;
    const panel = document.getElementById("ntPanel");
    if (open) {
      paint();
      placePanel(trigger);
      panel.classList.add("open");
      // Opening marks normal notifications read; unresolved late-outs keep the badge lit until swapped
      setTimeout(() => {
        store.items.forEach((i) => { i.read = true; });
        persist();
        const st = window.SCHOOPS ? window.SCHOOPS.getState() : null;
        const left = st ? activeLateOuts(st).length : 0;
        document.querySelectorAll(".nt-count").forEach((el) => { el.hidden = !left; el.textContent = left > 9 ? "9+" : String(left); });
      }, 600);
    } else {
      panel.classList.remove("open");
      store.lastOpen = Date.now();
      persist();
    }
  }

  function showToast(it) {
    const wrap = document.getElementById("ntToasts");
    if (!wrap) return;
    const el = document.createElement("div");
    el.className = "nt-toast";
    el.setAttribute("role", "status");
    el.dataset.ntId = it.id;
    el.innerHTML = `${icon(it)}<span><span class="nt-text">${formatBody(it)}</span>${formatSub(it)}</span>`;
    wrap.appendChild(el);
    while (wrap.children.length > 3) wrap.firstChild.remove();
    requestAnimationFrame(() => el.classList.add("show"));
    setTimeout(() => { el.classList.remove("show"); setTimeout(() => el.remove(), 260); }, 7000);
  }

  function openItem(id) {
    const it = store.items.find((i) => i.id === id);
    if (!it) return;
    it.read = true;
    persist();
    if (open) toggle(document.querySelector(".nt-bell"));
    if (it.pid && window.SCHOOPS.getState().computedById[it.pid]) window.SCHOOPS.openInspector(it.pid);
    paint();
  }

  // ---------- setup ----------
  function init() {
    if (!window.SCHOOPS) return;
    injectStyles();
    // Computers: in the SC Lab masthead, just left of Settings (the old sidebar is hidden there since the 3 Dec
    // redesign, which took the bell with it until 4 Dec). Pages without the masthead: the sidebar. Phone: the page header.
    const bellHtml = (cls) => `<button type="button" class="nt-bell ${cls}" id="ntBell" aria-label="Notifications" aria-haspopup="dialog" title="Notifications">${BELL}<span class="nt-count" hidden></span></button>`;
    const gear = document.querySelector("#labMast #labSettingsBtn");
    const top = document.querySelector(".sb-top");
    if (gear) gear.insertAdjacentHTML("beforebegin", bellHtml("nt-bell-lab"));
    else if (top) top.insertAdjacentHTML("beforeend", bellHtml(""));
    const vhLeft = document.querySelector(".vh-left");
    if (vhLeft) vhLeft.insertAdjacentHTML("beforeend", `<button type="button" class="nt-bell nt-bell-m" aria-label="Notifications" aria-haspopup="dialog">${BELL}<span class="nt-count" hidden></span></button>`);
    document.body.insertAdjacentHTML("beforeend", `<div class="nt-panel" id="ntPanel" role="dialog" aria-label="Notifications"></div><div class="nt-toasts" id="ntToasts" aria-live="polite"></div>`);

    document.addEventListener("click", (e) => {
      const bell = e.target.closest(".nt-bell");
      if (bell) { toggle(bell); return; }
      const t = e.target.closest(".nt-toast");
      if (t) { openItem(t.dataset.ntId); t.remove(); return; }
      const panel = document.getElementById("ntPanel");
      if (!open || !panel) return;
      if (!panel.contains(e.target)) { toggle(document.querySelector(".nt-bell")); return; }
      if (e.target.closest("[data-nt-close]")) { toggle(document.querySelector(".nt-bell")); return; }
      if (e.target.closest("[data-nt-clear]")) { store.items = []; persist(); paint(); return; }
      if (e.target.closest("[data-nt-live]")) { store.live = !store.live; persist(); paint(); return; }
      if (e.target.closest("[data-nt-open-court]")) { toggle(document.querySelector(".nt-bell")); window.SCHOOPS.setActiveNav("court"); return; }
      const trBtn = e.target.closest("[data-nt-trade-out]");
      if (trBtn) {
        toggle(document.querySelector(".nt-bell"));
        if (window.SchoopsAdvisor && window.SchoopsAdvisor.focusOut) window.SchoopsAdvisor.focusOut(trBtn.dataset.ntTradeOut);
        else window.SCHOOPS.setActiveNav("tradelab");
        return;
      }
      const sw = e.target.closest("[data-nt-swap]");
      if (sw) {
        const [slotA, slotB] = String(sw.dataset.ntSwap || "").split("|");
        const st = window.SCHOOPS.getState();
        const inId = st.court && st.court.slots && st.court.slots[slotB];
        const inP = inId && st.computedById && st.computedById[inId];
        if (window.SchoopsCourt && window.SchoopsCourt.swapSlots && window.SchoopsCourt.swapSlots(slotA, slotB, "Before late-out swap")) {
          add({ kind: "cleared", pid: inId || undefined, lead: inP ? `Swapped in ${inP.name}` : "Lineup swapped", tail: " in SCHOOPS.", sub: "Remember to make the same swap in SuperCoach before tip-off." }, true);
          persist();
          paint();
        }
        return;
      }
      const item = e.target.closest("[data-nt-id]");
      if (item) openItem(item.dataset.ntId);
    });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && open) toggle(document.querySelector(".nt-bell")); });

    // Diff once the live round's players are loaded, then follow the Live tracker
    let diffed = false;
    let snapTimer = null;
    window.SCHOOPS.onRender(() => {
      const st = window.SCHOOPS.getState();
      if (!st.computedById || !Object.keys(st.computedById).length || st.round !== st.liveRound || st.isHistorical) return;
      if (!diffed) { diffed = true; diffSinceLastVisit(st); return; }
      paint();
      // Keep "what you last saw" current (e.g. players added to your squad this visit)
      clearTimeout(snapTimer);
      snapTimer = setTimeout(() => { store.snap = tracked(window.SCHOOPS.getState()); persist(); }, 1000);
    });
    document.addEventListener("schoops:live", checkLive);
    paint();
  }

  window.SchoopsNotify = { add: (it, toast) => { add(it, toast); persist(); paint(); }, _store: () => store };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
