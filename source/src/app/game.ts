import { audio } from "../audio/audio";
import { CHARACTERS, getCharacter, skinsOf } from "../core/characters";
import { CHAOS_EVENTS } from "../core/chaos";
import { ACCESSORIES, EMOTES, BOOMS, TRAILS } from "../core/cosmetics";
import { PETS } from "../core/pets";
import { lookOf } from "../render/bodies";
import { HILL_RULES } from "../core/hill";
import { isTeamModeId } from "../core/modes";
import { TEAM_COLORS } from "../core/rules";
import { computeDanger } from "../ai/danger";
import { DT, RULES } from "../core/rules";
import { NO_INPUT, type Difficulty, type PlayerSlot, type SimEvent } from "../core/types";
import { Controls } from "../input/controls";
import { getMap, pickMap, RANDOM_MAP } from "../maps";
import { TRAINING } from "../maps/training";
import type { Match, MatchConfig } from "../core/match";
import { LocalSession, type GameSession } from "../net/session";
import { InputRecorder, type RankedSpec } from "../net/replay";
import { haptics } from "../platform/haptics";
import { Renderer, type Rect } from "../render/renderer";
import { BONUS_COLORS, LIFT } from "../render/sprites";
import { SPECIALS, SPECIAL_RULES } from "../core/specials";

/** Nom court des capacités dans le panneau de gauche. */
const SHORT_LABEL: Record<string, string> = { throw: "lancer", big: "grosse", elec: "électrique", freeze: "gel", toxic: "toxique", chain: "chaîne", remote: "télécom." };
import { viewport } from "../platform/viewport";

export interface GameSetup {
  mapId: string;
  modeId: string;
  botCount: number;
  difficulty: Difficulty;
  characterId: string;
  skinId?: string;
  accessoryId?: string;
  trailId?: string;
  boomId?: string;
  petId?: string;
  /** garder la carte demandée, même en Classique */
  fixedMap?: boolean;
  playerName: string;
  /** mode Compétition : trophées en jeu, niveau de chaque adversaire imposé */
  comp?: boolean;
  botDifficulties?: Difficulty[];
  /** graine imposée (partie classée mondiale : choisie par le serveur) */
  seed?: number;
}

const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
/** Tenue aléatoire pour les bots et la démo : montre la variété des cosmétiques. */
function randomLook(characterId: string, flashy: boolean) {
  const sk = skinsOf(characterId);
  return {
    skinId: flashy || Math.random() < 0.6 ? pick(sk).id : sk[0].id,
    trailId: flashy || Math.random() < 0.5 ? pick(TRAILS).id : undefined,
    accessoryId: Math.random() < (flashy ? 0.4 : 0.2) ? pick(ACCESSORIES).id : undefined,
    petId: Math.random() < (flashy ? 0.8 : 0.5) ? pick(PETS.filter((b) => !b.exclusive)).id : undefined,
    boomId: flashy || Math.random() < 0.35 ? pick(BOOMS.filter((b) => !b.exclusive)).id : undefined,
  };
}

/** Une ligne du classement final (calculé par la simulation, pas l'affichage). */
export interface StandingRow {
  id: number;
  name: string;
  characterId: string;
  skinId?: string;
  accessoryId?: string;
  place: number;
  /** place définitive (un joueur encore en vie attend la fin de la partie) */
  decided: boolean;
  alive: boolean;
  kills: number;
  /** Roi de la colline : points marqués */
  points?: number;
  me: boolean;
}

export interface GameResult {
  won: boolean;
  draw: boolean;
  place: number;
  players: number;
  kills: number;
  bombsPlaced: number;
  blocksDestroyed: number;
  bonusesPicked: number;
  survivalTime: number;
  characterId: string;
  skinId?: string;
  modeId: string;
  /** classement de tous les joueurs au moment du résultat */
  standings: StandingRow[];
}


/**
 * Écran de jeu : boucle à pas fixe (60 Hz) + rendu interpolé.
 * Sert aussi de « démo » animée derrière les menus (bots seuls).
 */
export class GameScreen {
  readonly renderer: Renderer;
  readonly controls: Controls;
  session: GameSession | null = null;
  setup: GameSetup | null = null;
  demo = false;
  /** entraînement du tutoriel : pas de fin, pas de résultat, pas de mise */
  training = false;
  /** appelé après chaque mise à jour pendant l'entraînement (objectifs du tutoriel) */
  onTraining: ((m: Match) => void) | null = null;
  paused = false;

  onFinished: ((r: GameResult) => void) | null = null;
  onHud: (() => void) | null = null;
  onBanner: ((kicker: string, text: string, hint?: string) => void) | null = null;
  /** grosse annonce au centre (DOUBLE K.O., DERNIER SURVIVANT…) */
  onAnnounce: ((text: string, sub?: string, tone?: "gold" | "red" | "blue") => void) | null = null;
  /** le joueur est dans une zone qui va exploser (0 = rien, sinon secondes avant le boum) */
  dangerIn = 0;
  /** ralenti du dernier coup (horloge de l'écran, ms) */
  private slowUntil = 0;
  /** éliminations du joueur (temps de jeu) pour les séries */
  private myKills: number[] = [];
  private anyKill = false;
  /** malus Chaos : petit bandeau en haut (annonce puis activation) */
  onMalus: ((phase: "warn" | "start", emoji: string, label: string, hint?: string) => void) | null = null;

  private acc = 0;
  private last = 0;
  private prev: Float32Array | null = null;
  private raf = 0;
  private finishTimer = -1;
  private tickTimer = 0;
  private countdownShown = -1;
  private viewW = 0;
  private viewH = 0;
  private finished = false;

  // ------------------------------------------------- mode spectateur (Chaos, salle privée)
  /** le joueur local, éliminé, regarde la fin de la manche */
  spectating = false;
  /** joueur regardé (-1 = aucun) */
  watchId = -1;
  private spectateDelay = 0;
  /** le mode spectateur vient de commencer / changer (main.ts met l'interface à jour) */
  onSpectate: (() => void) | null = null;

  /** Spectateur possible : coéquipier encore en jeu (Équipes), ou salle privée en mode Chaos. */
  get canSpectate(): boolean {
    const s = this.session as (GameSession & { spectate?: boolean }) | null;
    if (s && !this.demo && s.match.teams && !s.match.respawns) return true;
    return !!s && this.online && !!s.spectate && s.match.config.modeId === "chaos";
  }

  /** Joueurs encore en vie que l'on peut regarder (dans l'ordre des places). */
  private watchable(): number[] {
    const s = this.session;
    if (!s) return [];
    return s.match.players.filter((p) => p.alive && p.id !== s.localPlayer).map((p) => p.id);
  }

  /** Change de joueur regardé : +1 suivant, -1 précédent. */
  watchStep(dir: 1 | -1) {
    if (!this.spectating) return;
    const list = this.watchable();
    if (!list.length) return;
    const k = list.indexOf(this.watchId);
    this.watchId = list[(k < 0 ? 0 : k + dir + list.length) % list.length];
    this.renderer.watchId = this.watchId;
    audio.play("click", 0.5);
    this.onSpectate?.();
  }

  private enterSpectate() {
    this.spectating = true;
    this.controls.releaseAll();
    this.controls.enabled = false;
    // on suit en priorité celui qui nous a éliminé, sinon le premier encore en vie
    const list = this.watchable();
    // Équipes : d'abord son coéquipier
    const mt = this.session?.match;
    const mate = list.find((id) => mt?.sameTeam(id, this.session!.localPlayer));
    this.watchId = mate !== undefined ? mate : list.includes(this.killedBy) ? this.killedBy : (list[0] ?? -1);
    this.renderer.watchId = this.watchId;
    this.onSpectate?.();
  }

  private leaveSpectate() {
    if (!this.spectating && this.watchId < 0) return;
    this.spectating = false;
    this.watchId = -1;
    this.renderer.watchId = -1;
    this.onSpectate?.();
  }
  private killedBy = -1;

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new Renderer(canvas);
    this.controls = new Controls(canvas);
    this.renderer.reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    viewport.onChange(() => this.resize());
    this.resize();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  // ------------------------------------------------------------- parties
  /** niveau d'Aventure en cours (pas de mise, pas de classement) */
  adventure: MatchConfig | null = null;

  /** Niveau du mode Aventure : le joueur est toujours le joueur 0. */
  startAdventure(cfg: MatchConfig, record = false) {
    this.demo = false;
    this.training = false;
    this.setup = null;
    this.adventure = cfg;
    const s = new LocalSession(cfg, 0);
    // Défi de la semaine : commandes enregistrées, le serveur rejoue la partie
    if (record) s.recorder = new InputRecorder();
    this.attach(s, 0);
  }

  /** Commandes enregistrées de la partie en cours (Défi de la semaine). */
  recordedLog(): number[] | null {
    return this.session instanceof LocalSession ? this.session.recorder?.log ?? null : null;
  }

  startDemo() {
    this.adventure = null;
    this.demo = true;
    this.training = false;
    const ids = [...CHARACTERS].sort(() => Math.random() - 0.5).slice(0, 4).map((c) => c.id);
    // démo : skins tirés au hasard, pour montrer la variété
    const players: PlayerSlot[] = ids.map((id) => ({ name: getCharacter(id).name, characterId: id, ...randomLook(id, true), isBot: true, difficulty: "normal" }));
    // la démo derrière les menus passe d'une map à l'autre
    this.begin(players, pickMap("random").id, "classic", -1, (Math.random() * 1e9) | 0);
  }

  start(setup: GameSetup) {
    this.adventure = null;
    this.demo = false;
    this.training = false;
    this.setup = setup;
    const others = CHARACTERS.filter((c) => c.id !== setup.characterId)
      .map((c) => c.id)
      .sort(() => Math.random() - 0.5);
    const players: PlayerSlot[] = [
      { name: setup.playerName, characterId: setup.characterId, skinId: setup.skinId, accessoryId: setup.accessoryId, trailId: setup.trailId, boomId: setup.boomId, petId: setup.petId, isBot: false },
      // Domination = 2 contre 2 : toujours 3 bots (un coéquipier, deux adversaires)
      ...others.slice(0, isTeamModeId(setup.modeId) ? 3 : setup.botCount).map((id, i) => ({
        name: getCharacter(id).name, characterId: id, ...randomLook(id, false), isBot: true, difficulty: setup.botDifficulties?.[i] ?? setup.difficulty,
      })),
    ];
    // Classique : la carte est toujours tirée au hasard (surprise)
    this.begin(players, pickMap(setup.modeId === "classic" && !setup.fixedMap ? RANDOM_MAP : setup.mapId, Math.random, setup.modeId).id, setup.modeId, 0, setup.seed ?? (Math.random() * 1e9) | 0);
    this.setup = { ...setup, seed: undefined };
    if (setup.seed !== undefined && this.session instanceof LocalSession) this.session.recorder = new InputRecorder();
  }

  /** Partie classée mondiale en cours : de quoi la faire vérifier par le serveur. */
  rankedReplay(): { spec: RankedSpec; log: number[] } | null {
    const s = this.session;
    if (!(s instanceof LocalSession) || !s.recorder || this.demo || this.training) return null;
    const c = s.match.config;
    return {
      spec: { seed: c.seed, mapId: c.map.id, modeId: c.modeId, players: c.players.map((p) => ({ characterId: p.characterId, isBot: p.isBot, ...(p.isBot ? { difficulty: p.difficulty } : {}) })) },
      log: s.recorder.log,
    };
  }

  restart() {
    if (this.adventure) this.startAdventure({ ...this.adventure, seed: (Math.random() * 1e9) | 0 });
    else if (this.training && this.trainingSlot) this.startTraining(this.trainingSlot);
    else if (this.setup) this.start(this.setup);
  }

  private trainingSlot: PlayerSlot | null = null;
  /**
   * Terrain d'entraînement (tutoriel) : le joueur et un mannequin immobile,
   * les vraies règles du jeu (mode « training », core/training.ts).
   */
  startTraining(me: PlayerSlot) {
    this.adventure = null;
    this.demo = false;
    this.training = true;
    this.setup = null;
    this.trainingSlot = me;
    const dummy = CHARACTERS.find((c) => c.id !== me.characterId) ?? CHARACTERS[0];
    const players: PlayerSlot[] = [
      { ...me, isBot: false },
      { name: "Mannequin", characterId: dummy.id, isBot: false },
    ];
    this.attach(new LocalSession({ seed: (Math.random() * 1e9) | 0, map: TRAINING, modeId: "training", players }, 0), 0);
    this.session!.match.countdown = 0.6;
  }

  private begin(players: PlayerSlot[], mapId: string, modeId: string, local: number, seed: number) {
    this.attach(new LocalSession({ seed, map: getMap(mapId), modeId, players }, Math.max(0, local)), local);
  }

  /** Partie en ligne : la simulation fait autorité sur le serveur. */
  startOnline(session: GameSession) {
    this.adventure = null;
    this.demo = false;
    this.training = false;
    this.setup = null;
    this.attach(session, session.localPlayer);
  }

  get online(): boolean {
    return !!(this.session as { online?: boolean } | null)?.online;
  }

  private attach(session: GameSession, local: number) {
    this.session?.dispose();
    this.session = session;
    this.renderer.localPlayer = local;
    this.renderer.reset(this.session.match);
    this.controls.releaseAll();
    this.controls.enabled = !this.demo;
    this.acc = 0;
    this.prev = null;
    this.myKills = [];
    this.anyKill = false;
    this.slowUntil = 0;
    this.dangerIn = 0;
    this.finishTimer = -1;
    this.finished = false;
    this.result = null;
    this.endingSignaled = false;
    this.spectating = false;
    this.watchId = -1;
    this.renderer.watchId = -1;
    this.spectateDelay = 1.6;
    this.killedBy = -1;
    this.onSpectate?.();
    this.matchKey = this.demo || this.training ? "" : session instanceof LocalSession ? `L-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}` : `O-${session.match.config.seed}-${(session as { matchId?: number }).matchId ?? 0}`;
    this.countdownShown = -1;
    this.paused = false;
    if (this.demo) this.session.match.countdown = 0;
    // la démo derrière les menus est voilée : basse résolution, bien plus léger
    this.renderer.lowRes = this.demo;
    this.resize();
    audio.setIntensity(0);
    this.onHud?.();
  }

  stop() {
    this.session?.dispose();
    this.session = null;
  }

  setPaused(p: boolean) {
    this.paused = p;
    this.controls.releaseAll();
    this.controls.enabled = !p && !this.demo;
    this.last = performance.now();
  }

  // ---------------------------------------------------------------- mise en page
  /** Rectangle visible de l'arène (en px logiques), pour le HUD. */
  arenaRect: Rect = { x: 0, y: 0, w: 0, h: 0 };
  onLayout: ((arena: Rect) => void) | null = null;

  /** Recalcule la disposition (réglages des commandes changés). */
  relayout() {
    if (this.session) this.resize();
  }

  resize() {
    const w = viewport.w;
    const h = viewport.h;
    const safe = viewport.safe;
    this.viewW = w;
    this.viewH = h;
    this.renderer.resize(w, h);
    const m = this.session?.match;
    if (!m) return;
    const crop = 0.4;
    if (this.demo) {
      // démo derrière les menus : arène pleine hauteur, forêt tout autour
      this.renderer.fit(m, { x: 0, y: 0, w, h }, crop);
      return;
    }
    // Paysage : l'arène prend toute la hauteur ; deux colonnes latérales
    // (largeur mini garantie) accueillent HUD et commandes sous les pouces.
    // zoom : la haie de bordure sort presque entièrement de l'écran, l'aire de
    // jeu gagne ~10 %; les colonnes latérales n'accueillent plus que chrono,
    // pouvoirs et commandes
    const zoomCrop = 0.85;
    const minSide = Math.min(Math.max(w * 0.135, 104), 260);
    const area: Rect = {
      x: safe.l + minSide,
      y: safe.t + 2,
      w: Math.max(100, w - safe.l - safe.r - minSide * 2),
      h: h - safe.t - safe.b - 4,
    };
    this.renderer.fit(m, area, zoomCrop);
    const s = this.renderer.s;
    this.arenaRect = {
      x: this.renderer.ox + zoomCrop * s,
      y: this.renderer.oy - LIFT * s + zoomCrop * s,
      w: (m.grid.w - zoomCrop * 2) * s,
      h: (m.grid.h - zoomCrop * 2 + LIFT) * s,
    };
    this.controls.setLayout(w, h, safe, this.arenaRect);
    this.onLayout?.(this.arenaRect);
  }

  /** Séries d'éliminations, dernier survivant, ralenti du coup final. */
  private announceKill(m: Match, victim: number, killer: number, meId: number) {
    const first = !this.anyKill;
    this.anyKill = true;
    // fin de partie à élimination : il ne reste qu'un joueur → ralenti
    const left = m.players.filter((p) => p.alive);
    const lastKill = !m.respawns && !m.hill && m.sidesLeft <= 1;
    if (lastKill) this.slowUntil = performance.now() + 1100;
    if (lastKill && m.teams) {
      if (left.some((p) => m.teamOf(p.id) === m.teamOf(meId))) this.onAnnounce?.("VICTOIRE D'ÉQUIPE !", "🤝 Bien joué", "gold");
      return;
    }
    if (killer !== meId || victim === meId) {
      if (lastKill && left[0]?.id === meId) this.onAnnounce?.("DERNIER SURVIVANT !", "👑 Bien joué", "gold");
      return;
    }
    const t = m.time;
    this.myKills = this.myKills.filter((x) => t - x < 2.5);
    this.myKills.push(t);
    const n = this.myKills.length;
    haptics.pulse(n >= 2 ? 70 : 35);
    if (lastKill) this.onAnnounce?.("DERNIER SURVIVANT !", n >= 2 ? `${n >= 3 ? "TRIPLE" : "DOUBLE"} K.O. 👑` : "👑 Bien joué", "gold");
    else if (n >= 3) this.onAnnounce?.("TRIPLE K.O. !!!", "💥💥💥", "red");
    else if (n === 2) this.onAnnounce?.("DOUBLE K.O. !", "💥💥", "red");
    else if (first) this.onAnnounce?.("PREMIÈRE ÉLIMINATION !", "💥 À toi la main", "blue");
    else this.onAnnounce?.("K.O. !", `💥 ${m.players[victim].name}`, "blue");
  }

  /** Danger du joueur local : une explosion va le toucher bientôt ? */
  private dangerT = 0;
  private checkDanger(m: Match, meId: number) {
    this.dangerT = (this.dangerT + 1) % 3;
    if (this.dangerT) return;
    const me = m.players[meId];
    if (!me?.alive || m.phase !== "playing" || me.shieldTime > 0) {
      this.dangerIn = 0;
      return;
    }
    // Patate chaude : le danger, c'est la patate dans les mains
    if (m.potato) {
      this.dangerIn = m.potato.holder === meId && m.potato.fuse < 5 ? Math.max(0.05, m.potato.fuse / 2) : 0;
      return;
    }
    const d = computeDanger(m, undefined, meId);
    const t = d.start[m.grid.idx(Math.floor(me.x), Math.floor(me.y))];
    this.dangerIn = t !== Infinity && t < 2.2 ? Math.max(0.05, t) : 0;
  }

  // ---------------------------------------------------------------- boucle
  // ---- fluidité : si le téléphone n'arrive pas à suivre, on baisse un peu la résolution
  private perfT = 0;
  private perfN = 0;
  private watchPerf(dt: number) {
    if (dt <= 0 || document.hidden) return;
    this.perfT += dt;
    this.perfN++;
    if (this.perfT < 2) return;
    const fps = this.perfN / this.perfT;
    this.perfT = 0;
    this.perfN = 0;
    const R = this.renderer;
    if (R.lowRes) return;
    const real = Math.min(window.devicePixelRatio || 1, R.maxDpr);
    if (fps < 45 && real > 1.25) {
      R.maxDpr = Math.max(1.25, real - 0.25);
      this.resize();
    }
  }

  private loop(now: number) {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.1, (now - (this.last || now)) / 1000);
    this.last = now;
    const s = this.session;
    if (!s) return;
    this.watchPerf(dt);
    const m = s.match;
    // en ligne, le menu pause n'arrête pas la partie (les autres jouent)
    if (!this.paused || this.online) {
      // ralenti sur le coup final (jamais en ligne : les autres jouent en temps réel)
      this.acc += now < this.slowUntil && !this.online ? dt * 0.3 : dt;
      let steps = 0;
      while (this.acc >= DT && steps < 6) {
        if (!this.prev || this.prev.length !== m.players.length * 2) this.prev = new Float32Array(m.players.length * 2);
        for (const p of m.players) {
          this.prev[p.id * 2] = p.x;
          this.prev[p.id * 2 + 1] = p.y;
        }
        // spectateur : aucune commande n'est envoyée (aucune influence sur la partie)
        const input = this.demo || this.paused || this.spectating ? NO_INPUT : this.controls.read();
        s.step(input);
        this.handleEvents(m.events);
        this.acc -= DT;
        steps++;
      }
      if (steps === 6) this.acc = 0;
      // joueur éliminé, écran de résultats affiché : en solo, la fin de la
      // partie entre bots est jouée en accéléré (sans son) pour établir le
      // vrai classement final en une ou deux secondes
      if (this.finished && !this.online && m.phase !== "over") for (let k = 0; k < 90 && !m.isOver; k++) s.step(NO_INPUT);
      this.afterSteps(dt);
    }
    const frozen = this.paused && !this.online;
    // démo derrière les menus (voilée) : 30 images/s suffisent, on économise la batterie
    if (this.demo && this.background) {
      this.skipDt += dt;
      if ((this.frameNo = (this.frameNo + 1) % 2) === 1) return;
      this.renderer.draw(m, this.skipDt, this.prev, Math.min(1, this.acc / DT));
      this.skipDt = 0;
      return;
    }
    this.renderer.draw(m, frozen ? 0 : dt, this.prev, frozen ? 1 : Math.min(1, this.acc / DT));
    if (this.finished || this.spectating) this.dangerIn = 0;
    if (!this.demo && !this.finished && !this.spectating) {
      const me = m.players[s.localPlayer];
      this.checkDanger(m, s.localPlayer);
      this.controls.draw(this.renderer.ctx, me.shieldCharges, me.shieldTime, Math.max(0, me.maxBombs - me.activeBombs), me.maxBombs, me.alive ? me.throwCharges : 0, me.alive ? me.bigCharges : 0, me.alive ? me.elecCharges : 0, me.alive ? me.stunTime : 0, me.alive ? me.freezeCharges : 0, me.alive ? me.toxicCharges : 0, me.alive ? me.chainCharges : 0, me.alive ? me.remoteCharges : 0, me.alive && m.remoteBombsOf(me).length > 0);
    }
  }

  private afterSteps(dt: number) {
    const s = this.session!;
    const m = s.match;
    if (this.demo) {
      if (m.phase === "over") this.startDemo();
      return;
    }
    // compte à rebours sonore
    if (m.phase === "countdown") {
      const n = Math.ceil(m.countdown);
      if (n !== this.countdownShown) {
        this.countdownShown = n;
        audio.play("count");
      }
    } else if (this.countdownShown !== 0) {
      this.countdownShown = 0;
      audio.play("go");
    }
    // mode Chaos : bip à chaque seconde du compte à rebours
    const ch = m.chaos;
    const cd = ch?.pending && ch.pending.def.countdown > 0 ? Math.ceil(ch.pendingLeft) : 0;
    if (cd !== this.chaosCount) {
      if (cd > 0) audio.play("count");
      this.chaosCount = cd;
    }
    // tic-tac quand une bombe va exploser : de plus en plus rapide
    this.tickTimer -= dt;
    let soonest = Infinity;
    for (const b of m.bombs.values()) soonest = Math.min(soonest, b.fuse);
    if (!this.finished && soonest < m.bombRules.warn + 0.35 && this.tickTimer <= 0) {
      const k = Math.max(0, Math.min(1, soonest / (m.bombRules.warn + 0.35)));
      audio.play("tick", 0.95 - k * 0.4);
      this.tickTimer = 0.055 + k * 0.15;
    }
    // Patate chaude : tic-tac de la mèche, plus fort quand c'est moi qui l'ai
    const pt = m.potato;
    if (!this.finished && pt && pt.holder >= 0 && pt.fuse < 6 && this.tickTimer <= 0) {
      audio.play("tick", pt.holder === s.localPlayer ? 1 : 0.35);
      this.tickTimer = 0.09 + (pt.fuse / 6) * 0.35;
    }
    audio.setIntensity(pt ? (pt.holder >= 0 && pt.fuse < 6 ? 1 : 0.5) : m.suddenDeath ? 1 : m.aliveCount <= 2 ? 0.5 : 0);

    // entraînement : pas de fin de partie, seulement les objectifs du tutoriel
    if (this.training) {
      this.onTraining?.(m);
      this.hudTimer -= dt;
      if (this.hudTimer <= 0) {
        this.hudTimer = 0.25;
        this.onHud?.();
      }
      return;
    }
    // fin de partie pour le joueur local
    const me = m.players[s.localPlayer];
    if (!this.endingSignaled && !this.result && me.alive && m.phase === "ending") {
      this.endingSignaled = true;
      this.onEnding?.();
    }
    // Chaos en salle privée : éliminé, on reste pour regarder la fin de la manche
    if (!this.finished && this.finishTimer < 0 && !me.alive && !m.respawns && m.phase !== "over" && this.canSpectate) {
      if (!this.result && !m.waitsForEnd) {
        // la place est connue : règlement tout de suite (comme sans spectateur)
        this.result = this.computeResult();
        this.onOutcome?.(this.result);
      }
      if (!this.spectating) {
        this.spectateDelay -= dt;
        if (this.spectateDelay <= 0) this.enterSpectate();
      } else if (!m.players[this.watchId]?.alive) {
        // le joueur regardé vient d'être éliminé : on passe au suivant
        const list = this.watchable();
        if (list.length) {
          this.watchId = list[0];
          this.renderer.watchId = this.watchId;
          this.onSpectate?.();
        }
      }
    } else if (!this.finished && this.finishTimer < 0 && this.spectating && m.phase === "over") {
      // fin de la manche : écran de résultats (classement final)
      this.finishTimer = 1.4;
      // Équipes : l'issue n'est connue que maintenant, on la règle ici
      const late = !this.result;
      this.result = this.computeResult();
      if (late) this.onOutcome?.(this.result);
    } else if (!this.finished && this.finishTimer < 0) {
      // (Roi de la colline : on réapparaît, la partie continue)
      if (!me.alive && !m.waitsForEnd) this.finishTimer = 1.8;
      else if (m.phase === "over") this.finishTimer = 1.0;
      // l'issue est connue : on la règle tout de suite (avant même l'écran
      // de résultats), pour qu'un rechargement ne puisse rien changer
      if (this.finishTimer >= 0) {
        this.result = this.computeResult();
        this.onOutcome?.(this.result);
      }
    }
    if (this.finishTimer >= 0 && !this.finished) {
      this.finishTimer -= dt;
      if (this.finishTimer <= 0) this.finish();
    }
    this.hudTimer -= dt;
    if (this.hudTimer <= 0) {
      this.hudTimer = 0.25;
      this.onHud?.();
    }
  }
  private hudTimer = 0;
  /** la démo tourne derrière un menu opaque */
  background = false;
  private skipDt = 0;
  private frameNo = 0;
  private chaosCount = 0;

  /** Résultat de la partie pour le joueur local, dès qu'il est connu. */
  result: GameResult | null = null;
  /** fin de manche en cours, joueur encore debout */
  onEnding: (() => void) | null = null;
  private endingSignaled = false;
  /** l'issue vient d'être connue (règlement des pièces) */
  onOutcome: ((r: GameResult) => void) | null = null;

  /** Partie réelle en cours dont l'issue n'est pas encore connue. */
  get live(): boolean {
    return !!this.session && !this.demo && !this.training && !this.adventure && !this.result;
  }

  /** Identifiant unique de la partie (sert à ne la régler qu'une fois). */
  matchKey = "";

  /** Classement actuel de la partie (se complète tant qu'elle continue). */
  standings(): StandingRow[] {
    const s = this.session;
    if (!s) return [];
    const m = s.match;
    return m.standings().map((st) => {
      const p = m.players[st.id];
      return {
        id: p.id,
        name: p.name,
        characterId: p.characterId,
        skinId: p.skinId,
        accessoryId: p.accessoryId,
        place: st.place,
        decided: st.decided,
        alive: st.alive,
        kills: p.stats.kills,
        points: m.hill ? m.hill.points(p.id) : m.gold ? m.gold.points(p.id) : undefined,
        me: p.id === s.localPlayer,
      };
    });
  }

  private computeResult(): GameResult {
    const s = this.session!;
    const m = s.match;
    const me = m.players[s.localPlayer];
    // place réelle d'après la simulation (morts simultanées = ex aequo)
    const standings = this.standings();
    const place = standings.find((r) => r.me)?.place ?? m.players.length;
    // équipes : la victoire d'un coéquipier est aussi la nôtre
    const won = m.phase === "over" && m.winnerId >= 0 && (m.winnerId === me.id || m.sameTeam(m.winnerId, me.id));
    // 1re place partagée (temps écoulé, ou derniers morts ensemble) : égalité
    const draw = place === 1 && !won;
    return {
      won,
      draw,
      place,
      players: m.players.length,
      kills: me.stats.kills,
      bombsPlaced: me.stats.bombsPlaced,
      blocksDestroyed: me.stats.blocksDestroyed,
      bonusesPicked: me.stats.bonusesPicked,
      survivalTime: me.alive ? m.time : me.stats.survivalTime,
      characterId: me.characterId,
      skinId: me.skinId,
      modeId: m.config.modeId,
      standings,
    };
  }

  private finish() {
    this.finished = true;
    this.leaveSpectate();
    const r = this.result ?? this.computeResult();
    audio.play(r.won ? "win" : "lose");
    this.onFinished?.(r);
  }

  // ---------------------------------------------------------- événements
  private handleEvents(events: SimEvent[]) {
    if (!events.length || this.finished) return;
    const s = this.session!;
    const m = s.match;
    this.renderer.onEvents(m, events);
    if (!this.online) this.botEmotes(events);
    if (this.demo) return;
    const me = m.players[s.localPlayer];
    const near = (x: number, y: number) => Math.max(0.15, 1 - Math.hypot(x - me.x, y - me.y) / 11);
    let explodeVol = 0;
    let bigBoom = false;
    let chainLinks = 0;
    for (const e of events) {
      switch (e.t) {
        case "bombPlaced":
          audio.play("place", near(e.x + 0.5, e.y + 0.5));
          if (e.owner === me.id) haptics.bomb();
          break;
        case "bombThrown":
          audio.play("whoosh", near(e.x + 0.5, e.y + 0.5));
          if (e.owner === me.id) haptics.bomb();
          break;
        case "bombLanded":
          audio.play("land", near(e.x + 0.5, e.y + 0.5));
          break;
        case "shock":
          audio.play("zap", near(e.x + 0.5, e.y + 0.5));
          break;
        case "chainLink":
          chainLinks++;
          break;
        case "bonusRefused":
          if (e.player === me.id) audio.play("deny", 0.6);
          break;
        case "remoteDetonate":
          audio.play("remote", e.player === me.id ? 1 : near(e.x + 0.5, e.y + 0.5) * 0.6);
          if (e.player === me.id) haptics.pulse(30);
          break;
        case "gas":
          audio.play("gas", near(e.x + 0.5, e.y + 0.5));
          break;
        case "poisoned":
          if (e.player === me.id) {
            audio.play("cough", 1);
            haptics.pulse(25 + e.dose * 15);
          }
          break;
        case "frost":
          audio.play("freeze", near(e.x + 0.5, e.y + 0.5));
          break;
        case "frozen":
          if (e.player === me.id) haptics.pulse(35);
          break;
        case "stunned":
          if (e.player === me.id) {
            audio.play("stunned", 1);
            haptics.pulse(60);
          }
          break;
        case "explode": {
          const v = near(e.x + 0.5, e.y + 0.5);
          explodeVol = Math.max(explodeVol, v);
          // grosse bombe : on l'entend de plus loin et une seconde détonation grave s'ajoute
          if (e.big) { explodeVol = Math.max(explodeVol, Math.min(1, v + 0.35)); bigBoom = true; }
          if (me.alive && Math.hypot(e.x + 0.5 - me.x, e.y + 0.5 - me.y) < 3.5) haptics.explosionNear();
          break;
        }
        case "blockDestroyed":
          audio.play("break", near(e.x + 0.5, e.y + 0.5) * 0.7);
          break;
        case "bonusPicked":
          if (e.player === me.id) audio.play("pickup");
          else audio.play("pickup", 0.25);
          break;
        case "playerDied": {
          audio.play("death", e.player === me.id ? 1 : 0.6);
          if (e.player === me.id) haptics.death();
          if (e.player === me.id) this.killedBy = e.killer;
          this.announceKill(m, e.player, e.killer, me.id);
          this.onHud?.();
          break;
        }
        case "shieldOn":
          audio.play("shield", e.player === me.id ? 1 : 0.4);
          break;
        // Roi de la colline
        case "hillTaken":
          audio.play(e.player === me.id ? "coin" : "whoosh", e.player === me.id ? 1 : 0.35);
          if (e.player === me.id) haptics.pulse(25);
          break;
        case "hillWarn":
          audio.play("whoosh", 0.8);
          this.onHud?.();
          break;
        case "hillMoved":
          audio.play("unlock", 0.5);
          haptics.pulse(15);
          this.onHud?.();
          break;
        // Ruée vers l'or
        case "goldPick":
          if (e.player === me.id) {
            audio.play("coin", e.value >= 5 ? 1 : 0.7);
            if (e.value >= 5) haptics.pulse(20);
          } else audio.play("coin", 0.15);
          this.onHud?.();
          break;
        case "goldDrop":
          if (e.player === me.id) this.onBanner?.("💸 OUCH !", `TU AS PERDU ${e.amount} PIÈCES D'OR`);
          this.onHud?.();
          break;
        case "goldRush":
          audio.play("alarm");
          this.onBanner?.("🔥 RUÉE FINALE", "L'OR VAUT DOUBLE !");
          break;
        // Patate chaude
        case "potatoNew":
          audio.play("alarm", 0.7);
          if (e.player === me.id) {
            haptics.pulse(60);
            this.onBanner?.("🥔 TU AS LA PATATE !", "TOUCHE QUELQU'UN !");
          } else this.onAnnounce?.("PATATE !", `🥔 ${m.players[e.player].name}`, "red");
          this.onHud?.();
          break;
        case "potatoPass":
          audio.play("whoosh", e.from === me.id || e.to === me.id ? 1 : 0.4);
          if (e.to === me.id) {
            haptics.pulse(60);
            this.onAnnounce?.("TU AS LA PATATE !", "🥔 Touche quelqu'un, vite !", "red");
          } else if (e.from === me.id) {
            haptics.pulse(25);
            this.onAnnounce?.("REFILÉE !", `🥔 ${m.players[e.to].name}`, "gold");
          }
          this.onHud?.();
          break;
        case "potatoBoom":
          audio.play("boomBig", 1);
          if (e.player === me.id) haptics.death();
          break;
        case "hillPoints":
          if (e.player === me.id) audio.play("unlock", 0.6);
          break;
        case "respawn":
          audio.play("shield", e.player === me.id ? 1 : 0.35);
          if (e.player === me.id) this.onBanner?.(m.gold ? "💰 DE RETOUR" : "👑 DE RETOUR", m.gold ? "RAMASSE DE L'OR !" : "FONCE SUR LA ZONE !");
          this.onHud?.();
          break;
        case "shieldBlocked":
          audio.play("shieldHit");
          break;
        case "suddenDeath":
          audio.play("alarm");
          this.onBanner?.("⚠️ ATTENTION", "MORT SUBITE !");
          break;
        case "wallDrop":
          audio.play("thud", near(e.x + 0.5, e.y + 0.5) * 0.5);
          break;
        case "chaosWarn": {
          const def = CHAOS_EVENTS.find((d) => d.id === e.id);
          audio.play("alarm");
          haptics.pulse(60);
          this.onMalus?.("warn", e.emoji, e.label, def?.hint);
          break;
        }
        case "chaosStart": {
          const def = CHAOS_EVENTS.find((d) => d.id === e.id);
          if (def && def.countdown > 0) {
            audio.play("explode", 1);
            haptics.explosionNear();
          } else audio.play("alarm");
          this.onMalus?.("start", e.emoji, e.label, def?.hint);
          break;
        }
        case "ventWarn":
          audio.play("rumble", near(e.x + 0.5, e.y + 0.5));
          break;
        case "eruption":
          audio.play("eruption", near(e.x + 0.5, e.y + 0.5));
          if (me.alive && Math.hypot(e.x + 0.5 - me.x, e.y + 0.5 - me.y) < 3) haptics.explosionNear();
          break;
      }
    }
    if (explodeVol > 0) audio.play("explode", explodeVol);
    if (bigBoom) audio.play("boomBig", Math.max(0.6, explodeVol));
    // un seul son de crépitement par image, quel que soit le nombre de bombes déclenchées
    if (chainLinks) audio.play("chain", Math.min(1, 0.5 + chainLinks * 0.1));
  }

  // ------------------------------------------------------------ emotes
  /** Envoi d'une emote réseau (fourni par l'application en ligne). */
  sendEmote: ((id: string) => void) | null = null;
  private lastEmoteAt = 0;

  /** Le joueur local lance une emote. */
  emote(id: string): boolean {
    const s = this.session;
    if (!s || this.demo || this.finished) return false;
    const me = s.match.players[s.localPlayer];
    if (!me?.alive) return false;
    const now = performance.now();
    if (now - this.lastEmoteAt < 1000) return false;
    this.lastEmoteAt = now;
    this.renderer.showEmote(me.id, id);
    if (this.online) this.sendEmote?.(id);
    audio.play("click", 0.6);
    return true;
  }

  /** Emote reçue du serveur. */
  remoteEmote(player: number, id: string) {
    const s = this.session;
    if (!s || player === s.localPlayer) return;
    if (s.match.players[player]?.alive) this.renderer.showEmote(player, id);
  }

  /** Les bots ont un peu de caractère. */
  private botEmotes(events: SimEvent[]) {
    const m = this.session!.match;
    const say = (id: number, list: string[], chance: number) => {
      const p = m.players[id];
      if (p?.isBot && p.alive && Math.random() < chance) {
        const e = EMOTES.find((x) => x.id === pick(list));
        if (e) window.setTimeout(() => p.alive && this.renderer.showEmote(id, e.id), 250 + Math.random() * 400);
      }
    };
    for (const e of events) {
      if (e.t === "playerDied" && e.killer >= 0 && e.killer !== e.player) say(e.killer, ["emo-lol", "emo-cool", "emo-gg", "emo-fire", "emo-tongue", "emo-missed", "emo-clown", "emo-snail"], 0.5);
      if (e.t === "matchEnd" && e.winner >= 0) say(e.winner, ["emo-party", "emo-crown", "emo-cool", "emo-dance", "emo-yawn"], 0.9);
      if (e.t === "shieldBlocked") say(e.player, ["emo-angry", "emo-ghost", "emo-chicken", "emo-tongue"], 0.45);
    }
  }

  // ---------------------------------------------------------------- HUD
  hudState() {
    const s = this.session;
    if (!s || this.demo) return null;
    const m = s.match;
    const me = m.players[s.localPlayer];
    const tl = m.phase === "countdown" ? m.duration : m.timeLeft;
    const mm = Math.floor(tl / 60);
    const ss = Math.floor(tl % 60);
    const watched = this.spectating ? m.players[this.watchId] : undefined;
    return {
      timer: `${mm}:${String(ss).padStart(2, "0")}`,
      /** part du temps restant (0..1) pour la jauge sous le chrono */
      timeK: m.duration > 0 ? tl / m.duration : 1,
      /** secondes avant qu'une explosion touche le joueur (0 = aucun danger) */
      danger: this.dangerIn,
      /** mode spectateur : joueur regardé et nombre de joueurs encore en vie */
      spectate: this.spectating ? { name: watched?.name ?? "", color: watched ? lookOf(watched.characterId, watched.skinId).palette.main : "#fff", count: this.watchable().length } : null,
      hot: m.suddenDeath,
      chaos: m.config.modeId === "chaos",
      /** mode Chaos : prochain malus et effets en cours (HUD) */
      chaosInfo: m.chaos
        ? {
            next: m.phase === "playing" ? Math.ceil(m.chaos.nextIn) : null,
            warn: m.chaos.pending ? { emoji: m.chaos.pending.def.emoji, label: m.chaos.pending.def.label, left: Math.ceil(m.chaos.pendingLeft) } : null,
            active: m.chaos.active.filter((r) => r.def.duration > 0.5).map((r) => ({ id: r.def.id, emoji: r.def.emoji, label: r.def.label, left: Math.ceil(r.timer) })),
          }
        : null,
      teams: !!m.teams,
      /** Patate chaude : qui la tient, secondes restantes */
      potato: m.potato ? { holder: m.potato.holder, left: Math.ceil(m.potato.fuse), mine: m.potato.holder === me.id } : null,
      players: (m.teams ? [...m.players].sort((a, b) => m.teamOf(a.id) - m.teamOf(b.id) || a.id - b.id) : m.players).map((p) => ({ id: p.id, color: m.teams ? TEAM_COLORS[m.teamOf(p.id)] : lookOf(p.characterId, p.skinId).palette.main, alive: p.alive, me: p.id === me.id, name: p.name, characterId: p.characterId, skinId: p.skinId, kills: p.stats.kills, boss: m.adv?.bossId === p.id })),
      /** Aventure : objectif, avancement, cœurs du boss */
      adv: m.adv
        ? {
            goal: m.adv.rules.goal,
            progress: m.adv.progress(),
            bossHp: m.adv.bossHp,
            bossMax: m.adv.rules.boss?.hp ?? 0,
            bossName: m.adv.bossId >= 0 ? m.players[m.adv.bossId].name : "",
            time: Math.floor(m.time),
            stars: m.adv.rules.stars,
            kills: me.stats.kills,
          }
        : null,
      /** Roi de la colline : points de chacun, qui marque, réapparition du joueur */
      hill: m.hill
        ? {
            target: HILL_RULES.target,
            holder: m.hill.holder,
            contested: m.hill.contested,
            moveIn: m.hill.next >= 0 ? Math.max(1, Math.ceil(m.hill.moveIn)) : 0,
            myRespawn: me.alive ? 0 : Math.max(1, Math.ceil(m.hill.respawnIn[me.id])),
            team: m.teams ? m.teamOf(me.id) : -1,
            rows: m.teams
              ? // 2 contre 2 : une ligne par équipe
                [0, 1].map((t) => ({
                  color: TEAM_COLORS[t],
                  label: t === 0 ? "Rouges" : "Bleus",
                  points: m.hill!.teamPoints(t),
                  me: m.teamOf(me.id) === t,
                  holder: m.hill!.holder >= 0 && m.teamOf(m.hill!.holder) === t,
                }))
              : m.players.map((p) => ({ color: lookOf(p.characterId, p.skinId).palette.main, points: m.hill!.points(p.id), me: p.id === me.id, holder: m.hill!.holder === p.id })),
          }
        : null,
      /** Ruée vers l'or : or de chacun, ruée finale, réapparition du joueur */
      gold: m.gold
        ? {
            rush: m.gold.rush,
            myRespawn: me.alive ? 0 : Math.max(1, Math.ceil(m.gold.respawnIn[me.id])),
            leader: m.gold.leader(),
            rows: m.players.map((p) => ({ color: lookOf(p.characterId, p.skinId).palette.main, points: m.gold!.points(p.id), me: p.id === me.id, holder: false, id: p.id })),
          }
        : null,
      powers: [
        { type: "bomb", color: BONUS_COLORS.bomb[0], label: "bombes", value: me.maxBombs },
        { type: "flame", color: BONUS_COLORS.flame[0], label: "portée", value: me.range },
        { type: "speed", color: BONUS_COLORS.speed[0], label: "vitesse", value: me.speedLevel + 1 },
        // capacités en réserve (au plus SPECIAL_RULES.maxHeld) : on voit ce qu'on a
        ...(me.alive ? SPECIALS.filter((sp) => me[sp.field] > 0) : []).map((sp, k) => ({
          type: sp.id,
          color: BONUS_COLORS[sp.id]?.[0] ?? "#fff",
          label: SHORT_LABEL[sp.id] ?? sp.label,
          value: `${k + 1}/${SPECIAL_RULES.maxHeld}`,
        })),
      ],
    };
  }

  get size() {
    return { w: this.viewW, h: this.viewH };
  }
}
