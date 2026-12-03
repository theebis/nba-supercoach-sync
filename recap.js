/* SCHOOPS: Monday Round Recap + Shareable Portrait Card (Batch B)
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

    // Identify starters (from saved slots if 5+ starters saved, else top 10 by price/score)
    let starters = [];
    if (entry.slots && typeof entry.slots === "object") {
      const stIds = Object.entries(entry.slots).filter(([k, id]) => id && !k.startsWith("B_")).map(([, id]) => String(id));
      const matched = stIds.map((id) => byId[id]).filter(Boolean);
      if (matched.length >= 5) starters = matched;
    }
    if (!starters.length) starters = [...ps].sort((a, b) => scoreOf(b) - scoreOf(a)).slice(0, Math.min(10, ps.length));

    const capId = entry.c ? String(entry.c) : null;
    const vcId = entry.v ? String(entry.v) : null;
    let cap = starters.find((p) => String(p.id) === capId) || ps.find((p) => String(p.id) === capId) || null;
    const vc = starters.find((p) => String(p.id) === vcId) || ps.find((p) => String(p.id) === vcId) || null;
    let vcStoodIn = false;
    if (cap && gamesOf(cap) === 0 && vc && gamesOf(vc) > 0) {
      cap = vc;
      vcStoodIn = true;
    }
    if (!cap) cap = [...starters].sort((a, b) => scoreOf(b) - scoreOf(a))[0];

    // Best 9 of 10 starters + captain x2
    const nonCap = starters.filter((p) => !cap || String(p.id) !== String(cap.id));
    const sortedNonCap = [...nonCap].sort((a, b) => scoreOf(a) - scoreOf(b));
    const dropped = starters.length >= 10 && sortedNonCap.length ? sortedNonCap[0] : null;
    const counting = starters.filter((p) => !dropped || String(p.id) !== String(dropped.id));
    const calcPts = counting.reduce((s, p) => s + scoreOf(p), 0) + (cap ? scoreOf(cap) : 0);
    const totalPts = typeof entry.pts === "number" ? entry.pts : Math.round(calcPts);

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

    return {
      round: Number(round),
      totalPts,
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

  function injectStyles() {
    if (document.getElementById("rcStyles")) return;
    const st = document.createElement("style");
    st.id = "rcStyles";
    st.textContent = `
      .rc-bg { position: fixed; inset: 0; z-index: 520; background: rgba(var(--th-scrim, 6, 6, 9), calc(0.78 * var(--th-scrim-k, 1)));
        display: flex; align-items: center; justify-content: center; padding: 16px; opacity: 0; pointer-events: none;
        transition: opacity 160ms ease; }
      .rc-bg.open { opacity: 1; pointer-events: auto; }
      .rc-dlg { width: min(820px, 100%); max-height: min(88vh, 840px); overflow-y: auto; border-radius: 14px;
        background: var(--th-card, #111115); border: 1px solid var(--border-subtle); box-shadow: var(--shadow-popover);
        display: flex; flex-direction: column; }
      .rc-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 18px;
        border-bottom: 1px solid var(--border-subtle); }
      .rc-head h2 { margin: 0; font-size: 16px; font-weight: 650; letter-spacing: -0.01em; color: var(--text-primary); }
      .rc-head-sub { font-size: 12px; color: var(--text-tertiary); margin-left: 8px; font-weight: 400; }
      .rc-body { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 18px; padding: 18px; align-items: start; }
      .rc-stats { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
      .rc-tile { background: var(--th-card, #16161C); border: 1px solid var(--border-subtle); border-radius: 10px; padding: 12px 14px; display: flex; flex-direction: column; gap: 3px; }
      .rc-tile .l { font-size: 11px; color: var(--text-tertiary); text-transform: uppercase; letter-spacing: 0.04em; font-weight: 600; }
      .rc-tile .v { font-family: var(--mono); font-size: 24px; font-weight: 700; color: var(--text-primary); line-height: 1.1; font-variant-numeric: tabular-nums; }
      .rc-tile .s { font-size: 11.5px; color: var(--text-secondary); line-height: 1.4; }
      .rc-list { margin-top: 12px; display: flex; flex-direction: column; gap: 8px; }
      .rc-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px;
        border-radius: 9px; background: var(--th-card, #16161C); border: 1px solid var(--border-subtle); }
      .rc-row-k { font-size: 11px; font-weight: 650; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-tertiary); }
      .rc-row-main { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
      .rc-row-name { font-size: 13.5px; font-weight: 600; color: var(--text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .rc-row-note { font-size: 11.5px; color: var(--text-secondary); }
      .rc-row-val { font-family: var(--mono); font-size: 15px; font-weight: 700; flex-shrink: 0; font-variant-numeric: tabular-nums; }
      .rc-card-col { display: flex; flex-direction: column; gap: 10px; align-items: stretch; }
      .rc-preview { width: 100%; border-radius: 10px; border: 1px solid var(--border-default); background: var(--th-well, #0A0A0D); display: block; aspect-ratio: 3 / 4; }
      .rc-btns { display: flex; gap: 8px; flex-wrap: wrap; }
      .rc-btns button { flex: 1; height: 36px; justify-content: center; }
      .rc-status { font-size: 11.5px; color: var(--pos-bright); min-height: 16px; text-align: center; }
      @media (max-width: 760px) {
        .rc-body { grid-template-columns: 1fr; padding: 14px; }
        .rc-card-col { order: -1; max-width: 280px; margin: 0 auto; width: 100%; }
      }
    `;
    document.head.appendChild(st);
  }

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
    ctx.fillText(rec.totalPts.toLocaleString(), 62, 280);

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
      if (e.target.closest("[data-rc-dl]")) downloadPng();
      if (e.target.closest("[data-rc-copy]")) shareOrCopyPng();
    });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && overlay && overlay.classList.contains("open")) close(); });
    return overlay;
  }

  function setStatus(msg) {
    const el = overlay && overlay.querySelector("#rcStatus");
    if (el) el.textContent = msg;
  }

  function downloadPng() {
    if (!lastCanvas || !lastRecap) return;
    const a = document.createElement("a");
    a.download = `schoops-round-${lastRecap.round}-recap.png`;
    a.href = lastCanvas.toDataURL("image/png");
    a.click();
    setStatus("Saved PNG image.");
  }

  async function shareOrCopyPng() {
    if (!lastCanvas || !lastRecap) return;
    const blob = await new Promise((res) => lastCanvas.toBlob(res, "image/png"));
    if (!blob) return downloadPng();
    const file = new File([blob], `schoops-round-${lastRecap.round}-recap.png`, { type: "image/png" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ title: `SC Lab Round ${lastRecap.round} Recap`, files: [file] });
        setStatus("Shared!");
        return;
      } catch (err) {
        if (err && err.name === "AbortError") return;
      }
    }
    if (navigator.clipboard && typeof ClipboardItem !== "undefined") {
      try {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        setStatus("Copied image to clipboard, paste straight into group chat!");
        return;
      } catch (err) {}
    }
    downloadPng();
  }

  function openWithData(rec) {
    if (!rec) return;
    lastRecap = rec;
    const el = ensureOverlay();
    const capSub = rec.captain
      ? (rec.nailedCap
        ? (rec.capBeatNextBy > 0 ? `Nailed it (+${rec.capBeatNextBy} pts ahead of next best)` : "Tied for best starter")
        : `${rec.capDiff} pts vs ${rec.bestStarter.name} (${rec.bestStarter.pts})`)
      : "";
    el.innerHTML = `<div class="rc-dlg">
      <div class="rc-head">
        <div><h2>Round ${rec.round} recap<span class="rc-head-sub">Shareable portrait card</span></h2></div>
        <button type="button" class="insp-close" data-rc-close aria-label="Close recap">✕</button>
      </div>
      <div class="rc-body">
        <div>
          <div class="rc-stats">
            <div class="rc-tile"><span class="l">Final score</span><span class="v">${rec.totalPts.toLocaleString()}</span><span class="s">${rec.isOfficialPts ? "Official SuperCoach score" : "Best 9 of 10 + captain ×2"}</span></div>
            <div class="rc-tile"><span class="l">Cash generated</span><span class="v ${rec.cashGen >= 0 ? "pos-text" : "neg-text"}">${signedM(rec.cashGen)}</span><span class="s">Team Value ${M(rec.endVal)}</span></div>
          </div>
          <div class="rc-list">
            ${rec.captain ? `<div class="rc-row"><div class="rc-row-main"><span class="rc-row-k">${rec.captain.vcStoodIn ? "Captain (VC stood in)" : "Captain hindsight"}</span><span class="rc-row-name">${esc(rec.captain.name)}</span><span class="rc-row-note">${esc(capSub)}</span></div><span class="rc-row-val ${rec.nailedCap ? "pos-text" : "warn-text"}">${rec.captain.doubled}</span></div>` : ""}
            ${rec.hero ? `<div class="rc-row"><div class="rc-row-main"><span class="rc-row-k">Weekly hero</span><span class="rc-row-name">${esc(rec.hero.name)}</span><span class="rc-row-note">${esc(rec.hero.team || "")} ${rec.hero.games}G played</span></div><span class="rc-row-val pos-text">${rec.hero.pts} pts</span></div>` : ""}
            ${rec.flop ? `<div class="rc-row"><div class="rc-row-main"><span class="rc-row-k">Toughest starter</span><span class="rc-row-name">${esc(rec.flop.name)}</span><span class="rc-row-note">${esc(rec.flop.team || "")} ${rec.flop.games}G${rec.dropped ? ` dropped ${esc(rec.dropped.name)} (${rec.dropped.pts})` : ""}</span></div><span class="rc-row-val neg-text">${rec.flop.pts} pts</span></div>` : ""}
            ${rec.topRiser ? `<div class="rc-row"><div class="rc-row-main"><span class="rc-row-k">Top cash cow</span><span class="rc-row-name">${esc(rec.topRiser.name)}</span><span class="rc-row-note">Biggest price rise on your roster</span></div><span class="rc-row-val pos-text">${signedM(rec.topRiser.chg)}</span></div>` : ""}
            ${rec.trades ? `<div class="rc-row"><div class="rc-row-main"><span class="rc-row-k">Trades impact</span><span class="rc-row-name">In: ${esc(rec.trades.ins.map((x) => x.name).join(", ") || "–")}</span><span class="rc-row-note">Out: ${esc(rec.trades.outs.map((x) => x.name).join(", ") || "–")} Cash ${signedM(rec.trades.netCash)}</span></div><span class="rc-row-val ${rec.trades.netPts >= 0 ? "pos-text" : "neg-text"}">${rec.trades.netPts >= 0 ? "+" : "−"}${Math.abs(rec.trades.netPts)} pts</span></div>` : ""}
          </div>
        </div>
        <div class="rc-card-col">
          <canvas class="rc-preview" id="rcCanvas" aria-label="Round ${rec.round} shareable recap card"></canvas>
          <div class="rc-btns">
            <button type="button" class="primary-btn" data-rc-copy>Copy / Share</button>
            <button type="button" class="ghost-btn" data-rc-dl>Download PNG</button>
          </div>
          <div class="rc-status" id="rcStatus"></div>
        </div>
      </div>
    </div>`;
    lastCanvas = el.querySelector("#rcCanvas");
    if (lastCanvas) drawShareCard(lastCanvas, rec);
    requestAnimationFrame(() => el.classList.add("open"));
  }

  async function openRound(roundNum) {
    const SS = window.SchoopsSeason;
    const d = SS && SS.data ? SS.data() : null;
    const r = Number(roundNum);
    const entry = d && d.rounds && d.rounds[r];
    if (!entry) return false;
    const prev = d && d.rounds && d.rounds[r - 1];
    try {
      const res = await fetch(S().historyUrl(r));
      if (!res.ok) return false;
      const snap = await res.json();
      const byId = {};
      (snap.players || []).forEach((p) => { byId[String(p.id)] = p; });
      const rec = computeRecap(r, entry, byId, prev);
      if (rec) openWithData(rec);
      return !!rec;
    } catch (err) {
      return false;
    }
  }

  function close() {
    if (overlay) overlay.classList.remove("open");
  }

  document.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-se-recap]");
    if (btn) openRound(Number(btn.dataset.seRecap));
  });

  window.SchoopsRecap = { open: openRound, openWithData, close, computeRecap };
})(typeof globalThis !== "undefined" ? globalThis : window);
