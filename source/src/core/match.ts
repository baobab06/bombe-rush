import { AdventureState, type AdventureRules } from "./adventure";
import { CHAIN, FREEZE, REMOTE, SHOCK, THROW, TOXIC, bigRange, type BombRules } from "./bombs";
import { POTATO_RULES } from "./potato";
import { SpecialSpawner, clearAbilities, refuseReason } from "./specials";
import { BONUSES } from "./bonuses";
import { DIRS, Grid } from "./grid";
import { LOOT, LootTable } from "./loot";
import { getMode, type ModeDef } from "./modes";
import { movePlayer } from "./movement";
import { Rng } from "./rng";
import { DT, RULES } from "./rules";
import {
  FIRE,
  NO_INPUT,
  TERRAIN,
  TILE,
  type BombState,
  type BonusState,
  type InputCmd,
  type MatchPhase,
  type PlayerSlot,
  type PlayerState,
  type SimEvent,
  type ToxicZone,
} from "./types";
import { generateArena } from "../maps/generator";
import type { MapDef } from "../maps/types";

export interface MatchConfig {
  seed: number;
  map: MapDef;
  modeId: string;
  players: PlayerSlot[];
  /** niveau du mode Aventure (objectif, temps, boss) */
  adventure?: AdventureRules;
}

/**
 * Simulation complète d'une partie, à pas de temps fixe.
 * Entrées : une InputCmd par joueur et par tick. Sorties : l'état + des
 * événements (sons, particules…). Totalement déterministe.
 */
export class Match {
  readonly config: MatchConfig;
  readonly mode: ModeDef;
  readonly grid: Grid;
  readonly players: PlayerState[];
  readonly bombs = new Map<number, BombState>();
  readonly bonuses = new Map<number, BonusState>();
  readonly rng: Rng;

  phase: MatchPhase = "countdown";
  countdown: number = RULES.countdown;
  /** temps de jeu écoulé (hors compte à rebours) */
  time = 0;
  tick = 0;
  winnerId = -1;
  events: SimEvent[] = [];

  suddenDeath = false;
  /** niveau du mode Aventure en cours */
  adv: AdventureState | null = null;
  private sdOrder: [number, number][] = [];
  private sdIndex = 0;
  private sdTimer = 0;
  /** cases sur le point de recevoir un mur : [x, y, temps restant] */
  readonly pendingDrops: [number, number, number][] = [];
  private endTimer = 0;
  private nextId = 1;
  /** multiplicateur de vitesse global (mode Chaos) */
  /** apparition des capacités de bombes (système commun, specials.ts) */
  specials!: SpecialSpawner;
  /** dernier bonus refusé par joueur (un seul message « déjà équipé » par bonus) */
  private refused = new Map<number, number>();
  /** nuages toxiques actifs (bombe toxique) */
  toxicZones: ToxicZone[] = [];
  speedMul = 1;
  /** mode Chaos : chaque bloc détruit lâche un bonus */
  bonusBoost = false;
  /** butin des blocs (probabilités et quotas : core/loot.ts) */
  loot: LootTable;
  /** mode Chaos « Surchauffe » : portée en plus et mèche raccourcie pour les nouvelles bombes */
  rangeBonus = 0;
  fuseMul = 1;
  /** mode Chaos « Brouillard » : visibilité réduite (affichage) */
  fog = false;
  /** état du mode Chaos (null en Classique) */
  chaos: import("./chaos").ChaosDirector | null = null;
  /** état du mode Roi de la colline (null sinon) */
  hill: import("./hill").HillState | null = null;
  /** état du mode Ruée vers l'or (null sinon) */
  gold: import("./gold").GoldState | null = null;
  /** état du mode Patate chaude (null sinon) */
  potato: import("./potato").PotatoState | null = null;
  /** mode Entraînement (tutoriel) */
  training: import("./training").TrainingState | null = null;
  /**
   * Équipes (Domination 2 contre 2) : équipe de chaque joueur, 0 = rouges
   * (à gauche), 1 = bleus (à droite). null = chacun pour soi.
   */
  teams: number[] | null = null;
  /** cheminées volcaniques : [x, y, décalage de phase] */
  readonly vents: [number, number, number][] = [];

  /** règles des bombes de cette partie (jeu de base, ou réglages du mode) */
  readonly bombRules: BombRules;

  constructor(config: MatchConfig) {
    this.config = config;
    this.mode = getMode(config.modeId);
    this.bombRules = {
      fuse: RULES.bombFuse,
      warn: RULES.bombWarn,
      startRange: RULES.startRange,
      startBombs: RULES.startBombs,
      fireDuration: RULES.fireDuration,
      cooldown: 0,
      ...(this.mode.bombRules ?? {}),
    };
    this.rng = new Rng(config.seed);
    const arena = generateArena(config.map, config.players.length, config.seed);
    this.grid = new Grid(arena);
    this.players = config.players.map((slot, i) => {
      const [sx, sy] = arena.spawns[i];
      return {
        id: i,
        name: slot.name,
        characterId: slot.characterId,
        skinId: slot.skinId,
        accessoryId: slot.accessoryId,
        trailId: slot.trailId,
        boomId: slot.boomId,
        petId: slot.petId,
        isBot: slot.isBot,
        difficulty: slot.difficulty,
        alive: true,
        x: sx + 0.5,
        y: sy + 0.5,
        faceX: 0,
        faceY: 1,
        moving: false,
        walkPhase: 0,
        slideX: 0,
        slideY: 0,
        speed: RULES.baseSpeed,
        speedLevel: 0,
        maxBombs: this.bombRules.startBombs,
        activeBombs: 0,
        range: this.bombRules.startRange,
        bombCooldown: 0,
        throwCharges: 0,
        bigCharges: 0,
        elecCharges: 0,
        stunTime: 0,
        stunImmune: 0,
        freezeCharges: 0,
        slowTime: 0,
        slowImmune: 0,
        toxicCharges: 0,
        chainCharges: 0,
        remoteCharges: 0,
        toxDose: 0,
        toxTick: 0,
        toxRecover: 0,
        shieldCharges: 0,
        shieldTime: 0,
        deathTime: -1,
        killedBy: -1,
        place: 0,
        stats: { bombsPlaced: 0, kills: 0, blocksDestroyed: 0, bonusesPicked: 0, survivalTime: 0 },
      };
    });
    const ml = this.mode.loot;
    this.loot = new LootTable(
      this.grid.w,
      this.grid.h,
      arena.spawns.slice(0, config.players.length),
      ml ? { ...LOOT, weights: { ...LOOT.weights, ...ml.weights }, maxPerMatch: { ...LOOT.maxPerMatch, ...ml.maxPerMatch } } : LOOT,
    );
    this.buildSuddenDeathOrder();
    for (let y = 0; y < this.grid.h; y++)
      for (let x = 0; x < this.grid.w; x++)
        if (this.grid.terrainAt(x, y) === TERRAIN.VENT) this.vents.push([x, y, this.vents.length * RULES.ventStagger]);
    this.mode.onStart?.(this);
    if (config.adventure) this.adv = new AdventureState(this, config.adventure);
    // capacités de bombes : apparitions réglées par le mode (specials.ts)
    this.specials = new SpecialSpawner(this, this.mode.specials ?? {});
    if (this.mode.specials === null) this.specials.disabled = true;
  }

  /** Met les joueurs en deux équipes (1-2-1-2…) et les place sur leurs départs d'équipe. */
  setTeams(): void {
    this.teams = this.players.map((p) => p.id % 2);
    const plan = this.config.map.teamSpawns;
    if (!plan) {
      // carte sans départs d'équipe : rouges sur les départs de gauche, bleus à droite
      const spots = this.players.map((p) => [p.x, p.y] as [number, number]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      for (const p of [...this.players].sort((a, b) => this.teams![a.id] - this.teams![b.id] || a.id - b.id)) [p.x, p.y] = spots.shift()!;
      return;
    }
    const w = this.grid.w;
    for (const team of [0, 1]) {
      const members = this.players.filter((p) => this.teams![p.id] === team);
      const cells = plan[members.length] ?? plan[Object.keys(plan).length] ?? [];
      members.forEach((p, k) => {
        const c = cells[k];
        if (!c) return;
        // côté bleu : miroir du côté rouge
        const x = team === 0 ? c[0] : w - 1 - c[0];
        if (this.grid.blocksMove(x, c[1])) return;
        p.x = x + 0.5;
        p.y = c[1] + 0.5;
        p.faceX = team === 0 ? 1 : -1;
        p.faceY = 0;
      });
    }
  }

  /** Équipe d'un joueur (-1 = pas d'équipes). */
  teamOf(id: number): number {
    return this.teams?.[id] ?? -1;
  }
  /** Deux joueurs (différents) de la même équipe ? */
  sameTeam(a: number, b: number): boolean {
    return a !== b && this.teams !== null && this.teams[a] === this.teams[b];
  }
  /** Adversaire vivant pour `p` (ni lui-même, ni un coéquipier). */
  isFoe(p: { id: number }, o: { id: number; alive: boolean }): boolean {
    return o.alive && o.id !== p.id && !this.sameTeam(p.id, o.id);
  }

  get isOver(): boolean {
    return this.phase === "over";
  }

  /** durée de la partie (s) : 2:30, ou le temps limite du niveau d'Aventure */
  get duration(): number {
    return this.adv?.duration ?? RULES.matchDuration;
  }
  get timeLeft(): number {
    return Math.max(0, this.duration - this.time);
  }
  /** modes où l'on réapparaît (Domination, Ruée vers l'or) : la partie se joue aux points */
  get respawns(): boolean {
    return !!(this.hill || this.gold);
  }
  /** Un joueur éliminé doit-il attendre la fin de la partie pour connaître son résultat ? (réapparition, équipe encore en jeu) */
  get waitsForEnd(): boolean {
    return this.respawns || !!this.teams;
  }
  /** Camps encore debout : équipes, ou joueurs quand c'est chacun pour soi. */
  get sidesLeft(): number {
    return this.teams ? new Set(this.players.filter((p) => p.alive).map((p) => this.teams![p.id])).size : this.aliveCount;
  }
  get aliveCount(): number {
    return this.players.reduce((n, p) => n + (p.alive ? 1 : 0), 0);
  }

  // ---------------------------------------------------------------- tick
  step(inputs: InputCmd[]): void {
    this.events = [];
    this.tick++;
    if (this.phase === "over") return;
    if (this.phase === "countdown") {
      this.countdown -= DT;
      if (this.countdown <= 0) this.phase = "playing";
      return;
    }
    this.time += DT;

    for (const p of this.players) {
      if (!p.alive) continue;
      const cmd = inputs[p.id] ?? NO_INPUT;
      this.updatePlayer(p, cmd);
    }
    this.updateBombPassability();
    this.updateBombs();
    this.updateFire();
    this.updateToxic();
    this.updateBonuses();
    this.specials.update();
    this.checkPickups();
    this.checkDeaths();
    this.updateSuddenDeath();
    this.updateVents();
    this.mode.onTick?.(this, DT);
    this.adv?.update();
    this.updateEnd();
  }

  // ------------------------------------------------------------- joueurs
  playerTile(p: PlayerState): [number, number] {
    return [Math.floor(p.x), Math.floor(p.y)];
  }

  /** case franchissable pour ce joueur ? (les bombes bloquent, sauf celle qu'on vient de poser) */
  canEnter(p: PlayerState, tx: number, ty: number): boolean {
    const g = this.grid;
    if (g.blocksMove(tx, ty)) return false;
    const b = g.bombAt[g.idx(tx, ty)];
    if (b >= 0) {
      const bomb = this.bombs.get(b);
      if (bomb && !bomb.passable.includes(p.id)) return false;
    }
    return true;
  }

  private updatePlayer(p: PlayerState, cmd: InputCmd): void {
    if (p.shieldTime > 0) p.shieldTime = Math.max(0, p.shieldTime - DT);
    if (p.bombCooldown > 0) p.bombCooldown = Math.max(0, p.bombCooldown - DT);
    if (p.stunImmune > 0) p.stunImmune = Math.max(0, p.stunImmune - DT);
    if (p.slowImmune > 0) p.slowImmune = Math.max(0, p.slowImmune - DT);
    if (p.slowTime > 0) {
      p.slowTime = Math.max(0, p.slowTime - DT);
      if (p.slowTime <= 0) p.slowImmune = FREEZE.immunity;
    }
    if (p.stunTime > 0) {
      p.stunTime = Math.max(0, p.stunTime - DT);
      if (p.stunTime <= 0) p.stunImmune = SHOCK.immunity;
    }
    if (p.stunTime > 0) {
      // paralysé : ni déplacement, ni bombe, ni lancer ; le bouclier reste possible
      this.moveWithInput(p, cmd);
      if (cmd.ability) this.tryShield(p);
      return;
    }
    this.moveWithInput(p, cmd);
    if (cmd.bomb) this.tryPlaceBomb(p);
    if (cmd.throw) this.tryThrowBomb(p);
    if (cmd.remote) this.tryRemote(p);
    if (cmd.ability) this.tryShield(p);
  }

  /** Vitesse réelle du moment (Chaos, gel) ; la vitesse de base du joueur n'est jamais modifiée. */
  effectiveSpeed(p: PlayerState): number {
    return p.speed * this.speedMul * (this.potato?.holder === p.id ? POTATO_RULES.speed : 1) * (p.slowTime > 0 ? 1 - FREEZE.slow : 1);
  }

  /** Déplacement seul (glace et vitesse comprises) : sert aussi à la prédiction en ligne. */
  moveWithInput(p: PlayerState, cmd: InputCmd): void {
    if (p.stunTime > 0) {
      // paralysé : on reste sur place (même sur la glace) ; aussi utilisé par la prédiction en ligne
      p.moving = false;
      p.slideX = p.slideY = 0;
      return;
    }
    let mx = cmd.mx;
    let my = cmd.my;
    const hasInput = Math.max(Math.abs(mx), Math.abs(my)) >= 0.25;
    const onIce = this.grid.terrainAt(Math.floor(p.x), Math.floor(p.y)) === TERRAIN.ICE;
    // glace : sans commande, on continue de glisser dans la dernière direction
    if (!hasInput && onIce && (p.slideX || p.slideY)) {
      mx = p.slideX;
      my = p.slideY;
    }
    const bx = p.x;
    const by = p.y;
    const baseSpeed = p.speed;
    p.speed = this.effectiveSpeed(p);
    movePlayer(p, mx, my, DT, (tx, ty) => this.canEnter(p, tx, ty));
    p.speed = baseSpeed;
    const dx = p.x - bx;
    const dy = p.y - by;
    if (!p.moving) {
      p.slideX = p.slideY = 0;
    } else if (hasInput) {
      // on mémorise l'axe principal du dernier déplacement voulu
      if (Math.abs(dx) >= Math.abs(dy)) {
        p.slideX = Math.sign(dx);
        p.slideY = 0;
      } else {
        p.slideX = 0;
        p.slideY = Math.sign(dy);
      }
    }
    if (!onIce && !hasInput) p.slideX = p.slideY = 0;
  }

  /** Peut-on poser / faire atterrir une bombe sur cette case ? (mêmes règles pour les deux) */
  canHoldBomb(tx: number, ty: number): boolean {
    const g = this.grid;
    if (tx < 1 || ty < 1 || tx > g.w - 2 || ty > g.h - 2) return false;
    const i = g.idx(tx, ty);
    if (g.bombAt[i] >= 0 || g.tiles[i] !== TILE.FLOOR || g.isHazard(tx, ty)) return false;
    // une autre bombe lancée doit déjà atterrir ici
    for (const b of this.bombs.values()) if (b.flight && b.tx === tx && b.ty === ty) return false;
    return true;
  }

  /** Le joueur peut-il sortir une bombe maintenant ? (vivant, stock, délai entre deux poses) */
  private canUseBomb(p: PlayerState): boolean {
    return p.alive && p.activeBombs < p.maxBombs && p.bombCooldown <= 0;
  }

  /** Portée de la prochaine bombe du joueur (grosse bombe comprise). */
  nextBombRange(p: PlayerState): number {
    const r = p.range + this.rangeBonus;
    return p.bigCharges > 0 ? bigRange(r) : r;
  }

  /** Crée une bombe du joueur (posée, ou lancée si `flight`). */
  private makeBomb(p: PlayerState, tx: number, ty: number, flight?: BombState["flight"]): BombState {
    // grosse bombe : la réserve est utilisée par cette bombe (posée ou lancée)
    const big = p.bigCharges > 0;
    if (big) p.bigCharges = 0;
    const elec = p.elecCharges > 0;
    if (elec) p.elecCharges = 0;
    const freeze = p.freezeCharges > 0;
    if (freeze) p.freezeCharges = 0;
    const toxic = p.toxicCharges > 0;
    if (toxic) p.toxicCharges = 0;
    const chain = p.chainCharges > 0;
    if (chain) p.chainCharges = 0;
    const remote = p.remoteCharges > 0;
    if (remote) p.remoteCharges = 0;
    const bomb: BombState = {
      id: this.nextId++,
      ownerId: p.id,
      tx,
      ty,
      fuse: this.bombRules.fuse * this.fuseMul,
      fuseTotal: this.bombRules.fuse * this.fuseMul,
      range: big ? bigRange(p.range + this.rangeBonus) : p.range + this.rangeBonus,
      passable: [],
      flight,
    };
    if (big) bomb.big = true;
    if (elec) bomb.elec = true;
    if (freeze) bomb.freeze = true;
    if (toxic) bomb.toxic = true;
    if (chain) bomb.chainDepth = 0;
    if (remote) {
      bomb.remote = true;
      bomb.fuse = bomb.fuseTotal = REMOTE.maxFuse; // sécurité : saute toute seule au bout de maxFuse s
    }
    this.bombs.set(bomb.id, bomb);
    p.activeBombs++;
    p.bombCooldown = this.bombRules.cooldown;
    p.stats.bombsPlaced++;
    return bomb;
  }

  /** Met une bombe sur la grille (pose ou atterrissage) ; les joueurs dessus peuvent en sortir. */
  private groundBomb(b: BombState): void {
    const g = this.grid;
    b.passable = this.players.filter((o) => o.alive && Math.floor(o.x) === b.tx && Math.floor(o.y) === b.ty).map((o) => o.id);
    g.bombAt[g.idx(b.tx, b.ty)] = b.id;
  }

  tryPlaceBomb(p: PlayerState): boolean {
    if (!this.canUseBomb(p)) return false;
    const [tx, ty] = this.playerTile(p);
    if (!this.canHoldBomb(tx, ty)) return false;
    const bomb = this.makeBomb(p, tx, ty);
    this.groundBomb(bomb);
    this.events.push({ t: "bombPlaced", x: tx, y: ty, owner: p.id });
    return true;
  }

  /**
   * Case d'atterrissage d'une bombe lancée depuis (x, y) vers (dx, dy) :
   * elle survole caisses, bombes, joueurs et bonus, mais pas les murs
   * indestructibles ni le bord de la carte. Elle atterrit sur la case la plus
   * lointaine (3 au plus) où une bombe pourrait être posée. null = impossible.
   */
  throwTarget(x: number, y: number, dx: number, dy: number): [number, number] | null {
    if (!dx && !dy) return null;
    const g = this.grid;
    let best: [number, number] | null = null;
    for (let d = 1; d <= THROW.maxDist; d++) {
      const cx = x + dx * d;
      const cy = y + dy * d;
      if (g.tile(cx, cy) === TILE.WALL) break; // ne traverse pas un mur
      if (this.canHoldBomb(cx, cy)) best = [cx, cy];
    }
    return best;
  }

  /** Lance la prochaine bombe devant soi (capacité « bombe à lancer »). */
  tryThrowBomb(p: PlayerState): boolean {
    if (p.throwCharges <= 0 || !this.canUseBomb(p)) return false;
    const [px, py] = this.playerTile(p);
    // direction : le déplacement en cours, sinon l'orientation
    const dx = Math.sign(p.faceX);
    const dy = dx ? 0 : Math.sign(p.faceY);
    const to = this.throwTarget(px, py, dx, dy);
    if (!to) return false; // rien d'atteignable : on garde la capacité
    const dist = Math.abs(to[0] - px) + Math.abs(to[1] - py);
    this.makeBomb(p, to[0], to[1], { fromX: px, fromY: py, t: 0, dur: THROW.flightBase + THROW.flightPerCell * dist });
    p.throwCharges = 0;
    this.events.push({ t: "bombThrown", x: px, y: py, toX: to[0], toY: to[1], owner: p.id });
    return true;
  }

  /** Bombes télécommandées au sol de ce joueur (en vol : pas encore). */
  remoteBombsOf(p: PlayerState): BombState[] {
    const out: BombState[] = [];
    for (const b of this.bombs.values()) if (b.remote && b.ownerId === p.id && !b.flight) out.push(b);
    return out;
  }

  /**
   * « BOUM » : fait sauter les bombes télécommandées du joueur (via detonate,
   * comme toutes les explosions). Rien si le joueur n'en a pas : impossible
   * d'utiliser une capacité absente ou déjà consommée.
   */
  tryRemote(p: PlayerState): boolean {
    if (!p.alive) return false;
    const list = this.remoteBombsOf(p).filter((b) => b.fuseTotal - b.fuse >= REMOTE.armDelay - 1e-9);
    if (!list.length) return false;
    list.sort((a, b) => a.id - b.id);
    for (const b of list) {
      if (!this.bombs.has(b.id)) continue; // déjà partie dans la chaîne d'une autre
      this.events.push({ t: "remoteDetonate", player: p.id, x: b.tx, y: b.ty });
      this.detonate(b);
    }
    return true;
  }

  /** Une bombe télécommandée redevient normale (poseur éliminé, fin de manche). */
  private defuseRemote(b: BombState): void {
    if (!b.remote) return;
    b.remote = false;
    b.fuse = Math.min(b.fuse, this.bombRules.fuse * this.fuseMul);
    b.fuseTotal = Math.max(b.fuse, 0.01);
  }

  tryShield(p: PlayerState): boolean {
    if (!p.alive || p.shieldCharges <= 0 || p.shieldTime > 0) return false;
    p.shieldCharges--;
    p.shieldTime = RULES.shieldDuration;
    this.events.push({ t: "shieldOn", player: p.id });
    return true;
  }

  private updateBombPassability(): void {
    for (const b of this.bombs.values()) {
      if (b.passable.length === 0) continue;
      b.passable = b.passable.filter((id) => {
        const p = this.players[id];
        if (!p.alive) return false;
        // on peut sortir de la case de la bombe qu'on vient de poser, mais dès
        // qu'on l'a quittée elle devient solide : impossible de la retraverser
        return Math.floor(p.x) === b.tx && Math.floor(p.y) === b.ty;
      });
    }
  }

  // ------------------------------------------------------ bombes & feu
  private updateBombs(): void {
    const toExplode: BombState[] = [];
    for (const b of this.bombs.values()) {
      if (b.flight) {
        // bombe lancée : le compte à rebours commence à l'atterrissage
        b.flight.t += DT;
        if (b.flight.t >= b.flight.dur - 1e-9) this.land(b);
        continue;
      }
      b.fuse -= DT;
      if (b.fuse <= 0) toExplode.push(b);
    }
    // ordre déterministe : par id
    toExplode.sort((a, b) => a.id - b.id);
    for (const b of toExplode) if (this.bombs.has(b.id)) this.detonate(b);
  }

  /** Atterrissage d'une bombe lancée. */
  private land(b: BombState): void {
    b.flight = undefined;
    const g = this.grid;
    const i = g.idx(b.tx, b.ty);
    // la case d'arrivée est réservée pendant le vol (canHoldBomb) ; si elle est devenue
    // un mur entre-temps (mort subite), la bombe saute à l'impact
    if (g.tiles[i] !== TILE.FLOOR || g.bombAt[i] >= 0) {
      this.events.push({ t: "bombLanded", x: b.tx, y: b.ty, owner: b.ownerId });
      if (g.bombAt[i] < 0) this.detonate(b);
      else {
        // (impossible en pratique) case déjà occupée : la bombe est rendue au joueur
        this.bombs.delete(b.id);
        const o = this.players[b.ownerId];
        if (o) o.activeBombs = Math.max(0, o.activeBombs - 1);
      }
      return;
    }
    this.groundBomb(b);
    this.events.push({ t: "bombLanded", x: b.tx, y: b.ty, owner: b.ownerId });
  }

  /**
   * Cases que touchera l'explosion d'une bombe posée en (tx, ty) — mêmes
   * règles que detonate(), sans rien modifier (alerte visuelle, IA…).
   */
  blastCells(tx: number, ty: number, range: number): number[] {
    const g = this.grid;
    const out = [g.idx(tx, ty)];
    for (const [dx, dy] of DIRS) {
      for (let i = 1; i <= range; i++) {
        const x = tx + dx * i;
        const y = ty + dy * i;
        const t = g.tile(x, y);
        if (t === TILE.WALL) break;
        const idx = g.idx(x, y);
        out.push(idx);
        if (t === TILE.BLOCK || g.bombAt[idx] >= 0) break;
        const bo = g.bonusAt[idx];
        if (bo >= 0 && (this.bonuses.get(bo)?.invuln ?? 1) <= 0) break;
      }
    }
    return out;
  }

  /** Fait exploser une bombe et, en chaîne, toutes celles touchées. */
  detonate(first: BombState): void {
    const queue: BombState[] = [first];
    let chain = 0;
    while (queue.length) {
      const b = queue.shift()!;
      if (!this.bombs.has(b.id)) continue;
      this.bombs.delete(b.id);
      const g = this.grid;
      g.bombAt[g.idx(b.tx, b.ty)] = -1;
      const owner = this.players[b.ownerId];
      if (owner) owner.activeBombs = Math.max(0, owner.activeBombs - 1);

      // zone de décharge calculée AVANT l'explosion (une caisse cassée par cette bombe arrête quand même la décharge)
      const shockZone = b.elec ? this.shockCells(b.tx, b.ty, b.range) : null;
      const frostZone = b.freeze ? this.shockCells(b.tx, b.ty, b.range, FREEZE.radius) : null;
      // nuage toxique : exactement les cases touchées par l'explosion (calculées avant)
      const gasZone = b.toxic ? this.blastCells(b.tx, b.ty, b.range) : null;
      // réaction en chaîne : zone d'influence calculée avant que l'explosion casse les caisses
      const chainReach = b.chainDepth !== undefined && b.chainDepth < CHAIN.maxDepth ? this.chainReach(b.tx, b.ty) : null;
      let cells = 1;
      this.setFire(b.tx, b.ty, FIRE.CENTER, b.ownerId);
      for (const [dx, dy, bit] of DIRS) {
        // bit du bras qui « revient » vers le centre
        const backBit = bit === 1 ? 2 : bit === 2 ? 1 : bit === 4 ? 8 : 4;
        for (let i = 1; i <= b.range; i++) {
          const x = b.tx + dx * i;
          const y = b.ty + dy * i;
          const t = g.tile(x, y);
          if (t === TILE.WALL) break;
          const idx = g.idx(x, y);
          const isLast = i === b.range;
          if (t === TILE.BLOCK) {
            this.destroyBlock(x, y, b.ownerId);
            this.setFire(x, y, backBit, b.ownerId);
            cells++;
            break;
          }
          const other = g.bombAt[idx];
          if (other >= 0) {
            const ob = this.bombs.get(other);
            if (ob) {
              queue.push(ob);
              chain++;
            }
            this.setFire(x, y, backBit, b.ownerId);
            cells++;
            break;
          }
          const bonusId = g.bonusAt[idx];
          if (bonusId >= 0) {
            const bonus = this.bonuses.get(bonusId);
            if (bonus && bonus.invuln <= 0) {
              this.removeBonus(bonus);
              this.events.push({ t: "bonusBurned", x, y });
              this.setFire(x, y, backBit, b.ownerId);
              cells++;
              break;
            }
          }
          this.setFire(x, y, isLast ? backBit : backBit | bit, b.ownerId);
          cells++;
        }
      }
      if (shockZone) this.discharge(b, shockZone);
      if (frostZone) this.frostBlast(b, frostZone);
      if (gasZone) this.addToxicZone(b, gasZone);
      if (chainReach) this.propagateChain(b, chainReach, queue);
      this.events.push(b.big ? { t: "explode", x: b.tx, y: b.ty, owner: b.ownerId, cells, chain, big: true } : { t: "explode", x: b.tx, y: b.ty, owner: b.ownerId, cells, chain });
    }
  }

  /**
   * Cases touchées par la décharge d'une bombe électrique : la croix de
   * l'explosion + les cases à SHOCK.radius pas au plus du centre (la décharge
   * contourne les coins mais s'arrête aux murs et aux caisses).
   */
  shockCells(tx: number, ty: number, range: number, radius: number = SHOCK.radius): number[] {
    const g = this.grid;
    const set = new Set(this.blastCells(tx, ty, range));
    const start = g.idx(tx, ty);
    const dist = new Map<number, number>([[start, 0]]);
    const q = [start];
    while (q.length) {
      const c = q.shift()!;
      const d = dist.get(c)!;
      set.add(c);
      if (d >= radius) continue;
      const x = c % g.w;
      const y = (c - x) / g.w;
      for (const [dx, dy] of DIRS) {
        const nx = x + dx;
        const ny = y + dy;
        const t = g.tile(nx, ny);
        if (t === TILE.WALL || t === TILE.BLOCK) continue;
        const n = g.idx(nx, ny);
        if (dist.has(n)) continue;
        dist.set(n, d + 1);
        q.push(n);
      }
    }
    return [...set];
  }

  /**
   * Décharge électrique (séparée des dégâts) : paralyse les joueurs touchés.
   * Respecte les équipes (coéquipiers du poseur épargnés ; le poseur, lui,
   * n'est pas protégé), le bouclier, et ne se cumule jamais.
   */
  private discharge(b: BombState, cells: number[]): void {
    const g = this.grid;
    const zone = new Set(cells);
    this.events.push({ t: "shock", x: b.tx, y: b.ty, owner: b.ownerId, cells });
    for (const p of this.players) {
      if (!p.alive || !zone.has(g.idx(Math.floor(p.x), Math.floor(p.y)))) continue;
      if (this.sameTeam(p.id, b.ownerId)) continue;
      if (p.shieldTime > 0) {
        this.events.push({ t: "shieldBlocked", player: p.id });
        continue;
      }
      if (p.stunTime > 0 || p.stunImmune > 0) continue; // pas de cumul, pas de paralysie en boucle
      this.stun(p, b.ownerId, SHOCK.stun);
    }
  }

  /**
   * Souffle glacé (séparé des dégâts) : ralentit les joueurs touchés.
   * Mêmes règles que la décharge : coéquipiers épargnés, poseur non protégé,
   * bouclier = protégé, pas de cumul ni de prolongation.
   */
  private frostBlast(b: BombState, cells: number[]): void {
    const g = this.grid;
    const zone = new Set(cells);
    this.events.push({ t: "frost", x: b.tx, y: b.ty, owner: b.ownerId, cells });
    for (const p of this.players) {
      if (!p.alive || !zone.has(g.idx(Math.floor(p.x), Math.floor(p.y)))) continue;
      if (this.sameTeam(p.id, b.ownerId)) continue;
      if (p.shieldTime > 0) {
        this.events.push({ t: "shieldBlocked", player: p.id });
        continue;
      }
      if (p.slowTime > 0 || p.slowImmune > 0) continue; // ne prolonge jamais un gel en cours
      this.slow(p, b.ownerId, FREEZE.duration);
    }
  }

  /** Ralentit un joueur (durée bornée ; se termine toute seule dans updatePlayer). */
  slow(p: PlayerState, by: number, dur: number): void {
    p.slowTime = Math.min(FREEZE.duration, Math.max(0, dur));
    this.events.push({ t: "frozen", player: p.id, by, dur: p.slowTime });
  }

  /**
   * Zone d'influence d'une réaction en chaîne : case → distance (pas), jusqu'à
   * CHAIN.radius, en contournant les coins ; murs et caisses bloquent.
   */
  chainReach(tx: number, ty: number): Map<number, number> {
    const g = this.grid;
    const start = g.idx(tx, ty);
    const dist = new Map<number, number>([[start, 0]]);
    const q = [start];
    while (q.length) {
      const c = q.shift()!;
      const d = dist.get(c)!;
      if (d >= CHAIN.radius) continue;
      const x = c % g.w;
      const y = (c - x) / g.w;
      for (const [dx, dy] of DIRS) {
        const t = g.tile(x + dx, y + dy);
        if (t === TILE.WALL || t === TILE.BLOCK) continue;
        const n = g.idx(x + dx, y + dy);
        if (dist.has(n)) continue;
        dist.set(n, d + 1);
        q.push(n);
      }
    }
    return dist;
  }

  /**
   * Déclenchement CENTRALISÉ de la réaction en chaîne : les bombes au sol
   * dans la zone sont programmées en cascade (la plus proche d'abord). Une
   * bombe n'est jamais retardée, jamais re-programmée plus tard, jamais
   * traitée deux fois ; celles qui sautent déjà dans cette explosion sont ignorées.
   */
  private propagateChain(b: BombState, reach: Map<number, number>, exploding: BombState[]): void {
    const g = this.grid;
    const busy = new Set(exploding.map((q) => q.id));
    const targets: { o: BombState; d: number }[] = [];
    for (const o of this.bombs.values()) {
      if (o.flight || busy.has(o.id)) continue; // en vol : intouchable ; déjà en train de sauter : ignorée
      const d = reach.get(g.idx(o.tx, o.ty));
      if (d === undefined || d === 0) continue;
      if (o.chainArmed) continue; // déjà déclenchée par une chaîne : jamais traitée deux fois
      targets.push({ o, d });
    }
    targets.sort((p, q) => p.d - q.d || p.o.id - q.o.id);
    let rank = 0;
    for (const { o } of targets.slice(0, CHAIN.maxLinks)) {
      rank++;
      const delay = CHAIN.step * rank;
      if (delay < o.fuse) o.fuse = delay; // on ne fait qu'avancer une explosion
      o.chainArmed = true;
      const depth = b.chainDepth! + 1;
      if (o.chainDepth === undefined || depth < o.chainDepth) o.chainDepth = depth;
      this.events.push({ t: "chainLink", x: b.tx, y: b.ty, toX: o.tx, toY: o.ty, delay: o.fuse });
    }
  }

  /** Pose un nuage toxique (effet indépendant, durée fixe, jamais prolongé). */
  private addToxicZone(b: BombState, cells: number[]): void {
    const g = this.grid;
    // pas de gaz dans les murs (les caisses cassées par l'explosion redeviennent du sol)
    const list = cells.filter((i) => g.tiles[i] !== TILE.WALL);
    this.toxicZones.push({ id: this.nextId++, owner: b.ownerId, cells: list, timeLeft: TOXIC.duration, duration: TOXIC.duration });
    while (this.toxicZones.length > TOXIC.maxZones) this.toxicZones.shift();
    this.events.push({ t: "gas", x: b.tx, y: b.ty, owner: b.ownerId, cells: list });
  }

  /** Propriétaire d'un nuage hostile pour `p` sur la case `i` (le plus récent), ou null. */
  hostileGasAt(p: { id: number }, i: number): number | null {
    for (let k = this.toxicZones.length - 1; k >= 0; k--) {
      const z = this.toxicZones[k];
      if (z.cells.includes(i) && !this.sameTeam(p.id, z.owner)) return z.owner;
    }
    return null;
  }

  /** Une case est-elle sous un nuage toxique (peu importe l'équipe) ? */
  gasAt(i: number): boolean {
    return this.toxicZones.some((z) => z.cells.includes(i));
  }

  /**
   * Nuages toxiques : durée, doses (fréquence limitée), élimination à la
   * dose fatale, récupération hors du nuage. Les éliminés ne prennent rien.
   */
  private updateToxic(): void {
    for (const z of this.toxicZones) z.timeLeft -= DT;
    if (this.toxicZones.some((z) => z.timeLeft <= 0)) this.toxicZones = this.toxicZones.filter((z) => z.timeLeft > 0);
    const g = this.grid;
    for (const p of this.players) {
      if (!p.alive) continue;
      const owner = this.toxicZones.length ? this.hostileGasAt(p, g.idx(Math.floor(p.x), Math.floor(p.y))) : null;
      if (owner !== null) {
        p.toxRecover = 0;
        if (p.shieldTime > 0) continue; // bouclier : pas de dose
        if (p.toxTick > 0) {
          p.toxTick = Math.max(0, p.toxTick - DT);
          continue;
        }
        p.toxDose++;
        p.toxTick = TOXIC.doseEvery;
        this.events.push({ t: "poisoned", player: p.id, dose: p.toxDose });
        if (p.toxDose >= TOXIC.lethalDoses) this.kill(p, owner);
      } else {
        // hors du nuage : la prochaine entrée redonne une dose, et on récupère doucement
        if (p.toxTick > 0) p.toxTick = Math.max(0, p.toxTick - DT);
        if (p.toxDose > 0) {
          p.toxRecover += DT;
          if (p.toxRecover >= TOXIC.recoverEvery) {
            p.toxDose--;
            p.toxRecover = 0;
          }
        } else p.toxRecover = 0;
      }
    }
  }

  /**
   * Fin de manche : bonus restés sur la carte supprimés, capacités et effets
   * de tous les joueurs effacés, nuages toxiques enlevés, bombes
   * télécommandées redevenues normales. Plus aucune apparition.
   */
  endOfRoundCleanup(): void {
    for (const b of [...this.bonuses.values()]) this.removeBonus(b);
    for (const p of this.players) clearAbilities(p);
    for (const b of this.bombs.values()) this.defuseRemote(b);
    this.clearToxic();
    this.specials.disabled = true;
  }

  /** Fin de manche : plus aucun nuage, plus de doses. */
  clearToxic(): void {
    this.toxicZones = [];
    for (const p of this.players) {
      p.toxDose = 0;
      p.toxTick = 0;
      p.toxRecover = 0;
    }
  }

  /** Paralyse un joueur (durée bornée ; se termine toute seule dans updatePlayer). */
  stun(p: PlayerState, by: number, dur: number): void {
    p.stunTime = Math.min(SHOCK.stun, Math.max(0, dur));
    p.moving = false;
    p.slideX = p.slideY = 0;
    this.events.push({ t: "stunned", player: p.id, by, dur: p.stunTime });
  }

  setFire(x: number, y: number, shape: number, owner: number): void {
    const g = this.grid;
    const i = g.idx(x, y);
    if (g.fire[i] <= 0) g.fireShape[i] = 0;
    g.fire[i] = this.bombRules.fireDuration;
    g.fireShape[i] |= shape;
    g.fireOwner[i] = owner;
  }

  destroyBlock(x: number, y: number, by: number): void {
    const g = this.grid;
    const i = g.idx(x, y);
    g.tiles[i] = TILE.FLOOR;
    if (this.players[by]) this.players[by].stats.blocksDestroyed++;
    this.events.push({ t: "blockDestroyed", x, y });
    // butin : tiré maintenant (core/loot.ts) ; un bonus déjà placé (tests, éditeur) est respecté
    // (filon d'or de la Ruée vers l'or : que de l'or, pas de bonus)
    if (this.gold && g.veins.has(i)) g.hiddenBonus[i] = null;
    else if (g.hiddenBonus[i]) this.loot.record(g.hiddenBonus[i]!, x, y);
    else g.hiddenBonus[i] = this.loot.roll(this.rng, x, y, this.bonuses.size, this.bonusBoost);
    const hidden = g.hiddenBonus[i];
    // fin de manche : plus aucun bonus n'apparaît (même d'une caisse qui saute encore)
    if (hidden && this.phase !== "playing") g.hiddenBonus[i] = null;
    else if (hidden) {
      g.hiddenBonus[i] = null;
      const bonus: BonusState = {
        id: this.nextId++,
        type: hidden,
        tx: x,
        ty: y,
        invuln: this.bombRules.fireDuration + 0.05,
        age: 0,
      };
      this.bonuses.set(bonus.id, bonus);
      g.bonusAt[i] = bonus.id;
      this.events.push({ t: "bonusSpawn", x, y, type: hidden });
    }
    // Ruée vers l'or : une caisse sans bonus peut lâcher une pépite
    this.gold?.onBlockBroken(x, y, !!hidden);
  }

  private updateFire(): void {
    const g = this.grid;
    for (let i = 0; i < g.fire.length; i++) {
      if (g.fire[i] > 0) {
        g.fire[i] -= DT;
        if (g.fire[i] <= 0) {
          g.fire[i] = 0;
          g.fireShape[i] = 0;
          g.fireOwner[i] = -1;
        }
      }
    }
  }

  // ------------------------------------------------------------- bonus
  private updateBonuses(): void {
    for (const b of this.bonuses.values()) {
      b.age += DT;
      if (b.invuln > 0) b.invuln -= DT;
    }
  }

  private removeBonus(b: BonusState): void {
    this.bonuses.delete(b.id);
    this.grid.bonusAt[this.grid.idx(b.tx, b.ty)] = -1;
  }

  private checkPickups(): void {
    const g = this.grid;
    for (const p of this.players) {
      if (!p.alive) continue;
      const [tx, ty] = this.playerTile(p);
      const id = g.bonusAt[g.idx(tx, ty)];
      if (id < 0) continue;
      const bonus = this.bonuses.get(id);
      if (!bonus || bonus.invuln > 0.2) continue;
      const def = BONUSES[bonus.type];
      if (!def) {
        // type inconnu (ancienne version, donnée abîmée) : on l'enlève sans rien donner
        this.removeBonus(bonus);
        continue;
      }
      if (def.special) {
        const why = refuseReason(p, bonus.type);
        if (why) {
          // capacité déjà là ou réserve pleine : le bonus RESTE sur la carte (rien de perdu ni remplacé)
          if (this.refused.get(p.id) !== bonus.id) {
            this.refused.set(p.id, bonus.id);
            this.events.push({ t: "bonusRefused", player: p.id, type: bonus.type, reason: why, x: tx, y: ty });
          }
          continue;
        }
      }
      def.apply(p);
      p.stats.bonusesPicked++;
      this.removeBonus(bonus);
      this.events.push({ t: "bonusPicked", x: tx, y: ty, type: bonus.type, player: p.id });
    }
  }

  // ------------------------------------------------------- éliminations
  /** Touché = la case qui contient le centre du personnage est en feu.
   *  Règle simple, déterministe et cohérente avec ce que l'on voit. */
  private checkDeaths(): void {
    const g = this.grid;
    for (const p of this.players) {
      if (!p.alive) continue;
      const [tx, ty] = this.playerTile(p);
      const i = g.idx(tx, ty);
      if (g.fire[i] <= 0) continue;
      if (p.shieldTime > 0) {
        if (g.fire[i] > this.bombRules.fireDuration - DT * 1.5)
          this.events.push({ t: "shieldBlocked", player: p.id });
        continue;
      }
      // Patate chaude : les bombes étourdissent, elles n'éliminent pas
      if (this.potato) {
        if (p.stunTime <= 0 && p.stunImmune <= 0) this.stun(p, g.fireOwner[i], POTATO_RULES.stun);
        continue;
      }
      // équipes : pas de tir ami (ses propres bombes restent dangereuses)
      if (this.sameTeam(p.id, g.fireOwner[i])) continue;
      this.kill(p, g.fireOwner[i]);
    }
  }

  kill(p: PlayerState, killer: number): void {
    if (!p.alive) return;
    // Aventure : le boss perd un cœur au lieu d'être éliminé
    if (this.adv?.absorb(p, killer)) return;
    p.alive = false;
    p.moving = false;
    p.deathTime = this.time;
    p.killedBy = killer;
    // capacités non utilisées et effets subis : effacés (système commun)
    clearAbilities(p);
    // ses bombes télécommandées redeviennent des bombes normales
    for (const b of this.bombs.values()) if (b.remote && b.ownerId === p.id) this.defuseRemote(b);
    p.stats.survivalTime = this.time;
    if (killer >= 0 && killer !== p.id) this.players[killer].stats.kills++;
    this.events.push({ t: "playerDied", player: p.id, killer, x: p.x, y: p.y });
    this.hill?.onDeath(p);
    this.gold?.onDeath(p);
  }

  // ------------------------------------------------------- mort subite
  private buildSuddenDeathOrder(): void {
    const { w, h } = this.grid;
    let x0 = 1, y0 = 1, x1 = w - 2, y1 = h - 2;
    const out: [number, number][] = [];
    while (x0 <= x1 && y0 <= y1) {
      for (let x = x0; x <= x1; x++) out.push([x, y0]);
      for (let y = y0 + 1; y <= y1; y++) out.push([x1, y]);
      if (y1 > y0) for (let x = x1 - 1; x >= x0; x--) out.push([x, y1]);
      if (x1 > x0) for (let y = y1 - 1; y > y0; y--) out.push([x0, y]);
      x0++; y0++; x1--; y1--;
    }
    this.sdOrder = out.filter(([x, y]) => this.grid.tile(x, y) !== TILE.WALL && !this.grid.isHazard(x, y));
  }

  private updateSuddenDeath(): void {
    if (this.mode.suddenDeath === false || this.adv) return;
    if (!this.suddenDeath && this.timeLeft <= RULES.suddenDeathAt) {
      this.suddenDeath = true;
      this.events.push({ t: "suddenDeath" });
    }
    if (this.suddenDeath && this.phase === "playing") {
      this.sdTimer -= DT;
      while (this.sdTimer <= 0 && this.sdIndex < this.sdOrder.length) {
        this.sdTimer += RULES.suddenDeathInterval;
        const [x, y] = this.sdOrder[this.sdIndex++];
        this.pendingDrops.push([x, y, RULES.suddenDeathWarn]);
        this.events.push({ t: "wallWarn", x, y });
      }
    }
    for (let k = this.pendingDrops.length - 1; k >= 0; k--) {
      const d = this.pendingDrops[k];
      d[2] -= DT;
      if (d[2] <= 0) {
        this.pendingDrops.splice(k, 1);
        this.dropWall(d[0], d[1]);
      }
    }
  }

  // ------------------------------------------------- outils (mode Chaos)
  /** Case libre : sol praticable, sans bloc, bombe, bonus ni joueur. */
  isFreeCell(x: number, y: number, avoidPlayers = true): boolean {
    const g = this.grid;
    if (g.blocksMove(x, y)) return false;
    const i = g.idx(x, y);
    if (g.bombAt[i] >= 0 || g.bonusAt[i] >= 0) return false;
    if (avoidPlayers && this.players.some((p) => p.alive && Math.floor(p.x) === x && Math.floor(p.y) === y)) return false;
    return true;
  }

  /** Tire au sort jusqu'à n cases libres (déterministe : rng de la partie). */
  randomFreeCells(n: number, avoidPlayers = true): [number, number][] {
    const all: [number, number][] = [];
    for (let y = 1; y < this.grid.h - 1; y++)
      for (let x = 1; x < this.grid.w - 1; x++) if (this.isFreeCell(x, y, avoidPlayers)) all.push([x, y]);
    return this.rng.shuffle(all).slice(0, n);
  }

  /** Bombe « neutre » (sans propriétaire) posée par le jeu. */
  spawnNeutralBomb(tx: number, ty: number, fuse: number, range: number): boolean {
    const g = this.grid;
    const i = g.idx(tx, ty);
    if (g.bombAt[i] >= 0 || g.blocksMove(tx, ty)) return false;
    const bomb: BombState = { id: this.nextId++, ownerId: -1, tx, ty, fuse, fuseTotal: fuse, range, passable: [] };
    // un joueur debout dessus peut en sortir
    for (const p of this.players) if (p.alive && Math.floor(p.x) === tx && Math.floor(p.y) === ty) bomb.passable.push(p.id);
    this.bombs.set(bomb.id, bomb);
    g.bombAt[i] = bomb.id;
    this.events.push({ t: "bombPlaced", x: tx, y: ty, owner: -1 });
    return true;
  }

  /** Fait apparaître un bonus visible sur une case libre. */
  spawnBonus(type: string, tx: number, ty: number): boolean {
    const g = this.grid;
    const i = g.idx(tx, ty);
    if (g.bonusAt[i] >= 0 || g.blocksMove(tx, ty)) return false;
    const bonus: BonusState = { id: this.nextId++, type, tx, ty, invuln: 0.3, age: 0 };
    this.bonuses.set(bonus.id, bonus);
    g.bonusAt[i] = bonus.id;
    this.events.push({ t: "bonusSpawn", x: tx, y: ty, type });
    return true;
  }

  /** Met le feu à une case (événements Chaos) : brûle blocs, bonus et déclenche les bombes. */
  ignite(x: number, y: number, breakBlocks: boolean): void {
    const g = this.grid;
    const t = g.tile(x, y);
    if (t === TILE.WALL) return;
    if (t === TILE.BLOCK) {
      if (!breakBlocks) return;
      this.destroyBlock(x, y, -1);
    }
    const i = g.idx(x, y);
    const bo = g.bonusAt[i];
    if (bo >= 0) {
      const bonus = this.bonuses.get(bo);
      if (bonus && bonus.invuln <= 0) {
        this.removeBonus(bonus);
        this.events.push({ t: "bonusBurned", x, y });
      }
    }
    const b = g.bombAt[i];
    if (b >= 0) {
      const bomb = this.bombs.get(b);
      if (bomb) bomb.fuse = Math.min(bomb.fuse, DT);
    }
    this.setFire(x, y, FIRE.CENTER, -1);
  }

  // ------------------------------------------------------- cheminées
  /** Temps (s) avant la prochaine éruption d'une cheminée. */
  ventTimeLeft(v: [number, number, number]): number {
    const P = RULES.ventPeriod;
    const phase = (((this.time + v[2]) % P) + P) % P;
    return P - phase;
  }

  /** Cases touchées par l'éruption d'une cheminée (elle + ses 4 voisines libres). */
  ventCells(x: number, y: number): [number, number][] {
    const out: [number, number][] = [[x, y]];
    for (const [dx, dy] of DIRS) {
      const nx = x + dx;
      const ny = y + dy;
      if (!this.grid.isSolid(nx, ny)) out.push([nx, ny]);
    }
    return out;
  }

  private updateVents(): void {
    if (this.phase !== "playing" || !this.vents.length) return;
    for (const v of this.vents) {
      if (this.grid.terrainAt(v[0], v[1]) !== TERRAIN.VENT) continue; // recouverte par la mort subite
      const left = this.ventTimeLeft(v);
      if (left <= RULES.ventWarn && left + DT > RULES.ventWarn) this.events.push({ t: "ventWarn", x: v[0], y: v[1] });
      const cycle = Math.floor((this.time + v[2]) / RULES.ventPeriod);
      const prevCycle = Math.floor((this.time - DT + v[2]) / RULES.ventPeriod);
      if (cycle !== prevCycle && this.time > 1) {
        // éruption : flammes sans propriétaire, déclenche les bombes touchées
        const g = this.grid;
        for (const [cx, cy] of this.ventCells(v[0], v[1])) {
          this.setFire(cx, cy, FIRE.CENTER, -1);
          const b = g.bombAt[g.idx(cx, cy)];
          if (b >= 0) {
            const bomb = this.bombs.get(b);
            if (bomb) bomb.fuse = Math.min(bomb.fuse, DT);
          }
        }
        this.events.push({ t: "eruption", x: v[0], y: v[1] });
      }
    }
  }

  /** Murs de mort subite à venir dans `horizon` secondes : [x, y, délai]. */
  upcomingDrops(horizon: number): [number, number, number][] {
    const out: [number, number, number][] = [];
    if (this.mode.suddenDeath === false || this.adv) return out;
    if (!this.suddenDeath && this.timeLeft - horizon > RULES.suddenDeathAt) return out;
    const startIn = this.suddenDeath ? Math.max(0, this.sdTimer) : this.timeLeft - RULES.suddenDeathAt;
    for (let k = this.sdIndex; k < this.sdOrder.length; k++) {
      const t = startIn + (k - this.sdIndex) * RULES.suddenDeathInterval + RULES.suddenDeathWarn;
      if (t > horizon) break;
      out.push([this.sdOrder[k][0], this.sdOrder[k][1], t]);
    }
    return out;
  }

  private dropWall(x: number, y: number): void {
    const g = this.grid;
    const i = g.idx(x, y);
    g.tiles[i] = TILE.WALL;
    g.terrain[i] = TERRAIN.NONE;
    g.hiddenBonus[i] = null;
    g.fire[i] = 0;
    g.fireShape[i] = 0;
    const b = g.bombAt[i];
    if (b >= 0) {
      const bomb = this.bombs.get(b);
      if (bomb) {
        this.bombs.delete(b);
        const owner = this.players[bomb.ownerId];
        if (owner) owner.activeBombs = Math.max(0, owner.activeBombs - 1);
      }
      g.bombAt[i] = -1;
    }
    const bo = g.bonusAt[i];
    if (bo >= 0) {
      const bonus = this.bonuses.get(bo);
      if (bonus) this.removeBonus(bonus);
    }
    for (const p of this.players) {
      if (p.alive && Math.floor(p.x) === x && Math.floor(p.y) === y) this.kill(p, -1);
    }
    this.events.push({ t: "wallDrop", x, y });
  }

  // ------------------------------------------------------- fin de match
  private updateEnd(): void {
    // entraînement : pas de fin de partie
    if (this.mode.endless) return;
    if (this.phase === "playing") {
      // Aventure : la fin vient de l'objectif (réussi ou raté)
      if (this.adv) {
        if (this.adv.done) {
          this.endOfRoundCleanup();
          this.phase = "ending";
          this.endTimer = RULES.endDelay;
        }
        return;
      }
      // Roi de la colline : on réapparaît, la partie se joue aux points
      const done = this.hill ? this.hill.reached || this.timeLeft <= 0 : this.gold ? this.timeLeft <= 0 : this.sidesLeft <= 1 || this.timeLeft <= 0;
      if (done) {
        this.endOfRoundCleanup();
        this.phase = "ending";
        this.endTimer = RULES.endDelay;
      }
    } else if (this.phase === "ending") {
      this.endTimer -= DT;
      if (this.endTimer <= 0) this.finish();
    }
  }

  /**
   * Classement RÉEL de la partie (pas l'ordre d'affichage) : les survivants
   * d'abord, puis les morts du dernier au premier tombé. Morts au même
   * instant = ex aequo (ils partagent la meilleure des deux places).
   * `decided` : place définitive (un joueur encore en vie ne l'est qu'à la fin).
   */
  standings(): { id: number; place: number; alive: boolean; decided: boolean }[] {
    const over = this.phase === "over";
    const hill = this.hill ?? this.gold;
    if (hill) {
      // Domination / Ruée vers l'or : classement aux points (égalité = même place), connu à la fin
      const ranked = [...this.players].sort((a, b) => hill.points(b.id) - hill.points(a.id) || a.id - b.id);
      let place = 1;
      return ranked.map((p, i) => {
        if (i > 0 && hill.points(ranked[i - 1].id) !== hill.points(p.id)) place = i + 1;
        return { id: p.id, place, alive: p.alive, decided: over };
      });
    }
    if (this.teams) {
      // Équipes : les gagnants partagent la 1re place, les perdants la suivante ; connu à la fin
      const up = (id: number) => (over && this.winnerId < 0 ? true : over ? this.teams![id] === this.teams![this.winnerId] : this.players.some((p) => p.alive && this.teams![p.id] === this.teams![id]));
      const wins = this.players.filter((p) => up(p.id)).length;
      return [...this.players]
        .sort((a, b) => Number(up(b.id)) - Number(up(a.id)) || this.teams![a.id] - this.teams![b.id] || a.id - b.id)
        .map((p) => ({ id: p.id, place: up(p.id) ? 1 : wins + 1, alive: p.alive, decided: over }));
    }
    const ranked = [...this.players].sort((a, b) => {
      if (a.alive !== b.alive) return a.alive ? -1 : 1;
      if (a.alive) return a.id - b.id;
      return b.deathTime - a.deathTime || a.id - b.id;
    });
    let place = 1;
    return ranked.map((p, i) => {
      const prev = ranked[i - 1];
      if (i > 0 && !(prev.alive && p.alive) && !(!prev.alive && !p.alive && prev.deathTime === p.deathTime)) place = i + 1;
      return { id: p.id, place, alive: p.alive, decided: over || !p.alive };
    });
  }

  private finish(): void {
    this.phase = "over";
    this.endOfRoundCleanup();
    const alive = this.players.filter((p) => p.alive);
    for (const p of alive) p.stats.survivalTime = this.time;
    this.winnerId = this.adv ? (this.adv.won ? 0 : -1) : this.hill ? this.hill.leader() : this.gold ? this.gold.leader() : alive.length && this.sidesLeft === 1 ? alive[0].id : -1;
    for (const st of this.standings()) this.players[st.id].place = st.place;
    this.events.push({ t: "matchEnd", winner: this.winnerId });
  }
}
