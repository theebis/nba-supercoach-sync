/* SC Lab NBA: brand surfaces (mirrors sclab-bbl grain_bbl.js) -> window.SCLabGrain
 *   applyGrain(light): matte outer ground (--grain: none) and a fine micro-grain tile strictly for the elevated
 *                      islands (--panel-grain). Called on load and whenever the theme flips.
 *   paintPlate(el):    the "Who to captain" plate, charcoal to cobalt with gentle fine grain, painted once per size.
 *                      The plate is Night in both themes. If canvas fails, the CSS gradient underneath shows instead.
 */
(function (root) {
  "use strict";

  const tiles = {};
  function makePanelGrain(light) {
    const key = light ? "light" : "dark";
    if (tiles[key]) return tiles[key];
    const c = document.createElement("canvas");
    c.width = 180; c.height = 180;
    const ctx = c.getContext("2d");
    const img = ctx.createImageData(180, 180), d = img.data;
    let seed = light ? 3031 : 2026;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const base = light ? [246, 245, 241] : [17, 18, 22];
    const amp = light ? 4.2 : 7.0;
    for (let i = 0; i < d.length; i += 4) {
      const n = (rnd() + rnd() + rnd() - 1.5) * amp;
      d[i] = Math.max(0, Math.min(255, base[0] + n));
      d[i + 1] = Math.max(0, Math.min(255, base[1] + n));
      d[i + 2] = Math.max(0, Math.min(255, base[2] + n));
      d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    tiles[key] = c.toDataURL("image/png");
    return tiles[key];
  }

  function applyGrain(light) {
    if (typeof document === "undefined") return;
    try {
      const s = document.documentElement.style;
      s.setProperty("--grain", "none");
      s.setProperty("--panel-grain", `url(${makePanelGrain(!!light)})`);
    } catch (e) { /* islands stay flat */ }
  }

  const plates = {};
  function paintPlate(el) {
    if (!el || typeof document === "undefined") return;
    const r = el.getBoundingClientRect();
    if (r.width < 24 || r.height < 24) return;
    const w = Math.max(160, Math.round(r.width / 16) * 8);
    const h = Math.max(64, Math.round(r.height / 16) * 8);
    const sig = `${w}x${h}`;
    if (el.dataset.arc === sig) return;
    el.dataset.arc = sig;
    try {
      if (!plates[sig]) {
        const pc = document.createElement("canvas");
        pc.width = w; pc.height = h;
        const g = pc.getContext("2d");
        const grad = g.createLinearGradient(0, 0, w, h * 0.55);
        grad.addColorStop(0, "#111216");
        grad.addColorStop(0.55, "#151924");
        grad.addColorStop(1, "#1C2E57");
        g.fillStyle = grad;
        g.fillRect(0, 0, w, h);
        const im = g.getImageData(0, 0, w, h), pd = im.data;
        let s2 = 8888;
        const r2 = () => { s2 = (s2 * 1664525 + 1013904223) >>> 0; return s2 / 4294967296; };
        for (let i = 0; i < pd.length; i += 4) {
          const n = (r2() + r2() - 1) * 5.6;
          pd[i] = Math.max(0, Math.min(255, pd[i] + n));
          pd[i + 1] = Math.max(0, Math.min(255, pd[i + 1] + n));
          pd[i + 2] = Math.max(0, Math.min(255, pd[i + 2] + n));
        }
        g.putImageData(im, 0, 0);
        for (const k of Object.keys(plates)) delete plates[k];   // one size kept
        plates[sig] = pc.toDataURL("image/png");
      }
      el.style.backgroundImage = `url(${plates[sig]})`;
    } catch (e) { /* CSS gradient fallback */ }
  }

  root.SCLabGrain = { applyGrain, paintPlate };
  if (typeof document !== "undefined") applyGrain(document.documentElement.dataset.theme === "light");
})(typeof window !== "undefined" ? window : globalThis);
