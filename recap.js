/* SCHOOPS: Round recap popup (look A, owner 5 Dec) + shareable portrait card (Batch B)
 * Opens a clean post-round summary for any finished round saved in Season, with:
 * - Final score, Captain hindsight (gain/loss vs best starter), Cash gen & Team Value,
 *   Hero & Flop of the week, and Trade review (if previous round is saved).
 * - High-res 900x1200 portrait PNG rendered on a local HTML5 <canvas> (no external libs)
 *   with one-click Download PNG and Copy/Share Image buttons.
 */
(function (root) {
  "use strict";

  const M = (v) => `$${(Math.abs(v) / 1e6).toFixed(2)}M`;
  const signedM = (v) => {
    const a = Math.abs(v);
    if (a >= 1e6) return `${v > 0 ? "+" : v < 0 ? "−" : ""}$${(a / 1e6).toFixed(2)}M`;
    return `${v > 0 ? "+" : v < 0 ? "−" : ""}$${Math.round(a / 1e3)}K`;
  };

  /**
   * Pure recap math (exported for Node unit tests via module.exports / globalThis.SchoopsRecapCore).
   * @param {number} round
   * @param {object} entry       Season entry { ids, c, v, slots, pts }
   * @param {object} byId        Snapshot players map { [id]: player }
   * @param {object|null} prev   Previous round entry { ids } (optional, for trades review)
   */
  function computeRecap(round, entry, byId, prev) {
    if (!entry || !Array.isArray(entry.ids) || !entry.ids.length || !byId) return null;
    const ps = entry.ids.map((id) => byId[String(id)]).filter(Boolean);
    if (!ps.length) return null;

    const scoreOf = (p) => Number(p.actual_points) || 0;
    const gamesOf = (p) => Number(p.games_played) || 0;
    const chgOf = (p) => (p.price_after !== undefined && p.price_after !== null ? (Number(p.price_after) - Number(p.price || 0)) : Number(p.actual_price_change || 0));

    const capId = entry.c ? String(entry.c) : null;
    const vcId = entry.v ? String(entry.v) : null;

    // Identify starters (from saved slots if 5+ starters saved, with emergency subs applied; else no known lineup)
    let starters = [];
    let hasLineup = false;
    if (entry.slots && typeof entry.slots === "object") {
      let slots = { ...entry.slots };
      const SOL = root.SCHOOPS_SOLVER;
      if (SOL && SOL.applyEmergencies) {
        slots = SOL.applyEmergencies(slots, byId, (p) => gamesOf(p) <= 0, capId).slots;
      }
      const stIds = Object.entries(slots).filter(([k, id]) => id && !k.startsWith("B_")).map(([, id]) => String(id));
      const matched = stIds.map((id) => byId[id]).filter(Boolean);
      if (matched.length >= 5) { starters = matched; hasLineup = true; }
    }
    if (!starters.length) starters = [...ps].sort((a, b) => scoreOf(b) - scoreOf(a)).slice(0, Math.min(10, ps.length));

    let cap = starters.find((p) => String(p.id) === capId) || ps.find((p) => String(p.id) === capId) || null;
    const vc = starters.find((p) => String(p.id) === vcId) || ps.find((p) => String(p.id) === vcId) || null;
    let vcStoodIn = false;
    if (cap && gamesOf(cap) === 0 && vc && gamesOf(vc) > 0) {
      cap = vc;
      vcStoodIn = true;
    }
    if (!cap) cap = [...starters].sort((a, b) => scoreOf(b) - scoreOf(a))[0];

    // Best 9 of 10 starters + captain x2 (if captain/VC actually played; matches season.js lineupScore)
    const capPlayed = !!(cap && gamesOf(cap) > 0);
    const sortedSt = [...starters].sort((a, b) => scoreOf(b) - scoreOf(a));
    const counting = sortedSt.slice(0, Math.min(9, sortedSt.length));
    if (capPlayed && !counting.some((p) => String(p.id) === String(cap.id)) && counting.length) {
      counting.pop();
      counting.push(cap);
    }
    const countSet = new Set(counting.map((p) => String(p.id)));
    const dropped = starters.length >= 10 ? (starters.find((p) => !countSet.has(String(p.id))) || null) : null;
    const calcPts = counting.reduce((s, p) => s + scoreOf(p), 0) + (capPlayed ? scoreOf(cap) : 0);
    const totalPts = typeof entry.pts === "number" ? entry.pts : (hasLineup ? Math.round(calcPts) : null);

    // Captain hindsight vs best starter on your team
    const bestStarter = [...starters].sort((a, b) => scoreOf(b) - scoreOf(a))[0];
    const capPts = cap ? scoreOf(cap) : 0;
    const bestPts = bestStarter ? scoreOf(bestStarter) : 0;
    const capDiff = cap && bestStarter ? (capPts - bestPts) : 0; // <= 0 unless cap IS bestStarter
    const secondBest = [...starters].filter((p) => !cap || String(p.id) !== String(cap.id)).sort((a, b) => scoreOf(b) - scoreOf(a))[0];
    const capBeatNextBy = cap && secondBest ? (capPts - scoreOf(secondBest)) : 0;

    // Cash gen & Team Value
    const startVal = ps.reduce((s, p) => s + Number(p.price || 0), 0);
    const cashGen = ps.reduce((s, p) => s + chgOf(p), 0);
    const endVal = startVal + cashGen;
    const topRiser = [...ps].sort((a, b) => chgOf(b) - chgOf(a))[0];

    // Hero (top scorer) & Flop (lowest counting starter, or worst starter vs price)
    const hero = bestStarter;
    const flopPool = counting.filter((p) => !hero || String(p.id) !== String(hero.id));
    const flop = flopPool.length ? [...flopPool].sort((a, b) => scoreOf(a) - scoreOf(b))[0] : null;

    // Trades review if previous round exists
    let trades = null;
    if (prev && Array.isArray(prev.ids) && prev.ids.length) {
      const prevSet = new Set(prev.ids.map(String));
      const curSet = new Set(entry.ids.map(String));
      const outs = prev.ids.map(String).filter((id) => !curSet.has(id)).map((id) => byId[id]).filter(Boolean);
      const ins = entry.ids.map(String).filter((id) => !prevSet.has(id)).map((id) => byId[id]).filter(Boolean);
      if (outs.length || ins.length) {
        const netPts = ins.reduce((s, p) => s + scoreOf(p), 0) - outs.reduce((s, p) => s + scoreOf(p), 0);
        const netCash = ins.reduce((s, p) => s + chgOf(p), 0) - outs.reduce((s, p) => s + chgOf(p), 0);
        trades = {
          outs: outs.map((p) => ({ id: String(p.id), name: p.name, pts: scoreOf(p), chg: chgOf(p) })),
          ins: ins.map((p) => ({ id: String(p.id), name: p.name, pts: scoreOf(p), chg: chgOf(p) })),
          netPts,
          netCash
        };
      }
    }

    // Best bench score that didn't count (only when we know the real lineup and he outscored the lowest starter who did)
    const startSet = new Set(starters.map((p) => String(p.id)));
    const benchPs = hasLineup ? ps.filter((p) => !startSet.has(String(p.id))) : [];
    const benchTop = [...benchPs].sort((a, b) => scoreOf(b) - scoreOf(a))[0] || null;
    const lowCounted = [...counting].sort((a, b) => scoreOf(a) - scoreOf(b))[0] || null;
    const benchBest = hasLineup && benchTop && lowCounted && scoreOf(benchTop) > scoreOf(lowCounted)
      ? { id: String(benchTop.id), name: benchTop.name, pts: scoreOf(benchTop), instead: { id: String(lowCounted.id), name: lowCounted.name, pts: scoreOf(lowCounted) } } : null;
    const projOf = (p) => (p && p.lock && typeof p.lock.proj === "number" ? Math.round(p.lock.proj) : null);
    const under = counting.filter((p) => (!cap || String(p.id) !== String(cap.id)) && projOf(p) !== null && gamesOf(p) > 0).map((p) => ({ p, d: projOf(p) - scoreOf(p) })).sort((a, b) => b.d - a.d)[0];
    const belowPar = under && under.d >= 10 ? { id: String(under.p.id), name: under.p.name, pts: scoreOf(under.p), games: gamesOf(under.p), proj: projOf(under.p) } : null;

    return {
      round: Number(round),
      totalPts,
      benchBest,
      belowPar,
      heroProj: projOf(bestStarter),
      isOfficialPts: typeof entry.pts === "number",
      startVal,
      endVal,
      cashGen,
      captain: cap ? { id: String(cap.id), name: cap.name, pts: capPts, doubled: capPts * 2, vcStoodIn } : null,
      bestStarter: bestStarter ? { id: String(bestStarter.id), name: bestStarter.name, pts: bestPts } : null,
      capDiff,
      capBeatNextBy,
      nailedCap: !!cap && !!bestStarter && (String(cap.id) === String(bestStarter.id) || capPts >= bestPts),
      topRiser: topRiser && chgOf(topRiser) > 0 ? { id: String(topRiser.id), name: topRiser.name, chg: chgOf(topRiser) } : null,
      hero: hero ? { id: String(hero.id), name: hero.name, team: hero.team, pts: scoreOf(hero), games: gamesOf(hero) } : null,
      flop: flop ? { id: String(flop.id), name: flop.name, team: flop.team, pts: scoreOf(flop), games: gamesOf(flop) } : null,
      dropped: dropped ? { id: String(dropped.id), name: dropped.name, pts: scoreOf(dropped) } : null,
      trades
    };
  }

  // Export core math for Node tests
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { computeRecap };
  }
  root.SchoopsRecapCore = { computeRecap };

  if (typeof document === "undefined") return;

  const S = () => window.SCHOOPS;
  const esc = (s) => (S() && S().escapeHtml ? S().escapeHtml(s) : String(s ?? ""));
  let overlay = null;
  let lastRecap = null;
  let lastCanvas = null;

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // SC Lab type on the card (the page has loaded these fonts; the canvas falls back cleanly if not yet ready)
  const SERIF = "'Hedvig Letters Serif', Georgia, serif";
  const UI = "Figtree, 'Helvetica Neue', Arial, sans-serif";
  const NUM = "'Hedvig Letters Sans', Figtree, 'Helvetica Neue', Arial, sans-serif";

  function drawShareCard(canvas, rec) {
    const W = 900, H = 1200;
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");

    // SC Lab Night: obsidian ground, one charcoal island, a charcoal-to-cobalt plate behind the score
    ctx.fillStyle = "#060708";
    ctx.fillRect(0, 0, W, H);
    roundRect(ctx, 28, 28, W - 56, H - 56, 10);
    ctx.fillStyle = "#111216";
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.085)";
    ctx.lineWidth = 2;
    ctx.stroke();
    const plate = ctx.createLinearGradient(28, 140, W - 28, 300);
    plate.addColorStop(0, "#111216");
    plate.addColorStop(0.55, "#151924");
    plate.addColorStop(1, "#1C2E57");
    ctx.save();
    roundRect(ctx, 44, 136, W - 88, 170, 8);
    ctx.clip();
    ctx.fillStyle = plate;
    ctx.fillRect(44, 136, W - 88, 170);
    ctx.restore();

    // Lockup: flask + SC Lab (serif) + NBA
    ctx.save();
    ctx.translate(62, 66);
    ctx.scale(0.36, 0.36);
    ctx.strokeStyle = "#F2F3F5";
    ctx.lineWidth = 6;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (typeof Path2D !== "undefined") {
      ["M37 14H63", "M42 14V27C42 31 40 33.5 36.5 35.5C29 40 31 49.5 39 52.5L67.5 63C72 64.7 75 68 77 72.5L81.5 83C83.5 88 80.5 92 75 92H25C19.5 92 16.5 87.5 19.5 83L30 67", "M58 14V27C58 30 59.5 32.5 62 34.5L65 37"]
        .forEach((d) => ctx.stroke(new Path2D(d)));
    }
    ctx.restore();
    ctx.textAlign = "left";
    ctx.fillStyle = "#F2F3F5";
    ctx.font = `400 32px ${SERIF}`;
    ctx.fillText("SC Lab", 106, 96);
    const wmW = ctx.measureText("SC Lab").width;
    ctx.fillStyle = "#787D89";
    ctx.font = `500 15px ${UI}`;
    ctx.fillText("NBA", 106 + wmW + 10, 96);

    ctx.textAlign = "right";
    ctx.fillStyle = "#A8ADB8";
    ctx.font = `500 19px ${UI}`;
    ctx.fillText(`Round ${rec.round} recap`, W - 64, 93);

    // Hero score block
    ctx.textAlign = "left";
    ctx.fillStyle = "#A6AEC2";
    ctx.font = `500 18px ${UI}`;
    ctx.fillText("Final score", 68, 178);

    ctx.fillStyle = "#EEEDF0";
    ctx.font = `400 108px ${NUM}`;
    ctx.fillText(rec.totalPts !== null ? rec.totalPts.toLocaleString() : "–", 62, 280);

    // Cash gen + Team Value pills beside score
    const boxY = 324;
    const drawStatBox = (x, w, label, val, sub, valCol) => {
      roundRect(ctx, x, boxY, w, 134, 6);
      ctx.fillStyle = "#0B0C0F";
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.07)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = "#787D89";
      ctx.font = `500 15px ${UI}`;
      ctx.fillText(label, x + 22, boxY + 34);
      ctx.fillStyle = valCol || "#F2F3F5";
      ctx.font = `400 40px ${NUM}`;
      ctx.fillText(val, x + 22, boxY + 84);
      ctx.fillStyle = "#A8ADB8";
      ctx.font = `400 16px ${UI}`;
      ctx.fillText(sub, x + 22, boxY + 114);
    };
    drawStatBox(64, 376, "Cash generated", signedM(rec.cashGen), rec.topRiser ? `Top: ${rec.topRiser.name} (${signedM(rec.topRiser.chg)})` : "Round price changes", rec.cashGen >= 0 ? "#5FC39A" : "#E8735A");
    drawStatBox(460, 376, "Team value", M(rec.endVal), `Started at ${M(rec.startVal)}`, "#F2F3F5");

    // Highlight rows
    let y = 496;
    const drawRow = (label, title, note, rightVal, rightCol, accentCol) => {
      roundRect(ctx, 64, y, W - 128, 122, 6);
      ctx.fillStyle = "#0B0C0F";
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.07)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.textAlign = "left";
      ctx.fillStyle = "#787D89";
      ctx.font = `500 14px ${UI}`;
      ctx.fillText(label, 90, y + 34);
      ctx.fillStyle = "#F2F3F5";
      ctx.font = `400 27px ${SERIF}`;
      ctx.fillText(title.slice(0, 30), 90, y + 68);
      ctx.fillStyle = "#A8ADB8";
      ctx.font = `400 17px ${UI}`;
      ctx.fillText(note.slice(0, 52), 90, y + 99);

      ctx.textAlign = "right";
      ctx.fillStyle = rightCol || "#F2F3F5";
      ctx.font = `400 36px ${NUM}`;
      ctx.fillText(rightVal, W - 90, y + 73);
      ctx.textAlign = "left";
      y += 140;
    };

    if (rec.captain) {
      const capNote = rec.nailedCap
        ? (rec.capBeatNextBy > 0 ? `Nailed it! +${rec.capBeatNextBy} pts ahead of next best` : "Tied for top starter on your team")
        : `${rec.capDiff} pts vs ${rec.bestStarter.name} (${rec.bestStarter.pts})`;
      drawRow(
        rec.captain.vcStoodIn ? "Captain (vice-captain stood in)" : "Captain call",
        rec.captain.name,
        capNote,
        `${rec.captain.doubled}`,
        rec.nailedCap ? "#5FC39A" : "#D9B26A",
        "#E5A032"
      );
    }
    if (rec.hero) {
      drawRow("Weekly hero", rec.hero.name, `${rec.hero.team || ""} ${rec.hero.games}G played`, `${rec.hero.pts} pts`, "#5FC39A");
    }
    if (rec.flop) {
      drawRow("Toughest starter", rec.flop.name, `${rec.flop.team || ""} ${rec.flop.games}G played${rec.dropped ? ` dropped ${rec.dropped.name} (${rec.dropped.pts})` : ""}`, `${rec.flop.pts} pts`, "#E8735A");
    }
    if (rec.trades && y + 122 <= H - 96) {
      const trNames = rec.trades.ins.map((x) => x.name.split(" ").slice(-1)[0]).join(", ");
      const sign = rec.trades.netPts >= 0 ? "+" : "−";
      drawRow("Trades impact", `In: ${trNames || "–"}`, `Cash swing ${signedM(rec.trades.netCash)} this round`, `${sign}${Math.abs(rec.trades.netPts)} pts`, rec.trades.netPts >= 0 ? "#5FC39A" : "#E8735A");
    }

    // Footer
    ctx.fillStyle = "#787D89";
    ctx.font = `400 17px ${UI}`;
    ctx.textAlign = "left";
    ctx.fillText("NBA SuperCoach 2026–27", 64, H - 62);
    ctx.textAlign = "right";
    ctx.fillText("theebis.github.io/nba-supercoach-sync", W - 64, H - 62);
  }

  // ---------- Round recap popup (owner, 5 Dec: look "A", the scorecard) ----------
  // Pops up once, the first time the site is opened after a round finishes (within RECENT_MS of the next round's first
  // tip-off), when Season has your squad for that round. Matchups: one H2H league = "WON 827 – 791 against your matchup
  // opponent"; several = "You won 2 of 3 matchups this round" (owner's wording). A league whose opponent for that round
  // wasn't added (or has no bench, so it can't be scored) isn't counted.
  const SEEN_KEY = "schoops_recap_seen_v1";
  const RECENT_MS = 4 * 86400000;
  let shownThisLoad = false;

  function injectStyles() {
    if (document.getElementById("rcStyles")) return;
    const st = document.createElement("style");
    st.id = "rcStyles";
    st.textContent = `
      .rc-bg { position: fixed; inset: 0; z-index: 520; background: rgba(var(--th-scrim, 6, 6, 9), calc(0.72 * var(--th-scrim-k, 1)));
        display: flex; align-items: center; justify-content: center; padding: 24px; opacity: 0; pointer-events: none; transition: opacity 180ms ease; }
      .rc-bg.open { opacity: 1; pointer-events: auto; }
      .rc-dlg { position: relative; width: min(760px, 100%); max-height: min(90vh, 760px); overflow: hidden auto; border-radius: 18px;
        background: var(--th-card, #111216); border: 1px solid var(--border-default, rgba(255,255,255,.16)); box-shadow: 0 30px 70px rgba(0,0,0,.55);
        display: grid; grid-template-columns: 300px minmax(0, 1fr); transform: translateY(8px) scale(.98); transition: transform 220ms cubic-bezier(.2,.8,.2,1); }
      .rc-bg.open .rc-dlg { transform: none; }
      .rc-dlg:focus, .rc-dlg:focus-visible { outline: none !important; }
      .rc-l { padding: 26px 24px; border-right: 1px solid var(--border-subtle); background: radial-gradient(120% 90% at 0% 0%, rgba(47, 91, 234, .22) 0%, transparent 70%); display: flex; flex-direction: column; }
      .rc-r { padding: 22px 24px 20px; display: flex; flex-direction: column; min-width: 0; }
      .rc-kick { font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: var(--text-tertiary); }
      .rc-big { font: 400 76px/1 var(--num, inherit); font-variant-numeric: tabular-nums; color: var(--text-primary); margin: 12px 0 10px; letter-spacing: -0.01em; }
      .rc-res { display: flex; gap: 8px; align-items: baseline; font-size: 13px; color: var(--text-secondary); line-height: 1.45; }
      .rc-pill { flex: none; white-space: nowrap; font-size: 11px; font-weight: 700; padding: 3px 8px; border-radius: 99px; background: var(--pos-bg); color: var(--pos-bright); }
      .rc-pill.l { background: var(--neg-bg); color: var(--neg); }
      .rc-pill.t { background: var(--bg-active); color: var(--text-secondary); }
      .rc-note { margin-top: 20px; font-size: 13px; line-height: 1.55; color: var(--text-secondary); }
      .rc-note b { color: var(--text-primary); font-weight: 600; }
      .rc-x { position: absolute; top: 14px; right: 14px; width: 32px; height: 32px; border-radius: 50%; border: 0; background: var(--bg-active); color: var(--text-secondary);
        display: flex; align-items: center; justify-content: center; cursor: pointer; font-size: 14px; z-index: 1; }
      .rc-x:hover { color: var(--text-primary); }
      .rc-tiles { display: none; }
      .rc-list { display: flex; flex-direction: column; border-top: 1px solid var(--border-subtle); margin-top: 8px; }
      .rc-li { display: flex; align-items: center; gap: 12px; padding: 11px 0; border-bottom: 1px solid var(--border-subtle); font-size: 13.5px; color: var(--text-primary); min-width: 0; }
      .rc-li .t { flex: 1; min-width: 0; }
      .rc-li .t div:last-child { font-size: 12px; color: var(--text-tertiary); margin-top: 2px; }
      .rc-li .t div { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .rc-li b { font: 400 17px var(--num, inherit); font-variant-numeric: tabular-nums; flex: none; }
      .rc-acts { display: flex; gap: 8px; margin-top: auto; padding-top: 16px; }
      .rc-acts button { flex: 1; height: 42px; border-radius: 11px; font-weight: 600; font-size: 14px; justify-content: center; }
      .rc-status { font-size: 11.5px; color: var(--pos-bright); min-height: 15px; margin-top: 6px; text-align: center; }
      .rc-avph { width: 34px; height: 34px; border-radius: 50%; background: var(--bg-elevated); flex: none; }
      @media (max-width: 760px) {
        .rc-bg { align-items: flex-end; padding: 0; }
        .rc-dlg { grid-template-columns: 1fr; width: 100%; max-height: calc(100dvh - 40px); border-radius: 22px 22px 0 0; border-bottom: 0; transform: translateY(24px); }
        .rc-l { border-right: 0; padding: 22px 18px 0; background: none; }
        .rc-r { padding: 0 18px calc(16px + env(safe-area-inset-bottom)); }
        .rc-big { font-size: 64px; margin: 10px 0 8px; }
        .rc-note { display: none; }
        .rc-tiles { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin: 16px 0 6px; }
        .rc-tile { background: var(--bg-elevated); border: 1px solid var(--border-subtle); border-radius: 14px; padding: 11px 12px; min-width: 0; }
        .rc-tile .k { font-size: 11px; color: var(--text-tertiary); }
        .rc-tile .v { font: 400 22px var(--num, inherit); font-variant-numeric: tabular-nums; margin: 4px 0 3px; color: var(--text-primary); }
        .rc-tile .v i { font-style: normal; font-size: 14px; color: var(--text-tertiary); }
        .rc-tile .s { font-size: 11.5px; color: var(--text-secondary); line-height: 1.35; }
        .rc-r .rc-kick.hd, .rc-li.desk { display: none; }
        .rc-list { margin-top: 6px; }
      }
      @media (prefers-reduced-motion: reduce) { .rc-bg, .rc-dlg { transition: none; } }
    `;
    document.head.appendChild(st);
  }

  function ensureOverlay() {
    if (overlay) return overlay;
    injectStyles();
    overlay = document.createElement("div");
    overlay.className = "rc-bg";
    overlay.id = "recapOverlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "Round recap");
    document.body.appendChild(overlay);
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay || e.target.closest("[data-rc-close]")) { close(); return; }
      if (e.target.closest("[data-rc-share]")) shareOrCopyPng();
      if (e.target.closest("[data-rc-plan]")) { close(); if (S() && S().setActiveNav) S().setActiveNav("tradelab"); }
    });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && overlay && overlay.classList.contains("open")) close(); });
    return overlay;
  }

  function setStatus(msg) {
    const el = overlay && overlay.querySelector("#rcStatus");
    if (el) el.textContent = msg;
  }

  function cardCanvas() {
    if (!lastRecap) return null;
    if (!lastCanvas) lastCanvas = document.createElement("canvas");
    drawShareCard(lastCanvas, lastRecap);
    return lastCanvas;
  }

  function downloadPng() {
    const cv = cardCanvas();
    if (!cv) return;
    const a = document.createElement("a");
    a.download = `sclab-round-${lastRecap.round}-recap.png`;
    a.href = cv.toDataURL("image/png");
    a.click();
    setStatus("Saved the image.");
  }

  async function shareOrCopyPng() {
    const cv = cardCanvas();
    if (!cv) return;
    const blob = await new Promise((res) => cv.toBlob(res, "image/png"));
    if (!blob) return downloadPng();
    const file = new File([blob], `sclab-round-${lastRecap.round}-recap.png`, { type: "image/png" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ title: `SC Lab Round ${lastRecap.round} recap`, files: [file] }); return; } catch (err) { if (err && err.name === "AbortError") return; }
    }
    if (navigator.clipboard && typeof ClipboardItem !== "undefined") {
      try { await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]); setStatus("Image copied: paste it into your group chat."); return; } catch (err) {}
    }
    downloadPng();
  }

  // "Darius Acuff Jr." -> "Acuff" (suffixes skipped)
  const lastName = (n) => { const w = String(n || "").split(" ").filter((x) => !/^(jr\.?|sr\.?|ii|iii|iv|v)$/i.test(x)); return w[w.length - 1] || String(n || ""); };

  function matchLine(rec) {
    const ms = rec.matchups || [];
    if (!ms.length) return "";
    if (ms.length === 1) {
      const m = ms[0];
      const res = m.mine > m.theirs ? ["WON", ""] : m.mine < m.theirs ? ["LOST", " l"] : ["TIED", " t"];
      return `<div class="rc-res"><span class="rc-pill${res[1]}">${res[0]}</span><span>${m.mine} – ${m.theirs} against your matchup opponent</span></div>`;
    }
    const won = ms.filter((m) => m.mine > m.theirs).length;
    return `<div class="rc-res"><span class="rc-pill${won ? "" : " l"}">${won} of ${ms.length}</span><span>You won ${won} of ${ms.length} matchups this round</span></div>`;
  }

  function openWithData(rec) {
    if (!rec) return;
    lastRecap = rec;
    const el = ensureOverlay();
    const st = S().getState();
    const av = (id, fallback) => {
      const p = (st.computedById && st.computedById[id]) || fallback;
      return p && S().renderAvatar ? S().renderAvatar(p, 34) : `<span class="rc-avph"></span>`;
    };
    const signed = (n) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)}`;
    const cap = rec.captain, best = rec.bestStarter;
    const capMore = cap && best && !rec.nailedCap ? best.pts - cap.pts : 0;
    const capSub = !cap ? "" : rec.nailedCap ? (cap.vcStoodIn ? "Your vice-captain stood in, and was your best pick" : "The best pick on your team") : `${esc(lastName(best.name))} (${best.pts}) would have got you ${capMore} more`;
    const heroSub = rec.hero ? (rec.heroProj !== null && rec.hero.pts - rec.heroProj >= 5 ? `${esc(lastName(rec.hero.name))}, <span class="pos-text">${rec.hero.pts - rec.heroProj} above</span> his projection` : `${esc(lastName(rec.hero.name))}, ${rec.hero.games} game${rec.hero.games === 1 ? "" : "s"}`) : "";
    const prevNote = rec.totalPts !== null && typeof rec.prevPts === "number" ? `${rec.totalPts >= rec.prevPts ? `${rec.totalPts - rec.prevPts} more` : `${rec.prevPts - rec.totalPts} fewer`} than Round ${rec.round - 1}. ` : "";
    const noScoreNote = rec.totalPts === null ? "No lineup was saved for this round; type your official score in Season to show it here. " : "";
    const tr = rec.trades;
    const rows = [
      cap ? `<div class="rc-li desk">${av(cap.id)}<div class="t"><div>Captain ${esc(lastName(cap.name))}, ${cap.pts} ×2</div><div>${rec.nailedCap ? "The best pick on your team" : `${esc(lastName(best.name))} (${best.pts}) would have been ${capMore} more`}</div></div><b>${cap.pts}</b></div>` : "",
      rec.hero ? `<div class="rc-li desk">${av(rec.hero.id)}<div class="t"><div>Best: ${esc(rec.hero.name)}</div><div>${rec.heroProj !== null ? `${rec.hero.pts >= rec.heroProj ? `${rec.hero.pts - rec.heroProj} above` : `${rec.heroProj - rec.hero.pts} below`} his projection` : `${rec.hero.games} games`}</div></div><b class="pos-text">${rec.hero.pts}</b></div>` : "",
      rec.belowPar ? `<div class="rc-li desk">${av(rec.belowPar.id)}<div class="t"><div>Below par: ${esc(rec.belowPar.name)}</div><div>${rec.belowPar.pts} in ${rec.belowPar.games} game${rec.belowPar.games === 1 ? "" : "s"}, projected ${rec.belowPar.proj}</div></div><b class="neg-text">${rec.belowPar.pts}</b></div>` : "",
      tr && tr.ins.length ? `<div class="rc-li">${av(tr.ins[0].id)}<div class="t"><div>Your trade${tr.ins.length > 1 ? "s" : ""}: ${esc(tr.ins.map((x) => lastName(x.name)).join(", "))} in</div><div>${esc(tr.outs.map((x) => `${lastName(x.name)} out (${x.pts})`).join(", "))}</div></div><b class="${tr.netPts >= 0 ? "pos-text" : "neg-text"}">${signed(tr.netPts)}</b></div>` : "",
      rec.benchBest ? `<div class="rc-li">${av(rec.benchBest.id)}<div class="t"><div>Left on the bench: ${esc(lastName(rec.benchBest.name))}</div><div>Scored ${rec.benchBest.pts}, ${esc(lastName(rec.benchBest.instead.name))}'s ${rec.benchBest.instead.pts} counted instead</div></div><b class="neg-text">−${rec.benchBest.pts - rec.benchBest.instead.pts}</b></div>` : "",
    ].join("");
    const next = Number(rec.round) + 1;
    el.innerHTML = `<div class="rc-dlg" tabindex="-1">
      <button type="button" class="rc-x" data-rc-close aria-label="Close recap">✕</button>
      <div class="rc-l">
        <div class="rc-kick">Round ${rec.round} · final</div>
        <div class="rc-big">${rec.totalPts !== null ? rec.totalPts.toLocaleString() : "–"}</div>
        ${matchLine(rec)}
        <div class="rc-note">${noScoreNote}${prevNote}Cash made <span class="${rec.cashGen >= 0 ? "pos-text" : "neg-text"}">${signedM(rec.cashGen)}</span>, team value now <b>${M(rec.endVal)}</b>.</div>
      </div>
      <div class="rc-r">
        <div class="rc-tiles">
          ${cap ? `<div class="rc-tile"><div class="k">Captain</div><div class="v">${cap.pts} <i>×2</i></div><div class="s">${esc(lastName(cap.name))}. ${capSub}</div></div>` : ""}
          ${rec.hero ? `<div class="rc-tile"><div class="k">Best player</div><div class="v">${rec.hero.pts}</div><div class="s">${heroSub}</div></div>` : ""}
          <div class="rc-tile"><div class="k">Cash made</div><div class="v ${rec.cashGen >= 0 ? "pos-text" : "neg-text"}">${signedM(rec.cashGen)}</div><div class="s">${rec.topRiser ? `${esc(lastName(rec.topRiser.name))} ${signedM(rec.topRiser.chg)} led it` : "Your squad's price change"}</div></div>
          <div class="rc-tile"><div class="k">Team value</div><div class="v">${M(rec.endVal)}</div><div class="s">All ${rec.n || 15} players at new prices</div></div>
        </div>
        <div class="rc-kick hd" style="margin-bottom:2px">How it went</div>
        <div class="rc-list">${rows}</div>
        <div class="rc-acts"><button type="button" class="ghost-btn" data-rc-share>Share image</button><button type="button" class="primary-btn" data-rc-plan>Plan Round ${next}</button></div>
        <div class="rc-status" id="rcStatus" aria-live="polite"></div>
      </div>
    </div>`;
    lastCanvas = null;
    requestAnimationFrame(() => el.classList.add("open"));
    const dlg = el.querySelector(".rc-dlg");
    if (dlg) dlg.focus({ preventScroll: true }); // into the dialog for keyboards, without a ring on the close button
  }

  // Everything the popup needs for round r, or null when Season doesn't have your squad for it
  async function build(r) {
    const SS = window.SchoopsSeason;
    const d = SS && SS.data ? SS.data() : null;
    const entry = d && d.rounds && d.rounds[r];
    if (!entry || !entry.ids || !entry.ids.length) return null;
    const res = await fetch(S().historyUrl(r)).catch(() => null);
    if (!res || !res.ok) return null;
    const snap = await res.json().catch(() => null);
    if (!snap) return null;
    const pls = snap.players || [];
    const withAfter = pls.filter((p) => p.price_after !== undefined && p.price_after !== null).length;
    const isFinal = withAfter > pls.length / 2 && pls.some((p) => Number(p.actual_price_change));
    if (!isFinal) return null; // snapshot hasn't finished rebuilding yet: don't show early numbers or markSeen
    const byId = {};
    pls.forEach((p) => { byId[String(p.id)] = p; });
    const s = { byId, final: true };
    const rec = computeRecap(r, entry, byId, d.rounds[r - 1] || null);
    if (!rec) return null;
    rec.n = entry.ids.length;
    // Same scoring as the Season tab (emergencies, VC stands in, best 9 of 10 + captain x2)
    if (typeof entry.pts !== "number" && SS.lineupScore && entry.slots && Object.keys(entry.slots).length) {
      const v = SS.lineupScore(entry, s);
      if (v !== null) rec.totalPts = v;
    }
    const prev = d.rounds[r - 1];
    if (prev && typeof prev.pts === "number") rec.prevPts = prev.pts;
    // Head-to-head: each of YOUR leagues (not "Watch two friends") whose opponent was added for this round
    const H = window.SchoopsH2H;
    const leagues = H && H.leagues ? H.leagues() : [];
    rec.matchups = rec.totalPts === null ? [] : leagues.filter((l) => l.kind !== "watch" && l.opp && Number(l.opp.round) === r && l.opp.ids && l.opp.ids.length)
      .map((l) => ({ name: l.name, theirs: SS.rivalPoints ? SS.rivalPoints(l.opp, s) : null, mine: rec.totalPts }))
      .filter((m) => typeof m.theirs === "number");
    return rec;
  }

  async function openRound(roundNum) {
    const rec = await build(Number(roundNum));
    if (rec) { markSeen(rec.round); openWithData(rec); }
    return !!rec;
  }

  function seen() { try { return Number(localStorage.getItem(SEEN_KEY)) || 0; } catch (e) { return 0; } }
  function markSeen(r) { try { if (r > seen()) localStorage.setItem(SEEN_KEY, String(r)); } catch (e) {} }

  // Once per round: the round before the live one, shortly after the live round started
  function maybeAuto() {
    if (shownThisLoad || !S()) return;
    const st = S().getState();
    if (st.isHistorical || !st.liveRound || !window.SchoopsSeason) return;
    const live = Number(st.liveRound), r = live - 1;
    if (r < 1 || seen() >= r) return;
    const t = ((st.fixtures || {})[String(live)] || []).map((g) => Date.parse(g.t)).filter((x) => !Number.isNaN(x));
    const start = t.length ? Math.min(...t) : null;
    if (!start || Date.now() > start + RECENT_MS) return;
    const d = window.SchoopsSeason.data();
    if (!d || !d.rounds || !d.rounds[r]) return;
    shownThisLoad = true;
    openRound(r);
  }

  function close() {
    if (overlay) overlay.classList.remove("open");
  }

  document.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-se-recap]");
    if (btn) openRound(Number(btn.dataset.seRecap));
  });
  function hook() {
    if (!S() || !S().onRender) return;
    S().onRender(() => setTimeout(maybeAuto, 600));
    setTimeout(maybeAuto, 1200);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", hook); else hook();

  window.SchoopsRecap = { open: openRound, openWithData, close, computeRecap, build, download: downloadPng };
})(typeof globalThis !== "undefined" ? globalThis : window);
