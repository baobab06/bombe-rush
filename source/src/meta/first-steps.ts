/**
 * PREMIERS PAS — un nouveau joueur commence tout de suite par une partie
 * (Patate chaude, très facile), puis l'accueil s'ouvre petit à petit.
 * Les joueurs déjà là (`first` = 0) ne voient aucune différence.
 */
import type { AdvLevel } from "./adventure";
import type { Profile } from "./profile";

/** La toute première partie : deux adversaires faciles, deux patates rapides. */
export const FIRST_LEVEL: AdvLevel = {
  id: "F-1",
  world: 0,
  n: 1,
  goal: "win",
  mapId: "beach",
  modeId: "potato",
  bots: ["easy", "easy"],
  rules: { goal: "win", duration: 90, stars: [999, 0], intro: true },
};
export const isFirstLevel = (l: AdvLevel) => l.id === FIRST_LEVEL.id;
/** Cadeau de la première partie. */
export const FIRST_COINS = 100;

/** Parties jouées pour ouvrir chaque morceau de l'accueil. */
export const UNLOCKS = [
  { id: "adventure", at: 1, text: "🗺️ Aventure débloquée !" },
  { id: "modes", at: 2, text: "🎮 Nouveaux modes débloqués !" },
  { id: "shop", at: 2, text: "🛍️ Boutique débloquée !" },
  { id: "pass", at: 3, text: "⭐ Pass débloqué !" },
  { id: "rank", at: 4, text: "🏆 Classement débloqué !" },
] as const;
export type UnlockId = (typeof UNLOCKS)[number]["id"];
const LAST = Math.max(...UNLOCKS.map((u) => u.at));

export const isNewcomer = (p: Profile) => p.first > 0 && p.played < LAST;
export const isLocked = (p: Profile, id: UnlockId) => p.first > 0 && p.played < UNLOCKS.find((u) => u.id === id)!.at;

/** Ouvertures pas encore annoncées (`first` retient jusqu'où : 1 + parties déjà annoncées). */
export function freshUnlocks(p: Profile): string[] {
  if (p.first <= 0) return [];
  const out = UNLOCKS.filter((u) => u.at >= p.first && u.at <= p.played).map((u) => u.text);
  p.first = Math.max(p.first, p.played + 1);
  return out;
}
