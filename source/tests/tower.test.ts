/* Compagnons, Tour infinie, Défi de la semaine. `bun tests/tower.test.ts` */
import { BotBrain } from "../src/ai/bot";
import { Match } from "../src/core/match";
import { PETS } from "../src/core/pets";
import { DT } from "../src/core/rules";
import { NO_INPUT, TILE, type PlayerSlot } from "../src/core/types";
import { MAPS } from "../src/maps";
import { CHARACTERS } from "../src/core/characters";
import { advMatchConfig } from "../src/meta/adventure";
import { CHALLENGES, challengeConfig, challengeLevel, challengeMedals, challengeScore, challengeWeek, recordChallenge } from "../src/meta/challenge";
import { addPetXp, perkAt, petXpNeed } from "../src/meta/pets";
import { chestPool } from "../src/meta/grants";
import { defaultProfile } from "../src/meta/profile";
import { applyMatch } from "../src/meta/progression";
import { migrate } from "../src/meta/save";
import { equip, owns } from "../src/meta/store";
import { recordTower, towerBase, towerFloor, towerReward } from "../src/meta/tower";
import { unlockText } from "../src/meta/unlocks";
import { InputRecorder } from "../src/net/replay";
import { LeaderboardService } from "../server/leaderboard";

let failures = 0;
const check = (c: boolean, msg: string) => { if (!c) failures++; console.log(`  ${c ? "✓" : "✗"} ${msg}`); };
const ME: PlayerSlot = { name: "Toi", characterId: "renard", isBot: false };

console.log("1. Compagnons");
{
  const res = (p: ReturnType<typeof defaultProfile>, id: string) => applyMatch(p, { won: true, draw: false, place: 1, players: 4, kills: 0, bombsPlaced: 0, survivalTime: 9, characterId: "renard" }, { matchId: id, stake: "expert", modeId: "classic" }, new Date("2026-02-10T12:00:00Z"))!;
  const p = defaultProfile();
  check(owns(p, "pet-mochi") && p.equipped.pet === "pet-mochi", "Mochi offert et déjà là");
  const none = defaultProfile(); none.equipped.pet = null;
  const a = res(none, "a"), b = res(p, "b");
  check(b.tx.requested === a.tx.requested + Math.round(a.tx.base * 0.03), `+3 % de pièces (${a.tx.requested} → ${b.tx.requested})`);
  check(b.pet?.xp === 100 && p.pets["pet-mochi"].level === 2, "il gagne de l'expérience et passe niveau 2");
  addPetXp(p, 1e6);
  check(p.pets["pet-mochi"].level === 10 && perkAt("pet-mochi", "coins", 10) === 12, "niveau 10 au maximum");
  check(petXpNeed(9) > petXpNeed(1), "de plus en plus d'expérience par niveau");
  check(equip(p, "pet-mochi", { toggle: true }) && p.equipped.pet === null && !equip(p, "pet-cosmo"), "on peut l'enlever ; pas équiper un compagnon qu'on n'a pas");
  check(chestPool(p, "epic").some((i) => i.id === "pet-braisy") && !chestPool(p, "epic").some((i) => i.id === "pet-glagla"), "dans les coffres, sauf ceux de la Tour");
  check(PETS.filter((x) => x.exclusive).every((x) => towerReward(x.floor!).some((r) => r.kind === "item" && r.id === x.id) && unlockText(x.id).includes(String(x.floor))), "Glagla et Fumi se gagnent dans la Tour");
  const old = migrate({ name: "Ancien", equipped: { accessory: null, trail: "fx-dust", emotes: [], boom: "boom-classic", title: "title-rookie" } as never });
  check(old.equipped.pet === "pet-mochi" && old.tower.floor === 1 && old.chal.best === 0, "ancienne sauvegarde : tout est créé");
  const bad = migrate({ pets: { "pet-mochi": { level: 99, xp: -4 }, x: { level: 1, xp: 0 } }, tower: { floor: 80, best: 3 }, chal: { week: "x", best: 5, tries: 1, medals: 9, prize: "" } } as never);
  check(bad.pets["pet-mochi"].level === 10 && !bad.pets.x && bad.tower.floor === 4 && bad.chal.medals === 3 && bad.chal.week === "", "valeurs abîmées corrigées");
}

console.log("2. Tour infinie");
{
  let ok = true;
  for (let f = 1; f <= 200; f++) {
    const l = towerFloor(f);
    if (!MAPS.some((m) => m.id === l.mapId) || (l.boss && !CHARACTERS.some((c) => c.id === l.boss!.characterId))) { ok = false; console.log("carte/boss inconnu", f, l.mapId); }
    if (JSON.stringify(l) !== JSON.stringify(towerFloor(f))) ok = false;
    const m = new Match(advMatchConfig(l, ME, f * 31));
    if (l.goal === "crates" && [...m.grid.tiles].filter((t) => t === TILE.BLOCK).length < l.rules.target! + 4) { ok = false; console.log("pas assez de caisses", f, l.mapId, l.rules.target); }
  }
  check(ok, "200 étages valides, toujours identiques, objectifs faisables");
  check(towerFloor(10).goal === "boss" && towerFloor(20).goal === "boss", "boss tous les 10 étages");
  check([1, 5, 6, 10, 11].map(towerBase).join() === "1,1,6,6,11", "paliers tous les 5 étages");
  const p = defaultProfile();
  const c0 = p.coins;
  for (let f = 1; f <= 7; f++) recordTower(p, p.tower.floor, true);
  check(p.tower.best === 7 && p.tower.floor === 8 && p.coins > c0 && p.chests.rare === 1, "étages réussis : pièces + coffre au 5e");
  const o = recordTower(p, 8, false);
  check(o.next === 6 && p.tower.best === 7, "raté au 8 : retour au 6, record gardé");
  const c1 = p.coins;
  check(recordTower(p, 6, true).granted.length === 0 && p.coins === c1, "pas deux fois la même récompense");
  // difficulté : un joueur « fort » simulé monte bien au début, peine plus haut
  const rate = (from: number, to: number) => {
    let w = 0, n = 0;
    for (let f = from; f <= to; f++) for (let s = 0; s < 3; s++) {
      const l = towerFloor(f);
      if (l.goal === "crates" || l.goal === "gold") continue;
      const m = new Match(advMatchConfig(l, ME, f * 7 + s));
      const bots = m.players.map((q) => new BotBrain(q.id, q.id ? q.difficulty ?? "normal" : "hard", s * 9 + q.id));
      while (!m.isOver && m.tick < 60 * 200) m.step(bots.map((b) => b.update(m, DT)));
      n++; if (m.adv!.won) w++;
    }
    return w / n;
  };
  const lo = rate(1, 10), mid = rate(21, 30), hi = rate(51, 60);
  console.log(`   réussite simulée : étages 1-10 ${(lo * 100).toFixed(0)} %, 21-30 ${(mid * 100).toFixed(0)} %, 51-60 ${(hi * 100).toFixed(0)} %`);
  check(lo > mid && lo > hi && lo > 0.5, "de plus en plus dur");
}

console.log("3. Défi de la semaine");
{
  check(challengeWeek(Date.parse("2026-12-24T10:00:00Z")) === "2026-12-21" && challengeWeek(Date.parse("2026-12-27T23:59:00Z")) === "2026-12-21", "semaine du lundi au dimanche");
  const weeks = Array.from({ length: 8 }, (_, i) => new Date(Date.parse("2026-12-21T00:00:00Z") + i * 7 * 86400_000).toISOString().slice(0, 10));
  check(new Set(weeks.map((w) => challengeLevel(w).mapId + challengeLevel(w).goal)).size === CHALLENGES.length, "8 semaines, 8 défis différents");
  let now = Date.parse("2026-12-22T10:00:00Z");
  const svc = new LeaderboardService(undefined, () => now);
  const playIt = (week: string, seed: number) => {
    const m = new Match(challengeConfig(week, ME));
    const rec = new InputRecorder();
    const me = new BotBrain(0, "expert", seed);
    const bots = m.players.slice(1).map((p) => new BotBrain(p.id, p.difficulty ?? "normal", m.config.seed + p.id));
    while (!m.isOver && m.tick < 60 * 200) {
      const inp = m.players.map(() => NO_INPUT);
      inp[0] = rec.record(me.update(m, DT));
      for (const b of bots) inp[b.playerId] = b.update(m, DT);
      m.step(inp);
    }
    return { log: rec.log, score: challengeScore(m) };
  };
  for (const w of weeks) {
    const s = Array.from({ length: 6 }, (_, k) => playIt(w, k + 1).score).sort((a, b) => a - b);
    const g = challengeMedals(w)[2].score;
    console.log(`   ${w} ${challengeLevel(w).goal.padEnd(7)} ${challengeLevel(w).mapId.padEnd(8)} scores ${s.join(" ")} · or ${g}`);
  }
  const run = playIt("2026-12-21", 2);
  const r = (await svc.challengeSubmit({ name: "Léa", week: "2026-12-21", characterId: "renard", log: run.log }, () => true)) as { ok: boolean; score: number; id: string; secret: string; pos: number };
  check(r.ok && r.score === run.score && r.pos === 1, `score recalculé par le serveur : ${r.score}`);
  const cheat = (await svc.challengeSubmit({ id: r.id, secret: r.secret, name: "Léa", week: "2026-12-21", characterId: "renard", log: [600, 0, 0, 0] }, () => true)) as { ok: boolean };
  check(!cheat.ok, "partie incomplète refusée");
  check(!((await svc.challengeSubmit({ name: "x", week: "2026-12-14", characterId: "renard", log: run.log }, () => true)) as { ok: boolean }).ok, "ancienne semaine refusée");
  const top = await svc.challengeTop(r.id, 10);
  check(top.entries.length === 1 && top.me?.pos === 1 && top.entries[0].n === "Léa", "classement du défi");
  now += 7 * 86400_000;
  const nx = await svc.challengeTop(r.id, 10);
  check(nx.week === "2026-12-28" && nx.entries.length === 0 && nx.last?.pos === 1, "nouvelle semaine : remise à zéro, top 10 gardé pour les récompenses");
  const p = defaultProfile();
  check(recordChallenge(p, "2026-12-21", 5100).medals.map((x) => x.id).join() === "bronze,silver" && recordChallenge(p, "2026-12-21", 5200).medals.length === 0, "médailles données une seule fois");
  recordChallenge(p, "2026-12-28", 100);
  check(p.chal.best === 100 && p.chal.tries === 1, "remis à zéro chaque semaine");
  await svc.flush();
}
console.log(failures ? `\n${failures} échec(s)` : "\nTout est bon.");
process.exit(failures ? 1 : 0);
