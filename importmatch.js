// SCHOOPS squad import: find player names in text (from a screenshot's OCR, or pasted by hand).
// Pure functions shared by importer.js and tests/importmatch.test.js.
//
// Handles: accents (Jokić), suffixes (Jr.), initials ("N. Jokic"), last-name-only ("Jokic"),
// small OCR misreads ("Jokie", "Wembanyarna"), several names on one line, and surnames shared
// by several players (flagged as "check" with the alternatives listed, unless one is far more owned).
// SuperCoach app screenshots (30 Nov, owner's real team): names cut short ("V. Wemban..."), hyphenated
// first names ("K. Towns" = Karl-Anthony Towns) and position headings ("Small Forwards" is not Javon Small).
(function (root) {
  const SUFFIX = new Set(["jr", "sr", "ii", "iii", "iv", "v"]);

  function norm(s) {
    return String(s || "")
      .normalize("NFKD").replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[’'`]/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }
  const tokens = (s) => norm(s).split(" ").filter((t) => t && !SUFFIX.has(t));

  function lev(a, b) {
    if (a === b) return 0;
    const m = a.length, n = b.length;
    if (!m || !n) return m || n;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[n];
  }
  // 1 = identical; short tokens must match exactly (too many false hits otherwise)
  function tokSim(a, b, truncated) {
    if (a === b) return 1;
    // "Wemban..." (the app cut the name short): a long enough start of the surname counts
    if (truncated && b.length >= 4 && a.startsWith(b)) return 0.95;
    if (Math.min(a.length, b.length) < 4) return 0;
    return 1 - lev(a, b) / Math.max(a.length, b.length);
  }

  function buildIndex(players) {
    // First name = the first WORD (so "Karl-Anthony Towns" is first "karl anthony", surname "towns"),
    // surname = the rest. Initial = first letter.
    const idx = players.map((p) => {
      const words = String(p.name || "").trim().split(/\s+/);
      const first = tokens(words[0]).join(" ");
      const rest = tokens(words.slice(1).join(" "));
      return { p, first, last: rest.length ? rest : tokens(p.name) };
    });
    // How many players share each surname (for "is a last name alone enough?")
    const lastCount = {};
    idx.forEach((e) => { const k = e.last.join(" "); lastCount[k] = (lastCount[k] || 0) + 1; });
    idx.forEach((e) => { e.lastShared = lastCount[e.last.join(" ")]; });
    return idx;
  }

  // Best match of one player's surname inside a token list; returns {score, start, end} or null
  function locate(e, lt, cut, init) {
    const k = e.last.length;
    let best = null;
    for (let i = 0; i < lt.length; i++) {
      // Initial run into the surname ("Kpeat" = K Peat, 30 Nov owner's Round 1 screenshot): one word that is
      // exactly his initial + surname counts as both
      const g = lt[i];
      if (k === 1 && g && e.first && e.last[0].length >= 4 && g.length === e.last[0].length + 1 && g[0] === e.first[0] && g.slice(1) === e.last[0]) {
        const sc = 1.35;
        if (!best || sc > best.score) best = { score: sc, start: i, end: i + 1 };
        continue;
      }
      let sum = 0, ok = true, used = 0;
      for (let j = 0; j < k; j++) {
        if (i + j >= lt.length) { ok = false; break; }
        // Cut short mid-surname ("Alexander-W...", "Gilgeo..."): the cut piece is the start of the REST of the surname
        if (cut && cut[i + j] && lt[i + j].length >= 1) {
          const rest = e.last.slice(j).join("");
          if (j > 0 ? rest.startsWith(lt[i + j]) : (lt[i + j].length >= 4 && rest.startsWith(lt[i + j]))) { sum += 0.95 * (k - j); used = j + 1; break; }
        }
        const s = tokSim(e.last[j], lt[i + j], cut && cut[i + j]);
        if (s < 0.75) { ok = false; break; }
        sum += s;
        used = j + 1;
      }
      if (!ok || !used) continue;
      let score = sum / k;              // surname similarity, 0.75..1
      let clash = false;
      let start = i;
      const before = lt[i - 1];
      if (before) {
        if (tokSim(e.first.split(" ")[0], before) >= 0.8) { score += 0.5; start = i - 1; } // full first name
        else if (before.length === 1 && before === e.first[0]) { score += 0.35; start = i - 1; } // initial
        // A clear initial that ISN'T his ("M. Porter Jr." is not Craig Porter Jr.) rules him out
        else if (init && init[i - 1] && before.length === 1) { score -= 0.6; clash = true; }
      }
      if (score - (sum / k) === 0 && e.lastShared === 1 && sum / k === 1) score += 0.3; // unique surname, exact
      if (!best || score > best.score) best = { score, start, end: i + used, clash, raw: clash ? score + 0.6 : score };
    }
    return best;
  }

  /**
   * Find players in free text. Returns
   *  { matches: [{ player, score, confidence: "high"|"check", line, alternatives: [player...] }],
   *    unmatched: [line, ...] }
   */
  // Position headings and app labels that look like names ("Small Forwards" -> Javon Small)
  const LABELS = /\b(point|shooting)\s+guards?\b|\bsmall\s+forwards?\b|\bpower\s+forwards?\b|\bcent(?:re|er)s?\b|\bflex\b|\bbench\b|\bguards\b|\bforwards\b/gi;

  // Tokens of one line, each marked if the app cut it short ("Wemban..." / "Wemban…")
  function lineTokens(line) {
    const out = [], cut = [], init = [];
    // An initial stuck to the surname ("SGilgeous-Alexander"): split it off, or the surname is lost and only
    // "Alexander" is left to match (30 Nov stress test: that gave Trey Alexander, sure)
    const words = String(line).replace(/(^|\s)([A-Z])([A-Z][a-z]{2,})/g, "$1$2 $3").split(/\s+/);
    words.forEach((w, i) => {
      // An initial like "V." or a bare "V" before a capitalised name is a first name, not the roman numeral V
      // (30 Nov: "V. Wemban..." on the app, "V Wembanyama" on the website list)
      const bareInitial = /^[A-Z]$/.test(w) && /^[A-Z][a-z]/.test(words[i + 1] || "");
      // The reader often sees a C as © and an R as ® ("© Martin" = C Martin), but only right before a surname
      const symbolInitial = /^[©®]$/.test(w) && /^[A-Z][a-z]/.test(words[i + 1] || "");
      const isInit = symbolInitial || /^[A-Za-z][.,]$/.test(w) || bareInitial;
      const t = symbolInitial ? [w === "©" ? "c" : "r"] : isInit ? [w[0].toLowerCase()] : tokens(w);
      if (!t.length) return;
      // cut short: "Wemban..." or, as the reader sometimes has it, "Wembany.." (matchup screenshot, 5 Dec 2026)
      const short = /(\.{2,}|…)$/.test(w);
      t.forEach((x, k) => { out.push(x); cut.push(short && k === t.length - 1); init.push(isInit); });
    });
    return { lt: out, cut, init };
  }

  // A name-like bit of an unmatched line ("K. Towns", "Jalen Smith"), or null for app/menu text
  function nameLike(line) {
    const m = String(line).match(/\b[A-Z]\.\s?[A-Z][A-Za-z'’-]{2,}(?:\.\.\.|…)?|\b[A-Z][a-z]{2,}\s[A-Z][a-z'’-]{2,}\b/);
    return m ? m[0] : null;
  }

  const BENCH_MARK = "\u27e6nsc\u27e7";
  // "@ LAL", "v DAL", "vs DAL" (OCR often reads v as "Ve"/"Vv"): the OPPONENT on a SuperCoach app card
  const OPP = /(?:@|\b[vV][sSeEvV]?\.?)\s*[-|:]?\s*([A-Za-z]{2,4})\b/g;

  /**
   * opts.opponents: { TEAM: Set(of teams it plays) } from this round's fixtures. When a line names an opponent,
   * a player whose team plays that opponent wins over one whose team doesn't, BEFORE ownership is considered
   * (30 Nov: "D. Peterson @ LAL" is Darryn Peterson of Utah; Drew Peterson's Charlotte didn't play the Lakers).
   */
  function matchText(text, players, opts) {
    const opponents = (opts && opts.opponents) || null;
    const teams = new Set(players.map((p) => String(p.team).toUpperCase()));
    const idx = buildIndex(players);
    // Not split at "|": SuperCoach rows read "J Smith SF | CHI v CLE", and the game after the bar is the best clue
    // A bench mark at the end of a line belongs to every piece of it: OCR puts stray commas into rows ("D Acuff Jr. 7m,
    // SAC v NOP ⟦nsc⟧"), and the piece with the name lost the mark (1 Dec: 3 real screenshots, one bench player each)
    const lines = String(text || "").replace(LABELS, " ").split(/\r?\n/).flatMap((raw) => {
      const parts = raw.split(/,|;/);
      // ...and so does a captain / VC badge at the very end (the importer puts the name-bar colour there): it belongs
      // to the name at the start ("J. Murray CLT | SG 68 $$: 48 780, SAC 45 ⓥ" lost Murray's VC, 5 Dec 2026)
      const badge = parts.length > 1 && (raw.replace(BENCH_MARK, " ").trim().match(/(?:^|\s)(ⓒ|ⓥ)$/) || [])[1];
      if (badge && !/(?:^|\s)(ⓒ|ⓥ)(?=\s|$)/.test(parts[0])) parts[0] = `${parts[0]} ${badge}`;
      return raw.includes(BENCH_MARK) ? parts.map((x) => (x.includes(BENCH_MARK) ? x : `${x} ${BENCH_MARK}`)) : parts;
    }).map((l) => l.trim()).filter((l) => l && l !== BENCH_MARK);
    const found = new Map();
    const unmatched = [];

    lines.forEach((line0) => {
      // the importer marks lines it read in the bench column / non-scoring group
      const bench = line0.includes(BENCH_MARK);
      const line = bench ? line0.split(BENCH_MARK).join(" ").trim() : line0;
      let { lt, cut, init } = lineTokens(line);
      let matchedAny = false;
      for (let guard = 0; guard < 4 && lt.some((t) => t.length >= 3 && /[a-z]/.test(t)); guard++) {
        const cands = [];
        idx.forEach((e) => {
          const hit = locate(e, lt, cut, init);
          // Near misses ("Rendle" for Randle) are kept for now, but only survive with team evidence below
          // A clashing initial ("A Brown Jr." for M Brown Jr.: the reader misread the M) counts against him but doesn't
          // rule him out: his game and "Jr." on the line can still outweigh it, and he's only ever offered as "Check"
          if (hit && (hit.raw ?? hit.score) >= 0.75) cands.push({ e, ...hit, base: hit.score });
        });
        if (!cands.length) break;
        // Evidence from the same line, strongest first: who he's playing ("@ LAL"), his price ($12.51M), his team (CHI)
        const prices = [...line.matchAll(/(\d{1,2}\.\d{1,2})\s*m?\b/gi)].map((m) => Math.round(parseFloat(m[1]) * 100));
        // A game written after the bar on a website row ("SG | MIA v ATL") is HIS game (either team), not "playing ATL":
        // reading "v ATL" as the opponent made a Miami Wiggins a confident pick for Atlanta's (stress test, 1 Dec 2026).
        // Only straight after the bar: on app boards a neighbouring card's team can run into "v DAL".
        const barGame = new Set();
        [...String(line).matchAll(/\|\s*([A-Za-z]{2,4})\s*(?:[vV][vVsSeE]?|@)\.?\s*([A-Za-z]{2,4})\b/g)].forEach((m) => {
          const a = m[1].toUpperCase(), b = m[2].toUpperCase();
          if (teams.has(a) && teams.has(b)) { barGame.add(a); barGame.add(b); }
        });
        // a code cut to two letters ("vNY" for v NYK on an app card, 5 Dec 2026) counts when only one team starts that way
        const fullCode = (t) => (teams.has(t) || t.length !== 2 ? t : (([...teams].filter((x) => x.startsWith(t)).length === 1 && [...teams].find((x) => x.startsWith(t))) || t));
        const opps = new Set([...line.matchAll(OPP)].map((m) => fullCode(m[1].toUpperCase())).filter((t) => teams.has(t) && !barGame.has(t)));
        // "MIL v OKC" (website list): he plays in that game, so his team is one of the two
        const inGame = new Set();
        // the reader often sees the "v" as "V", "Vv", "Ve" or "vs", sometimes with no space before the next team
        [...String(line).matchAll(/\b([A-Za-z]{2,4})\s*(?:[vV][vVsSeE]?|@)\.?\s*([A-Za-z]{2,4})\b/g)].forEach((m) => {
          const a = m[1].toUpperCase(), b = m[2].toUpperCase();
          if (teams.has(a) && teams.has(b)) { inGame.add(a); inGame.add(b); }
        });
        // ...or run together with what's before it ("CIHOUvOKC" = C | HOU v OKC): three capitals each side of the v
        // (also "ATL HOU" with the v lost entirely: two real team codes side by side)
        [...String(line).matchAll(/([A-Z]{3})\s*[vV]\s*([A-Z]{3})|\b([A-Z]{3})\s+([A-Z]{3})\b/g)].map((m) => [m[0], m[1] || m[3], m[2] || m[4]]).forEach((m) => {
          if (teams.has(m[1]) && teams.has(m[2])) { inGame.add(m[1]); inGame.add(m[2]); }
        });
        const lineTeams = new Set((String(line).toUpperCase().match(/\b[A-Z]{3}\b/g) || []).filter((t) => !opps.has(t)));
        cands.forEach((c) => {
          const team = String(c.e.p.team).toUpperCase();
          if (opps.size && opponents && Object.keys(opponents).length) {
            const plays = opponents[team] && [...opps].some((o) => opponents[team].has(o));
            // Only ever counts FOR a player: the reader sometimes pins a neighbouring card's opponent on a name
            if (plays) c.score += 0.5;
            c.teamCheck = plays ? "yes" : "no";
          }
          if (inGame.has(team)) c.score += 0.6;
          if (prices.includes(Math.round(c.e.p.price / 10000))) c.score += 0.3;
          if (lineTeams.has(team)) c.score += 0.2;
          // "Jr." / "II" on the line and in his name
          const sfx = (String(c.e.p.name).match(/\b(Jr|Sr|II|III|IV)\.?$/i) || [])[1];
          if (sfx && new RegExp(`\\b${sfx}\\b`, "i").test(line)) c.score += 0.3;
          c.evidence = c.score > c.base + 0.05;
        });
        // A match on just a piece of someone else's longer name ("Alexander" inside "Gilgeous-Alexander") loses to
        // the longer name (owner's Round 2 screenshot: "SGllgeous-Alexander" gave Trey Alexander)
        cands.forEach((b) => {
          if (cands.some((a) => a !== b && a.base >= 0.85 && a.start <= b.start && a.end >= b.end && a.end - a.start > b.end - b.start)) b.score -= 0.5;
        });
        // A misread name (below 0.85 on its own) only counts if his team's game or price is on the same line
        for (let i = cands.length - 1; i >= 0; i--) if (cands[i].base < 0.85 && !(cands[i].evidence && cands[i].score >= 1.25)) cands.splice(i, 1);
        if (!cands.length) break;
        cands.sort((a, b) => b.score - a.score || (b.e.p.owned || 0) - (a.e.p.owned || 0));
        // (Not "if he's already found, this line must be someone else": the reader often sees the same name twice,
        // once per reading. Two squad players with the same initial and surname are told apart by their games.)
        const top = cands[0];
        // Close runners-up on the same words = ambiguous (e.g. "Thompson" alone)
        const rivals = cands.filter((c) => c !== top && c.start <= top.end && c.end >= top.start && top.score - c.score < 0.15);
        // One far more owned than the rest (Darryn Peterson 48% vs Drew Peterson 0.1%): that's almost certainly him
        // Only when it's overwhelming (46% vs 0.1%): 4% vs 0.4% still means 1 squad in 11 would be wrong, so ask
        const dominant = rivals.length && (top.e.p.owned || 0) >= 10 && rivals.every((c) => (top.e.p.owned || 0) >= 50 * Math.max(0.05, c.e.p.owned || 0));
        // ...but not when the card names an opponent that fits NONE of them: then popularity is only a guess, so ask
        // (30 Nov stress test: "J. Johnson @ CLE" was James Johnson of Indiana; Jalen, 10x more owned, came out "sure")
        const noneFit = top.teamCheck === "no" && rivals.every((c) => c.teamCheck === "no");
        const confidence = top.score >= 1.25 && !top.clash && (!rivals.length || (dominant && !noneFit)) ? "high" : "check";
        const prev = found.get(top.e.p.id);
        if (!prev || prev.score < top.score) {
          // Captain / vice-captain badge on his row: ⓒ (read as "©" or "(C)") or ⓥ ("(V)"), but not when
          // that "©" was his initial ("© Martin" = C Martin). Only trusted on a line with one name.
          const oneName = (line.match(/\b[A-Z][.,]?\s[A-Z][a-z]|\b[A-Z][a-z]{2,} [A-Z][a-z]/g) || []).length <= 1;
          const capMark = oneName && /(^|\s)(©|ⓒ|Ⓒ|\(c\))(?=\s|$)/i.test(line.replace(/©\s+(?=[A-Z][a-z])/, " "));
          const vcMark = oneName && /(^|\s)(ⓥ|Ⓥ|\(v\))(?=\s|$)/i.test(line);
          found.set(top.e.p.id, {
            player: top.e.p,
            score: Math.round(top.score * 100) / 100,
            confidence,
            line,
            bench: bench || !!(prev && prev.bench),
            captain: capMark || !!(prev && prev.captain),
            vice: (!capMark && vcMark) || !!(prev && prev.vice),
            teamCheck: top.teamCheck || null,
            alternatives: dominant ? [] : rivals.slice(0, 3).map((c) => c.e.p)
          });
        }
        // a badge or the bench mark seen on a weaker reading of the same player still counts (1 Dec: three real
        // screenshots each lost one bench player because the clearer reading of his name came first)
        else if (prev) {
          if (bench) prev.bench = true;
          const one = (line.match(/\b[A-Z][.,]?\s[A-Z][a-z]|\b[A-Z][a-z]{2,} [A-Z][a-z]/g) || []).length <= 1;
          if (one && /(^|\s)(©|ⓒ|Ⓒ|\(c\))(?=\s|$)/i.test(line.replace(/©\s+(?=[A-Z][a-z])/, " "))) { prev.captain = true; prev.vice = false; }
          // the vice-captain mark too (owner's app board: Towns's blue bar was only on the weaker reading)
          else if (one && /(^|\s)(ⓥ|Ⓥ|\(v\))(?=\s|$)/i.test(line) && !prev.captain) prev.vice = true;
        }
        matchedAny = true;
        lt = [...lt.slice(0, top.start), ...lt.slice(top.end)];
        cut = [...cut.slice(0, top.start), ...cut.slice(top.end)];
        init = [...init.slice(0, top.start), ...init.slice(top.end)];
      }
      // Only report bits that look like a player's name, not menus, adverts or scores
      if (!matchedAny) { const n = nameLike(line); if (n) unmatched.push(n); }
    });

    // An unsure extra whose surname is only part of a surname already found for sure ("Alexander" next to a sure
    // Gilgeous-Alexander) is a garbled second reading of that row, not another player
    const sureLast = [...found.values()].filter((m) => m.confidence === "high").map((m) => tokens(String(m.player.name).split(/\s+/).slice(1).join(" ")).join(" "));
    for (const [id, m] of found) {
      if (m.confidence === "high") continue;
      const last = tokens(String(m.player.name).split(/\s+/).slice(1).join(" ")).join(" ");
      if (last && sureLast.some((L) => L !== last && L.split(" ").length > last.split(" ").length && ` ${L} `.includes(` ${last} `))) found.delete(id);
    }
    const matches = [...found.values()].sort((a, b) => (a.confidence === b.confidence ? b.score - a.score : a.confidence === "high" ? -1 : 1));
    return { matches, unmatched };
  }

  // Text COPIED from the SuperCoach website list puts each player over several lines ("J Johnson" / "PF | ATL v HOU"
  // / "Final" / "97"). Join each name with the game line under it, so the team clue stays with the name.
  const GAME_RE = /\b[A-Za-z]{2,4}\s*(?:[vV][vVsSeE]?|@)\.?\s*[A-Za-z]{2,4}\b|(?:^|\s)@\s*[A-Za-z]{2,4}\b/;
  const NAME_LINE = /^[^\d|]*\b(?:[A-Z][.,]?\s[A-Z][A-Za-z'’-]{2,}|[A-Z][a-z]{2,} [A-Z][a-z'’-]{2,})/;
  function joinRows(text) {
    const ls = String(text || "").split(/\r?\n/).map((l) => l.trim());
    const out = [];
    for (let i = 0; i < ls.length; i++) {
      const l = ls[i];
      if (!l) continue;
      if (NAME_LINE.test(l) && !GAME_RE.test(l)) {
        let game = null;
        for (let j = i + 1, seen = 0; j < ls.length && seen < 3; j++) {
          const n = ls[j];
          if (!n) continue;
          seen++;
          if (NAME_LINE.test(n) && !GAME_RE.test(n)) break;
          if (GAME_RE.test(n)) { game = n; ls[j] = ""; break; }
        }
        out.push(game ? `${l} ${game}` : l);
      } else out.push(l);
    }
    return out.join("\n");
  }

  root.SchoopsImportMatch = { norm, tokens, matchText, joinRows };
})(typeof window !== "undefined" ? window : globalThis);
