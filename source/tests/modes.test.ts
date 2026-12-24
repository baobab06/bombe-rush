/* Modes Équipes (2 contre 2) et Patate chaude. `bun tests/modes.test.ts` */
import { Match } from "../src/core/match";
import { BotBrain } from "../src/ai/bot";
import { DT } from "../src/core/rules";
import { POTATO_RULES } from "../src/core/potato";
import { NO_INPUT, TILE, type Difficulty } from "../src/core/types";
import { mapsFor } from "../src/maps";
import { FOREST } from "../src/maps/forest";
import { applySnapshot, encodeSnapshot } from "../src/net/snapshot";
import { InputRecorder, checkSpec, outcomeOf, replayAll, type RankedSpec } from "../src/net/replay";
import { trophyDelta } from "../src/meta/rank";

let failures = 0;
const check = (c: boolean, msg: string) => { if (!c) failures++; console.log(`  ${c ? "✓" : "✗"} ${msg}`); };
const IDS = ["renard", "kage", "boulon", "champi"];
const mk = (modeId: string, seed = 7, map = FOREST, d: Difficulty[] = ["normal", "normal", "normal", "normal"]) =>
  new Match({ seed, map, modeId, players: IDS.map((c, i) => ({ name: "P" + i, characterId: c, isBot: true, difficulty: d[i] })) });
const idle = (m: Match) => m.players.map(() => NO_INPUT);
const go = (m: Match) => { m.phase = "playing"; m.countdown = 0; };
const secs = (m: Match, s: number) => { for (let i = 0; i < Math.round(s / DT); i++) m.step(idle(m)); };
function sim(m: Match, d: Difficulty[], each?: (m: Match) => void) {
  const bots = m.players.map((p) => new BotBrain(p.id, d[p.id], m.config.seed + p.id));
  while (!m.isOver && m.tick < 60 * 200) { m.step(bots.map((b) => b.update(m, DT))); each?.(m); }
}

console.log("1. Équipes");
{
  const m = mk("team");
  check(m.teams!.join() === "0,1,0,1", "2 contre 2");
  const mid = m.grid.w / 2;
  check(m.players.every((p) => (m.teams![p.id] === 0 ? p.x < mid : p.x > mid)), "rouges à gauche, bleus à droite");
  go(m);
  m.kill(m.players[0], 1);
  secs(m, 2);
  check(m.phase === "playing" && m.waitsForEnd, "un coéquipier éliminé : la partie continue");
  check(m.standings().every((s) => !s.decided), "résultat pas encore connu");
  m.kill(m.players[1], 2);
  m.kill(m.players[3], 2);
  secs(m, 2);
  check(m.isOver && m.teams![m.winnerId] === 0, "équipe bleue éliminée : les rouges gagnent");
  check(m.players.map((p) => p.place).join() === "1,3,1,3", "places partagées : " + m.players.map((p) => p.place).join());
  check(outcomeOf(m, 0).won && !outcomeOf(m, 1).won, "le joueur éliminé gagne avec son équipe");
  const n = mk("team");
  go(n);
  for (const p of n.players) n.kill(p, -1);
  secs(n, 2);
  check(n.winnerId === -1 && outcomeOf(n, 0).draw, "tous éliminés ensemble : égalité");
  check(trophyDelta(1, 500, "team") === 15 && trophyDelta(3, 500, "team") === -15, "trophées d'équipe");
}

console.log("2. Patate chaude");
{
  const m = mk("potato");
  go(m);
  const g = m.grid;
  // tout le monde peut rejoindre tout le monde
  const seen = new Set<number>(); const q = [g.idx(Math.floor(m.players[0].x), Math.floor(m.players[0].y))];
  while (q.length) { const c = q.pop()!; if (seen.has(c)) continue; seen.add(c); const x = c % g.w, y = Math.floor(c / g.w); for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (!g.blocksMove(x + a, y + b)) q.push(g.idx(x + a, y + b)); }
  check(m.players.every((p) => seen.has(g.idx(Math.floor(p.x), Math.floor(p.y)))), "aucun joueur enfermé");
  secs(m, POTATO_RULES.firstDelay + 0.1);
  const pt = m.potato!;
  const h = pt.holder;
  check(h >= 0 && pt.fuse > 15, "patate donnée au hasard");
  check(m.effectiveSpeed(m.players[h]) > m.players[h].speed, "le porteur court plus vite");
  const o = (h + 1) % 4;
  m.players[o].shieldTime = 1;
  [m.players[o].x, m.players[o].y] = [m.players[h].x, m.players[h].y];
  m.step(idle(m));
  check(pt.holder === h, "bouclier : on ne reçoit pas la patate");
  m.players[o].shieldTime = 0;
  m.step(idle(m));
  check(pt.holder === o && pt.from === h, "passée au contact");
  m.step(idle(m));
  check(pt.holder === o, "pas rendue tout de suite");
  const i = g.idx(Math.floor(m.players[h].x), Math.floor(m.players[h].y));
  m.players[o].x += 1.5; // hors de portée
  m.setFire(i % g.w, Math.floor(i / g.w), 16, o);
  m.step(idle(m));
  check(m.players[h].alive && m.players[h].stunTime > 0, "les bombes étourdissent sans éliminer");
  const mir = mk("potato");
  applySnapshot(mir, JSON.parse(JSON.stringify(encodeSnapshot(m, [0, 0, 0, 0], []))));
  check(mir.potato!.holder === pt.holder && Math.abs(mir.potato!.fuse - pt.fuse) < 0.02, "recopiée en ligne");
  [m.players[o].x, m.players[o].y] = [1.5, 1.5];
  pt.from = h; pt.fuse = 0.01; pt.noBack = 9;
  m.step(idle(m)); m.step(idle(m));
  check(!m.players[o].alive && m.players[o].killedBy === h && m.players[h].stats.kills === 1, "elle explose : porteur éliminé, point au donneur");
}

console.log("3. Parties complètes, toutes les cartes");
for (const mode of ["team", "potato"]) {
  const maps = mapsFor(mode);
  let over = 0, wins = 0, time = 0, passes = 0, n = 0;
  const winDiff: Record<string, number> = {};
  for (const map of maps) for (let s = 0; s < 6; s++) {
    const d: Difficulty[] = mode === "potato" ? ["easy", "normal", "hard", "expert"] : ["hard", "easy", "hard", "easy"];
    const m = mk(mode, 100 + s * 17, map, d);
    sim(m, d, (x) => { for (const e of x.events) if (e.t === "potatoPass") passes++; });
    n++; if (m.isOver) over++; time += m.time;
    if (m.winnerId >= 0) { wins++; winDiff[d[m.winnerId]] = (winDiff[d[m.winnerId]] ?? 0) + 1; }
  }
  console.log(`   ${mode} : ${maps.length} cartes, ${n} parties, ${(time / n).toFixed(0)} s en moyenne, ${(passes / n).toFixed(1)} passes, victoires`, winDiff);
  check(over === n && wins >= n * 0.8, `${mode} : toutes finissent, ${wins}/${n} avec un vainqueur`);
  if (mode === "potato") check(passes / n > 3, "la patate circule");
}

console.log("4. Rejeu vérifié par le serveur");
for (const modeId of ["team", "potato"]) {
  const spec: RankedSpec = { seed: 4242, mapId: "forest", modeId, players: IDS.map((characterId, i) => ({ characterId, isBot: i > 0, ...(i ? { difficulty: "normal" as Difficulty } : {}) })) };
  check(checkSpec(spec) === null, modeId + " accepté");
  const m = new Match({ seed: 4242, map: FOREST, modeId, players: spec.players.map((p) => ({ name: "x", ...p })) });
  const bots = [1, 2, 3].map((i) => new BotBrain(i, "normal", 4242 + i));
  const me = new BotBrain(0, "hard", 1);
  const rec = new InputRecorder();
  while (!m.isOver) { const inp = idle(m); inp[0] = rec.record(me.update(m, DT)); for (const b of bots) inp[b.playerId] = b.update(m, DT); m.step(inp); }
  const a = outcomeOf(m, 0); const r = replayAll(spec, rec.log);
  check(r.complete && r.place === a.place && r.won === a.won, `${modeId} : même résultat rejoué (${r.place}e)`);
}
void TILE;
console.log(failures ? `\n${failures} échec(s)` : "\nTout est bon.");
process.exit(failures ? 1 : 0);
