/**
 * LA TOUR INFINIE — on monte étage par étage, de plus en plus dur.
 *  - chaque étage est un petit niveau (mêmes objectifs que l'Aventure, plus la
 *    Patate chaude), identique pour tout le monde ; un boss tous les 10 étages ;
 *  - raté : on redescend au dernier palier (1, 6, 11, 16…) ;
 *  - chaque étage atteint pour la première fois rapporte une récompense.
 */
import type { AdvGoal, BossRules } from "../core/adventure";
import type { Difficulty } from "../core/types";
import type { AdvLevel } from "./adventure";
import type { Reward } from "./progress-config";
import type { Profile } from "./profile";
import { grantAll, type Granted } from "./grants";

export const TOWER_STEP = 5;
/** Étoiles du Pass par étage réussi. */
export const TOWER_PASS_STARS = 5;

export interface TowerState {
  /** étage à jouer maintenant */
  floor: number;
  /** plus haut étage réussi */
  best: number;
}
export const defaultTower = (): TowerState => ({ floor: 1, best: 0 });
export function cleanTower(raw: unknown): TowerState {
  const r = (raw ?? {}) as Partial<TowerState>;
  const int = (v: unknown, min: number) => Math.max(min, Math.min(9999, Math.floor(Number(v) || 0)));
  const best = int(r.best, 0);
  return { best, floor: Math.min(best + 1, int(r.floor, 1)) };
}

/** Premier étage du palier (là où l'on retombe). */
export const towerBase = (floor: number) => Math.floor((floor - 1) / TOWER_STEP) * TOWER_STEP + 1;

const pickBy = <T,>(a: T[], k: number) => a[((k % a.length) + a.length) % a.length];
const LV: Difficulty[] = ["easy", "normal", "hard", "expert"];

/** Niveaux des adversaires : montent d'un cran environ tous les 12 étages. */
function foes(floor: number, count: number): Difficulty[] {
  const p = Math.min(3, (floor - 1) / 13);
  return Array.from({ length: count }, (_, i) => LV[Math.min(3, Math.max(0, Math.floor(p + (i === 0 ? 0.45 : 0))))]);
}

const BOSSES = [
  { characterId: "bruno", name: "Bruno le Colosse", map: "castle" },
  { characterId: "rainette", skinId: "rainette-royale", name: "Reine Rainette", map: "beach" },
  { characterId: "pingo", name: "Pingo l'Impitoyable", map: "ice" },
  { characterId: "drako", name: "Drako le Dragon", map: "volcano" },
  { characterId: "zorg", name: "Zorg l'Envahisseur", map: "temple" },
];
type Kind = "win" | "crates" | "gold" | "survive" | "potato";
const CYCLE: Kind[] = ["win", "crates", "gold", "potato", "survive", "win", "gold", "crates", "potato"];
const MAPS: Record<Kind, string[]> = {
  win: ["forest", "castle", "beach", "labyrinth", "temple", "ice", "volcano"],
  crates: ["forest", "xmas", "beach"],
  gold: ["mine", "island", "pyramid", "vault", "western"],
  survive: ["forest", "beach", "castle", "ice", "volcano"],
  potato: ["beach", "forest", "castle", "ice"],
};

/** Description d'un étage (toujours la même pour un numéro donné). */
export function towerFloor(floor: number): AdvLevel {
  const f = Math.max(1, Math.floor(floor));
  const id = `T-${f}`;
  const turn = Math.floor((f - 1) / 10);
  if (f % 10 === 0) {
    const b = pickBy(BOSSES, turn);
    const boss: BossRules = { hp: Math.min(9, 3 + Math.floor(turn * 0.7)), bombs: Math.min(6, 3 + Math.floor(turn / 3)), range: Math.min(6, 3 + Math.floor(turn / 2)), speed: Math.min(0.6, 0.15 + turn * 0.05) };
    return {
      id, world: 0, n: f, goal: "boss", mapId: b.map, modeId: "classic", bots: turn >= 6 ? ["hard"] : [],
      rules: { goal: "boss", duration: 180, stars: [999, 0], boss },
      boss: { characterId: b.characterId, skinId: b.skinId, name: b.name, difficulty: turn >= 4 ? "hard" : "normal" },
    };
  }
  const kind = CYCLE[(f - 1) % 10];
  const goal: AdvGoal = kind === "potato" ? "win" : kind;
  const mapId = pickBy(MAPS[kind], turn * 2 + (f % 10));
  const n = Math.min(3, 1 + Math.floor((f - 1) / 4));
  const over = Math.max(0, f - 50);
  let bots = foes(f, n);
  let duration = 150;
  let target: number | undefined;
  if (kind === "crates") {
    bots = foes(f, Math.min(2, Math.floor(f / 8)));
    target = Math.min(20, 8 + Math.floor(f / 4));
    duration = Math.max(70, 100 - Math.floor(over / 4));
  } else if (kind === "gold") {
    bots = foes(f, Math.min(2, n));
    target = Math.min(34, 12 + Math.floor(f / 2.5));
    duration = Math.max(85, 110 - Math.floor(over / 5));
  } else if (kind === "survive") {
    target = duration = Math.min(90, 40 + Math.floor(f / 2));
  } else if (kind === "potato") {
    bots = foes(f, Math.max(2, n));
    duration = 120;
  }
  return { id, world: 0, n: f, goal, mapId, bots, modeId: kind === "gold" || kind === "potato" ? kind : kind === "survive" ? "chaos" : "classic", rules: { goal, duration, target, stars: [999, 0] } };
}

/** Récompense de la première fois qu'on réussit cet étage. */
export function towerReward(floor: number): Reward[] {
  const out: Reward[] = [{ kind: "coins", amount: Math.min(300, 40 + Math.floor((floor - 1) / 5) * 15) }];
  if (floor === 20) out.push({ kind: "item", id: "pet-glagla" });
  if (floor === 50) out.push({ kind: "item", id: "pet-fumi" });
  if (floor % 50 === 0) out.push({ kind: "chest", tier: "legend" });
  else if (floor % 10 === 0) out.push({ kind: "chest", tier: "epic" });
  else if (floor % 5 === 0) out.push({ kind: "chest", tier: "rare" });
  return out;
}
/** Prochain étage avec un cadeau spécial (coffre ou compagnon) pas encore gagné. */
export function nextTowerGift(p: Profile): { floor: number; reward: Reward } {
  let f = p.tower.best + 1;
  while (f % 5) f++;
  const r = towerReward(f).slice(1);
  return { floor: f, reward: r[0] };
}

export interface TowerOutcome {
  won: boolean;
  floor: number;
  /** étage suivant (réussi) ou palier où l'on retombe */
  next: number;
  record: boolean;
  granted: Granted[];
}
export function recordTower(p: Profile, floor: number, won: boolean): TowerOutcome {
  const granted: Granted[] = [];
  const record = won && floor > p.tower.best;
  if (record) {
    p.tower.best = floor;
    grantAll(p, towerReward(floor), granted, `Tour · étage ${floor}`);
  }
  p.tower.floor = won ? floor + 1 : towerBase(floor);
  return { won, floor, next: p.tower.floor, record, granted };
}
