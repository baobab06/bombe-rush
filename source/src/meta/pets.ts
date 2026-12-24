/**
 * COMPAGNONS — niveaux et bonus. Le compagnon équipé gagne de l'expérience à
 * chaque partie ; plus il monte, plus son bonus de fin de partie est grand.
 */
import { PETS, getPet, type PetPerk } from "../core/pets";
import type { Profile } from "./profile";

export const PET_LEVEL_MAX = 10;
/** Expérience pour passer du niveau `l` au suivant. */
export const petXpNeed = (l: number) => 100 + 60 * (l - 1);
/** Expérience donnée par un étage de la Tour, un niveau d'Aventure ou un Défi réussi. */
export const PET_SOLO_XP = 25;

export interface PetState {
  level: number;
  xp: number;
}
export const petState = (p: Profile, id: string): PetState => p.pets[id] ?? { level: 1, xp: 0 };

/** Bonus d'un compagnon à un niveau donné. */
export function perkAt(id: string, perk: PetPerk, level: number): number {
  const d = getPet(id)?.perks[perk];
  return d ? d[0] + d[1] * (Math.min(PET_LEVEL_MAX, Math.max(1, level)) - 1) : 0;
}
/** Bonus du compagnon équipé (0 = aucun). */
export function petPerk(p: Profile, perk: PetPerk): number {
  const id = p.equipped.pet;
  return id ? perkAt(id, perk, petState(p, id).level) : 0;
}
/** Pourcentage de `base` donné par le compagnon équipé. */
export const petBonus = (p: Profile, perk: "coins" | "xp" | "mastery", base: number) => (base > 0 ? Math.round((base * petPerk(p, perk)) / 100) : 0);

export interface PetGain {
  id: string;
  xp: number;
  before: number;
  after: number;
}
/** Le compagnon équipé gagne de l'expérience. */
export function addPetXp(p: Profile, xp: number): PetGain | null {
  const id = p.equipped.pet;
  if (!id || !getPet(id) || xp <= 0) return null;
  const s = { ...petState(p, id) };
  const before = s.level;
  s.xp += Math.floor(xp);
  while (s.level < PET_LEVEL_MAX && s.xp >= petXpNeed(s.level)) {
    s.xp -= petXpNeed(s.level);
    s.level++;
  }
  if (s.level >= PET_LEVEL_MAX) s.xp = 0;
  p.pets[id] = s;
  return { id, xp: Math.floor(xp), before, after: s.level };
}

const PERK_TEXT: Record<PetPerk, (n: string) => string> = {
  coins: (n) => `🪙 +${n} % de pièces`,
  xp: (n) => `✨ +${n} % d'XP`,
  mastery: (n) => `🎯 +${n} % de maîtrise`,
  stars: (n) => `⭐ +${n} étoiles du Pass par partie`,
};
/** Textes des bonus à un niveau donné. */
export function perkTexts(id: string, level: number): string[] {
  const d = getPet(id);
  if (!d) return [];
  return (Object.keys(d.perks) as PetPerk[]).map((k) => {
    const v = perkAt(id, k, level);
    return PERK_TEXT[k](k === "stars" ? String(Math.floor(v)) : String(v).replace(".", ","));
  });
}

/** Sauvegarde relue : niveaux et expérience valides, compagnons connus. */
export function cleanPets(raw: unknown): Record<string, PetState> {
  const out: Record<string, PetState> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const d of PETS) {
    const s = (raw as Record<string, Partial<PetState>>)[d.id];
    if (!s || typeof s !== "object") continue;
    const level = Math.min(PET_LEVEL_MAX, Math.max(1, Math.floor(Number(s.level) || 1)));
    out[d.id] = { level, xp: level >= PET_LEVEL_MAX ? 0 : Math.max(0, Math.min(petXpNeed(level) - 1, Math.floor(Number(s.xp) || 0))) };
  }
  return out;
}
