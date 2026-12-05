/* SCHOOPS: Import your squad
 * Four ways in: upload a screenshot, drag it in, paste it (Ctrl+V), or paste/type names.
 * Screenshots are read in the browser with Tesseract.js (loaded on first use from jsDelivr);
 * the image never leaves the device. Names are matched by importmatch.js, then reviewed
 * before anything is saved. Opened with window.SchoopsImporter.open().
 */
(function () {
  "use strict";

  const SQUAD_SIZE = 15;
  const TESSERACT_URL = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
  const TESSERACT_SRI = "sha384-GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F"; // exact bytes of 5.1.1

  const ui = {
    open: false,
    step: "choose",        // choose | reading | review
    progress: 0,
    status: "",
    preview: null,         // object URL of the screenshot
    text: "",
    rows: [],              // [{ player, confidence, checked, alternatives, line }]
    unmatched: [],
    addQuery: "",
    error: ""
  };

  // ---------- styles ----------
  function injectStyles() {
    const s = document.createElement("style");
    s.textContent = `
      .im-backdrop { position: fixed; inset: 0; z-index: 160; background: rgba(var(--th-scrim, 5, 5, 7), calc(0.72 * var(--th-scrim-k, 1)));
        display: flex; align-items: flex-start; justify-content: center; padding: min(8vh, 64px) 16px 24px; }
      .im-dialog { width: 100%; max-width: 620px; max-height: calc(100dvh - 48px); display: flex; flex-direction: column;
        background: var(--bg-elevated); border-radius: 12px; box-shadow: var(--shadow-popover); overflow: hidden;
        animation: imIn 200ms var(--ease-out) both; }
      @keyframes imIn { from { opacity: 0; transform: translateY(6px) scale(0.985); } }
      .im-head { display: flex; align-items: center; justify-content: space-between; padding: 14px 16px; border-bottom: 1px solid var(--border-subtle); }
      .im-title { font-size: 14.5px; font-weight: 600; }
      .im-sub { font-size: 12px; color: var(--text-tertiary); margin-top: 2px; }
      .im-body { padding: 16px; overflow-y: auto; display: flex; flex-direction: column; gap: 14px; }
      .im-drop { border: 1.5px dashed var(--border-strong); border-radius: 10px; padding: 26px 16px; text-align: center; cursor: pointer;
        transition: border-color 120ms ease, background-color 120ms ease; }
      .im-drop.drag { border-color: var(--pos); background: rgba(var(--th-mint-rgb, 34, 197, 139), 0.06); }
      @media (hover: hover) { .im-drop:hover { border-color: var(--pos); } }
      .im-drop-title { font-size: 14px; font-weight: 600; margin-top: 8px; }
      .im-drop-text { font-size: 12.5px; color: var(--text-secondary); margin-top: 4px; line-height: 1.5; }
      .im-or { display: flex; align-items: center; gap: 10px; font-size: 11.5px; color: var(--text-tertiary); }
      .im-or::before, .im-or::after { content: ""; flex: 1; height: 1px; background: var(--border-subtle); }
      .im-label { font-size: 12px; color: var(--text-secondary); margin-bottom: 6px; display: block; }
      .im-text { width: 100%; min-height: 96px; resize: vertical; padding: 10px; border-radius: 8px; background: var(--bg-input);
        border: 1px solid var(--border-default); color: var(--text-primary); font: 13px/1.5 var(--sans); outline: none; }
      .im-text:focus { border-color: var(--border-strong); }
      .im-note { font-size: 11.5px; color: var(--text-tertiary); line-height: 1.5; }
      .im-progress { height: 6px; border-radius: 99px; background: rgba(var(--th-ink, 255, 255, 255), 0.08); overflow: hidden; }
      .im-progress > span { display: block; height: 100%; background: var(--pos); border-radius: 99px; transition: width 200ms ease; }
      .im-preview { max-height: 180px; border-radius: 8px; object-fit: contain; align-self: center; max-width: 100%;
        outline: 1px solid rgba(var(--th-ink, 255, 255, 255), 0.08); outline-offset: -1px; }
      .im-row { display: grid; grid-template-columns: 22px 32px minmax(0, 1fr) auto; align-items: center; gap: 10px; padding: 7px 8px; border-radius: 8px; }
      .im-row:has(input:not(:checked)) { opacity: 0.5; }
      .im-row:has(.im-lu) { grid-template-columns: 22px 32px minmax(0, 1fr) auto auto; } /* Starter/Bench switch + Matched on one line */
      @media (hover: hover) { .im-row:hover { background: var(--bg-hover); } }
      .im-row input[type=checkbox] { width: 16px; height: 16px; accent-color: var(--pos); }
      .im-name { font-size: 13px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .im-meta { font-family: var(--mono); font-size: 11px; color: var(--text-tertiary); }
      .im-pill { font-size: 10.5px; font-weight: 600; padding: 2px 7px; border-radius: 99px; white-space: nowrap; }
      .im-pill.high { background: var(--pos-bg); color: var(--pos-bright); }
      .im-pill.check { background: var(--warn-bg); color: var(--warn-bright); }
      .im-alt { font-size: 11.5px; color: var(--warn-bright); margin-top: 2px; }
      .im-alt button { background: none; border: none; color: var(--text-secondary); text-decoration: underline; cursor: pointer; font-size: 11.5px; padding: 0 2px; }
      .im-section { font-size: 12px; font-weight: 600; color: var(--text-secondary); display: flex; justify-content: space-between; }
      .im-section span { font-weight: 400; color: var(--text-tertiary); }
      .im-chips { display: flex; flex-wrap: wrap; gap: 6px; }
      .im-chip { font-size: 11.5px; padding: 3px 8px; border-radius: 99px; background: rgba(var(--th-ink, 255, 255, 255), 0.05); color: var(--text-secondary); }
      .im-search { width: 100%; height: 34px; padding: 0 10px; border-radius: 8px; background: var(--bg-input); border: 1px solid var(--border-default);
        color: var(--text-primary); font-size: 13px; outline: none; }
      .im-results { display: flex; flex-direction: column; }
      .im-result { display: flex; align-items: center; gap: 10px; padding: 6px 8px; border: none; border-radius: 6px; background: transparent;
        color: var(--text-primary); text-align: left; cursor: pointer; font-size: 13px; }
      @media (hover: hover) { .im-result:hover { background: var(--bg-active); } }
      .im-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 16px; border-top: 1px solid var(--border-subtle); flex-wrap: wrap; }
      .im-count { font-size: 12.5px; color: var(--text-secondary); }
      .im-count strong { color: var(--text-primary); font-family: var(--mono); }
      .im-err { font-size: 12.5px; color: var(--neg-soft); }
      .im-role { display: inline-block; margin-right: 6px; padding: 0 4px; border-radius: 4px; font-family: var(--sans); font-size: 9.5px; font-weight: 800; line-height: 14px; vertical-align: 1px; }
      .im-role.c { background: var(--warn); color: var(--th-on-signal, #161004); } .im-role.vc { background: var(--accent); color: #fff; }
      .im-lu { height: 24px; padding: 0 8px; border-radius: 6px; border: 1px solid var(--border-default); background: rgba(var(--th-ink, 255, 255, 255), 0.04); color: var(--text-secondary);
        font: 600 11px var(--sans); cursor: pointer; white-space: nowrap; transition: background-color 120ms ease, color 120ms ease; }
      .im-lu-note { margin: 6px 0 8px; padding: 8px 10px; border-radius: 8px; background: rgba(var(--th-ink, 255, 255, 255), 0.03); font-size: 12px; line-height: 1.5; color: var(--text-secondary); text-wrap: pretty; }
      .im-lu-note.warn { background: rgba(var(--th-gold-rgb, 255, 196, 0), 0.08); color: var(--th-gold-ink, #e8c25a); }
      .im-group { display: flex; align-items: baseline; gap: 6px; margin: 12px 0 2px; font-size: 11px; font-weight: 650; letter-spacing: 0.04em; text-transform: uppercase; color: var(--text-tertiary); }
      .im-group:first-child { margin-top: 0; }
      .im-group span { font-family: var(--mono); font-weight: 600; color: var(--text-secondary); }
      .im-lu.bench { background: rgba(var(--th-ink, 255, 255, 255), 0.02); color: var(--text-tertiary); border-style: dashed; }
      @media (hover: hover) { .im-lu:hover { color: var(--text-primary); } }
      .im-lu:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
      .im-warn { font-size: 12.5px; line-height: 1.5; color: var(--th-gold-ink, #e8c25a); background: rgba(var(--th-gold-rgb, 255, 196, 0), 0.08); border: 1px solid rgba(var(--th-gold-rgb, 255, 196, 0), 0.25); border-radius: 8px; padding: 8px 10px; }
      .im-warn b { color: var(--th-gold-ink, #f5d77e); }
      /* Build-your-15: compact screenshot row, type-ahead search and a 15-slot roster tray */
      .im-drop.compact { display: flex; align-items: center; gap: 12px; padding: 12px 14px; text-align: left; }
      .im-drop.compact .im-drop-title { display: block; margin: 0; font-size: 13.5px; }
      .im-drop.compact .im-drop-text { display: block; margin-top: 2px; font-size: 12px; }
      .im-search-wrap { position: relative; }
      .im-search-wrap .im-search { height: 40px; font-size: 14px; padding: 0 12px; }
      .im-search:focus { border-color: var(--border-strong); }
      /* Suggestions sit in the flow (not over the tray) so you always see who you've picked */
      .im-results-pop { margin-top: 6px; background: var(--th-raise, #1B1B21); border: 1px solid var(--border-subtle);
        border-radius: 10px; padding: 4px; max-height: 260px; overflow-y: auto; }
      .im-results-pop .im-result { width: 100%; }
      .im-result.hi { background: var(--bg-active); }
      .im-result mark { background: rgba(var(--th-indigo-rgb, 110, 123, 242), 0.32); color: var(--th-on-tint, #fff); border-radius: 2px; padding: 0 1px; }
      .im-add-hint { margin-left: auto; font-family: var(--mono); font-size: 11px; color: var(--text-tertiary); white-space: nowrap; }
      .im-tray { border: 1px solid var(--border-subtle); border-radius: 12px; padding: 12px; background: var(--th-card, #121216); }
      .im-tray-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 12.5px; color: var(--text-secondary); margin-bottom: 10px; }
      .im-tray-head strong { color: var(--text-primary); font-family: var(--mono); }
      .im-pos { display: flex; gap: 4px; }
      .im-pos span { font-family: var(--mono); font-size: 10.5px; padding: 2px 6px; border-radius: 4px; background: rgba(var(--th-ink, 255, 255, 255), 0.04); color: var(--text-tertiary); }
      .im-pos span.on { background: var(--pos-bg); color: var(--pos-bright); }
      .im-slots { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
      .im-slot { position: relative; display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 6px 26px 6px 10px; border-radius: 8px;
        background: var(--th-card, #18181D); border: 1px solid var(--border-subtle);
        animation: imSlotIn 180ms var(--ease-out) both; }
      @keyframes imSlotIn { from { opacity: 0; transform: scale(0.96); } }
      .im-slot.empty { border-style: dashed; background: transparent; box-shadow: none; justify-content: center; animation: none; padding: 6px; }
      .im-slot-n { font-family: var(--mono); font-size: 11px; color: var(--text-tertiary); opacity: 0.6; }
      .im-slot-main { min-width: 0; display: flex; flex-direction: column; }
      .im-slot-name { font-size: 12.5px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .im-slot-x { position: absolute; top: 4px; right: 4px; width: 20px; height: 20px; border-radius: 5px; border: none; background: transparent;
        color: var(--text-tertiary); cursor: pointer; font-size: 14px; line-height: 1; }
      @media (hover: hover) { .im-slot-x:hover { background: var(--neg-bg); color: var(--neg-soft); } }
      .im-paste summary { cursor: pointer; font-size: 12px; color: var(--text-tertiary); list-style: none; }
      .im-paste summary::before { content: "+ "; }
      .im-paste[open] summary::before { content: "− "; }
      .im-paste[open] .im-text { margin-top: 8px; }
      .im-paste-tip { margin: 8px 0 0; font-size: 12px; color: var(--text-secondary); line-height: 1.45; }
      @media (prefers-reduced-motion: reduce) { .im-slot { animation: none; } }

      @media (max-width: 760px) {
        .im-slots { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        .im-backdrop { padding: 0; align-items: flex-end; }
        .im-dialog { max-height: 92dvh; border-radius: 14px 14px 0 0; }
        .im-text, .im-search { font-size: 16px; }
      }
    
      .im-howto { border: 1px solid var(--border-subtle); border-radius: 12px; padding: 12px 14px; background: rgba(var(--th-ink, 255, 255, 255), 0.03); display: flex; flex-direction: column; gap: 8px; }
      .im-howto-h { font-size: 13px; font-weight: 600; color: var(--text-primary); }
      .im-howto ol { margin: 0; padding-left: 20px; font-size: 12.5px; line-height: 1.55; color: var(--text-secondary); }
      .im-howto ol b { color: var(--text-primary); font-weight: 600; }
      .im-howto .primary-btn { align-self: flex-start; }
`;
    document.head.appendChild(s);
  }

  // ---------- OCR ----------
  let tesseractPromise = null;
  function loadTesseract() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (!tesseractPromise) {
      tesseractPromise = new Promise((ok, fail) => {
        const sc = document.createElement("script");
        sc.src = TESSERACT_URL;
        sc.integrity = TESSERACT_SRI;
        sc.crossOrigin = "anonymous";
        sc.onload = () => ok(window.Tesseract);
        sc.onerror = () => { tesseractPromise = null; fail(new Error("Couldn't load the text reader. Check your connection, or paste names instead.")); };
        document.head.appendChild(sc);
      });
    }
    return tesseractPromise;
  }

  // Scale up, greyscale, and flip dark screenshots to dark-on-light (what OCR reads best).
  // mode "white": keep only white-ish pixels, as black text on white. The SuperCoach app writes names in white
  // on coloured bars (orange for the captain, blue for the VC), which the normal pass can't see (30 Nov: Jokic).
  async function prepareImage(file, mode) {
    const bmp = await createImageBitmap(file);
    // Small crops (e.g. a 345px-wide desktop screenshot) get enlarged, so the text has enough pixels: up to 4x, and
    // by a whole number on the light-page "nocolor" pass (an odd factor, 5.92x, came out uneven). With automatic
    // page layout (PSM 3, see readScreenshot) 4x read every game line on the owner's Round 2 and 3 screenshots;
    // 6x had only helped while the reader was on its default single-block layout. Readings are combined by position
    // (toCanvas), so the passes may differ in size and margin.
    const raw = 2000 / bmp.width;
    const scale = mode === "nocolor" ? (raw >= 2 ? Math.min(4, Math.round(raw)) : Math.max(1, raw)) : Math.min(4, Math.max(1, raw));
    // The light-page pass gets a white margin all round: the reader misses text right at the edge (owner's Round 2
    // screenshot: the last row, M Brown Jr., came out as "Brow Jr."). The normal pass gets none: a margin there lost
    // the first (tinted, captain) rows of a small mirrored list. The two readings are combined, so each does its part.
    const pad = mode === "nocolor" ? Math.round(14 * scale) : 0;
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale) + 2 * pad;
    c.height = Math.round(bmp.height * scale) + 2 * pad;
    const ctx = c.getContext("2d"); // (not willReadFrequently: that switches to a cruder enlargement and the reader lost most names on a 336px screenshot)
    ctx.imageSmoothingQuality = "high";
    if (pad) { ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height); }
    ctx.drawImage(bmp, pad, pad, c.width - 2 * pad, c.height - 2 * pad);
    c.scale = scale;
    c.padX = pad;
    const img = ctx.getImageData(0, 0, c.width, c.height);
    const d = img.data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const dark = sum / (d.length / 4) < 128;
    // mode "nocolor": light screenshots (SuperCoach website list). Team logos, coloured C/VC badges and green
    // scores sit right next to the names and the reader turns them into junk ("(@] A Sengun", "Eoin Final"),
    // so blank out anything coloured and keep the dark text (30 Nov: a Round 1 screenshot came out 4/15).
    if (mode === "nocolor") {
      for (let i = 0; i < d.length; i += 4) {
        const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
        // ...and make faint grey text solid black: the small grey "PG | HOU v OKC" line under each name holds the
        // team clue, and a contrast stretch left it too pale to read (owner's Round 2 screenshot, 30 Nov)
        const g = mx - mn > 48 ? 255 : 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] < 200 ? 0 : 255;
        d[i] = d[i + 1] = d[i + 2] = g;
      }
      ctx.putImageData(img, 0, 0);
      c.light = true;
      return c;
    }
    if (mode === "white") {
      for (let i = 0; i < d.length; i += 4) {
        const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
        const g = mn > 185 && mx - mn < 45 ? 0 : 255;
        d[i] = d[i + 1] = d[i + 2] = g;
      }
      ctx.putImageData(img, 0, 0);
      return c;
    }
    for (let i = 0; i < d.length; i += 4) {
      let g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      if (dark) g = 255 - g;
      g = Math.max(0, Math.min(255, (g - 128) * 1.35 + 128)); // a little extra contrast
      d[i] = d[i + 1] = d[i + 2] = g;
    }
    ctx.putImageData(img, 0, 0);
    c.light = !dark && sum / (d.length / 4) > 200;
    return c;
  }

  // App screenshots put several player cards side by side, with each card's opponent ("@ LAL") just below its name.
  // Rebuild one text line per card from where the words sit, so the matcher sees "D. Peterson FINAL @ LAL 48".
  // Takes both readings of the image (normal + white-text pass): same image size, so positions line up, and a
  // name found only by one pass still gets the opponent found by the other. Plain text if positions are missing.
  // Move a reading's word positions from one prepared canvas to another (different enlargement and margin), so two
  // readings can be combined by position in cardText
  function toCanvas(data, from, to) {
    if (!data || !from || !to || (from.scale === to.scale && from.padX === to.padX)) return data;
    const f = to.scale / from.scale;
    const X = (v) => (v - from.padX) * f + to.padX;
    const Y = (v) => (v - from.padX) * f + to.padX;
    const box = (b) => b && { x0: X(b.x0), x1: X(b.x1), y0: Y(b.y0), y1: Y(b.y1) };
    return { ...data, lines: (data.lines || []).map((ln) => ({ ...ln, bbox: box(ln.bbox), words: (ln.words || []).map((w) => ({ ...w, bbox: box(w.bbox) })) })) };
  }
  // Captain / vice-captain on the SuperCoach APP board: the captain's name bar is orange-yellow, the VC's blue, everyone
  // else's black (owner, 1 Dec). The court behind is a redder orange (green channel well under 135), so the bar colour is
  // told apart by its green channel. colorProbe(seg) -> "c" | "v" | null, from the screenshot's real colours at the
  // reading's size (normal pass: no margin). Website lists use their circled ⓒ / ⓥ badges instead (matcher).
  let colorProbe = null;
  async function makeColorProbe(file, canvas, light) {
    try {
      const bmp = await createImageBitmap(file);
      const c = document.createElement("canvas");
      c.width = canvas.width; c.height = canvas.height;
      const ctx = c.getContext("2d");
      ctx.drawImage(bmp, canvas.padX || 0, canvas.padX || 0, c.width - 2 * (canvas.padX || 0), c.height - 2 * (canvas.padX || 0));
      const img = ctx.getImageData(0, 0, c.width, c.height), d = img.data, W = c.width, H = c.height;
      return (sg) => {
        const x0 = Math.max(0, Math.floor(sg.x0)), x1 = Math.min(W - 1, Math.ceil(sg.x1)), y0 = Math.max(0, Math.floor(sg.y0)), y1 = Math.min(H - 1, Math.ceil(sg.y1));
        let n = 0, org = 0, blu = 0;
        const near = (r, g, b, R, G, B) => Math.abs(r - R) <= 8 && Math.abs(g - G) <= 8 && Math.abs(b - B) <= 8;
        for (let y = y0; y <= y1; y += 2) {
          for (let x = x0; x <= x1; x += 2) {
            const i = (y * W + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2];
            // Website list: only the row's background counts. Text, team logos and badges are left out, so a big dark
            // logo inside the name box can't drown the tint (matchup screenshot, 5 Dec 2026: Wembanyama's VC row)
            if (light && Math.min(r, g, b) < 200) continue;
            n++;
            if (light) {
              // Website list: the captain's whole row is tinted peach (246,235,223), the VC's pale blue (223,232,238);
              // the bench rows are grey (224,225,225) and everyone else's white (owner's and friends' screenshots)
              if (near(r, g, b, 246, 235, 223)) org++;
              else if (near(r, g, b, 223, 232, 238) && b - r >= 9) blu++;
            } else if (r > 210 && g > 135 && g < 215 && b < 120 && r - g > 25) org++;
            else if (b > 165 && r < 120 && g > 80 && g < 205 && b - r > 70) blu++;
          }
        }
        if (!n) return null;
        const need = light ? 0.2 : 0.22; // exact row colours on a website list, so a smaller share is enough (logos and badges sit inside the name box)
        return org / n > need && org > blu * 2 ? "c" : blu / n > need && blu > org * 2 ? "v" : null;
      };
    } catch (e) { return null; }
  }
  const OPP_RE = /(?:@|\b[vV][sSeEvV]?\.?)\s*[-|:]?\s*[A-Za-z]{2,4}\b/;
  const BENCH_MARK = "\u27e6nsc\u27e7";
  // "N. Jokic" (app) or "N Jokic" (website: no full stop) or "Nikola Jokic"
  // (the reader sometimes sees the full stop as a comma: "D, Acuff Jr.")
  // (or a surname with Jr./Sr./II/III after it, when the initial in front came out garbled: "bl Brow Jr.")
  const NAME_RE = /\b[A-Z][.,]?\s[A-Z][A-Za-z'’-]{2,}|\b[A-Z][.,][A-Z][A-Za-z'’-]{2,}|\b[A-Z][a-z]{2,} [A-Z][a-z'’-]{2,}|\b[A-Z][a-z]{2,}\s(?:Jr|Sr|II|III|IV)\b/g;
  function cardText(...datas) {
    const segs = [];
    let usable = false;
    datas.forEach((data) => {
      ((data && data.lines) || []).forEach((ln) => {
        const ws = (ln.words || []).filter((w) => w.text && w.text.trim() && w.bbox);
        if (!ws.length) return;
        usable = true;
        const h = ws.map((w) => w.bbox.y1 - w.bbox.y0).sort((a, b) => a - b)[ws.length >> 1] || 20;
        const all = ws.map((w) => w.text).join(" ");
        // cy = the middle of its words (median), so one tall piece of a team logo read as "==" or "O" at the start
        // of the game line can't drag the line up level with the name (owner's Round 2: Haliburton, Brown Jr.)
        // an initial stuck to the surname ("VWembany..": matchup screenshot, 5 Dec 2026) is split off here too, so the
        // line is still seen as a name (and gets its captain / VC colour and bench mark)
        const mk = (list) => ({ text: list.map((w) => w.text).join(" ").replace(/(^|\s|\))([A-Z])([A-Z][a-z]{2,})/g, "$1$2 $3"), x0: list[0].bbox.x0, x1: list[list.length - 1].bbox.x1,
          y0: Math.min(...list.map((w) => w.bbox.y0)), y1: Math.max(...list.map((w) => w.bbox.y1)), h,
          cy: list.map((w) => (w.bbox.y0 + w.bbox.y1) / 2).sort((a, b) => a - b)[list.length >> 1] });
        // One name on the line: keep it whole (its price/team further along are clues). Several: split at wide gaps.
        if ((all.match(NAME_RE) || []).length <= 1) { segs.push(mk(ws)); return; }
        let cur = [ws[0]];
        for (let i = 1; i < ws.length; i++) {
          if (ws[i].bbox.x0 - ws[i - 1].bbox.x1 < h * 1.6) cur.push(ws[i]);
          else { segs.push(mk(cur)); cur = [ws[i]]; }
        }
        segs.push(mk(cur));
      });
    });
    if (!usable) return datas.map((d) => (d && d.text) || "").join("\n");
    // Who's on the bench (Rivals v2: their real lineup). App board: everything in the "Bench" column on the right.
    // Website list: everything after the LAST "N Live | k / m Completed" band (or a readable "NON SCORING" band):
    // that's the non-scoring group (the 5 bench players, plus the starter who didn't count once the round is over).
    // Marked with BENCH_MARK for the matcher; the review step lets you fix it.
    const W = Math.max(...segs.map((s2) => s2.x1));
    const benchCol = segs.find((s2) => /^\W*bench\W*$/i.test(s2.text.trim()) && s2.x0 > W * 0.5);
    // "Completed" only appears in these bands; OCR adds junk next to the count ("0 / 5S Completed", "1 #5 Completad":
    // a friend's mirrored list, 1 Dec 2026, took the FIRST band as the last and put 8 on the bench)
    const bands = segs.filter((s2) => /\d\s*live\b[^a-z]{0,12}\d+\s*\/\s*\d+\S{0,2}\s*complet|\d\S{0,2}\s*complet[ea]d|non[\s-]*scor/i.test(s2.text)).sort((a, b) => a.cy - b.cy);
    const lastBand = bands.length ? bands[bands.length - 1] : null;
    // The app board's "Bench" heading is often not read (brown on orange), but its position headings are: then the
    // bench is the column of cards in the right third (owner's app board: bench cards start at 70% of the width,
    // the court's right-hand cards at 36%)
    const posHead = segs.find((s2) => /point guards|shooting guards|small forwards|power forwards/i.test(s2.text));
    const onBench = (sg) => (benchCol ? sg.x0 >= benchCol.x0 - benchCol.h * 2 && sg.cy > benchCol.cy
      : posHead ? sg.x0 > W * 0.62 && sg.cy > posHead.cy - posHead.h
      : lastBand ? sg.cy > lastBand.cy + lastBand.h * 0.5 : false);
    // the game line, also when the reader runs it together ("PGIHOUvOKC")
    // ...or as the website's "PG | ATL HOU" with the v lost: a position, then a team
    // ...or a plain list's "CHI - PF/C" (team, then position) under the name
    const isGame = (t) => OPP_RE.test(t) || /[A-Z]{3}\s*[vV]\s*[A-Z]{3}/.test(t) || /(?:^|[^A-Za-z])(?:PG|SG|SF|PF|C|FLX)\s*[|Il\[\]]?\s*[A-Z]{3}\b/.test(t)
      || /^\W*[A-Z]{3}\s*[-·•|]\s*(?:PG|SG|SF|PF|C)\b/.test(t);
    return segs.map((sg) => {
      // a name line: "A Dybantsa", or a surname behind a misread initial ("Cc Anderson", "= Anderson": a friend's
      // mirrored list, 1 Dec 2026, lost Anderson's bench mark and game line that way)
      // website lists only (their bands found): on the app board this caught headings and added a wrong player
      const loose = !!lastBand && !posHead && !benchCol && /(?:^|[\s(=&@~*-])[A-Z][a-z'’-]{3,}/.test(sg.text) && !/pre-?game|complet|\blive\b|\b(?:mon|tue|wed|thu|fri|sat|sun)\b|final|\d{1,2}:\d{2}/i.test(sg.text);
      if ((!(sg.text.match(NAME_RE) || []).length && !loose) || isGame(sg.text)) return sg.text;
      // the opponent line printed under this name: starts within ~3 line-heights below, overlapping horizontally
      let best = null, bestD = Infinity;
      segs.forEach((o) => {
        if (o === sg || !isGame(o.text)) return;
        const dy = o.cy - sg.cy;
        const ov = Math.min(sg.x1, o.x1) - Math.max(sg.x0, o.x0);
        // "below" = a little below the middle of the name (0.15 of its height: one tall logo fragment inflated "A Thompson" to
        // twice the usual height and his own game line, 29 below, was skipped for the next row's)
        if (dy > sg.h * 0.15 && dy < sg.h * 3.5 && ov > Math.min(sg.x1 - sg.x0, o.x1 - o.x0) * 0.3 && dy < bestD) { bestD = dy; best = o; }
      });
      // the whole line under the name ("SF | CHI v CLE Final 55"): his own team is there too, not just the opponent
      let out = best ? `${sg.text} ${best.text}` : sg.text;
      // App board: captain / VC from the colour of his name bar (read as the badges the matcher already knows)
      // ...and on a website list from the tint of his row. The colour beats a misread badge ("ⓥ" read as "©" made a
      // friend's VC the captain), so read badges are dropped when the colour is clear.
      if ((posHead || benchCol || lastBand) && colorProbe) {
        const role = colorProbe(sg);
        if (window.__probeDebug) window.__probeDebug.push(`${role || "-"} [${Math.round(sg.x0)},${Math.round(sg.y0)}-${Math.round(sg.x1)},${Math.round(sg.y1)}] ${sg.text}`);
        if (role) out = `${out.replace(/(^|\s)(©|ⓒ|Ⓒ|ⓥ|Ⓥ|\(c\)|\(v\))(?=\s|$)/gi, " ").trim()} ${role === "c" ? "ⓒ" : "ⓥ"}`;
      }
      return onBench(sg) ? `${out} ${BENCH_MARK}` : out;
    }).join("\n");
  }

  // Which teams each team plays in ONE round, for "@ LAL" on app cards (three rounds at once made it too loose)
  function opponentsMap(games) {
    const o = {};
    if (!games) {
      const st = window.SCHOOPS.getState();
      games = (st.fixtures || {})[String(st.fixturesRound || st.round)] || [];
    }
    games.forEach((g) => {
      if (!g || !g.home || !g.away) return;
      (o[g.home] = o[g.home] || new Set()).add(g.away);
      (o[g.away] = o[g.away] || new Set()).add(g.home);
    });
    return o;
  }
  // A round's games: from the live data, or from that round's saved snapshot (older rounds)
  const fxCache = {};
  async function roundGames(r) {
    const fx = window.SCHOOPS.getState().fixtures || {};
    if (fx[String(r)] && fx[String(r)].length) return fx[String(r)];
    if (fxCache[r]) return fxCache[r];
    try {
      const d = await (await fetch(window.SCHOOPS.historyUrl(r))).json();
      fxCache[r] = (d.fixtures || {})[String(r)] || [];
    } catch (e) { fxCache[r] = []; }
    return fxCache[r];
  }
  // The screenshot may be from an earlier round than the site is on (30 Nov: a Round 6 app screenshot read after
  // the rollover gave Drew Peterson: "@ LAL" only fits Darryn's Utah in Round 6). Use the round being filled in
  // (Season tab) or else whichever of this round / last round explains more of the opponents on the cards.
  async function pickOpponents(text) {
    const st = window.SCHOOPS.getState();
    const cur = Number(st.fixturesRound || st.round) || 1;
    const rounds = ui.round ? [ui.round] : [cur, cur - 1].filter((r) => r > 0);
    const players = Object.values(st.computedById || {});
    let best = null;
    for (const r of rounds) {
      const o = opponentsMap(await roundGames(r));
      const res = window.SchoopsImportMatch.matchText(text, players, { opponents: o });
      const fits = res.matches.filter((m) => m.teamCheck === "yes").length;
      if (!best || fits > best.fits) best = { o, fits, r };
    }
    return best ? best.o : opponentsMap();
  }

  // One picture -> the text the matcher reads (normal pass, then a second pass when fewer than 15 are sure).
  // part: [from, to] of the progress bar this reading fills.
  async function readText(T, file, part = [0, 1]) {
    const at = (x) => part[0] + (part[1] - part[0]) * x;
    {
      const canvas = await prepareImage(file);
      colorProbe = await makeColorProbe(file, canvas, !!canvas.light);
      ui.status = "Reading names from your screenshot…";
      render();
      const worker = await T.createWorker("eng", 1, {
        logger: (m) => {
          if (m.status === "recognizing text") { ui.progress = Math.max(ui.progress, at(0.25 + m.progress * 0.35)); updateProgress(); }
          else if (typeof m.progress === "number") { ui.progress = Math.max(ui.progress, at(m.progress * 0.25)); updateProgress(); }
        }
      });
      // Automatic page layout (Tesseract's PSM 3). The library's default treats the picture as one uniform block of
      // text, which lost most names in a list with team logos (owner's Round 3 screenshot: 5/15; PSM 3 read all 15)
      // Only for light list screenshots (website): the app's coloured card board reads best with the default.
      if (canvas.light) await worker.setParameters({ tessedit_pageseg_mode: "3" });
      const { data } = await worker.recognize(canvas);
      let text = cardText(data);
      // Not all 15 found? Read again for white names on coloured bars, and combine both readings
      // Count only the SURE ones: 15 names found with one of them a guess still needs the second reading
      const found = window.SchoopsImportMatch.matchText(text, Object.values(window.SCHOOPS.getState().computedById || {}), { opponents: opponentsMap() }).matches.filter((m) => m.confidence === "high").length;
      if (found < SQUAD_SIZE) {
        ui.status = "Checking the coloured name bars…";
        ui.progress = Math.max(ui.progress, at(0.6));
        render();
        // White names on coloured bars (app) need the white pass; on a light page (website list) that pass only
        // makes noise, so read it again with logos and coloured badges blanked out instead
        const c2 = await prepareImage(file, canvas.light ? "nocolor" : "white");
        const second = await worker.recognize(c2);
        text = cardText(data, toCanvas(second.data, c2, canvas));
      }
      await worker.terminate();
      return text;
    }
  }
  // A SuperCoach head-to-head screenshot (both teams side by side, owner 5 Dec 2026: matchup -> share -> Copy -> paste,
  // the same on a phone and a computer): cut it down the middle; each half reads like one team's (mirrored) list
  async function halves(file) {
    const bmp = await createImageBitmap(file);
    const half = Math.floor(bmp.width / 2);
    const cut = async (x) => {
      const c = document.createElement("canvas");
      c.width = half; c.height = bmp.height;
      c.getContext("2d").drawImage(bmp, x, 0, half, bmp.height, 0, 0, half, bmp.height);
      const blob = await new Promise((res) => c.toBlob(res, "image/png"));
      return new File([blob], x ? "right.png" : "left.png", { type: "image/png" });
    };
    return [await cut(0), await cut(bmp.width - half)];
  }
  async function readScreenshot(file) {
    if (!file || !/^image\//.test(file.type)) { ui.error = "That file isn't an image. Use a PNG or JPG screenshot."; render(); return; }
    ui.error = "";
    ui.matchupNote = "";
    if (ui.preview) URL.revokeObjectURL(ui.preview);
    ui.preview = URL.createObjectURL(file);
    ui.step = "reading";
    ui.progress = 0.03;
    ui.status = "Loading the text reader (first time only)…";
    render();
    try {
      const T = await loadTesseract();
      const players = Object.values(window.SCHOOPS.getState().computedById || {});
      const distinct = (t) => new Set(window.SchoopsImportMatch.matchText(t, players, { opponents: opponentsMap() }).matches.map((m) => m.player.id)).size;
      let text = await readText(T, file, ui.matchup ? [0, 0.4] : [0, 1]);
      // Opponent import (H2H): a whole matchup screenshot has both teams, so 18+ different players. Read each side
      // on its own and keep the one that isn't you (fewer of your squad's players; shared players are on both).
      if (ui.matchup && distinct(text) >= 18) {
        ui.status = "Two teams found. Reading each side…";
        render();
        const [L, R] = await halves(file);
        const tl = await readText(T, L, [0.4, 0.7]), tr = await readText(T, R, [0.7, 1]);
        const mine = new Set(window.SCHOOPS.getSquadPlayers().map((p) => p.id));
        const overlap = (t) => window.SchoopsImportMatch.matchText(t, players, { opponents: opponentsMap() }).matches.filter((m) => mine.has(m.player.id)).length;
        const ol = overlap(tl), or = overlap(tr);
        const left = ol < or || (ol === or && ui.matchupSide === "left");
        text = left ? tl : tr;
        ui.matchupNote = mine.size ? `Both teams read. This is the ${left ? "left" : "right"}-hand team: the other side has ${Math.max(ol, or)} of your players, so that one's you.`
          : `Both teams read. Showing the ${left ? "left" : "right"}-hand team.`;
        ui.matchupOther = left ? tr : tl;
        ui.matchupWhich = left ? "left" : "right";
      }
      window.__lastOcrText = text;
      runMatch(text, await pickOpponents(text));
    } catch (err) {
      ui.step = "choose";
      ui.error = err.message || "Couldn't read that screenshot. Try a clearer one, or paste names instead.";
      render();
    }
  }

  function runMatch(text, opponents) {
    const state = window.SCHOOPS.getState();
    const players = Object.values(state.computedById || {});
    const res = window.SchoopsImportMatch.matchText(text, players, { opponents: opponents || opponentsMap() });
    ui.text = text;
    ui.rows = res.matches.map((m) => ({ ...m, checked: m.confidence === "high" || m.alternatives.length === 0 }));
    // The screenshot showed a bench (app "Bench" column / website "non-scoring" group): offer starter/bench per player
    ui.hasLineup = ui.rows.some((r) => r.bench);
    ui.unmatched = res.unmatched.slice(0, 12);
    ui.step = "review";
    ui.addQuery = "";
    render();
  }

  // ---------- type-ahead search ----------
  // "wemb" -> Wembanyama, "jok" -> Jokic, "PHI" -> 76ers players; small typos fall back to fuzzy matching
  function searchPlayers(q, state, exclude) {
    const { norm, matchText } = window.SchoopsImportMatch;
    const nq = norm(q);
    if (nq.length < 2) return [];
    const all = Object.values(state.computedById || {}).filter((p) => !exclude.has(p.id));
    const team = /^[a-z]{3}$/i.test(q.trim()) ? q.trim().toUpperCase() : null;
    const scored = [];
    all.forEach((p) => {
      const n = norm(p.name);
      const toks = n.split(" ");
      let s = 0;
      // First name or surname starting with what you typed rank equally; ownership breaks ties
      if (n.startsWith(nq) || toks.some((t) => t.startsWith(nq))) s = 3;
      else if (n.replace(/ /g, "").includes(nq.replace(/ /g, ""))) s = 1.5;
      if (team && String(p.team).toUpperCase() === team) s = Math.max(s, 2);
      if (s) scored.push({ p, s });
    });
    if (!scored.length) {
      matchText(q, all).matches.forEach((m) => scored.push({ p: m.player, s: 1 }));
    }
    scored.sort((a, b) => b.s - a.s || (b.p.owned || 0) - (a.p.owned || 0) || b.p.proj - a.p.proj);
    return scored.slice(0, 8).map((x) => x.p);
  }

  function highlight(name, q) {
    const esc = window.SCHOOPS.escapeHtml;
    const needle = String(q || "").trim().toLowerCase();
    const i = needle ? name.toLowerCase().indexOf(needle) : -1;
    if (i < 0) return esc(name); // fuzzy/team matches: no highlight
    return `${esc(name.slice(0, i))}<mark>${esc(name.slice(i, i + needle.length))}</mark>${esc(name.slice(i + needle.length))}`;
  }

  function pick(id) {
    const p = window.SCHOOPS.getState().computedById[id];
    if (!p || ui.picked.some((x) => x.id === id) || ui.picked.length >= SQUAD_SIZE) return;
    ui.picked.push(p);
    ui.query = "";
    ui.hi = 0;
    render();
  }

  function savePicked(replace) {
    ui.rows = ui.picked.map((p) => ({ player: p, confidence: "high", checked: true, alternatives: [], line: "" }));
    save(replace);
  }

  // ---------- rendering ----------
  function updateProgress() {
    const bar = document.querySelector(".im-progress > span");
    if (bar) bar.style.width = `${Math.round(ui.progress * 100)}%`;
  }

  function rowHtml(r, i) {
    const { escapeHtml, renderAvatar } = window.SCHOOPS;
    const p = r.player;
    const alts = r.alternatives.length
      ? `<div class="im-alt">Did you mean ${r.alternatives.map((a) => `<button type="button" data-im-swap="${i}" data-pid="${escapeHtml(a.id)}">${escapeHtml(a.name)}</button>`).join(" or ")}?</div>`
      : "";
    return `
      <label class="im-row">
        <input type="checkbox" data-im-check="${i}" ${r.checked ? "checked" : ""} aria-label="Include ${escapeHtml(p.name)}" />
        ${renderAvatar(p, 30)}
        <span style="min-width:0">
          <div class="im-name">${escapeHtml(p.name)}</div>
          <div class="im-meta">${r.captain ? `<span class="im-role c" title="Captain badge seen in the screenshot">C</span>` : r.vice ? `<span class="im-role vc" title="Vice-captain badge seen in the screenshot">VC</span>` : ""}${escapeHtml(p.team)} ${escapeHtml(p.pos)} $${(p.price / 1000000).toFixed(2)}M</div>
          ${alts}
        </span>
        ${ui.hasLineup ? `<button type="button" class="im-lu ${r.bench ? "bench" : ""}" data-im-bench="${i}" title="Tap to switch: starter or bench (read from the screenshot)">${r.bench ? "Bench" : "Starter"}</button>` : ""}
        <span class="im-pill ${r.confidence}">${r.confidence === "high" ? "Matched" : "Check"}</span>
      </label>`;
  }

  function render() {
    let root = document.getElementById("imRoot");
    if (!ui.open) { if (root) root.remove(); return; }
    if (!root) {
      root = document.createElement("div");
      root.id = "imRoot";
      document.body.appendChild(root);
      root.addEventListener("click", onClick);
      root.addEventListener("change", onChange);
      root.addEventListener("input", onInput);
      root.addEventListener("keydown", onKeyDown);
      root.addEventListener("dragover", (e) => { e.preventDefault(); root.querySelector(".im-drop")?.classList.add("drag"); });
      root.addEventListener("dragleave", () => root.querySelector(".im-drop")?.classList.remove("drag"));
      root.addEventListener("drop", (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) readScreenshot(f); });
    }
    const { escapeHtml, renderAvatar } = window.SCHOOPS;
    const state = window.SCHOOPS.getState();
    const current = Object.values(state.computedById || {}).filter((p) => p.inSquad).length;
    const rival = ui.target === "rival";
    let body = "";
    let foot = "";

    if (ui.step === "choose") {
      const picked = ui.picked;
      const value = picked.reduce((s, p) => s + p.price, 0);
      const posCount = { PG: 0, SG: 0, SF: 0, PF: 0, C: 0 };
      picked.forEach((p) => String(p.pos).split("/").forEach((x) => { if (posCount[x] !== undefined) posCount[x] += 1; }));
      const results = searchPlayers(ui.query, state, new Set(picked.map((p) => p.id)));
      ui.results = results;
      const slots = Array.from({ length: SQUAD_SIZE }, (_, i) => {
        const p = picked[i];
        if (!p) return `<div class="im-slot empty"><span class="im-slot-n">${i + 1}</span></div>`;
        return `
          <div class="im-slot" style="--team-accent:${window.SCHOOPS.getTeamColor(p.team)}">
            ${renderAvatar(p, 26)}
            <span class="im-slot-main"><span class="im-slot-name">${escapeHtml(p.name)}</span><span class="im-meta">${escapeHtml(p.pos)} $${(p.price / 1e6).toFixed(2)}M</span></span>
            <button type="button" class="im-slot-x" data-im-unpick="${escapeHtml(p.id)}" aria-label="Remove ${escapeHtml(p.name)}">×</button>
          </div>`;
      }).join("");
      body = `
        <div class="im-drop compact" data-im-pick="1" role="button" tabindex="0" aria-label="Choose a screenshot">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" style="color:var(--text-secondary); flex-shrink:0"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.8"/><path d="M21 15l-5-5L5 21"/></svg>
          <span style="text-align:left">
            <span class="im-drop-title">${window.matchMedia("(pointer: coarse)").matches ? "Import a screenshot of your team" : "Drop, paste (Ctrl+V) or choose a screenshot"}</span>
            <span class="im-drop-text">Fills all 15 in one go. Read on this device, never uploaded.</span>
          </span>
        </div>
        <input type="file" accept="image/*" id="imFile" hidden />
        ${ui.matchup ? `<div class="im-howto">
          <div class="im-howto-h">From your SuperCoach matchup (phone or computer)</div>
          <ol><li>Open your head-to-head matchup in SuperCoach.</li><li>Tap the share button (the square with an arrow).</li><li>Tap <b>Copy</b>.</li><li>Paste it here${window.matchMedia("(pointer: coarse)").matches ? "" : " with Ctrl+V"}. Both teams are read and your opponent's is kept.</li></ol>
          ${navigator.clipboard && navigator.clipboard.read ? `<button type="button" class="primary-btn" id="imPasteBtn">Paste the picture</button>` : ""}
        </div>` : ""}
        <div class="im-or">or add players yourself</div>
        <div class="im-search-wrap">
          <input class="im-search" id="imQuery" value="${escapeHtml(ui.query)}" placeholder="Start typing a name or team… e.g. wemb, jok, PHI" autocomplete="off"
            role="combobox" aria-expanded="${results.length > 0}" aria-controls="imResults" aria-autocomplete="list" ${picked.length >= SQUAD_SIZE ? "disabled" : ""} />
          ${results.length ? `<div class="im-results-pop" id="imResults" role="listbox">${results.map((p, i) => `
            <button type="button" class="im-result ${i === ui.hi ? "hi" : ""}" role="option" aria-selected="${i === ui.hi}" data-im-pickp="${escapeHtml(p.id)}">
              ${renderAvatar(p, 24)}
              <span class="im-slot-main"><span class="im-slot-name">${highlight(p.name, ui.query)}</span><span class="im-meta">${escapeHtml(p.team)} ${escapeHtml(p.pos)} $${(p.price / 1e6).toFixed(2)}M</span></span>
              <span class="im-add-hint">${i === ui.hi ? "Enter ↵" : "+"}</span>
            </button>`).join("")}</div>` : (ui.query.trim().length >= 2 ? `<div class="im-results-pop"><div class="im-note" style="padding:10px">No player matches "${escapeHtml(ui.query)}".</div></div>` : "")}
        </div>
        <div class="im-tray">
          <div class="im-tray-head">
            <span><strong>${picked.length}/${SQUAD_SIZE}</strong> selected <span class="mono">$${(value / 1e6).toFixed(2)}M</span></span>
            <span class="im-pos">${Object.entries(posCount).map(([k, v]) => `<span class="${v ? "on" : ""}" title="${v} player${v === 1 ? "" : "s"} who can play ${k}">${k} ${v}</span>`).join("")}</span>
          </div>
          <div class="im-slots">${slots}</div>
        </div>
        <details class="im-paste" ${ui.pasteOpen ? "open" : ""}>
          <summary>Paste names or copied text instead</summary>
          <p class="im-paste-tip">Most accurate: on the SuperCoach website, select your team list, copy it, and paste it here (no screenshot reading needed). Or type names, one per line.</p>
          <textarea class="im-text" id="imText" placeholder="Paste your team list, or type names, e.g.&#10;Nikola Jokic&#10;V. Wembanyama&#10;Maxey">${escapeHtml(ui.text)}</textarea>
          <button type="button" class="ghost-btn" id="imFindBtn" style="margin-top:8px">Find these players</button>
        </details>
        ${ui.error ? `<div class="im-err" role="alert">${escapeHtml(ui.error)}</div>` : ""}`;
      const ok = picked.length > 0 && picked.length <= SQUAD_SIZE;
      foot = `
        <span class="im-note">${rival ? "Your own squad isn't changed." : current ? `Your saved squad has ${current} player${current === 1 ? "" : "s"}.` : "Nothing is saved until you press Save."}</span>
        <span style="display:flex; gap:8px; flex-wrap:wrap">
          ${current && !rival ? `<button type="button" class="ghost-btn" id="imPickAddBtn" ${ok && current + picked.length <= SQUAD_SIZE ? "" : "disabled"}>Add to my squad</button>` : ""}
          <button type="button" class="primary-btn" id="imPickSaveBtn" ${ok ? "" : "disabled"}>${rival ? ui.saveLabel || "Save as rival" : current ? "Replace my squad" : "Save as my squad"}</button>
        </span>`;
    } else if (ui.step === "reading") {
      body = `
        ${ui.preview ? `<img class="im-preview" src="${ui.preview}" alt="Your screenshot" />` : ""}
        <div class="im-sub" role="status">${escapeHtml(ui.status)}</div>
        <div class="im-progress"><span style="width:${Math.round(ui.progress * 100)}%"></span></div>
        <div class="im-note">This takes a few seconds. Nothing is uploaded.</div>`;
      foot = `<span></span><button type="button" class="ghost-btn" id="imCancelBtn">Cancel</button>`;
    } else {
      const chosen = ui.rows.filter((r) => r.checked);
      const q = ui.addQuery.trim().toLowerCase();
      const have = new Set(ui.rows.map((r) => r.player.id));
      const results = q.length >= 2 ? Object.values(state.computedById).filter((p) => !have.has(p.id) && p.name.toLowerCase().includes(q)).slice(0, 6) : [];
      body = `
        ${ui.matchupNote ? `<div class="im-lu-note" role="status">${escapeHtml(ui.matchupNote)} <button type="button" class="ghost-btn" id="imOtherSide" style="margin-left:6px;height:28px">Use the ${ui.matchupWhich === "left" ? "right" : "left"}-hand team</button></div>` : ""}
        <div class="im-section">Found ${ui.rows.length} player${ui.rows.length === 1 ? "" : "s"} <span>Untick anything wrong "Check" means confirm it</span></div>
        ${ui.hasLineup ? (() => { const nb = ui.rows.filter((r) => r.checked && r.bench).length; return `<div class="im-lu-note ${nb === 5 ? "" : "warn"}" role="status">${nb === 5 ? "Lineup read from the screenshot: 10 starters, 5 on the bench. Tap Starter / Bench to fix one."
          : nb === 6 ? "6 players are in SuperCoach's non-scoring group: the 5 on the bench plus the starter who isn't counting right now. Tap the one who started to make him a Starter."
          : `${nb} on the bench: a lineup has 5. Tap Starter / Bench to fix it.`}</div>`; })() : ""}
        <div>${(() => {
          if (!ui.rows.length) return `<div class="im-note">No players found. Try a clearer screenshot or type the names.</div>`;
          if (!ui.hasLineup) return ui.rows.map(rowHtml).join("");
          // Starters on top, bench underneath (owner, 2 Dec: with 6 in the non-scoring group, the starter is easy to spot)
          const idx = ui.rows.map((r, i) => i);
          const st = idx.filter((i) => !ui.rows[i].bench), be = idx.filter((i) => ui.rows[i].bench);
          const head = (txt, n) => `<div class="im-group">${txt} <span>${n}</span></div>`;
          return head("Starters", st.filter((i) => ui.rows[i].checked).length) + st.map((i) => rowHtml(ui.rows[i], i)).join("")
            + head(be.filter((i) => ui.rows[i].checked).length === 6 ? "Bench + the starter not counting" : "Bench", be.filter((i) => ui.rows[i].checked).length) + be.map((i) => rowHtml(ui.rows[i], i)).join("");
        })()}</div>
        ${ui.unmatched.length ? `<div><div class="im-section" style="margin-bottom:6px">Couldn't match <span>add them below if they're players</span></div>
          <div class="im-chips">${ui.unmatched.map((l) => `<span class="im-chip">${escapeHtml(l.slice(0, 40))}</span>`).join("")}</div></div>` : ""}
        <div>
          <label class="im-label" for="imAdd">Add a missing player</label>
          <input class="im-search" id="imAdd" value="${escapeHtml(ui.addQuery)}" placeholder="Search by name…" autocomplete="off" />
          <div class="im-results">${results.map((p) => `<button type="button" class="im-result" data-im-add="${escapeHtml(p.id)}">${renderAvatar(p, 22)} ${escapeHtml(p.name)} <span class="im-meta">${escapeHtml(p.team)} ${escapeHtml(p.pos)}</span></button>`).join("")}</div>
        </div>
        ${chosen.length > SQUAD_SIZE ? `<div class="im-err" role="alert">That's ${chosen.length} players. A squad holds ${SQUAD_SIZE}, so untick ${chosen.length - SQUAD_SIZE}.</div>` : ""}
        ${chosen.length < SQUAD_SIZE ? `<div class="im-warn" role="status"><b>${SQUAD_SIZE - chosen.length} missing.</b> ${rival ? "Their scores and cash gen will be short until you add them" : "Add the rest"} with the search above${ui.rows.some((r) => !r.checked) ? `, or tick a player marked <b>Check</b> if he's right` : ""}.</div>` : ""}`;
      const value = chosen.reduce((s, r) => s + r.player.price, 0);
      const ok = chosen.length > 0 && chosen.length <= SQUAD_SIZE;
      foot = `
        <span class="im-count"><strong>${chosen.length}/${SQUAD_SIZE}</strong> selected <strong>$${(value / 1000000).toFixed(2)}M</strong></span>
        <span style="display:flex; gap:8px; flex-wrap:wrap">
          <button type="button" class="ghost-btn" id="imBackBtn">Start over</button>
          ${current && !rival ? `<button type="button" class="ghost-btn" id="imAddToBtn" ${ok && current + chosen.length <= SQUAD_SIZE ? "" : "disabled"}>Add to my squad</button>` : ""}
          <button type="button" class="primary-btn" id="imReplaceBtn" ${ok ? "" : "disabled"}>${rival ? ui.saveLabel || "Save as rival" : current ? "Replace my squad" : "Save as my squad"}</button>
        </span>`;
    }

    const focusAdd = document.activeElement && document.activeElement.id === "imAdd";
    const focusQuery = document.activeElement && document.activeElement.id === "imQuery";
    root.innerHTML = `
      <div class="im-backdrop" id="imBackdrop">
        <div class="im-dialog" role="dialog" aria-modal="true" aria-labelledby="imTitle">
          <div class="im-head">
            <div><div class="im-title" id="imTitle">${escapeHtml(ui.titleText || "Import your squad")}</div><div class="im-sub">${ui.target === "rival" ? (ui.step === "review" ? "Untick a player to remove him, or search below to add one. Your own squad isn't changed." : "A screenshot of their team (from the round's start), or their names. Your own squad isn't changed.") : "Screenshot or names. You'll check everything before it's saved."}</div></div>
            <button type="button" class="insp-close" id="imCloseBtn" aria-label="Close">✕</button>
          </div>
          <div class="im-body">${body}</div>
          <div class="im-foot">${foot}</div>
        </div>
      </div>`;
    if (focusAdd) { const a = document.getElementById("imAdd"); a.focus(); a.setSelectionRange(a.value.length, a.value.length); }
    const qEl = document.getElementById("imQuery");
    if (qEl && (focusQuery || ui.focusQuery) && !qEl.disabled) { qEl.focus(); qEl.setSelectionRange(qEl.value.length, qEl.value.length); ui.focusQuery = false; }
  }

  // ---------- events ----------
  function save(replace) {
    const state = window.SCHOOPS.getState();
    const chosen = ui.rows.filter((r) => r.checked).map((r) => r.player.id);
    // Rival mode (rivals.js): hand the players over; your own squad is never touched
    // Captain / vice-captain read from the screenshot's badges (ⓒ ⓥ), if any
    const capRow = ui.rows.find((r) => r.checked && r.captain);
    const vcRow = ui.rows.find((r) => r.checked && r.vice && r !== capRow);
    const roles = { c: capRow ? capRow.player.id : null, v: vcRow ? vcRow.player.id : null,
      // the bench as read (and corrected) in the review: only when the screenshot showed one
      bench: ui.hasLineup ? ui.rows.filter((r) => r.checked && r.bench).map((r) => r.player.id) : null };
    if (ui.target === "rival" && typeof ui.onSave === "function") {
      const cb = ui.onSave;
      close();
      cb(chosen, roles);
      return;
    }
    if (window.SchoopsHistory) window.SchoopsHistory.push(replace ? "Before importing a new squad" : "Before adding imported players");
    if (replace) {
      state.squadIds = {};
      if (state.court) { state.court.slots = {}; state.court.captainId = null; state.court.viceCaptainId = null; }
    }
    chosen.forEach((id) => { state.squadIds[id] = true; });
    if (state.court && roles.c) state.court.captainId = roles.c;
    if (state.court && roles.v) state.court.viceCaptainId = roles.v;
    // Your own screenshot showed your bench: set My Squad's lineup the same (starters on court, bench on the bench)
    if (state.court && roles.bench && roles.bench.length === 5 && window.SCHOOPS_SOLVER && window.SCHOOPS_SOLVER.lineupFrom) {
      const slots = window.SCHOOPS_SOLVER.lineupFrom(chosen.map((id) => state.computedById[id]).filter(Boolean), roles.bench);
      if (slots) state.court.slots = slots;
    }
    window.SCHOOPS.savePrefs();
    close();
    window.SCHOOPS.setActiveNav("court");
  }

  function onClick(e) {
    const t = e.target;
    if (t.id === "imBackdrop" || t.closest("#imCloseBtn") || t.closest("#imCancelBtn")) { close(); return; }
    const lu = t.closest("[data-im-bench]");
    if (lu) { e.preventDefault(); const r = ui.rows[Number(lu.dataset.imBench)]; r.bench = !r.bench; render(); return; }
    if (t.closest("[data-im-pick]")) { document.getElementById("imFile").click(); return; }
    if (t.closest("#imPasteBtn")) {
      // Phones can't paste into the page itself: read the copied picture from the clipboard (the browser asks first)
      navigator.clipboard.read().then(async (items) => {
        for (const it of items) {
          const type = it.types.find((x) => x.startsWith("image/"));
          if (type) { const blob = await it.getType(type); readScreenshot(new File([blob], "pasted.png", { type })); return; }
        }
        ui.error = "There's no picture on your clipboard. In SuperCoach, tap the share button, then Copy, and try again.";
        render();
      }).catch(() => { ui.error = "Your browser didn't allow reading the clipboard. Save the picture and choose it above instead."; render(); });
      return;
    }
    if (t.closest("#imFindBtn")) {
      const txt = document.getElementById("imText").value;
      if (!txt.trim()) { ui.error = "Add a screenshot or type some names first."; render(); return; }
      // copied from the SuperCoach website: each name's game is on the next line
      const joined = window.SchoopsImportMatch.joinRows(txt);
      pickOpponents(joined).then((o) => runMatch(joined, o));
      return;
    }
    if (t.closest("#imOtherSide") && ui.matchupOther) {
      const other = ui.matchupOther;
      ui.matchupOther = ui.text;
      ui.matchupWhich = ui.matchupWhich === "left" ? "right" : "left";
      ui.matchupNote = `Showing the ${ui.matchupWhich}-hand team.`;
      pickOpponents(other).then((o) => runMatch(other, o));
      return;
    }
    if (t.closest("#imBackBtn")) { ui.step = "choose"; ui.rows = []; ui.error = ""; render(); return; }
    if (t.closest("#imReplaceBtn")) { save(true); return; }
    if (t.closest("#imPickSaveBtn")) { savePicked(true); return; }
    if (t.closest("#imPickAddBtn")) { savePicked(false); return; }
    const pk = t.closest("[data-im-pickp]");
    if (pk) { ui.focusQuery = true; pick(pk.dataset.imPickp); return; }
    const un = t.closest("[data-im-unpick]");
    if (un) { ui.picked = ui.picked.filter((p) => p.id !== un.dataset.imUnpick); render(); return; }
    if (t.closest(".im-paste summary")) { ui.pasteOpen = !ui.pasteOpen; return; }
    if (t.closest("#imAddToBtn")) { save(false); return; }
    const swap = t.closest("[data-im-swap]");
    if (swap) {
      e.preventDefault();
      const r = ui.rows[Number(swap.dataset.imSwap)];
      const p = window.SCHOOPS.getState().computedById[swap.dataset.pid];
      if (r && p) { r.alternatives = [r.player, ...r.alternatives.filter((a) => a.id !== p.id)].slice(0, 3); r.player = p; r.checked = true; }
      render();
      return;
    }
    const add = t.closest("[data-im-add]");
    if (add) {
      const p = window.SCHOOPS.getState().computedById[add.dataset.imAdd];
      if (p) ui.rows.push({ player: p, confidence: "high", checked: true, alternatives: [], line: "" });
      ui.addQuery = "";
      render();
    }
  }

  function onChange(e) {
    if (e.target.id === "imFile" && e.target.files[0]) readScreenshot(e.target.files[0]);
    const chk = e.target.closest("[data-im-check]");
    if (chk) { ui.rows[Number(chk.dataset.imCheck)].checked = chk.checked; render(); }
  }

  function onKeyDown(e) {
    if (e.target.id !== "imQuery") return;
    const n = (ui.results || []).length;
    if (e.key === "ArrowDown" && n) { e.preventDefault(); ui.hi = (ui.hi + 1) % n; render(); }
    else if (e.key === "ArrowUp" && n) { e.preventDefault(); ui.hi = (ui.hi - 1 + n) % n; render(); }
    else if (e.key === "Enter" && n) { e.preventDefault(); pick(ui.results[ui.hi].id); }
    else if (e.key === "Escape" && ui.query) { e.preventDefault(); e.stopPropagation(); ui.query = ""; render(); }
  }

  function onInput(e) {
    if (e.target.id === "imQuery") { ui.query = e.target.value; ui.hi = 0; render(); return; }
    if (e.target.id === "imText") ui.text = e.target.value;
    if (e.target.id === "imAdd") { ui.addQuery = e.target.value; render(); }
  }

  function onPaste(e) {
    if (!ui.open || ui.step !== "choose") return;
    const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith("image/"));
    if (item) { e.preventDefault(); readScreenshot(item.getAsFile()); }
  }

  function open(opts) {
    const o = opts || {};
    Object.assign(ui, { target: o.target || "squad", onSave: o.onSave || null, titleText: o.title || "", saveLabel: o.saveLabel || "", round: Number(o.round) || null,
      matchup: !!o.matchup, matchupSide: o.matchupSide || "right", matchupNote: "", matchupOther: null, matchupWhich: null, help: o.help || "" });
    Object.assign(ui, { open: true, step: "choose", progress: 0, rows: [], unmatched: [], error: "", addQuery: "", hasLineup: false,
      picked: [], query: "", hi: 0, results: [], pasteOpen: false, focusQuery: !window.matchMedia("(pointer: coarse)").matches });
    // Start from players already known (e.g. a rival saved with some missing): straight to the review step
    if (Array.isArray(o.presetIds) && o.presetIds.length) {
      const st = window.SCHOOPS.getState();
      const bench = new Set(o.presetBench || []);
      ui.rows = o.presetIds.map((id) => st.computedById[id]).filter(Boolean).map((p) => ({ player: p, confidence: "high", checked: true, alternatives: [], line: "", bench: bench.has(p.id) }));
      // A rival's lineup: starter / bench switches straight away (Edit lineup)
      ui.hasLineup = !!o.presetBench;
      ui.step = "review";
    }
    render();
  }
  function close() {
    ui.open = false;
    if (ui.preview) { URL.revokeObjectURL(ui.preview); ui.preview = null; }
    render();
  }

  function init() {
    injectStyles();
    document.addEventListener("paste", onPaste);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && ui.open) close(); });
    window.SchoopsImporter = { open, close, matchAndReview: (text) => { open(); runMatch(text); }, readScreenshot, prepareImage };
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
