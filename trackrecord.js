// Track record (HIDDEN: only at #track, in no menu, until the owner decides to publish it). How SC Lab's calls made
// before each round turned out, from data/track_record.json (scripts/track_record.py; git-ignored for now, so the
// live site shows "not published yet").
(function () {
  "use strict";
  const S = () => window.SCHOOPS;
  const isOpen = () => S() && S().getState().activeNav === "track";
  const store = { data: undefined, loading: false };
  const ord = (n) => { const t = n % 100, u = n % 10; return `${n}${t > 10 && t < 14 ? "th" : u === 1 ? "st" : u === 2 ? "nd" : u === 3 ? "rd" : "th"}`; };
  const pc = (x) => (x === null || x === undefined ? "–" : `${Math.round(x * 100)}%`);

  function load() {
    if (store.loading || store.data !== undefined) return;
    store.loading = true;
    fetch(`${new URL("data/track_record.json", location.href).href}?t=${Math.floor(Date.now() / 600000)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((j) => { store.data = j; store.loading = false; if (isOpen()) render(); });
  }

  function html() {
    const d = store.data;
    if (d === undefined) return `<div class="tr"><div class="tr-card tr-empty">Loading…</div></div>`;
    if (!d || !d.rounds || !d.rounds.length) return `<div class="tr"><div class="tr-card tr-empty">The track record isn't published yet.</div></div>`;
    const esc = S().escapeHtml;
    const real = d.rounds.filter((r) => r.proj);
    const rows = real.map((r) => `<div class="tr-r">
        <span>R${r.round}</span><span>${r.proj.n}</span><b>${r.proj.ours_avg_miss}</b><span>${r.proj.sc_avg_miss ?? "–"}</span><span>${pc(r.proj.closer)}</span><span>${pc(r.proj.in_range)}</span>
        <span>${r.captain ? `${esc(r.captain.name.split(" ").slice(-1)[0])} ${r.captain.scored} <i>(${ord(r.captain.rank)} of ${r.captain.of})</i>` : "–"}</span>
      </div>`).join("");
    const be = d.rounds.filter((r) => r.breakeven);
    const beN = be.reduce((t, r) => t + r.breakeven.n, 0), beOk = be.reduce((t, r) => t + r.breakeven.right * r.breakeven.n, 0);
    return `<div class="tr">
      <section class="tr-card">
        <div class="tr-h"><div class="tr-t">Projections, frozen at tip-off</div><div class="tr-s">Each player's projection as it stood before his first game of the round, against what he scored. SuperCoach's own projection, frozen at the same moment, alongside. Only players who played.</div></div>
        <div class="tr-tbl">
          <div class="tr-r tr-hd"><span>Round</span><span>Players</span><span>SC Lab miss</span><span>SuperCoach miss</span><span>We were closer</span><span>Inside our range</span><span>Top projection</span></div>
          ${rows || `<div class="tr-empty">No round with frozen projections has finished yet.</div>`}
        </div>
        <div class="tr-foot">Miss = average points between projection and score. Rounds before Round 6 aren't shown: projections weren't frozen at tip-off then, and re-running today's model on them would flatter it.</div>
      </section>
      ${beN ? `<section class="tr-card"><div class="tr-h"><div class="tr-t">Breakevens</div><div class="tr-s">When a player beat or missed his breakeven by 10+ points, his price went the way it said <b>${(Math.floor(beOk / beN * 1000) / 10).toFixed(1)}%</b> of the time (${beN.toLocaleString()} cases, Rounds ${be[0].round}–${be[be.length - 1].round}).</div></div></section>` : ""}
    </div>`;
  }

  function css() {
    const st = document.createElement("style");
    st.textContent = `
      .tr { padding: 14px 18px 28px; display: grid; gap: 14px; max-width: 980px; }
      .tr-card { border: 1px solid var(--border-subtle); border-radius: 12px; background: var(--th-panel, #0F0F12); overflow: hidden; }
      .tr-empty { padding: 22px 16px; color: var(--text-tertiary); font-size: 13px; }
      .tr-h { padding: 14px 16px 12px; border-bottom: 1px solid var(--border-subtle); }
      .tr-t { font-size: 14px; font-weight: 600; color: var(--text-primary); }
      .tr-s { font-size: 12.5px; color: var(--text-tertiary); margin-top: 4px; line-height: 1.5; text-wrap: pretty; }
      .tr-s b { color: var(--text-primary); }
      .tr-tbl { overflow-x: auto; }
      .tr-r { display: grid; grid-template-columns: 60px 64px 92px 112px 106px 110px minmax(170px, 1fr); gap: 10px; padding: 9px 16px; border-bottom: 1px solid var(--border-subtle);
        font-size: 12.5px; color: var(--text-secondary); font-variant-numeric: tabular-nums; min-width: 760px; align-items: baseline; }
      .tr-r b { color: var(--text-primary); }
      .tr-r i { font-style: normal; color: var(--text-tertiary); }
      .tr-hd { font-size: 11px; color: var(--text-tertiary); }
      .tr-foot { padding: 10px 16px 12px; font-size: 11.5px; color: var(--text-tertiary); line-height: 1.5; }
      @media (max-width: 760px) { .tr { padding: 10px 10px 90px; } }
    `;
    document.head.appendChild(st);
  }

  function render() {
    const root = document.getElementById("trackViewRoot");
    if (!root || !S()) return;
    if (!isOpen()) { root.style.display = "none"; return; }
    root.style.display = "block";
    const crumb = document.getElementById("vhCrumb");
    if (crumb) crumb.textContent = "Track record";
    const count = document.getElementById("vhCount");
    if (count) count.textContent = "";
    ["marketHeaderControls", "moduleHeaderActions"].forEach((id) => { const e = document.getElementById(id); if (e) e.style.display = "none"; });
    load();
    root.innerHTML = html();
  }

  function init() {
    if (!S()) return;
    css();
    const after = document.getElementById("weekViewRoot") || document.getElementById("tradeLabViewRoot");
    const root = document.createElement("div");
    root.id = "trackViewRoot";
    root.className = "view-body";
    root.style.display = "none";
    if (after) after.insertAdjacentElement("afterend", root);
    S().onRender(render);
    render();
  }
  window.SchoopsTrack = { render };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
