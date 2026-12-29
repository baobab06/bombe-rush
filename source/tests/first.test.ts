/* Premiers pas du nouveau joueur. `bun tests/first.test.ts` */
import { BotBrain } from "../src/ai/bot";
import { Match } from "../src/core/match";
import { DT } from "../src/core/rules";
import type { Difficulty } from "../src/core/types";
import { advMatchConfig } from "../src/meta/adventure";
import { FIRST_LEVEL, freshUnlocks, isLocked, isNewcomer } from "../src/meta/first-steps";
import { defaultProfile } from "../src/meta/profile";
import { migrate } from "../src/meta/save";

let failures = 0;
const check = (c: boolean, msg: string) => { if (!c) failures++; console.log(`  ${c ? "✓" : "✗"} ${msg}`); };
const play = (d: Difficulty) => {
  let w = 0, t = 0; const N = 60;
  for (let s = 0; s < N; s++) {
    const m = new Match(advMatchConfig(FIRST_LEVEL, { name: "Toi", characterId: "renard", isBot: false }, s * 97 + 5));
    const bots = m.players.map((p) => new BotBrain(p.id, p.id ? p.difficulty! : d, s * 7 + p.id));
    let first = -1;
    while (!m.isOver && m.tick < 60 * 120) { m.step(bots.map((b) => b.update(m, DT))); if (first < 0) first = m.potato!.holder; }
    if (first === 0) check(false, "la première patate ne va jamais au joueur");
    if (m.adv!.won) w++;
    t += m.time;
  }
  return { win: w / N, time: t / N };
};
const weak = play("easy"), mid = play("normal");
console.log(`   débutant : ${(weak.win * 100).toFixed(0)} % de victoires, moyen : ${(mid.win * 100).toFixed(0)} %, durée ${mid.time.toFixed(0)} s`);
check(mid.win >= 0.65 && weak.win >= 0.35 && mid.time < 45, "première partie courte et facile");
const p = defaultProfile();
check(!isLocked(p, "shop") && !isNewcomer(p) && freshUnlocks(p).length === 0, "ancien joueur : rien ne change");
p.first = 1;
check(isLocked(p, "adventure") && isLocked(p, "rank"), "nouveau : accueil simple");
p.played = 1; check(freshUnlocks(p).length === 1 && freshUnlocks(p).length === 0, "Aventure annoncée une seule fois");
p.played = 2; check(freshUnlocks(p).length === 2, "modes et boutique ensuite");
p.played = 9; check(freshUnlocks(p).length === 2 && !isLocked(p, "rank") && !isNewcomer(p), "tout est ouvert après 4 parties");
check(migrate({ name: "Vieux", named: true, played: 1 } as never).first === 0, "anciennes sauvegardes : tout reste ouvert");
console.log(failures ? `\n${failures} échec(s)` : "\nTout est bon.");
process.exit(failures ? 1 : 0);
