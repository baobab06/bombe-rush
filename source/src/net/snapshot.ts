/**
 * Instantanés d'état : le serveur autoritaire sérialise sa partie, le
 * client l'applique sur une copie locale (« miroir ») qui ne sert qu'à
 * l'affichage et à la prédiction de son propre déplacement.
 */
import { CHAOS_EVENTS } from "../core/chaos";
import type { Match } from "../core/match";
import type { MatchPhase, PlayerState, SimEvent } from "../core/types";

export interface Snapshot {
  tick: number;
  time: number;
  phase: MatchPhase;
  countdown: number;
  winnerId: number;
  suddenDeath: boolean;
  speedMul: number;
  players: PlayerState[];
  /** dernier numéro d'entrée traité, par joueur (réconciliation) */
  acks: number[];
  tiles: string;
  terrain: string;
  /** [idx, temps restant, forme, propriétaire] */
  fire: [number, number, number, number][];
  /** [..., vol : [deX, deY, t, durée] si la bombe est lancée et encore en l'air] */
  bombs: [number, number, number, number, number, number, number[], number, ([number, number, number, number] | null)?, number?, number?, number?, number?, number?, number?][];
  /** nuages toxiques : [id, propriétaire, cases, temps restant, durée] (absent = anciens serveurs) */
  toxic?: [number, number, number[], number, number][];
  bonuses: [number, string, number, number, number, number][];
  pending: [number, number, number][];
  chaos: { pending: [string, number, number[]] | null; active: [string, number, number[]][]; nextAt: number; fog: boolean; rangeBonus: number; fuseMul: number } | null;
  /** Roi de la colline : points, réapparitions en attente, joueur qui marque */
  hill?: { scores: number[]; respawn: number[]; holder: number; contested: boolean; site?: number; next?: number; moveIn?: number; siteCell?: number; nextCell?: number } | null;
  /** Ruée vers l'or : or de chacun, réapparitions, pépites [case, valeur], ruée finale */
  gold?: { scores: number[]; respawn: number[]; nuggets: [number, number][]; rush: boolean; spawnIn: number } | null;
  /** Patate chaude : [porteur, donneur, mèche, durée, attente, manche, retour interdit] */
  potato?: [number, number, number, number, number, number, number] | null;
  events: SimEvent[];
}

const r2 = (v: number) => Math.round(v * 100) / 100;

export function encodeSnapshot(m: Match, acks: number[], events: SimEvent[]): Snapshot {
  const g = m.grid;
  const fire: Snapshot["fire"] = [];
  for (let i = 0; i < g.fire.length; i++) if (g.fire[i] > 0) fire.push([i, r2(g.fire[i]), g.fireShape[i], g.fireOwner[i]]);
  return {
    tick: m.tick,
    time: m.time,
    phase: m.phase,
    countdown: r2(m.countdown),
    winnerId: m.winnerId,
    suddenDeath: m.suddenDeath,
    speedMul: m.speedMul,
    players: m.players.map((p) => ({ ...p, x: r2(p.x * 10) / 10, y: r2(p.y * 10) / 10, stats: { ...p.stats } })),
    acks,
    tiles: Array.from(g.tiles).join(""),
    terrain: Array.from(g.terrain).join(""),
    fire,
    bombs: [...m.bombs.values()].map((b) => [b.id, b.ownerId, b.tx, b.ty, r2(b.fuse), b.range, b.passable, b.fuseTotal, b.flight ? [b.flight.fromX, b.flight.fromY, r2(b.flight.t), r2(b.flight.dur)] : null, b.big ? 1 : 0, b.elec ? 1 : 0, b.freeze ? 1 : 0, b.toxic ? 1 : 0, b.chainDepth ?? -1, b.remote ? 1 : 0]),
    toxic: m.toxicZones.map((z) => [z.id, z.owner, z.cells, r2(z.timeLeft), z.duration]),
    bonuses: [...m.bonuses.values()].map((b) => [b.id, b.type, b.tx, b.ty, r2(b.invuln), r2(b.age)]),
    pending: m.pendingDrops.map(([x, y, l]) => [x, y, r2(l)]),
    hill: m.hill
      ? { scores: m.hill.scores.map(r2), respawn: m.hill.respawnIn.map(r2), holder: m.hill.holder, contested: m.hill.contested, site: m.hill.site, next: m.hill.next, moveIn: r2(m.hill.moveIn), siteCell: m.hill.cells[0], nextCell: m.hill.next >= 0 ? m.hill.sites[m.hill.next].cells[0] : -1 }
      : null,
    gold: m.gold ? { scores: [...m.gold.scores], respawn: m.gold.respawnIn.map(r2), nuggets: [...m.gold.nuggets.entries()], rush: m.gold.rush, spawnIn: r2(m.gold.spawnIn) } : null,
    potato: m.potato ? [m.potato.holder, m.potato.from, r2(m.potato.fuse), m.potato.total, r2(m.potato.wait), m.potato.round, r2(m.potato.noBack)] : null,
    chaos: m.chaos
      ? {
          pending: m.chaos.pending ? [m.chaos.pending.def.id, r2(m.chaos.pendingLeft), m.chaos.pending.zone] : null,
          active: m.chaos.active.map((a) => [a.def.id, r2(a.timer), a.zone]),
          nextAt: m.chaos.nextAt,
          fog: m.fog,
          rangeBonus: m.rangeBonus,
          fuseMul: m.fuseMul,
        }
      : null,
    events,
  };
}

/** Applique un instantané sur le miroir local. `keep` = joueur dont on garde la position prédite. */
export function applySnapshot(m: Match, s: Snapshot, keep = -1): void {
  const g = m.grid;
  m.tick = s.tick;
  m.time = s.time;
  m.phase = s.phase;
  m.countdown = s.countdown;
  m.winnerId = s.winnerId;
  m.suddenDeath = s.suddenDeath;
  m.speedMul = s.speedMul;
  s.players.forEach((sp, i) => {
    const p = m.players[i];
    if (!p) return;
    const { x, y, walkPhase, faceX, faceY, moving } = p;
    Object.assign(p, sp, { stats: { ...sp.stats } });
    if (i === keep && p.alive) Object.assign(p, { x, y, walkPhase, faceX, faceY, moving });
  });
  for (let i = 0; i < g.tiles.length; i++) {
    g.tiles[i] = s.tiles.charCodeAt(i) - 48;
    g.terrain[i] = s.terrain.charCodeAt(i) - 48;
    g.fire[i] = 0;
    g.fireShape[i] = 0;
    g.fireOwner[i] = -1;
    g.bombAt[i] = -1;
    g.bonusAt[i] = -1;
  }
  for (const [i, t, shape, owner] of s.fire) {
    g.fire[i] = t;
    g.fireShape[i] = shape;
    g.fireOwner[i] = owner;
  }
  m.toxicZones = (s.toxic ?? []).map(([id, owner, cells, timeLeft, duration]) => ({ id, owner, cells, timeLeft, duration }));
  m.bombs.clear();
  for (const [id, ownerId, tx, ty, fuse, range, passable, fuseTotal, fl, big, elec, freeze, toxic, chain, remote] of s.bombs) {
    const flight = fl ? { fromX: fl[0], fromY: fl[1], t: fl[2], dur: fl[3] } : undefined;
    const b: import("../core/types").BombState = { id, ownerId, tx, ty, fuse, fuseTotal, range, passable, flight };
    if (big) b.big = true;
    if (elec) b.elec = true;
    if (freeze) b.freeze = true;
    if (toxic) b.toxic = true;
    if (chain !== undefined && chain >= 0) b.chainDepth = chain;
    if (remote) b.remote = true;
    m.bombs.set(id, b);
    // bombe en l'air : pas encore sur la grille
    if (!flight) g.bombAt[g.idx(tx, ty)] = id;
  }
  m.bonuses.clear();
  for (const [id, type, tx, ty, invuln, age] of s.bonuses) {
    m.bonuses.set(id, { id, type, tx, ty, invuln, age });
    g.bonusAt[g.idx(tx, ty)] = id;
  }
  m.pendingDrops.length = 0;
  for (const d of s.pending) m.pendingDrops.push(d);
  if (m.hill && s.hill) {
    s.hill.scores.forEach((v, i) => (m.hill!.scores[i] = v));
    s.hill.respawn.forEach((v, i) => (m.hill!.respawnIn[i] = v));
    m.hill.holder = s.hill.holder;
    m.hill.contested = s.hill.contested;
    // la case fait foi (si jamais la liste des emplacements différait, on retrouve le bon par sa case)
    const byCell = (cell: number | undefined, idx: number | undefined) => {
      if (cell === undefined || cell < 0) return idx !== undefined && idx < m.hill!.sites.length ? idx : -1;
      if (idx !== undefined && m.hill!.sites[idx]?.cells[0] === cell) return idx;
      return m.hill!.sites.findIndex((st) => st.cells[0] === cell);
    };
    const site = byCell(s.hill.siteCell, s.hill.site);
    if (site >= 0) m.hill.site = site;
    const next = s.hill.nextCell === -1 ? -1 : byCell(s.hill.nextCell, s.hill.next);
    if (s.hill.next !== undefined) m.hill.next = next;
    if (s.hill.moveIn !== undefined) m.hill.moveIn = s.hill.moveIn;
  }
  if (m.gold && s.gold) {
    s.gold.scores.forEach((v, i) => (m.gold!.scores[i] = v));
    s.gold.respawn.forEach((v, i) => (m.gold!.respawnIn[i] = v));
    m.gold.nuggets.clear();
    for (const [i, v] of s.gold.nuggets) m.gold.nuggets.set(i, v);
    m.gold.rush = s.gold.rush;
    m.gold.spawnIn = s.gold.spawnIn;
  }
  if (m.potato && s.potato) [m.potato.holder, m.potato.from, m.potato.fuse, m.potato.total, m.potato.wait, m.potato.round, m.potato.noBack] = s.potato;
  if (m.chaos && s.chaos) {
    const def = (id: string) => CHAOS_EVENTS.find((e) => e.id === id)!;
    m.chaos.pending = s.chaos.pending ? { def: def(s.chaos.pending[0]), zone: s.chaos.pending[2], timer: 0, data: {} } : null;
    m.chaos.pendingLeft = s.chaos.pending ? s.chaos.pending[1] : 0;
    m.chaos.active = s.chaos.active.map(([id, timer, zone]) => ({ def: def(id), zone, timer, data: {} }));
    m.chaos.nextAt = s.chaos.nextAt;
    m.fog = s.chaos.fog;
    m.rangeBonus = s.chaos.rangeBonus;
    m.fuseMul = s.chaos.fuseMul;
  }
}
