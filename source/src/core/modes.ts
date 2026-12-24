import type { Match } from "./match";
import type { BombRules } from "./bombs";
import { ChaosDirector } from "./chaos";
import { HillState } from "./hill";
import { GoldState } from "./gold";
import { PotatoState } from "./potato";
import { TrainingState } from "./training";
import type { SpecialSpawnConfig } from "./specials";

/**
 * Modes de jeu : des crochets appelés par la simulation.
 * Le mode Chaos branche son directeur d'événements (core/chaos.ts) ici,
 * sans modifier le cœur du jeu.
 */
export interface ModeDef {
  id: string;
  name: string;
  tagline: string;
  available: boolean;
  /** emoji affiché sur les boutons du mode */
  emoji?: string;
  /** mode interne (entraînement du tutoriel) : jamais proposé dans les menus ni en ligne */
  hidden?: boolean;
  /** 2 contre 2 : toujours 4 joueurs, victoire d'équipe */
  team?: boolean;
  /** pas de fin de partie (entraînement) */
  endless?: boolean;
  /** false : pas de mort subite (murs qui tombent) dans ce mode */
  suddenDeath?: boolean;
  /** règles de bombes propres au mode (sinon celles du jeu) */
  bombRules?: Partial<BombRules>;
  /** butin propre au mode : poids et quotas ajoutés à ceux du jeu (core/loot.ts) */
  loot?: { weights: Record<string, number>; maxPerMatch: Record<string, number> };
  /**
   * Capacités de bombes (bombe à lancer, grosse, électrique…) : réglages
   * d'apparition propres au mode, par-dessus SPECIAL_SPAWN (specials.ts).
   * null = aucune capacité dans ce mode.
   */
  specials?: Partial<SpecialSpawnConfig> | null;
  onStart?(m: Match): void;
  onTick?(m: Match, dt: number): void;
}

export const MODES: ModeDef[] = [
  {
    id: "classic",
    name: "Classique",
    emoji: "🎮",
    tagline: "Le dernier debout gagne.",
    available: true,
    // une capacité de temps en temps, une seule visible à la fois
    specials: { firstAt: 12, interval: [10, 15], chance: 0.6, maxOnBoard: 1 },
  },
  {
    id: "chaos",
    name: "Chaos",
    emoji: "💀",
    tagline: "Pluie de bombes, tempêtes, explosions géantes…",
    available: true,
    // le Chaos en donne un peu plus souvent
    specials: { firstAt: 8, interval: [10, 14], chance: 0.75, maxOnBoard: 2 },
    onStart(m) {
      m.chaos = new ChaosDirector(m);
    },
    onTick(m, dt) {
      m.chaos?.update(dt);
    },
  },
  {
    id: "koth",
    name: "Domination",
    tagline: "2 contre 2 : tenez la zone en équipe. Première équipe à 25 points !",
    available: true,
    emoji: "👑",
    team: true,
    suddenDeath: false,
    // 2 contre 2 : bombes plus lisibles (mèche 2,5 s, portée 2, explosion brève)
    bombRules: { fuse: 2.5, warn: 0.8, startRange: 2, startBombs: 1, fireDuration: 0.4, cooldown: 0.5 },
    // capacités dès les premières secondes (2 apparitions d'ouverture), puis toutes les 10-15 s
    specials: {
      firstAt: 3,
      opening: 2,
      openingEvery: 2,
      interval: [10, 15],
      chance: 0.8,
      maxOnBoard: 2,
      maxPerMatch: { throw: 5, big: 5, elec: 5, freeze: 5, toxic: 5, chain: 5, remote: 5 },
    },
    onStart(m) {
      // équipes rouges / bleues dès qu'il y a au moins 2 joueurs
      if (m.players.length >= 2) m.setTeams();
      m.hill = new HillState(m);
    },
    onTick(m) {
      m.hill?.update();
    },
  },
  {
    id: "gold",
    name: "Ruée vers l'or",
    emoji: "💰",
    tagline: "Ramasse le plus d'or ! Touché : tu en perds la moitié.",
    available: true,
    suddenDeath: false,
    // capacités de temps en temps (comme en Classique), deux au plus
    specials: { firstAt: 10, interval: [10, 15], chance: 0.6, maxOnBoard: 2 },
    onStart(m) {
      m.gold = new GoldState(m);
    },
    onTick(m) {
      m.gold?.update();
    },
  },
  {
    id: "team",
    name: "Équipes",
    emoji: "🤝",
    tagline: "2 contre 2 : la dernière équipe debout gagne.",
    available: true,
    team: true,
    specials: { firstAt: 10, interval: [10, 15], chance: 0.7, maxOnBoard: 2 },
    onStart(m) {
      if (m.players.length >= 2) m.setTeams();
    },
  },
  {
    id: "potato",
    name: "Patate chaude",
    emoji: "🥔",
    tagline: "Touche un autre joueur pour lui refiler la patate avant qu'elle explose !",
    available: true,
    suddenDeath: false,
    // ici les bombes étourdissent : pas de capacités
    specials: null,
    onStart(m) {
      m.potato = new PotatoState(m);
    },
    onTick(m) {
      m.potato?.update();
    },
  },
  {
    id: "training",
    name: "Entraînement",
    tagline: "Apprends à bouger, poser des bombes et ramasser des bonus, sans risque.",
    available: true,
    hidden: true,
    endless: true,
    emoji: "🎯",
    suddenDeath: false,
    // capacités : seulement celle cachée dans une caisse (leçon identique pour tous)
    specials: null,
    onStart(m) {
      m.training = new TrainingState(m);
    },
    onTick(m, dt) {
      m.training?.update(dt);
    },
  },
];

/** Mode en équipes (2 contre 2) ? */
export const isTeamModeId = (id: string | undefined): boolean => !!MODES.find((m) => m.id === id)?.team;

export function getMode(id: string): ModeDef {
  return MODES.find((m) => m.id === id) ?? MODES[0];
}
