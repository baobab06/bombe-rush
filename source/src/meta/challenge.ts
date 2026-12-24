/**
 * DÉFI DE LA SEMAINE — une seule partie, exactement la même pour tout le
 * monde (même carte, mêmes adversaires, même hasard). On la rejoue autant
 * qu'on veut pour améliorer son score ; le meilleur compte au classement.
 * Le serveur rejoue la partie envoyée et calcule lui-même le score.
 */
import type { MatchConfig, Match } from "../core/match";
import type { Difficulty, PlayerSlot } from "../core/types";
import { advMatchConfig, type AdvLevel } from "./adventure";
import type { Reward } from "./progress-config";

const WEEK = 7 * 86400_000;
/** Lundi (UTC) de la semaine : AAAA-MM-JJ. Le même jour pour tous les joueurs. */
export function challengeWeek(now: number): string {
  const d = new Date(now);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7))).toISOString().slice(0, 10);
}
export const challengeEnd = (week: string) => Date.parse(week + "T00:00:00Z") + WEEK;
export const isWeekId = (w: unknown): w is string => typeof w === "string" && /^\d{4}-\d{2}-\d{2}$/.test(w) && challengeWeek(Date.parse(w + "T00:00:00Z")) === w;

interface Def {
  name: string;
  level: Omit<AdvLevel, "id" | "world" | "n">;
  /** score de la médaille d'or */
  gold: number;
}
const D = (...d: Difficulty[]) => d;
/** Les défis reviennent toutes les 8 semaines (avec un tirage différent à chaque fois). */
export const CHALLENGES: Def[] = [
  { name: "Casseur express", gold: 7000, level: { goal: "crates", modeId: "classic", mapId: "forest", bots: D("normal"), rules: { goal: "crates", target: 20, duration: 90, stars: [999, 0] } } },
  { name: "Patate royale", gold: 6200, level: { goal: "win", modeId: "potato", mapId: "castle", bots: D("normal", "normal", "hard"), rules: { goal: "win", duration: 120, stars: [999, 0] } } },
  { name: "Fièvre de l'or", gold: 6500, level: { goal: "gold", modeId: "gold", mapId: "island", bots: D("normal", "hard"), rules: { goal: "gold", target: 30, duration: 110, stars: [999, 0] } } },
  { name: "Seul contre trois", gold: 7500, level: { goal: "win", modeId: "classic", mapId: "temple", bots: D("normal", "hard", "hard"), rules: { goal: "win", duration: 150, stars: [999, 0] } } },
  { name: "Le réveil du dragon", gold: 7800, level: { goal: "boss", modeId: "classic", mapId: "volcano", bots: [], rules: { goal: "boss", duration: 180, stars: [999, 0], boss: { hp: 4, bombs: 4, range: 4, speed: 0.25 } }, boss: { characterId: "drako", name: "Drako le Dragon", difficulty: "normal" } } },
  { name: "Tempête de bombes", gold: 5600, level: { goal: "survive", modeId: "chaos", mapId: "beach", bots: D("normal", "hard", "normal"), rules: { goal: "survive", target: 60, duration: 60, stars: [999, 0] } } },
  { name: "Le trésor du pharaon", gold: 6300, level: { goal: "gold", modeId: "gold", mapId: "pyramid", bots: D("hard", "hard"), rules: { goal: "gold", target: 32, duration: 120, stars: [999, 0] } } },
  { name: "Duel au sommet", gold: 8000, level: { goal: "win", modeId: "classic", mapId: "ice", bots: D("expert"), rules: { goal: "win", duration: 120, stars: [999, 0] } } },
];

const defOf = (week: string): Def => CHALLENGES[(((Math.floor(Date.parse(week + "T00:00:00Z") / WEEK) + 4) % CHALLENGES.length) + CHALLENGES.length) % CHALLENGES.length];
export const challengeName = (week: string) => defOf(week).name;
export function challengeLevel(week: string): AdvLevel {
  return { id: `C-${week}`, world: 0, n: 0, ...defOf(week).level };
}
export function challengeSeed(week: string): number {
  let h = 2166136261;
  for (const c of "defi-" + week) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 1;
}
/** Partie du défi : identique sur le téléphone et sur le serveur. */
export const challengeConfig = (week: string, me: PlayerSlot): MatchConfig => advMatchConfig(challengeLevel(week), me, challengeSeed(week));

/**
 * Score : 5 000 points quand l'objectif est atteint (une part sinon), 40 par
 * seconde d'avance, 200 par adversaire éliminé, 10 par caisse cassée.
 */
export function challengeScore(m: Match): number {
  const a = m.adv;
  if (!a) return 0;
  const me = m.players[0];
  const [cur, goal] = a.progress();
  const main = a.won ? 5000 + Math.round(Math.max(0, a.duration - a.doneAt) * 40) : Math.round(4500 * Math.min(1, goal ? cur / goal : 0));
  return main + me.stats.kills * 200 + me.stats.blocksDestroyed * 10;
}

export interface Medal {
  id: "bronze" | "silver" | "gold";
  icon: string;
  name: string;
  score: number;
  reward: Reward[];
}
/** Médailles de la semaine et leur récompense (une fois par semaine chacune). */
export function challengeMedals(week: string): Medal[] {
  return [
    { id: "bronze", icon: "🥉", name: "Bronze", score: 2500, reward: [{ kind: "coins", amount: 200 }] },
    { id: "silver", icon: "🥈", name: "Argent", score: 5000, reward: [{ kind: "chest", tier: "rare" }] },
    { id: "gold", icon: "🥇", name: "Or", score: defOf(week).gold, reward: [{ kind: "chest", tier: "epic" }, { kind: "bombers", amount: 5 }] },
  ];
}

export interface ChallengeState {
  week: string;
  best: number;
  tries: number;
  /** médailles déjà récompensées cette semaine (0 à 3) */
  medals: number;
  /** semaine dont la récompense du classement a été prise */
  prize: string;
}
export const defaultChallenge = (): ChallengeState => ({ week: "", best: 0, tries: 0, medals: 0, prize: "" });
export function cleanChallenge(raw: unknown): ChallengeState {
  const r = (raw ?? {}) as Partial<ChallengeState>;
  const n = (v: unknown, max: number) => Math.max(0, Math.min(max, Math.floor(Number(v) || 0)));
  return { week: isWeekId(r.week) ? r.week : "", best: n(r.best, 99999), tries: n(r.tries, 99999), medals: n(r.medals, 3), prize: isWeekId(r.prize) ? r.prize : "" };
}
/** Remet le compteur à zéro quand la semaine change. */
export function ensureChallenge(p: { chal: ChallengeState }, week: string): ChallengeState {
  if (p.chal.week !== week) p.chal = { ...defaultChallenge(), week, prize: p.chal.prize };
  return p.chal;
}
/** Enregistre un essai ; renvoie les médailles nouvellement gagnées. */
export function recordChallenge(p: { chal: ChallengeState }, week: string, score: number): { record: boolean; medals: Medal[] } {
  const c = ensureChallenge(p, week);
  c.tries++;
  const record = score > c.best;
  if (record) c.best = score;
  const won = challengeMedals(week).filter((x, i) => i >= c.medals && c.best >= x.score);
  c.medals += won.length;
  return { record, medals: won };
}
