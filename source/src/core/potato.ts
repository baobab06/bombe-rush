/**
 * Mode « Patate chaude ».
 *
 * - Une patate brûlante est donnée à un joueur au hasard. Il la passe à un
 *   autre EN LE TOUCHANT (il court un peu plus vite que les autres).
 * - Quand la mèche est finie, la patate explose : celui qui la tient est
 *   éliminé (l'élimination compte pour celui qui la lui a donnée). Une nouvelle
 *   patate arrive peu après, avec une mèche plus courte. Le dernier gagne.
 * - Les bombes ne tuent pas : elles ÉTOURDISSENT (idéal pour rattraper ou
 *   semer quelqu'un). Le bouclier empêche de recevoir la patate.
 *
 * Déterministe (rng de la partie), recopié dans les instantanés.
 */
import type { Match } from "./match";
import { DIRS } from "./grid";
import { DT } from "./rules";
import { TILE } from "./types";

export const POTATO_RULES = {
  /** attente avant la première patate, puis entre deux patates (s) */
  firstDelay: 2,
  nextDelay: 2.5,
  /** durée de la mèche : 1re patate, 2e, puis toutes les suivantes (s) */
  fuses: [16, 13, 11],
  /** toute première partie du joueur */
  introFuses: [12, 10],
  /** vitesse de celui qui la tient */
  speed: 1.15,
  /** distance (cases) à laquelle on touche l'autre */
  reach: 0.8,
  /** on ne peut pas la rendre tout de suite à celui qui vient de la donner (s) */
  noBack: 1.5,
  /** celui qui la reçoit la garde au moins ce temps (s) : à trois collés, elle tournait à chaque image */
  minHold: 0.6,
  /** étourdissement par une bombe (s) */
  stun: 0.9,
  /** part des caisses retirées au départ */
  openUp: 0.6,
} as const;

export class PotatoState {
  /** joueur qui tient la patate (-1 = personne) */
  holder = -1;
  /** celui qui la lui a donnée (-1 = le jeu) */
  from = -1;
  fuse = 0;
  total = 1;
  /** temps avant la prochaine patate */
  wait: number = POTATO_RULES.firstDelay;
  /** temps pendant lequel on ne peut pas la rendre à `from` */
  noBack = 0;
  round = 0;

  constructor(private m: Match) {
    const g = m.grid;
    const blocks: number[] = [];
    for (let i = 0; i < g.tiles.length; i++) if (g.tiles[i] === TILE.BLOCK) blocks.push(i);
    for (const i of m.rng.shuffle(blocks).slice(0, Math.round(blocks.length * POTATO_RULES.openUp))) this.clear(i);
    for (const p of m.players.slice(1)) this.connect(p.id);
  }

  private clear(i: number): void {
    this.m.grid.tiles[i] = TILE.FLOOR;
    this.m.grid.hiddenBonus[i] = null;
  }

  /** Ouvre le chemin le moins bouché entre le joueur 0 et le joueur `id` (personne n'est à l'abri derrière des caisses). */
  private connect(id: number): void {
    const g = this.m.grid;
    const at = (k: number) => g.idx(Math.floor(this.m.players[k].x), Math.floor(this.m.players[k].y));
    const goal = at(id);
    const cost = new Map<number, number>([[at(0), 0]]);
    const prev = new Map<number, number>();
    const buckets: number[][] = [[at(0)]];
    for (let d = 0; d < buckets.length; d++)
      for (const c of buckets[d] ?? []) {
        if (cost.get(c) !== d) continue;
        const x = c % g.w;
        const y = Math.floor(c / g.w);
        for (const [dx, dy] of DIRS) {
          const t = g.tile(x + dx, y + dy);
          if (t === TILE.WALL || g.isHazard(x + dx, y + dy)) continue;
          const n = g.idx(x + dx, y + dy);
          const nd = d + (t === TILE.BLOCK ? 6 : 1);
          if (nd < (cost.get(n) ?? Infinity)) {
            cost.set(n, nd);
            prev.set(n, c);
            (buckets[nd] ??= []).push(n);
          }
        }
      }
    for (let c: number | undefined = goal; c !== undefined; c = prev.get(c)) if (g.tiles[c] === TILE.BLOCK) this.clear(c);
  }

  /** Vitesse : le porteur court plus vite ; toute première partie, le joueur est nettement avantagé. */
  speedOf(id: number): number {
    if (this.m.config.adventure?.intro) return id !== 0 ? 0.92 : this.holder === 0 ? 1.4 : 1.15;
    return this.holder === id ? POTATO_RULES.speed : 1;
  }

  /** `id` peut-il recevoir la patate maintenant ? */
  canGive(id: number): boolean {
    const p = this.m.players[id];
    return !!p?.alive && id !== this.holder && p.shieldTime <= 0 && !(id === this.from && this.noBack > 0);
  }

  update(): void {
    const m = this.m;
    if (m.phase !== "playing") return;
    if (this.holder < 0) {
      this.wait -= DT;
      if (this.wait > 0) return;
      const alive = m.players.filter((p) => p.alive);
      if (alive.length < 2) return;
      const intro = !!m.config.adventure?.intro;
      const f = intro ? POTATO_RULES.introFuses : POTATO_RULES.fuses;
      this.holder = m.rng.shuffle(intro ? alive.filter((p) => p.id !== 0) : alive)[0].id;
      this.from = -1;
      this.noBack = 0;
      this.fuse = this.total = f[Math.min(this.round, f.length - 1)];
      this.round++;
      m.events.push({ t: "potatoNew", player: this.holder, fuse: this.fuse });
      return;
    }
    const h = m.players[this.holder];
    this.noBack = Math.max(0, this.noBack - DT);
    this.fuse -= DT;
    if (this.fuse <= 0 || !h.alive) {
      const by = this.from;
      this.holder = this.from = -1;
      this.fuse = 0;
      this.wait = POTATO_RULES.nextDelay;
      if (h.alive) {
        m.events.push({ t: "potatoBoom", player: h.id, x: h.x, y: h.y });
        m.kill(h, by);
      }
      return;
    }
    if (h.stunTime > 0) return;
    if (this.from >= 0 && this.noBack > POTATO_RULES.noBack - POTATO_RULES.minHold) return;
    // contact : le plus proche reçoit la patate
    let best = -1;
    let bd: number = POTATO_RULES.reach;
    for (const p of m.players) {
      if (!this.canGive(p.id)) continue;
      const d = Math.hypot(p.x - h.x, p.y - h.y);
      if (d < bd) {
        bd = d;
        best = p.id;
      }
    }
    if (best < 0) return;
    this.from = this.holder;
    this.holder = best;
    this.noBack = POTATO_RULES.noBack;
    // première partie : toujours le temps de la refiler
    if (best === 0 && m.config.adventure?.intro) this.fuse = Math.max(this.fuse, 6);
    m.events.push({ t: "potatoPass", from: this.from, to: best, x: m.players[best].x, y: m.players[best].y });
  }
}
