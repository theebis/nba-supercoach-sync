// Player page extras: past seasons (data/player_history.json, scripts/build_player_history.py) and his average with /
// without his key teammates this season (data/player_splits.json, scripts/player_splits.py). Small samples are shown
// greyed with a note, never hidden. Both files load on the first player page opened.
(function () {
  "use strict";
  const S = () => window.SCHOOPS;
  const store = { hist: null, splits: null, loading: false, failAt: 0 };
  const SMALL_SEASON = 20; // games: fewer and the season average is a guess
  const SMALL_SPLIT = 3;   // games without him

  function load() {
    if (store.loading || (store.hist && store.splits)) return;
    if (store.failAt && Date.now() - store.failAt < 30000) return;
    store.loading = true;
    const get = (f) => fetch(`${new URL(f, location.href).href}?t=${Math.floor(Date.now() / 600000)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    Promise.all([store.hist ? Promise.resolve({ players: store.hist }) : get("data/player_history.json"), store.splits ? Promise.resolve({ players: store.splits }) : get("data/player_splits.json")]).then(([h, s]) => {
      if (h && h.players) store.hist = h.players;
      if (s && s.players) store.splits = s.players;
      store.failAt = (store.hist && store.splits) ? 0 : Date.now();
      store.loading = false;
      if (S() && S().getState().inspectorId) S().render();
    });
  }

  const f1 = (x) => (Math.round(x * 10) / 10).toFixed(1);

  function seasonsHtml(p) {
    const rows = (store.hist && store.hist[p.id]) || null;
    const seasons = rows ? Object.keys(rows).sort().reverse() : [];
    if (!seasons.length) return store.hist ? `<div class="pc-none">No NBA games in the last four seasons (rookie or new to the league).</div>` : "";
    const esc = S().escapeHtml;
    return `<div class="pc-tbl pc-seasons">
      <div class="pc-h"><span>Season</span><span>Games</span><span>Avg</span><span>Min</span><span>Best</span></div>
      ${seasons.map((k) => {
        const [g, avg, min, hi, team] = rows[k];
        const small = g < SMALL_SEASON;
        return `<div class="pc-r${small ? " small" : ""}"${small ? ` title="Only ${g} games: a small sample"` : ""}><span>${esc(k)} <i>${esc(team)}</i></span><span>${g}</span><b>${f1(avg)}</b><span>${f1(min)}</span><span>${hi}</span></div>`;
      }).join("")}
    </div>`;
  }

  function splitsHtml(p) {
    const rows = (store.splits && store.splits[p.id]) || [];
    const st = S().getState();
    const esc = S().escapeHtml;
    if (!rows.length) return "";
    return `<div class="pc-tbl pc-splits">
      <div class="pc-h"><span>Teammate</span><span>With</span><span>Without</span><span>Diff</span></div>
      ${rows.map(([mid, wAvg, wN, woAvg, woN]) => {
        const m = st.computedById[mid];
        const small = woN < SMALL_SPLIT || wN < SMALL_SPLIT;
        const d = woAvg - wAvg;
        const title = `${p.name} averages ${f1(wAvg)} in ${wN} game${wN === 1 ? "" : "s"} with ${m ? m.name : "him"} and ${f1(woAvg)} in ${woN} without${small ? ". Small sample: treat as a hint, not a pattern" : ""}`;
        return `<div class="pc-r${small ? " small" : ""}" title="${esc(title)}"><span class="pc-mate">${m ? `<button type="button" class="pc-link" data-pc-player="${esc(mid)}">${esc(m.name)}</button>` : "–"}</span><span>${f1(wAvg)} <i>${wN}g</i></span><span>${f1(woAvg)} <i>${woN}g</i></span><b>${d > 0 ? "+" : d < 0 ? "−" : ""}${f1(Math.abs(d))}</b></div>`;
      }).join("")}
    </div>`;
  }

  function html(p) {
    if (!p || !S()) return "";
    load();
    if (!store.hist) return "";
    const sp = splitsHtml(p);
    return `<div class="insp-section pc-sec">
      <div class="insp-section-title">Past seasons <span class="pc-sub">SC average a game</span></div>
      ${seasonsHtml(p)}
    </div>
    ${sp ? `<div class="insp-section pc-sec">
      <div class="insp-section-title">With / without <span class="pc-sub">this season, SC a game</span></div>
      ${sp}
      <div class="pc-note">Greyed = fewer than ${SMALL_SPLIT} games, too few to read much into.</div>
    </div>` : ""}`;
  }

  function css() {
    const st = document.createElement("style");
    st.id = "pcCss";
    st.textContent = `
      .pc-sub { font-weight: 400; color: var(--text-tertiary); margin-left: 6px; text-transform: none; letter-spacing: 0; }
      .pc-tbl { display: flex; flex-direction: column; font-size: 12px; }
      .pc-h, .pc-r { display: grid; align-items: baseline; gap: 8px; padding: 5px 0; }
      .pc-seasons .pc-h, .pc-seasons .pc-r { grid-template-columns: minmax(0, 1.6fr) 0.7fr 0.7fr 0.7fr 0.7fr; }
      .pc-splits .pc-h, .pc-splits .pc-r { grid-template-columns: minmax(0, 1.6fr) 1fr 1fr 0.7fr; }
      .pc-h { font-size: 11px; color: var(--text-tertiary); border-bottom: 1px solid var(--border-subtle); }
      .pc-r { border-bottom: 1px solid var(--border-subtle); color: var(--text-secondary); font-variant-numeric: tabular-nums; }
      .pc-r:last-child { border-bottom: 0; }
      .pc-h > :not(:first-child), .pc-r > :not(:first-child) { text-align: right; }
      .pc-r b { color: var(--text-primary); font-weight: 600; }
      .pc-r i { font-style: normal; color: var(--text-tertiary); font-size: 11px; }
      .pc-r.small { opacity: .5; }
      .pc-mate { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .pc-link { border: 0; background: none; padding: 0; font: inherit; color: var(--text-primary); cursor: pointer; text-align: left; }
      .pc-link:hover { text-decoration: underline; text-underline-offset: 2px; }
      .pc-note, .pc-none { font-size: 11px; color: var(--text-tertiary); margin-top: 6px; }
    `;
    document.head.appendChild(st);
  }

  function init() {
    css();
    document.addEventListener("click", (e) => {
      const b = e.target.closest("[data-pc-player]");
      if (b && S()) S().openInspector(b.dataset.pcPlayer);
    });
  }
  window.SchoopsPlayerCtx = { html, load };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
