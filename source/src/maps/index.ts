import { BEACH } from "./beach";
import { CASTLE } from "./castle";
import { FACTORY } from "./factory";
import { FOREST } from "./forest";
import { ICE } from "./ice";
import { LABYRINTH } from "./labyrinth";
import { MINE } from "./mine";
import { WESTERN } from "./western";
import { PYRAMID } from "./pyramid";
import { ISLAND } from "./island";
import { VAULT } from "./vault";
import { XMAS } from "./xmas";
import { TEMPLE } from "./temple";
import { VOLCANO } from "./volcano";
import type { MapDef } from "./types";

/** Maps jouables. Ajouter une map = un fichier ici + un thème dans render/art.ts. */
export const MAPS: MapDef[] = [FOREST, VOLCANO, ICE, BEACH, LABYRINTH, TEMPLE, CASTLE, FACTORY, MINE, WESTERN, PYRAMID, ISLAND, VAULT, XMAS];

/** Modes d'une carte (par défaut : Classique, Chaos, Équipes et Patate chaude). */
const DEFAULT_MODES = ["classic", "chaos", "team", "potato"];
export function mapAllows(map: MapDef, modeId: string): boolean {
  return (map.modes ?? DEFAULT_MODES).includes(modeId);
}
/** Cartes jouables dans un mode (Domination, Ruée vers l'or : seulement leurs cartes à elles). */
export function mapsFor(modeId: string): MapDef[] {
  const list = MAPS.filter((m) => mapAllows(m, modeId));
  return list.length ? list : MAPS.filter((m) => !m.modes);
}

export const RANDOM_MAP = "random";

export function getMap(id: string): MapDef {
  return MAPS.find((m) => m.id === id) ?? MAPS[0];
}

export function pickMap(id: string, rand: () => number = Math.random, modeId?: string): MapDef {
  const pool = modeId ? mapsFor(modeId) : MAPS.filter((m) => !m.modes);
  // carte inconnue, retirée, ou pas faite pour ce mode : au hasard parmi celles du mode
  if (id === RANDOM_MAP || !pool.some((m) => m.id === id)) return pool[Math.floor(rand() * pool.length)];
  return getMap(id);
}
