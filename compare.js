/*
 * Side-by-side player compare: two players in one calm, mirrored table (price, breakeven, cash, this round,
 * the next three rounds, value for money, form, ownership). The clearly stronger side of each row is tinted green.
 *
 *   window.SchoopsCompare.open(idA, idB)   both ids -> comparison; idA only -> pick Player B; nothing -> pick Player A
 *   window.SchoopsCompare.close() / isOpen()
 *   Any [data-insp-compare="<id>"] button (Player Inspector) opens it with that player as Player A.
 *
 * Picking: type-ahead search over every player, plus four one-click suggestions (active players sharing a position
 * with the other side, within ±$3.5M, ranked by 3-round points with a small penalty per $1M of price gap).
 * Reads the page's own rows (SCHOOPS.getState().computedById) at every render, so numbers always match the Market.
 * Display only: nothing here changes projections or the squad, except the explicit "+ Squad" button.
 */
(function () {
  if (window.SchoopsCompare) return; // loaded twice (e.g. a preview injecting it again): keep the first copy
  const PRICE_WINDOW = 3500000;
  const ROOT_ID = "cmpRoot";
  let A = null, B = null;           // player ids
  let picking = null;               // "a" | "b" | null
  let query = "", activeIdx = 0;
  let root = null, lastFocus = null, prevOverflow = "";

  const S = () => window.SCHOOPS;
  const st = () => (S() && S().getState ? S().getState() : {});
  const rowOf = (id) => (id ? (st().computedById || {})[id] || null : null);
  const esc = (v) => (S() && S().escapeHtml ? S().escapeHtml(v) : String(v).replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m])));
  const money = (v) => S().formatMoney(Number(v) || 0);
  const priceM = (v) => S().formatPriceM(Number(v) || 0);
  const num = (v) => (v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));
  const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, "");
  const posList = (p) => String((p && p.pos) || "").split("/").map((x) => x.trim()).filter(Boolean);
  const isOut = (p) => !!(S() && S().isOutNow && S().isOutNow(p));

  function injectStyles() {
    if (document.getElementById("cmpStyles")) return;
    const s = document.createElement("style");
    s.id = "cmpStyles";
    s.textContent = `
      .cmp-backdrop { position: fixed; inset: 0; z-index: 175; background: rgba(var(--th-scrim, 5, 5, 7), calc(0.72 * var(--th-scrim-k, 1))); backdrop-filter: blur(4px);
        display: flex; align-items: flex-start; justify-content: center; padding: min(8vh, 72px) 16px 24px;
        animation: cmpFade 160ms ease both; }
      .cmp-backdrop.out { animation: cmpFade 120ms ease reverse both; }
      @keyframes cmpFade { from { opacity: 0; } }
      .cmp-dialog { width: 100%; max-width: 780px; max-height: calc(100vh - min(8vh, 72px) - 24px); display: flex; flex-direction: column;
        background: var(--th-card, #111115); border: 1px solid var(--border-subtle); border-radius: 14px; box-shadow: var(--shadow-popover);
        overflow: hidden; animation: cmpIn 200ms var(--ease-out) both; }
      .cmp-backdrop.out .cmp-dialog { animation: cmpIn 120ms ease reverse both; }
      @keyframes cmpIn { from { opacity: 0; transform: translateY(6px) scale(0.985); } }

      .cmp-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 14px 12px 18px;
        border-bottom: 1px solid var(--border-subtle); flex-shrink: 0; }
      .cmp-title { font-size: 13.5px; font-weight: 600; color: var(--text-primary); }
      .cmp-title span { color: var(--text-tertiary); font-weight: 500; margin-left: 6px; }
      .cmp-x { width: 28px; height: 28px; flex-shrink: 0; border: none; border-radius: 7px; background: transparent; color: var(--text-tertiary);
        cursor: pointer; font-size: 14px; display: inline-flex; align-items: center; justify-content: center;
        transition: background-color 120ms ease, color 120ms ease; }
      @media (hover: hover) { .cmp-x:hover { background: var(--bg-hover); color: var(--text-primary); } }
      .cmp-scroll { overflow-y: auto; overscroll-behavior: contain; min-height: 0; }

      /* Paired header */
      .cmp-head { display: grid; grid-template-columns: minmax(0, 1fr) 40px minmax(0, 1fr); align-items: center; gap: 12px;
        padding: 16px 18px 14px; background: var(--th-well, #0D0D10); border-bottom: 1px solid var(--border-subtle); }
      .cmp-side { display: flex; align-items: center; gap: 12px; min-width: 0; }
      .cmp-side.b { flex-direction: row-reverse; text-align: right; }
      .cmp-side .sc-avatar { box-shadow: inset 0 0 0 1px rgba(var(--th-ink, 255, 255, 255), 0.1); }
      .cmp-who { min-width: 0; display: flex; flex-direction: column; gap: 3px; }
      .cmp-side.b .cmp-who { align-items: flex-end; }
      .cmp-name { font-size: 15px; font-weight: 600; color: var(--text-primary); letter-spacing: -0.01em; line-height: 1.25;
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
      .cmp-meta { display: flex; align-items: center; gap: 6px; font-family: var(--mono); font-size: 11.5px; color: var(--text-tertiary); min-width: 0; }
      .cmp-side.b .cmp-meta { flex-direction: row-reverse; }
      .cmp-acts { display: flex; gap: 4px; margin-top: 4px; flex-wrap: wrap; }
      .cmp-side.b .cmp-acts { justify-content: flex-end; }
      .cmp-act { height: 24px; padding: 0 8px; border-radius: 6px; border: 1px solid var(--border-subtle); background: transparent;
        color: var(--text-secondary); font: 500 11.5px var(--sans); cursor: pointer; white-space: nowrap;
        transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease, transform 160ms var(--ease-press); }
      .cmp-act:active { transform: scale(0.97); }
      .cmp-act.on { color: var(--pos-bright); border-color: rgba(var(--th-mint-rgb, 52, 211, 153), 0.22); }
      @media (hover: hover) { .cmp-act:hover { background: var(--bg-hover); color: var(--text-primary); border-color: var(--border-default); } }
      .cmp-tally { font-size: 11px; color: var(--text-tertiary); }
      .cmp-tally b { color: var(--pos-bright); font-weight: 600; font-variant-numeric: tabular-nums; }
      .cmp-swap { width: 36px; height: 36px; border-radius: 50%; border: 1px solid var(--border-default); background: var(--bg-elevated);
        color: var(--text-secondary); font-size: 15px; cursor: pointer; justify-self: center; display: inline-flex; align-items: center; justify-content: center;
        transition: background-color 120ms ease, color 120ms ease, transform 220ms var(--ease-out); }
      .cmp-swap:active { transform: scale(0.94); }
      @media (hover: hover) { .cmp-swap:hover { background: var(--bg-active); color: var(--text-primary); } }
      .cmp-slot { display: flex; align-items: center; gap: 10px; color: var(--text-tertiary); font-size: 13px; }
      .cmp-side.b .cmp-slot { flex-direction: row-reverse; }
      .cmp-slot i { width: 44px; height: 44px; border-radius: 50%; border: 1px dashed var(--border-strong); flex-shrink: 0; }

      /* Mirrored rows */
      .cmp-rows { padding: 4px 18px 16px; }
      .cmp-sec { display: flex; align-items: center; gap: 10px; margin: 14px 0 2px; font-size: 11px; font-weight: 600; color: var(--text-tertiary); letter-spacing: 0.02em; }
      .cmp-sec::before, .cmp-sec::after { content: ""; flex: 1; height: 1px; background: var(--border-subtle); }
      .cmp-row { display: grid; grid-template-columns: minmax(0, 1fr) 168px minmax(0, 1fr); align-items: center; min-height: 38px; gap: 8px;
        border-bottom: 1px solid rgba(var(--th-ink, 255, 255, 255), 0.035); }
      .cmp-row:last-child { border-bottom: none; }
      .cmp-l { text-align: center; font-size: 12px; color: var(--text-secondary); line-height: 1.3; }
      .cmp-l small { display: block; font-size: 10.5px; color: var(--text-tertiary); }
      .cmp-v { display: flex; flex-direction: column; justify-content: center; align-items: flex-end; min-width: 0; padding: 5px 0; }
      .cmp-v.b { align-items: flex-start; }
      .cmp-n { font-family: var(--mono); font-size: 13.5px; font-weight: 500; color: var(--text-primary); font-variant-numeric: tabular-nums;
        padding: 2px 8px; border-radius: 6px; white-space: nowrap; transition: background-color 160ms ease, color 160ms ease; }
      .cmp-n.win { color: var(--pos-bright); background: rgba(var(--th-mint-rgb, 34, 197, 139), 0.085); }
      .cmp-n.pos { color: var(--pos-bright); }
      .cmp-n.neg { color: var(--neg-soft); }
      .cmp-n.dim { color: var(--text-tertiary); }
      .cmp-n.win.neg { color: var(--pos-bright); }
      .cmp-n .u { font-family: var(--sans); font-size: 11px; color: var(--text-tertiary); font-weight: 400; margin-left: 3px; }
      .cmp-sub { font-family: var(--mono); font-size: 10.5px; color: var(--text-tertiary); padding: 0 8px; white-space: nowrap; }
      .cmp-sub.pos { color: rgba(var(--th-mint-rgb, 52, 211, 153), 0.75); }
      .cmp-sub.neg { color: rgba(var(--th-red-rgb, 248, 113, 113), 0.75); }
      .cmp-dialog:focus { outline: none; }
      .cmp-v .sched-strip { padding: 2px 8px; }
      .cmp-form { display: flex; align-items: flex-end; gap: 8px; padding: 2px 8px; }
      .cmp-v.a .cmp-form { flex-direction: row-reverse; }
      .cmp-form svg { display: block; overflow: visible; }
      .cmp-form .cmp-n { padding: 0; }
      .cmp-form.win .cmp-fs { color: var(--pos-bright); }
      .cmp-fs { font-family: var(--mono); font-size: 12px; color: var(--text-secondary); white-space: nowrap; font-variant-numeric: tabular-nums; }

      /* Picker */
      .cmp-pick { padding: 14px 18px 18px; display: flex; flex-direction: column; gap: 14px; }
      .cmp-search { position: relative; }
      .cmp-search svg { position: absolute; left: 12px; top: 50%; transform: translateY(-50%); color: var(--text-tertiary); pointer-events: none; }
      .cmp-search input { width: 100%; height: 40px; padding: 0 12px 0 36px; border-radius: 9px; border: 1px solid var(--border-default);
        background: var(--bg-input); color: var(--text-primary); font: 14px var(--sans); outline: none; box-sizing: border-box;
        transition: border-color 120ms ease, box-shadow 120ms ease; }
      .cmp-search input::placeholder { color: var(--text-tertiary); }
      .cmp-search input:focus { border-color: rgba(var(--th-indigo-rgb, 110, 123, 242), 0.55); box-shadow: 0 0 0 3px var(--accent-soft); }
      .cmp-h { font-size: 11px; font-weight: 600; color: var(--text-tertiary); letter-spacing: 0.02em; margin-bottom: 6px; }
      .cmp-h span { font-weight: 400; }
      .cmp-list { display: flex; flex-direction: column; gap: 1px; }
      .cmp-sugg { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
      .cmp-opt { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 46px; padding: 6px 10px; border-radius: 8px;
        border: 1px solid transparent; background: transparent; color: inherit; text-align: left; cursor: pointer; font: inherit;
        transition: background-color 100ms ease, border-color 100ms ease; }
      .cmp-sugg .cmp-opt { border-color: var(--border-subtle); background: rgba(var(--th-ink, 255, 255, 255), 0.015); }
      .cmp-opt.act, .cmp-opt:focus-visible { background: var(--bg-active); outline: none; }
      @media (hover: hover) { .cmp-opt:hover { background: var(--bg-hover); border-color: var(--border-default); } }
      .cmp-opt-who { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 1px; }
      .cmp-opt-name { font-size: 13px; font-weight: 500; color: var(--text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: flex; align-items: center; gap: 6px; }
      .cmp-opt-meta { font-family: var(--mono); font-size: 11px; color: var(--text-tertiary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .cmp-opt-num { display: flex; flex-direction: column; align-items: flex-end; gap: 1px; font-family: var(--mono); font-variant-numeric: tabular-nums; flex-shrink: 0; }
      .cmp-opt-num b { font-size: 12.5px; font-weight: 500; color: var(--text-primary); }
      .cmp-opt-num span { font-size: 11px; color: var(--text-tertiary); }
      .cmp-empty { padding: 14px 10px; font-size: 12.5px; color: var(--text-tertiary); }
      .cmp-cancel { align-self: flex-start; }

      .cmp-x:focus-visible, .cmp-act:focus-visible, .cmp-swap:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
      .cmp-fadein { animation: cmpRows 160ms ease both; }
      @keyframes cmpRows { from { opacity: 0.35; } }

      @media (max-width: 760px) {
        .cmp-backdrop { padding: 0; align-items: flex-end; }
        .cmp-dialog { max-width: none; max-height: 92vh; border-radius: 14px 14px 0 0; border-bottom: none; }
        .cmp-top { padding: 10px 10px 10px 16px; }
        .cmp-x { width: 36px; height: 36px; }
        .cmp-head { grid-template-columns: minmax(0, 1fr) 36px minmax(0, 1fr); gap: 6px; padding: 14px 12px 12px; align-items: start; }
        .cmp-side, .cmp-side.b { flex-direction: column; align-items: center; text-align: center; gap: 6px; }
        .cmp-who, .cmp-side.b .cmp-who { align-items: center; width: 100%; }
        .cmp-name { font-size: 14px; white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; text-wrap: balance; }
        .cmp-meta, .cmp-side.b .cmp-meta { flex-direction: row; justify-content: center; flex-wrap: wrap; }
        .cmp-acts, .cmp-side.b .cmp-acts { justify-content: center; gap: 4px; }
        .cmp-act { height: 32px; padding: 0 9px; font-size: 12px; }
        .cmp-swap { margin-top: 4px; }
        .cmp-slot, .cmp-side.b .cmp-slot { flex-direction: column; text-align: center; font-size: 12.5px; }
        .cmp-rows { padding: 2px 10px 18px; }
        .cmp-row { grid-template-columns: minmax(0, 1fr) 92px minmax(0, 1fr); gap: 4px; min-height: 42px; }
        .cmp-l { font-size: 11.5px; }
        .cmp-n { font-size: 13.5px; padding: 2px 6px; }
        .cmp-sub { padding: 0 6px; }
        .cmp-v .sched-strip { padding: 2px 4px; }
        .cmp-v .sched-box { width: 22px; }
        .cmp-form { padding: 2px 6px; gap: 6px; }
        .cmp-pick { padding: 12px 12px 18px; }
        .cmp-search input { height: 44px; font-size: 16px; }
        .cmp-sugg { grid-template-columns: 1fr; }
        .cmp-opt { min-height: 52px; }
      }
      @media (prefers-reduced-motion: reduce) {
        .cmp-backdrop, .cmp-dialog, .cmp-backdrop.out, .cmp-backdrop.out .cmp-dialog, .cmp-fadein { animation: none; }
      }
    `;
    document.head.appendChild(s);
  }

  // ---------- Tags (same rules as the Market's name cell) ----------
  function tagHtml(p) {
    const off = String(p.injuryOfficial || "").toLowerCase();
    const why = [p.injuryOfficial && p.injuryOfficial !== "Available" ? `NBA official: ${p.injuryOfficial}${p.injuryOfficialReason ? ` (${p.injuryOfficialReason})` : ""}` : "",
      p.injury, p.injuryReturn ? `est. return ${p.injuryReturn}` : ""].filter(Boolean).join(" · ");
    const t = (cls, label, title) => `<span class="micro-tag ${cls}" title="${esc(title || why)}">${label}</span>`;
    if (off && off !== "available") {
      if (off === "out") return t("out", "OUT");
      if (off === "doubtful") return t("out", "DOUBT");
      if (off === "questionable") return t("dtd", "Q");
      if (off === "probable") return t("dtd", "PROB");
    }
    if (!off && p.injuryStatus) {
      const s = String(p.injuryStatus).toLowerCase();
      const label = s.startsWith("out") ? "OUT" : s.includes("day") ? "DTD" : s.includes("susp") ? "SUSP" : "INJ";
      return t(label === "DTD" ? "dtd" : "out", label);
    }
    if (p.isLikelyDnp || p.isFringeDnp) return t("dnp", "DNP", "No games in the last two rounds, so projected to hold price");
    if (p.isZeroGames) return t("g0", "0G", "No games this round");
    if (p.cashPeak) return t("peak", "PEAK", `Cash cow near peak — next round est. ${money(p.nextRise || 0)} (good sell window)`);
    if (p.schedJump4) return t("surge", `→${p.gamesNext}G`, `Jumps from ${p.games}G this round to ${p.gamesNext}G next round`);
    return "";
  }

  // ---------- Form bars: points per game, last 5 rounds, against the per-game average his price needs ----------
  function holdPpg(p) {
    const magic = st().magicNumber || (window.SchoopsPricing && window.SchoopsPricing.DEFAULT_MAGIC_NUMBER) || 712000;
    return (Number(p.price) || 0) / magic;
  }
  function formSvg(p, maxV) {
    const t = (p.formHistory || []).slice(-5);
    if (!t.length) return `<span class="cmp-fs" style="color:var(--text-tertiary)">no games yet</span>`;
    const hold = holdPpg(p);
    const H = 24, BW = 8, GAP = 3;
    const bw = t.length * (BW + GAP) - GAP;
    const bars = t.map(([rnd, pts, gp], i) => {
      const x = i * (BW + GAP);
      const v = gp > 0 ? pts / gp : null;
      const hit = (tip) => `<rect x="${x - GAP / 2}" y="0" width="${BW + GAP}" height="${H}" fill="transparent" data-tip="${esc(tip)}" />`;
      if (v === null) return `<rect x="${x}" y="${H - 2}" width="${BW}" height="2" rx="1" style="fill: rgba(var(--th-ink, 255, 255, 255), 0.14)" />${hit(`<div class="tip-h">Round ${rnd}</div><div class="tip-dim">Didn't play</div>`)}`;
      const h = Math.max(2, (Math.max(v, 0) / maxV) * H);
      const beat = v >= hold;
      const tip = `<div class="tip-h">Round ${rnd}</div><div class="tip-row"><span>Score</span><b>${pts}</b></div><div class="tip-row"><span>Per game</span><b>${v.toFixed(1)}</b></div><div class="tip-row"><span>Games</span><b>${gp}</b></div><div class="${beat ? "tip-pos" : "tip-neg"}">${beat ? "Above" : "Below"} the ${hold.toFixed(1)}/game his price needs</div>`;
      return `<rect x="${x}" y="${H - h}" width="${BW}" height="${h}" rx="1.5" fill="${beat ? "var(--pos-bright)" : "var(--neg-soft)"}" opacity="0.85" />${hit(tip)}`;
    }).join("");
    const lineY = H - (hold / maxV) * H;
    return `<svg width="${bw}" height="${H}" viewBox="0 0 ${bw} ${H}" aria-label="Points per game, last ${t.length} rounds">${bars}<line x1="-2" x2="${bw + 2}" y1="${lineY.toFixed(1)}" y2="${lineY.toFixed(1)}" style="stroke: rgba(var(--th-ink, 255, 255, 255), 0.5)" stroke-width="1" stroke-dasharray="2 2" pointer-events="none" /></svg>`;
  }
  function recentPpg(p) {
    const t = (p.formHistory || []).slice(-3);
    const g = t.reduce((s, r) => s + (Number(r[2]) || 0), 0);
    return g > 0 ? t.reduce((s, r) => s + (Number(r[1]) || 0), 0) / g : null;
  }

  // ---------- Metric rows ----------
  // Each: label, value text per side, a number to compare (null = no winner), which way is better, the gap that counts.
  function metrics(a, b) {
    const r = Number(st().round) || 0;
    const gamesTxt = (p) => {
      const g = Number(p.games) || 0, e = num(p.expGames);
      if (!g) return { t: "no games", cls: "dim" };
      if (e === null || e >= g - 0.05) return { t: `${g} of ${g}` };
      if (e <= 0.05) return { t: `0 of ${g}`, cls: "neg" };
      return { t: `${e.toFixed(1)} of ${g}` };
    };
    const beOf = (p) => {
      const rf = p.roundFinish;
      if (p.be === null || p.be === undefined) return { t: "—", cls: "dim", v: null };
      if (rf && rf.atFloor && (p.priceChange || 0) >= 0 && (p.dist === null || p.dist < 0)) return { t: `${p.be}`, sub: "at floor", v: null };
      // Same gap the Market shows beside the breakeven (projection minus breakeven over the games he's likely to play)
      const d = p.dist === null || p.dist === undefined ? null : Math.round(p.dist);
      return { t: `${p.be}`, sub: d === null ? "" : `${d > 0 ? "+" : ""}${d}`, subCls: d === null ? "" : d > 0 ? "pos" : d < 0 ? "neg" : "",
        subTitle: "Projected score minus breakeven, over the games he's likely to play (same as the Market)", v: Number(p.be) };
    };
    const range = (p) => (p.projIsOurs && num(p.ppgLo) !== null && num(p.ppgHi) !== null
      ? { t: `${p.ppgLo}–${p.ppgHi}`, u: "a game", v: (Number(p.ppgLo) + Number(p.ppgHi)) / 2 } : { t: "—", cls: "dim", v: null });
    const g3 = (p) => [p.games, p.gamesNext, p.gamesAfter].map(num);
    const g3sum = (p) => { const g = g3(p); return g.some((x) => x === null) ? null : g.reduce((s, x) => s + x, 0); };
    const fA = recentPpg(a), fB = recentPpg(b);
    const maxV = Math.max(1, holdPpg(a), holdPpg(b), ...[a, b].flatMap((p) => (p.formHistory || []).slice(-5).map((x) => (x[2] > 0 ? x[1] / x[2] : 0)))) * 1.08;
    const beA = beOf(a), beB = beOf(b), rA = range(a), rB = range(b), gA = gamesTxt(a), gB = gamesTxt(b);
    const pc = (v) => (v > 0 ? "pos" : v < 0 ? "neg" : "dim");
    return [
      { sec: "Price" },
      { k: "price", l: "Price", a: { t: priceM(a.price) }, b: { t: priceM(b.price) } },
      { k: "new", l: "Est. new price", a: { t: priceM(a.newPrice) }, b: { t: priceM(b.newPrice) } },
      { k: "pc", l: "Proj price change", a: { t: money(a.priceChange), cls: pc(a.priceChange), v: a.priceChange }, b: { t: money(b.priceChange), cls: pc(b.priceChange), v: b.priceChange }, dir: 1, gap: 30000 },
      { k: "be", l: "Breakeven", sub: "lower is easier", a: beA, b: beB, dir: -1, gap: 5 },
      { sec: `Round ${r}` },
      { k: "proj", l: "Projection", a: { t: `${a.proj}`, v: a.proj }, b: { t: `${b.proj}`, v: b.proj }, dir: 1, gap: 3 },
      { k: "games", l: "Games", sub: "expected of scheduled", a: { ...gA, v: num(a.expGames) }, b: { ...gB, v: num(b.expGames) }, dir: 1, gap: 0.3 },
      { k: "range", l: "Likely per-game", a: rA, b: rB, dir: 1, gap: 2 },
      { sec: `Rounds ${r}–${r + 2}` },
      { k: "sched", l: "Games per round", sub: `R${r} · R${r + 1} · R${r + 2}`, html: true, a: { h: S().renderSchedStrip(a, r), v: g3sum(a) }, b: { h: S().renderSchedStrip(b, r), v: g3sum(b) }, dir: 1, gap: 1 },
      { k: "pts3", l: "3-round points", a: { t: `${a.pts3 ?? "—"}`, v: num(a.pts3) }, b: { t: `${b.pts3 ?? "—"}`, v: num(b.pts3) }, dir: 1, gap: 5 },
      { k: "ppm", l: "Value", sub: "pts per $1M", a: { t: a.ptsPerM === null ? "—" : Number(a.ptsPerM).toFixed(1), v: num(a.ptsPerM) }, b: { t: b.ptsPerM === null ? "—" : Number(b.ptsPerM).toFixed(1), v: num(b.ptsPerM) }, dir: 1, gap: 0.5 },
      { sec: "Form" },
      { k: "form", l: "Recent form", sub: `R${Math.max(1, r - 2)} / R${Math.max(1, r - 1)} · per game, last 5`, html: true,
        a: { h: formSvg(a, maxV), s: `${a.r_minus_2 ?? "—"} / ${a.r_minus_1 ?? "—"}`, v: fA }, b: { h: formSvg(b, maxV), s: `${b.r_minus_2 ?? "—"} / ${b.r_minus_1 ?? "—"}`, v: fB }, dir: 1, gap: 2, form: true },
      { k: "owned", l: "Owned", a: { t: `${(Number(a.owned) || 0).toFixed(1)}%` }, b: { t: `${(Number(b.owned) || 0).toFixed(1)}%` } }
    ];
  }
  function winner(m) {
    if (!m.dir || m.a.v === null || m.a.v === undefined || m.b.v === null || m.b.v === undefined) return null;
    const d = (m.a.v - m.b.v) * m.dir;
    if (Math.abs(d) < m.gap) return null;
    return d > 0 ? "a" : "b";
  }

  // ---------- Rendering ----------
  function sideHtml(p, side, wins, total) {
    if (!p) return `<div class="cmp-side ${side}"><div class="cmp-slot"><i></i><span>Pick a player</span></div></div>`;
    const tag = tagHtml(p);
    return `<div class="cmp-side ${side}">
      ${S().renderAvatar(p, 44)}
      <div class="cmp-who">
        <div class="cmp-name" title="${esc(p.name)}">${esc(p.name)}</div>
        <div class="cmp-meta"><span>${esc(p.team)} · ${esc(p.pos)}</span>${tag}</div>
        ${total ? `<div class="cmp-tally">${wins ? `Ahead on <b>${wins}</b> of ${total}` : `Ahead on 0 of ${total}`}</div>` : ""}
        <div class="cmp-acts">
          <button type="button" class="cmp-act" data-cmp-change="${side}">Change</button>
          <button type="button" class="cmp-act" data-cmp-inspect="${esc(p.id)}">Inspect</button>
          <button type="button" class="cmp-act ${p.inSquad ? "on" : ""}" data-cmp-squad="${esc(p.id)}" aria-pressed="${p.inSquad ? "true" : "false"}">${p.inSquad ? "✓ In squad" : "+ Squad"}</button>
        </div>
      </div>
    </div>`;
  }
  function valHtml(m, side, win) {
    const v = m[side];
    const cls = ["cmp-n", v.cls || "", win === side ? "win" : ""].join(" ").trim();
    if (m.form) return `<div class="cmp-form ${win === side ? "win" : ""}">${v.h}<span class="cmp-fs">${esc(v.s)}</span></div>`;
    if (m.html) return v.h;
    return `<span class="${cls}">${esc(v.t)}${v.u ? `<span class="u">${esc(v.u)}</span>` : ""}</span>${v.sub ? `<span class="cmp-sub ${v.subCls || ""}"${v.subTitle ? ` title="${esc(v.subTitle)}"` : ""}>${esc(v.sub)}</span>` : ""}`;
  }
  function compareHtml(a, b) {
    const ms = metrics(a, b);
    const scored = ms.filter((m) => !m.sec && m.dir);
    const wins = { a: 0, b: 0 };
    const rows = ms.map((m) => {
      if (m.sec) return `<div class="cmp-sec">${esc(m.sec)}</div>`;
      const w = winner(m);
      if (w) wins[w]++;
      return `<div class="cmp-row" data-cmp-row="${m.k}">
        <div class="cmp-v a">${valHtml(m, "a", w)}</div>
        <div class="cmp-l">${esc(m.l)}${m.sub ? `<small>${esc(m.sub)}</small>` : ""}</div>
        <div class="cmp-v b">${valHtml(m, "b", w)}</div>
      </div>`;
    }).join("");
    return `<div class="cmp-head">
        ${sideHtml(a, "a", wins.a, scored.length)}
        <button type="button" class="cmp-swap" data-cmp-swap aria-label="Swap sides" title="Swap sides">⇄</button>
        ${sideHtml(b, "b", wins.b, scored.length)}
      </div>
      <div class="cmp-rows cmp-fadein">${rows}</div>`;
  }

  function optHtml(p, idx, anchor) {
    const d = anchor ? p.price - anchor.price : null;
    const meta = `${esc(p.team)} · ${esc(p.pos)}${d === null ? "" : ` · ${d >= 0 ? "+" : "−"}$${(Math.abs(d) / 1e6).toFixed(2)}M`}`;
    return `<button type="button" class="cmp-opt ${idx === activeIdx ? "act" : ""}" data-cmp-pick="${esc(p.id)}" data-idx="${idx}">
      ${S().renderAvatar(p, 32)}
      <span class="cmp-opt-who"><span class="cmp-opt-name"><span style="overflow:hidden;text-overflow:ellipsis">${esc(p.name)}</span>${tagHtml(p)}</span><span class="cmp-opt-meta">${meta}</span></span>
      <span class="cmp-opt-num"><b>${priceM(p.price)}</b><span>${p.proj} proj</span></span>
    </button>`;
  }
  // Same position, within ±$3.5M. At the top or bottom of the market that can be fewer than 4 players, so the price
  // window widens (±$5M, ±$7.5M, ±$10M) only as far as needed, and the label says which window was used.
  const WINDOWS = [PRICE_WINDOW, 5000000, 7500000, 10000000];
  function suggestions(anchor, exclude) {
    const all = Object.values(st().computedById || {});
    if (!anchor) {
      return { list: all.filter((p) => !p.isInactive && !p.isLikelyDnp && !isOut(p) && !exclude.has(p.id))
        .sort((x, y) => (y.owned || 0) - (x.owned || 0)).slice(0, 4), win: null };
    }
    const pos = new Set(posList(anchor));
    const pool = all.filter((p) => p.id !== anchor.id && !exclude.has(p.id) && !p.isInactive && !p.isLikelyDnp && !p.isFringeDnp && !isOut(p)
      && posList(p).some((x) => pos.has(x)));
    let win = WINDOWS[0], within = [];
    for (const w of WINDOWS) {
      win = w;
      within = pool.filter((p) => Math.abs(p.price - anchor.price) <= w);
      if (within.length >= 4) break;
    }
    const list = within.map((p) => ({ p, s: (Number(p.pts3) || 0) - (Math.abs(p.price - anchor.price) / 1e6) * 4 }))
      .sort((x, y) => y.s - x.s).slice(0, 4).map((x) => x.p);
    return { list, win };
  }
  function searchResults(exclude) {
    const q = norm(query).trim();
    if (!q) return [];
    const words = q.split(/\s+/);
    return Object.values(st().computedById || {})
      .filter((p) => !exclude.has(p.id))
      .map((p) => {
        const n = norm(p.name), team = String(p.team || "").toLowerCase();
        if (!words.every((w) => n.includes(w) || team === w)) return null;
        const starts = n.startsWith(q) || n.split(" ").some((part) => part.startsWith(words[0]));
        return { p, s: (starts ? 1000 : 0) + (Number(p.owned) || 0) + (p.isInactive ? -500 : 0) };
      })
      .filter(Boolean).sort((x, y) => y.s - x.s).slice(0, 8).map((x) => x.p);
  }
  function pickHtml() {
    const a = rowOf(A), b = rowOf(B);
    const anchor = picking === "a" ? b : a;               // suggestions are like the OTHER side
    const keep = picking === "a" ? a : b;                 // the player being replaced (if any) is excluded too
    const exclude = new Set([anchor && anchor.id, keep && keep.id].filter(Boolean));
    const res = searchResults(exclude);
    const sg = suggestions(anchor, exclude), sugg = sg.list;
    const listOpts = query.trim() ? res : sugg;
    activeIdx = Math.min(activeIdx, Math.max(0, listOpts.length - 1));
    const head = `<div class="cmp-head">
        ${picking === "a" ? sideHtml(null, "a") : sideHtml(a, "a")}
        <span></span>
        ${picking === "b" ? sideHtml(null, "b") : sideHtml(b, "b")}
      </div>`;
    const search = `<div class="cmp-search">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="16.5" y1="16.5" x2="21" y2="21"/></svg>
        <input id="cmpSearch" type="text" placeholder="Search any player to compare…" value="${esc(query)}" autocomplete="off" spellcheck="false" aria-label="Search any player to compare" />
      </div>`;
    let body;
    if (query.trim()) {
      body = res.length ? `<div class="cmp-list" role="listbox">${res.map((p, i) => optHtml(p, i, anchor)).join("")}</div>`
        : `<div class="cmp-empty">No player matches “${esc(query.trim())}”.</div>`;
    } else if (sugg.length) {
      const label = anchor ? `Like ${esc(anchor.name.split(" ").slice(-1)[0])} <span>· same position, within ±$${(sg.win / 1e6).toFixed(1)}M</span>` : `Most owned`;
      body = `<div><div class="cmp-h">${label}</div><div class="cmp-sugg">${sugg.map((p, i) => optHtml(p, i, anchor)).join("")}</div></div>`;
    } else {
      body = `<div class="cmp-empty">No active player at ${esc(anchor ? anchor.pos : "")} within ±$10M. Search above for anyone.</div>`;
    }
    const cancel = A && B ? `<button type="button" class="cmp-act cmp-cancel" data-cmp-cancel>← Back to comparison</button>` : "";
    return `${head}<div class="cmp-pick">${search}${body}${cancel}</div>`;
  }

  function render(focusSearch) {
    if (!root) return;
    const a = rowOf(A), b = rowOf(B);
    if (!picking && (!a || !b)) picking = a ? "b" : "a";
    const scroll = root.querySelector(".cmp-scroll");
    const keepTop = scroll ? scroll.scrollTop : 0;
    const round = Number(st().round) || "";
    root.querySelector(".cmp-dialog").innerHTML = `
      <div class="cmp-top">
        <div class="cmp-title" id="cmpTitle">Compare players<span>Round ${round}</span></div>
        <button type="button" class="cmp-x" data-cmp-close aria-label="Close compare">✕</button>
      </div>
      <div class="cmp-scroll">${picking ? pickHtml() : compareHtml(a, b)}</div>`;
    const sc = root.querySelector(".cmp-scroll");
    if (sc && !focusSearch) sc.scrollTop = keepTop;
    if (picking) {
      const inp = root.querySelector("#cmpSearch");
      if (inp && focusSearch !== false) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    }
  }
  // Typing only re-draws the list, so the input keeps focus and the caret
  function renderPickList() {
    if (!root || !picking) return;
    const tmp = document.createElement("div");
    tmp.innerHTML = pickHtml();
    const fresh = tmp.querySelector(".cmp-pick");
    const cur = root.querySelector(".cmp-pick");
    if (!fresh || !cur) return render(true);
    [...cur.children].forEach((el) => { if (!el.classList.contains("cmp-search")) el.remove(); });
    [...fresh.children].forEach((el) => { if (!el.classList.contains("cmp-search")) cur.appendChild(el); });
  }

  function pick(id) {
    if (picking === "a") A = id; else B = id;
    if (A && A === B) { if (picking === "a") B = null; else A = null; }
    query = ""; activeIdx = 0;
    picking = A && B ? null : (A ? "b" : "a");
    render(true);
    if (!picking) root.querySelector(".cmp-dialog").focus({ preventScroll: true });
  }

  function onClick(e) {
    const t = e.target;
    if (t === root) { close(); return; }
    if (t.closest("[data-cmp-close]")) { close(); return; }
    const opt = t.closest("[data-cmp-pick]");
    if (opt) { pick(opt.dataset.cmpPick); return; }
    if (t.closest("[data-cmp-swap]")) {
      const x = A; A = B; B = x; render(false);
      const sw = root.querySelector(".cmp-swap"); if (sw) sw.focus({ preventScroll: true }); // press again to swap back
      return;
    }
    const ch = t.closest("[data-cmp-change]");
    if (ch) { picking = ch.dataset.cmpChange; query = ""; activeIdx = 0; render(true); return; }
    if (t.closest("[data-cmp-cancel]")) { picking = null; query = ""; render(false); return; }
    const ins = t.closest("[data-cmp-inspect]");
    if (ins) { const id = ins.dataset.cmpInspect; close(); if (S().openInspector) S().openInspector(id); return; }
    const sq = t.closest("[data-cmp-squad]");
    if (sq) {
      const id = sq.dataset.cmpSquad, s = st();
      if (!s.squadIds) return;
      if (s.squadIds[id]) delete s.squadIds[id]; else s.squadIds[id] = true;
      if (S().savePrefs) S().savePrefs();
      if (S().render) S().render();
      render(false);
      const again = root && root.querySelector(`[data-cmp-squad="${CSS.escape(id)}"]`);
      if (again) again.focus({ preventScroll: true });
    }
  }
  function onInput(e) {
    if (e.target.id !== "cmpSearch") return;
    query = e.target.value; activeIdx = 0;
    renderPickList();
  }
  function moveActive(dir) {
    const opts = [...root.querySelectorAll(".cmp-opt")];
    if (!opts.length) return;
    activeIdx = (activeIdx + dir + opts.length) % opts.length;
    opts.forEach((o, i) => o.classList.toggle("act", i === activeIdx));
    opts[activeIdx].scrollIntoView({ block: "nearest" });
  }
  function onKey(e) {
    if (!root) return;
    e.stopPropagation(); // the app's single-key shortcuts (j/k, g v, Escape closing the Inspector) stay quiet under the modal
    if (e.key === "Escape") {
      e.preventDefault();
      if (picking && query) { query = ""; activeIdx = 0; const inp = root.querySelector("#cmpSearch"); if (inp) inp.value = ""; renderPickList(); return; }
      if (picking && A && B) { picking = null; render(false); return; }
      close();
      return;
    }
    if (picking && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); moveActive(e.key === "ArrowDown" ? 1 : -1); return; }
    if (picking && e.key === "Enter" && e.target.id === "cmpSearch") {
      const o = root.querySelectorAll(".cmp-opt")[activeIdx];
      if (o) { e.preventDefault(); pick(o.dataset.cmpPick); }
      return;
    }
    if (e.key === "Tab") { // keep focus inside the dialog
      const f = [...root.querySelectorAll("button, input")].filter((x) => !x.disabled && x.offsetParent !== null);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  }

  function open(idA, idB) {
    if (!S() || !S().getState) return;
    injectStyles();
    A = rowOf(idA) ? String(idA) : null;
    B = rowOf(idB) && String(idB) !== A ? String(idB) : null;
    picking = A && B ? null : (A ? "b" : "a");
    query = ""; activeIdx = 0;
    if (!root) {
      lastFocus = document.activeElement;
      root = document.createElement("div");
      root.id = ROOT_ID;
      root.className = "cmp-backdrop";
      root.innerHTML = `<div class="cmp-dialog" role="dialog" tabindex="-1" aria-modal="true" aria-labelledby="cmpTitle"></div>`;
      root.addEventListener("click", onClick);
      root.addEventListener("input", onInput);
      document.addEventListener("keydown", onKey, true);
      document.body.appendChild(root);
      prevOverflow = document.documentElement.style.overflow;
      document.documentElement.style.overflow = "hidden";
    }
    render(true);
    // Comparison: focus the dialog itself (focusing a button would pop the site's hover box over the header)
    if (!picking) root.querySelector(".cmp-dialog").focus({ preventScroll: true });
  }
  function close() {
    if (!root) return;
    const el = root;
    root = null;
    document.removeEventListener("keydown", onKey, true);
    document.documentElement.style.overflow = prevOverflow;
    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) el.remove();
    else { el.classList.add("out"); setTimeout(() => el.remove(), 130); }
    if (lastFocus && lastFocus.focus && document.contains(lastFocus)) lastFocus.focus({ preventScroll: true });
  }

  // Inspector (or anywhere else): <button data-insp-compare="<player id>">Compare</button>
  document.addEventListener("click", (e) => {
    const btn = e.target.closest && e.target.closest("[data-insp-compare]");
    if (btn) { e.preventDefault(); open(btn.dataset.inspCompare); }
  });
  // Keep numbers fresh if the page recomputes (live scores) while it's open
  document.addEventListener("schoops:live", () => { if (root && !picking) render(false); });

  window.SchoopsCompare = { open, close, isOpen: () => !!root };
})();
