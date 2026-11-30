// Squad import name matching. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import "../importmatch.js";

const { matchText } = globalThis.SchoopsImportMatch;
const data = JSON.parse(await readFile(resolve(import.meta.dirname, "..", "supercoach_data.json"), "utf8"));
const players = data.players;
const names = (r) => r.matches.map((m) => m.player.name);

test("full names, one per line, incl. accents and suffixes", () => {
  const r = matchText("Nikola Jokić\nVictor Wembanyama\nJaren Jackson Jr.\nShai Gilgeous-Alexander", players);
  for (const n of ["Nikola Jokic", "Victor Wembanyama", "Shai Gilgeous-Alexander"]) assert.ok(names(r).includes(n), `missing ${n}`);
  assert.ok(r.matches.every((m) => m.confidence === "high"), JSON.stringify(r.matches.map((m) => [m.player.name, m.confidence])));
});

test("initials and SuperCoach-style lines with prices and scores", () => {
  const r = matchText("N. Jokic DEN C $27.88M 105\nV. Wembanyama SAS PF/C $27.19M\nT. Maxey PHI PG 81", players);
  assert.deepEqual(new Set(names(r)), new Set(["Nikola Jokic", "Victor Wembanyama", "Tyrese Maxey"]));
});

test("small OCR misreads still match", () => {
  const r = matchText("Nikola Jokie\nVictor Wembanyarna\nTyrese Maxcy", players);
  assert.deepEqual(new Set(names(r)), new Set(["Nikola Jokic", "Victor Wembanyama", "Tyrese Maxey"]));
});

test("two names on one line, and comma-separated paste", () => {
  const r = matchText("Nikola Jokic   Devin Booker\nTyrese Maxey, Jaylen Brown", players);
  assert.deepEqual(new Set(names(r)), new Set(["Nikola Jokic", "Devin Booker", "Tyrese Maxey", "Jaylen Brown"]));
});

test("shared surname alone is flagged to check, with alternatives", () => {
  const r = matchText("Thompson", players);
  assert.equal(r.matches.length, 1);
  assert.equal(r.matches[0].confidence, "check");
  assert.ok(r.matches[0].alternatives.length >= 1);
});

test("price or team on the same line picks between players who share a name", () => {
  const jalen = players.find((p) => p.name === "Jalen Smith");
  const r = matchText(`J. Smith $${(jalen.price / 1e6).toFixed(2)}M`, players);
  assert.equal(r.matches[0].player.name, "Jalen Smith");
  const r2 = matchText(`J. Smith ${jalen.team}`, players);
  assert.equal(r2.matches[0].player.name, "Jalen Smith");
});

test("noise lines are not matched as players", () => {
  const r = matchText("SUPERCOACH\nMY TEAM\nTrades 2\nBank $0.40M\nRound 6", players);
  assert.equal(r.matches.length, 0, JSON.stringify(names(r)));
});

// From the owner's real SuperCoach app screenshot (30 Nov): this is what the text reader produced
const SC_APP_TEXT = `TEAM TOOLS Vv SC PLUS ON
Check your results to see if you made the cut | SUPERCOACH CUP |
Point Guards
D. Booker FINAL® B. Burries FINAL® D. Acuff Jr. (FINALS)
O° NoP|sG 90 Ve TOR|SG 74 78. v SAS 21
Shooting Guards
C. Coward FINALS) D. Peterson (FINALS) T. Proctor FINALS)
Centre
N. Jokic LIVE® M. Bamba FINALE
Small Forwards
F. Wagner LIVE® Y. Lendeborg (FINALS) S. Cissoko LIVES
Power Forwards
V. Wemban... (FINALE) © K. Towns LIVER C. Boozer FINAL®
T. Hendricks FINALS)
TAB VIEW ‘A KETS ) COSTING YOU?
MY TEAM GAMEDAY LEAGUES SC CUP PLAYERS MORE...`;

test("SuperCoach app screenshot: all 15, no false 'Small', cut-short and hyphenated names", () => {
  const r = matchText(SC_APP_TEXT, players);
  const want = ["Devin Booker", "Brayden Burries", "Darius Acuff Jr.", "Cedric Coward", "Darryn Peterson", "Tyrese Proctor", "Nikola Jokic", "Mo Bamba",
    "Franz Wagner", "Yaxel Lendeborg", "Sidy Cissoko", "Victor Wembanyama", "Karl-Anthony Towns", "Cameron Boozer", "Taylor Hendricks"];
  const got = names(r);
  for (const n of want) assert.ok(got.includes(n), `missing ${n} (got ${got.join(", ")})`);
  assert.equal(got.length, 15, `extras: ${got.filter((n) => !want.includes(n)).join(", ")}`);
  const pet = r.matches.find((m) => m.player.name === "Darryn Peterson");
  assert.equal(pet.confidence, "high", "Darryn Peterson (48% owned) should not ask about Drew Peterson (0.1%)");
  assert.deepEqual(pet.alternatives, [], "no 'Did you mean Drew Peterson?'");
  assert.deepEqual(r.unmatched, [], `menu text listed as unmatched: ${r.unmatched.join(" | ")}`);
});

test("team beats ownership: the opponent on the card decides between two players with the same surname", () => {
  // Pinned fixture (Utah at the Lakers) so the test doesn't depend on whichever round the data file is on
  const opponents = { UTA: new Set(["LAL"]), LAL: new Set(["UTA"]) };
  // Make the right player the LESS owned one, so ownership can't be what picks him
  const tweaked = players.map((p) => (p.name === "Darryn Peterson" ? { ...p, owned: 0.01 } : p.name === "Drew Peterson" ? { ...p, owned: 60 } : p));
  const r = matchText("D. Peterson (FINALS) @ LAL 48", tweaked, { opponents });
  assert.equal(r.matches.length, 1);
  assert.equal(r.matches[0].player.name, "Darryn Peterson");
  assert.equal(r.matches[0].confidence, "high");
  assert.deepEqual(r.matches[0].alternatives, []);
});

test("an initial V. counts as a first name (not the roman numeral), so a cut-short name is still sure", () => {
  const r = matchText("V. Wemban... (FINALE)", players);
  assert.equal(r.matches[0].player.name, "Victor Wembanyama");
  assert.equal(r.matches[0].confidence, "high");
});

test("SuperCoach website list: bare initials, and 'MIL v OKC' puts him in that game", () => {
  const r = matchText("V Wembanyama (v)\nJ Smith\nSF | CHI v CLE Final 55 40", players);
  assert.ok(names(r).includes("Victor Wembanyama"));
  const one = matchText("J Smith SF | CHI v CLE Final 55", players);
  assert.equal(one.matches[0].player.name, "Jalen Smith", "his team (CHI) is in the game shown");
});

test("a misread surname is accepted only when his team's game is on the line", () => {
  const randle = players.find((p) => p.name === "Julius Randle");
  const g = Object.values(data.fixtures).flat().find((x) => x.home === randle.team || x.away === randle.team);
  const r = matchText(`Final Rendle PF | ${g.home} v ${g.away}`, players);
  assert.equal(r.matches[0] && r.matches[0].player.name, "Julius Randle");
  assert.equal(matchText("Final Rendle", players).matches.length, 0, "no evidence, no guess");
});

test("© read for a C initial still counts (C Martin), but a © badge before an initial doesn't", () => {
  const r = matchText("40 Final © Martin J", players);
  assert.equal(r.matches[0].player.name, "Caleb Martin");
  assert.equal(r.matches[0].confidence, "high");
  assert.ok(names(matchText("282 Final © V Wembanyama (1)", players)).includes("Victor Wembanyama"));
});

test("captain and vice-captain badges are picked up from the row (website list)", () => {
  const r = matchText("282 Final © V Wembanyama (1)\n85 Final (v) N Jokic\n40 Final © Martin J\n111 Final S Castle (1)", players);
  const by = Object.fromEntries(r.matches.map((m) => [m.player.name, m]));
  assert.equal(by["Victor Wembanyama"].captain, true);
  assert.equal(by["Nikola Jokic"].vice, true);
  assert.equal(by["Caleb Martin"].captain, false, "the © was his initial C, not a captain badge");
  assert.equal(by["Stephon Castle"].captain, false);
});

test("text copied from the SuperCoach website list (each name's game on the next line) gives all 15, no guesses", () => {
  // As a copy of a past round's list comes out: name (+ C/VC letter), "POS | HOME v AWAY", status, score, section bars
  const rows = [["J Johnson v", "PF | ATL v HOU", "97"], ["A Sengun", "C | ATL v HOU", "83"], ["A Thompson", "PG | ATL v HOU", "83"],
    ["K Durant", "SF | ATL v HOU", "76"], ["Y Lendeborg", "FLX | PHX v GSW", "67"], ["S Gilgeous-Alexander c", "PG | OKC v LAC", "166"],
    ["C Boozer", "PF | SAC v MEM", "62"], "0 Live | 2 / 2 Completed\nCOM", ["J Tatum", "SF | BOS v NYK", "53"], ["T Haliburton", "SG | BKN v IND", "88"],
    "0 Live | 6 / 6 Completed\nNON S", ["A Dybantsa", "SF | CHI v WAS", "DNP"], ["K Peat", "PF | PHX v GSW", "3"], ["D Peterson", "SG | UTA v LAL", "34"],
    ["M Bamba", "C | UTA v LAL", "DNP"], ["M Brown Jr.", "SG | BKN v IND", "15"], ["D Acuff Jr.", "PG | SAC v MEM", "36"]];
  const text = rows.map((r) => (typeof r === "string" ? r : `${r[0]}\n${r[1]}\nFinal\n${r[2]}`)).join("\n");
  const r = matchText(globalThis.SchoopsImportMatch.joinRows(text), players, { opponents: {} });
  const want = ["Jalen Johnson", "Alperen Sengun", "Amen Thompson", "Kevin Durant", "Yaxel Lendeborg", "Shai Gilgeous-Alexander", "Cameron Boozer",
    "Jayson Tatum", "Tyrese Haliburton", "AJ Dybantsa", "Koa Peat", "Darryn Peterson", "Mo Bamba", "Mikel Brown Jr.", "Darius Acuff Jr."];
  assert.deepEqual([...names(r)].sort(), [...want].sort());
  const unsure = r.matches.filter((m) => m.confidence !== "high").map((m) => m.player.name);
  assert.deepEqual(unsure, [], `should all be sure: ${unsure.join(", ")}`);
});
