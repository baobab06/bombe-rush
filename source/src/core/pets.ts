/**
 * COMPAGNONS — petits animaux qui suivent le joueur.
 * Aucun effet pendant la partie (équitable pour tous, en ligne comme en
 * Compétition) : leur bonus s'ajoute aux récompenses de fin de partie.
 * Règles de progression : meta/pets.ts ; dessin : render/pets.ts.
 */
import type { Rarity } from "./characters";

/** Ce que le compagnon améliore en fin de partie. */
export type PetPerk = "coins" | "xp" | "mastery" | "stars";

export interface PetDef {
  id: string; // préfixe pet-
  name: string;
  rarity: Rarity;
  desc: string;
  /** bonus : [au niveau 1, en plus par niveau] ; en %, sauf « stars » (étoiles du Pass) */
  perks: Partial<Record<PetPerk, [number, number]>>;
  free?: boolean;
  /** se gagne dans la Tour (étage à atteindre) */
  exclusive?: "tower";
  floor?: number;
}

export const PETS: PetDef[] = [
  { id: "pet-mochi", name: "Mochi", rarity: "common", desc: "Une petite boule de gelée toute douce. Ton premier compagnon !", perks: { coins: [3, 1] }, free: true },
  { id: "pet-noisette", name: "Noisette", rarity: "common", desc: "Un hamster qui stocke tout dans ses joues.", perks: { xp: [5, 1] } },
  { id: "pet-rosie", name: "Rosie", rarity: "rare", desc: "Une tirelire sur pattes : elle adore les pièces.", perks: { coins: [6, 1.5] } },
  { id: "pet-plumeau", name: "Plumeau", rarity: "rare", desc: "Un hibou savant qui te fait progresser plus vite.", perks: { xp: [8, 2] } },
  { id: "pet-braisy", name: "Braisy", rarity: "epic", desc: "Une flammèche joueuse qui collectionne les étoiles du Pass.", perks: { stars: [2, 0.5] } },
  { id: "pet-grisou", name: "Grisou", rarity: "epic", desc: "Une chauve-souris acrobate, championne de la maîtrise.", perks: { mastery: [12, 3] } },
  { id: "pet-cosmo", name: "Cosmo", rarity: "legend", desc: "Un mini robot venu des étoiles, bon en tout.", perks: { coins: [8, 1.5], xp: [8, 1.5] } },
  { id: "pet-glagla", name: "Glagla", rarity: "epic", desc: "Un petit esprit des neiges qui vit au 20e étage de la Tour.", perks: { coins: [8, 2] }, exclusive: "tower", floor: 20 },
  { id: "pet-fumi", name: "Fumi", rarity: "legend", desc: "Un bébé dragon qui garde le 50e étage de la Tour.", perks: { coins: [10, 1.5], xp: [10, 1.5], stars: [2, 0.5] }, exclusive: "tower", floor: 50 },
];
export const DEFAULT_PET = "pet-mochi";
export const getPet = (id: string | null | undefined): PetDef | undefined => PETS.find((p) => p.id === id);
