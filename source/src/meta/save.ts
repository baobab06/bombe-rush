import { ADV_LEVELS, ADV_MILESTONES } from "./adventure";
import { cleanPets } from "./pets";
import { cleanTower } from "./tower";
import { cleanChallenge } from "./challenge";
import { CHARACTERS } from "../core/characters";
import { EMOTE_SLOTS, getBoom, getEmote, getTitle, getTrail } from "../core/cosmetics";
import { CHEST_ORDER, LEVEL_MAX, levelXp, MASTERY_MAX, masteryXp, RANK_RULES } from "./progress-config";
import { getItem } from "./catalog";
import { DEFAULT_CHARACTERS, defaultProfile, type Profile } from "./profile";

/**
 * Sauvegarde locale. Tout passe par cette interface : on pourra brancher
 * plus tard un stockage natif ou un compte en ligne.
 */
export interface SaveBackend {
  load(key: string): string | null;
  store(key: string, value: string): void;
  remove(key: string): void;
}

const memory = new Map<string, string>();

export const localBackend: SaveBackend = {
  load(key) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return memory.get(key) ?? null;
    }
  },
  store(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      memory.set(key, value);
    }
  },
  remove(key) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      memory.delete(key);
    }
  },
};

export const memoryBackend = (): SaveBackend => {
  const m = new Map<string, string>();
  return {
    load: (k) => m.get(k) ?? null,
    store: (k, v) => void m.set(k, v),
    remove: (k) => void m.delete(k),
  };
};

const KEY = "bomberush.profile";

/** Remet d'aplomb un profil (ancien format, champs manquants, objets disparus). */
export function migrate(data: Partial<Profile> & { ownedSkins?: string[]; version?: number }): Profile {
  const base = defaultProfile();
  const p: Profile = {
    ...base,
    ...data,
    version: 3,
    settings: { ...base.settings, ...(data.settings ?? {}), ctrlSize: (["s", "m", "l"] as const).includes(data.settings?.ctrlSize as "m") ? data.settings!.ctrlSize! : "m", leftHanded: data.settings?.leftHanded === true },
    lastSetup: { ...base.lastSetup, ...(data.lastSetup ?? {}) },
    equippedSkins: { ...(data.equippedSkins ?? {}) },
    equipped: { ...base.equipped, ...(data.equipped ?? {}) },
    daily: { ...base.daily, ...(data.daily ?? {}) },
    missions: data.missions && Array.isArray(data.missions.list) ? data.missions : base.missions,
    weekly: data.weekly && Array.isArray(data.weekly.list) ? data.weekly : base.weekly,
    mastery: { ...(data.mastery ?? {}) },
    achievements: { ...(data.achievements ?? {}) },
    chests: { ...base.chests, ...(data.chests ?? {}) },
    pass: { ...base.pass, ...(data.pass ?? {}) },
    adv: { ...base.adv, ...(data.adv ?? {}) },
    pets: cleanPets(data.pets),
    tower: cleanTower(data.tower),
    chal: cleanChallenge(data.chal),
    advent: { year: Number(data.advent?.year) || 0, days: Array.isArray(data.advent?.days) ? [...new Set(data.advent!.days.map(Number).filter((n) => n >= 1 && n <= 24))] : [] },
    rank: { ...base.rank, ...(data.rank ?? {}) },
    stats: { ...base.stats, ...(data.stats ?? {}) },
    clock: { ...base.clock, ...(data.clock ?? {}) },
    ads: { ...base.ads, ...(data.ads ?? {}) },
  };
  // tutoriel : valeur inconnue = jamais proposé (anciens profils compris : on le leur propose une fois)
  const ts = (data.tutorial as { state?: string } | undefined)?.state;
  p.notifyAsks = Math.max(0, Math.min(10, Number(data.notifyAsks) || 0));
  const w = (data.world ?? {}) as Partial<Profile["world"]>;
  const str = (v: unknown, re: RegExp) => (typeof v === "string" && re.test(v) ? v : "");
  p.world = {
    id: str(w.id, /^[A-Za-z0-9_-]{4,24}$/),
    secret: str(w.secret, /^[A-Za-z0-9_-]{16,64}$/),
    points: Math.max(0, Math.floor(Number(w.points) || 0)),
    pos: Math.max(0, Math.floor(Number(w.pos) || 0)),
    claimed: str(w.claimed, /^\d{4}-\d{2}-\d{2}$/),
  };
  if (!p.world.id || !p.world.secret) p.world.id = p.world.secret = "";
  p.tutorial = { state: ts === "offered" || ts === "skipped" || ts === "done" ? ts : "new", at: Math.max(0, Number(data.tutorial?.at) || 0) };
  // v1 : les skins achetés étaient dans ownedSkins
  const owned = new Set<string>([...(data.owned ?? []), ...(data.ownedSkins ?? [])]);
  p.owned = [...owned].filter((id) => !!getItem(id));
  delete (p as { ownedSkins?: unknown }).ownedSkins;
  const chars = new Set([...DEFAULT_CHARACTERS, ...(data.ownedCharacters ?? [])]);
  p.ownedCharacters = [...chars].filter((id) => CHARACTERS.some((c) => c.id === id));
  if (!p.ownedCharacters.includes(p.characterId)) p.characterId = base.characterId;
  // anciens profils : un pseudo déjà personnalisé compte comme choisi
  if (data.named === undefined) p.named = !!p.name && p.name !== "Joueur" && !/^Joueur \d+$/.test(p.name);
  // équipement : uniquement des objets possédés
  const has = (id: string) => {
    const it = getItem(id);
    return !!it && (it.free || p.owned.includes(id));
  };
  for (const [cid, sid] of Object.entries(p.equippedSkins)) if (!has(sid) || getItem(sid)?.characterId !== cid) delete p.equippedSkins[cid];
  if (p.equipped.accessory && !has(p.equipped.accessory)) p.equipped.accessory = null;
  if (!has(p.equipped.trail)) p.equipped.trail = getTrail(null).id;
  p.equipped.emotes = (p.equipped.emotes ?? []).filter((id) => getEmote(id) && has(id)).slice(0, EMOTE_SLOTS);
  if (!p.equipped.emotes.length) p.equipped.emotes = [...base.equipped.emotes];
  if (!getBoom(p.equipped.boom) || getBoom(p.equipped.boom).id !== p.equipped.boom || !has(p.equipped.boom)) p.equipped.boom = base.equipped.boom;
  if (p.equipped.pet && (!has(p.equipped.pet) || getItem(p.equipped.pet)?.kind !== "pet")) p.equipped.pet = base.equipped.pet;
  if (!getTitle(p.equipped.title) || !has(p.equipped.title)) p.equipped.title = base.equipped.title;
  // ---- progression (v3)
  p.level = Math.min(LEVEL_MAX, Math.max(1, Math.floor(p.level)));
  // ancien barème d'XP : on garde le niveau, l'XP restante ne dépasse pas le palier
  p.xp = Math.min(Math.floor(p.xp), levelXp(p.level) - 1);
  // pas de récompenses rétroactives pour les niveaux déjà atteints
  if (!Number.isFinite(data.levelRewardsUpTo)) p.levelRewardsUpTo = p.level;
  for (const [cid, m] of Object.entries(p.mastery)) {
    if (!CHARACTERS.some((c) => c.id === cid) || !m || typeof m !== "object") {
      delete p.mastery[cid];
      continue;
    }
    const lvl = Math.min(MASTERY_MAX, Math.max(1, Math.floor(m.level || 1)));
    p.mastery[cid] = { level: lvl, xp: Math.max(0, Math.min(Math.floor(m.xp || 0), masteryXp(lvl) - 1)), games: m.games | 0, kills: m.kills | 0, wins: m.wins | 0 };
  }
  for (const t of CHEST_ORDER) p.chests[t] = Math.max(0, Math.floor(Number(p.chests[t]) || 0));
  if (!Array.isArray(p.rank.history)) p.rank.history = [];
  if (!Array.isArray(p.rank.rewarded)) p.rank.rewarded = ["bronze"];
  p.rank.points = Math.max(0, Math.floor(Number(p.rank.points) || 0));
  // pass de saison : valeurs saines
  p.pass.stars = Math.max(0, Math.min(5000, Math.floor(Number(p.pass.stars) || 0)));
  p.pass.premium = p.pass.premium === true;
  p.pass.season = typeof p.pass.season === "string" ? p.pass.season.slice(0, 32) : "";
  const tiers = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((t) => Number.isInteger(t) && t >= 1 && t <= 100))] : []);
  p.pass.free = tiers(p.pass.free);
  // aventure : étoiles 0-3 par niveau connu, records positifs, paliers connus
  const advIds = new Set(ADV_LEVELS.map((l) => l.id));
  const st: Record<string, number> = {};
  const best: Record<string, number> = {};
  for (const [k, v] of Object.entries(p.adv.stars ?? {})) if (advIds.has(k)) st[k] = Math.max(0, Math.min(3, Math.floor(Number(v) || 0)));
  for (const [k, v] of Object.entries(p.adv.best ?? {})) if (advIds.has(k) && Number(v) > 0) best[k] = Math.min(999, Number(v));
  p.adv.stars = st;
  p.adv.best = best;
  p.adv.claimed = Array.isArray(p.adv.claimed) ? [...new Set(p.adv.claimed.filter((n) => ADV_MILESTONES.some((m) => m.stars === n)))] : [];
  p.pass.prem = tiers(p.pass.prem);
  // nouveau mode Compétition (trophées) : tout le monde repart de 0, une seule fois
  if (data.rank?.season !== RANK_RULES.season) {
    p.rank.season = RANK_RULES.season;
    p.rank.points = 0;
    p.rank.best = 0;
    p.rank.bestPoints = 0;
    p.rank.history = [];
    if (p.lastSetup) p.lastSetup.comp = true;
    if (p.world) p.world.points = p.world.pos = 0;
  }
  p.rank.bestPoints = Math.max(0, Math.floor(Number(p.rank.bestPoints) || 0), p.rank.points);
  for (const k of Object.keys(base.stats) as (keyof typeof base.stats)[]) p.stats[k] = Math.max(0, Math.floor(Number(p.stats[k]) || 0));
  p.stats.bestWinStreak = Math.max(p.stats.bestWinStreak, Math.floor(Number(data.winStreak) || 0));
  if (data.stats === undefined) p.stats.loginDays = Math.max(p.stats.loginDays, Math.floor(Number(p.daily.streak) || 0));
  if (!Number.isFinite(p.clock.max)) p.clock.max = 0;
  if (!Array.isArray(p.ads.doubled)) p.ads.doubled = [];
  for (const k of ["coins", "freeChest", "lastAdAt", "gamesSinceAd"] as const) if (!Number.isFinite(p.ads[k]) || p.ads[k] < 0) p.ads[k] = 0;
  if (p.ads.personalized !== true && p.ads.personalized !== false) p.ads.personalized = null;
  if (!Number.isFinite(p.clock.offset) || Math.abs(p.clock.offset) > 400 * 86400000) p.clock.offset = 0;
  for (const k of ["coins", "coinsEarned", "level", "xp"] as const) if (!Number.isFinite(p[k]) || p[k] < 0) p[k] = base[k];
  p.coins = Math.floor(p.coins);
  p.bombers = Number.isFinite(p.bombers) && p.bombers > 0 ? Math.floor(p.bombers) : 0;
  p.bomberGift = p.bomberGift === true;
  p.purchases = Array.isArray(p.purchases) ? p.purchases.filter((x) => x && typeof x.token === "string").slice(-200) : [];
  if (!Array.isArray(p.settled)) p.settled = [];
  if (!Array.isArray(p.ledger)) p.ledger = [];
  if (!p.pending || typeof p.pending.matchId !== "string") p.pending = null;
  if (!Number.isFinite(p.winStreak)) p.winStreak = 0;
  if (!["easy", "normal", "hard", "expert"].includes(p.lastSetup.difficulty)) p.lastSetup.difficulty = "normal";
  return p;
}

export class SaveSystem {
  constructor(private backend: SaveBackend = localBackend) {}

  load(): Profile {
    const raw = this.backend.load(KEY);
    if (!raw) return defaultProfile();
    try {
      return migrate(JSON.parse(raw));
    } catch {
      return defaultProfile();
    }
  }

  save(p: Profile) {
    this.backend.store(KEY, JSON.stringify(p));
  }

  reset(): Profile {
    this.backend.remove(KEY);
    return defaultProfile();
  }
}
