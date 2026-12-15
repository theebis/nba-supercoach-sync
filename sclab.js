/* SC Lab NBA: shell layer (masthead island, Market views strip, small hygiene passes).
 *   - Masthead (index.html #labMast): tabs drive SCHOOPS.setActiveNav; counts mirror the sidebar counters;
 *     the clock shows when the round locks (or ends) and opens the round switcher; the sliders open Settings.
 *   - Market island: the views strip and position switch press the app's own controls (#sbSmartViews, #posPills),
 *     so every filter, saved preference and keyboard path is the same as before. The Cash | Points lens moves in.
 *   - body[data-nav] lets the stylesheet give Live its wider 1740px canvas.
 *   - Text from the data feed (injury labels like "Out · Ankle") is shown without middle dots or em dashes.
 * Nothing here stores anything: every saved setting stays in the app's own schoops_* keys.
 */
(function () {
  "use strict";
  const S = window.SCHOOPS;
  if (!S || window.SCLab) return;
  const $ = (id) => document.getElementById(id);
  const isPhone = () => window.matchMedia("(max-width: 760px)").matches;

  // ---------------------------------------------------------------- masthead
  const mast = $("labMast");
  function countFor(k) {
    const t = (id) => { const e = $(id); return e ? e.textContent.trim() : ""; };
    if (k === "market") return t("sbAllCount");
    if (k === "court") { const v = t("sbSquadCount"); return v ? `${v}/15` : ""; }
    if (k === "versus") return t("sbVersusCount");
    if (k === "tradelab") return t("sbTradeCount");
    if (k === "live") { const v = (t("sbLiveCount").match(/(\d+) live/) || [])[1]; return v ? `${v} live` : ""; }
    return "";
  }
  const CNT = { market: "labCntMarket", court: "labCntSquad", versus: "labCntVersus", tradelab: "labCntTrade", live: "labCntLive" };

  function countdown(ms) {
    const m = Math.max(0, Math.round(ms / 60000)), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
    return d ? `${d}d ${h}h` : `${h}h ${mm}m`;
  }
  // "Mon 14 Dec, 11:00 am" (short: "Mon 14 Dec"), in the viewer's own time zone
  function when(t, short) {
    const d = new Date(t);
    const day = `${d.toLocaleDateString("en-AU", { weekday: "short" })} ${d.getDate()} ${d.toLocaleDateString("en-AU", { month: "short" })}`;
    if (short) return day;
    return `${day}, ${d.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" }).replace(/\s+/g, " ").toLowerCase()}`;
  }
  const URGENT_MS = 24 * 3600e3;
  // The round clock matches how much it matters (owner, 4 Dec): during a round "● Round 7 live" with the next lockout
  // as a quiet date; more than a day out, one calm line with the date; under 24 h, a big amber countdown.
  // fit = how short it must be to clear the tabs (fitLock tries 0, 1, 2, 3 in turn):
  //   0 "Round 7 locks Tue 1 Dec, 11:00 am"   1 "R7 locks Tue 1 Dec" (live: "R7 live")   2 just the date / countdown
  //   3 icon only (live: "R7"; a countdown stays). The full wording is always the button's tooltip.
  // Returns { mode: "live" | "far" | "urgent" | "plain", main, sub, full }
  function lockState(fit) {
    const st = S.getState();
    const fx = st.fixtures || {}, r = Number(st.round), now = Date.now();
    const R = (n, f = fit) => (f ? `R${n}` : `Round ${n}`);
    const shape = (o, fullO) => ({ ...o, full: `${fullO.main} ${fullO.sub}`.trim() });
    if (st.isHistorical) return shape({ mode: "plain", main: fit >= 2 ? "" : R(r), sub: fit >= 3 ? "" : "past round" }, { main: R(r, 0), sub: "past round" });
    const times = (n) => (fx[String(n)] || []).map((g) => Date.parse(g.t)).filter((t) => !Number.isNaN(t)).sort((a, b) => a - b);
    const cur = times(r), next = times(r + 1);
    const lockAt = (n, t) => {
      if (t - now < URGENT_MS) {
        return shape({ mode: "urgent", main: fit >= 2 ? "" : `${R(n)} locks in`, sub: countdown(t - now) }, { main: `${R(n, 0)} locks in`, sub: countdown(t - now) });
      }
      return shape({ mode: "far", main: fit >= 2 ? "" : `${R(n)} locks`, sub: fit >= 3 ? "" : when(t, fit > 0) }, { main: `${R(n, 0)} locks`, sub: when(t) });
    };
    if (cur.length && now < cur[0]) return lockAt(r, cur[0]);
    const underway = cur.length && now < cur[cur.length - 1] + 3 * 3600e3;
    if (next.length && now < next[0] && (!underway || next[0] - now < URGENT_MS)) return lockAt(r + 1, next[0]);
    if (underway) {
      const sub = next.length ? `${R(r + 1, 0)} locks ${when(next[0], true)}` : `ends ${when(cur[cur.length - 1] + 3 * 3600e3, true)}`;
      return shape({ mode: "live", main: fit >= 3 ? R(r) : `${R(r)} live`, sub: fit ? "" : sub }, { main: `${R(r, 0)} live,`, sub });
    }
    return shape({ mode: "plain", main: R(r), sub: "" }, { main: R(r, 0), sub: "" });
  }
  // Writes the clock at the longest wording that leaves 12px between it and the tabs (phones: the SC Lab name)
  function fitLock() {
    const lock = $("labLock"), l1 = $("labLockLabel"), l2 = $("labLockTime");
    if (!lock || !l1 || !l2) return;
    if (!lock.querySelector(".lab-lock-dot")) lock.insertAdjacentHTML("afterbegin", `<i class="lab-lock-dot" aria-hidden="true"></i>`);
    const tabs = [...mast.querySelectorAll(".lab-tab")].filter((t) => t.offsetParent);
    const wall = tabs.length ? tabs[tabs.length - 1] : mast.querySelector(".lab-lockup");
    let ls;
    mast.classList.remove("lab-tight");
    for (let fit = 0; fit <= 4; fit++) {
      // last resort on narrow computer windows: the tabs drop their icons (the clock keeps its shortest form)
      if (fit === 4) { mast.classList.add("lab-tight"); break; }
      ls = lockState(fit);
      lock.dataset.mode = ls.mode;
      lock.dataset.fit = String(fit);
      if (l1.textContent !== ls.main) l1.textContent = ls.main;
      if (l2.textContent !== ls.sub) l2.textContent = ls.sub;
      if (!wall || !lock.offsetParent || lock.getBoundingClientRect().left >= wall.getBoundingClientRect().right + 12) break;
    }
    lock.title = `${ls.full}. Switch round or look at a past round`;
    // pulses only while one of the round's games is actually on
    lock.classList.toggle("on-now", ls.mode === "live" && /\d+ live/.test(countFor("live")));
  }
  function renderMast() {
    if (!mast) return;
    const nav = S.getState().activeNav;
    document.body.dataset.nav = nav;
    mast.querySelectorAll(".lab-tab").forEach((b) => {
      const on = b.dataset.labNav === nav || (nav === "schedule" && b.dataset.labNav === "tradelab"); // Schedule lives inside Trades
      b.classList.toggle("active", on);
      if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    for (const [k, id] of Object.entries(CNT)) { const e = $(id); const v = countFor(k); if (e && e.textContent !== v) e.textContent = v; }
    const dot = $("labLiveDot");
    if (dot) dot.hidden = !/\d+ live/.test(countFor("live"));
    fitLock();
  }
  if (mast) {
    const sportWrap = $("labSportWrap"), sportBtn = $("labSportBtn"), sportMenu = $("labSportMenu");
    const setSportOpen = (open) => {
      if (!sportWrap || !sportBtn || !sportMenu) return;
      sportWrap.classList.toggle("open", open);
      sportBtn.setAttribute("aria-expanded", open ? "true" : "false");
      sportMenu.hidden = !open;
    };
    if (sportBtn && sportMenu) {
      document.addEventListener("click", (e) => {
        if (sportWrap && !sportWrap.contains(e.target)) setSportOpen(false);
      });
      document.addEventListener("keydown", (e) => { if (e.key === "Escape") setSportOpen(false); });
    }
    mast.addEventListener("click", (e) => {
      if (e.target.closest("#labSportBtn")) {
        e.preventDefault();
        setSportOpen(sportMenu ? sportMenu.hidden : false);
        return;
      }
      const curSport = e.target.closest("[data-sport-current]");
      if (curSport) {
        e.preventDefault();
        setSportOpen(false);
        const st = S.getState();
        st.activeView = "all";
        S.setActiveNav("market");
        return;
      }
      const t = e.target.closest("[data-lab-nav]");
      if (t) {
        e.preventDefault();
        const st = S.getState();
        if (t.dataset.labNav === "market") st.activeView = "all";
        S.setActiveNav(t.dataset.labNav);
        return;
      }
      if (e.target.closest("#labSettingsBtn")) { $("openSettingsBtn").click(); return; }
      if (e.target.closest("#labMenuBtn")) { $("mobileMenuBtn").click(); return; }
      if (e.target.closest("#labLock")) {
        e.stopPropagation();
        const menu = $("roundMenu");
        if (!menu) return;
        if (menu.classList.contains("open")) { menu.classList.remove("open"); return; }
        const r = $("labLock").getBoundingClientRect();
        menu.style.bottom = "auto";
        menu.style.top = `${r.bottom + 8}px`;
        menu.style.left = `${Math.max(8, Math.min(window.innerWidth - 240, r.left))}px`;
        menu.classList.add("open");
      }
    });
    setInterval(renderMast, 30000);
  }

  // ---------------------------------------------------------------- Market island
  const views = $("labViews"), pos = $("labPos"), right = $("labViewsR");
  const modeSeg = $("marketModeSeg");
  if (right && modeSeg) right.appendChild(modeSeg);
  if (views) views.addEventListener("click", (e) => {
    const b = e.target.closest("[data-lab-view]");
    if (!b) return;
    const st = S.getState();
    // pressing the active view again goes back to every player
    if (st.activeView === b.dataset.labView) { st.activeView = "all"; S.setActiveNav("market"); return; }
    const o = document.querySelector(`#sbSmartViews [data-view="${b.dataset.labView}"]`);
    if (o) o.click();
  });
  if (pos) pos.addEventListener("click", (e) => {
    const b = e.target.closest("[data-lab-pos]");
    if (!b) return;
    const o = document.querySelector(`#posPills [data-pos="${b.dataset.labPos}"]`);
    if (o) o.click();
  });
  function renderMarket() {
    const st = S.getState();
    if (views) views.querySelectorAll("[data-lab-view]").forEach((b) => {
      const k = b.dataset.labView;
      b.classList.toggle("active", st.activeNav === "market" && st.activeView === k);
      const src = document.querySelector(`#sbSmartViews [data-view="${k}"] .sb-count`);
      const c = b.querySelector(".cnt");
      if (src && c && c.textContent !== src.textContent) c.textContent = src.textContent;
    });
    if (pos) {
      const act = document.querySelector("#posPills .active");
      const k = act ? act.dataset.pos : "ALL";
      pos.querySelectorAll("[data-lab-pos]").forEach((b) => b.classList.toggle("on", b.dataset.labPos === k));
    }
    if (modeSeg) modeSeg.querySelectorAll("[data-market-mode]").forEach((b) => b.classList.toggle("on", b.dataset.marketMode === (st.marketMode || "cash")));
    const plate = $("captainPicks");
    if (plate && plate.offsetParent && window.SCLabGrain) window.SCLabGrain.paintPlate(plate);
  }

  // ---------------------------------------------------------------- Settings: account + legal live here now
  const acctSlot = $("labAcctSlot"), acct = $("accountBtn");
  if (acctSlot && acct) acctSlot.appendChild(acct);
  const settings = $("settingsOverlay");
  if (settings) settings.addEventListener("click", (e) => {
    if (e.target.closest("[data-info-open]")) settings.classList.remove("open");
  }, true);

  // ---------------------------------------------------------------- tooltips use the SC Lab popover card
  const tip = document.querySelector(".sc-tip");
  if (tip) tip.classList.add("tip-pop");

  // ---------------------------------------------------------------- text hygiene for feed text
  const BAD = /[·•—]/;
  const fix = (s) => s.replace(/\s*·\s*/g, (m, off, all) => (all.trim() === "·" ? "" : " ")).replace(/•\s*/g, "").replace(/\s+—\s+/g, ", ").replace(/—/g, "–");
  function clean(root) {
    if (!root) return;
    if (root.nodeType === 3) { if (BAD.test(root.nodeValue)) root.nodeValue = fix(root.nodeValue); return; }
    if (root.nodeType !== 1 || /^(SCRIPT|STYLE)$/.test(root.nodeName)) return;
    if (BAD.test(root.textContent)) {
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const list = [];
      while (w.nextNode()) if (BAD.test(w.currentNode.nodeValue)) list.push(w.currentNode);
      list.forEach((n) => { n.nodeValue = fix(n.nodeValue); });
    }
    const attrs = (el) => { for (const a of ["title", "data-tip", "aria-label", "placeholder"]) { const v = el.getAttribute(a); if (v && BAD.test(v)) el.setAttribute(a, fix(v)); } };
    attrs(root);
    root.querySelectorAll("[title],[data-tip],[aria-label],[placeholder]").forEach(attrs);
  }
  let pending = new Set(), raf = 0;
  new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === "characterData") pending.add(m.target);
      else if (m.type === "attributes") pending.add(m.target);
      else m.addedNodes.forEach((n) => pending.add(n));
    }
    if (!raf) raf = requestAnimationFrame(() => {
      raf = 0;
      const list = [...pending]; pending = new Set();
      list.forEach((n) => { if (n.isConnected) clean(n); });
    });
  }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["title", "data-tip"] });

  // ---------------------------------------------------------------- refresh
  function refresh() { renderMast(); renderMarket(); }
  S.onRender(() => setTimeout(refresh, 0));
  document.addEventListener("schoops:live", () => setTimeout(renderMast, 0));
  let rz = 0;
  window.addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { renderMarket(); fitLock(); }, 150); });
  window.SCLab = { refresh, isPhone };
  clean(document.body);
  refresh();
})();
