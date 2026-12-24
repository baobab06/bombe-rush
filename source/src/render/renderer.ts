import type { Match } from "../core/match";
import type { BombState } from "../core/types";
import { drawCharacter, headTopOffset, lookOf, type Expr } from "./bodies";
import { abilityBurst, emitAura, emitTrail, speedLines } from "./charfx";
import { getBoom, getEmote } from "../core/cosmetics";
import { EMOTE_DURATION, drawEmoteBubble } from "./emote";
import { RULES, TEAM_COLORS } from "../core/rules";
import { BIG, FREEZE, SHOCK, THROW, TOXIC } from "../core/bombs";
import { TERRAIN, TILE, type SimEvent } from "../core/types";
import { drawPet } from "./pets";
import { Particles } from "./particles";
import {
  BONUS_COLORS,
  LIFT,
  drawBomb,
  drawBonus,
  drawFire,
  drawShield,
} from "./sprites";
import { getArt, type Art } from "./art";
import { CHAOS_EVENTS } from "../core/chaos";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const BONUS_TEXT: Record<string, string> = {
  bomb: "+1 BOMBE",
  flame: "+1 PORTÉE",
  speed: "VITESSE !",
  shield: "BOUCLIER",
  throw: "BOMBE À LANCER !",
  big: "GROSSE BOMBE !",
  elec: "BOMBE ÉLECTRIQUE !",
  freeze: "BOMBE GELANTE !",
  toxic: "BOMBE TOXIQUE !",
  chain: "RÉACTION EN CHAÎNE !",
  remote: "TÉLÉCOMMANDE !",
};

interface Dying {
  id: number;
  x: number;
  y: number;
  t: number;
}

/** État d'animation propre à l'affichage (jamais lu par la simulation). */
interface PlayerFx {
  aura: { a: number };
  trail: { t: number; step: number };
  actionAt: number;
  hurtAt: number;
  happyAt: number;
  emote: { id: string; at: number; burst?: boolean } | null;
}

/**
 * Rendu Canvas 2D de la partie. Lit l'état de la simulation sans jamais
 * le modifier ; les effets visuels sont pilotés par les événements.
 */
export class Renderer {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly particles = new Particles();
  private art: Art = getArt("forest");
  private dpr = 1;
  private viewW = 0;
  private viewH = 0;
  /** taille d'une case en pixels CSS */
  s = 32;
  ox = 0;
  oy = 0;
  private gw = 13;
  private gh = 11;
  private ground: HTMLCanvasElement | null = null;
  private groundKey = "";
  private time = 0;
  private shake = 0;
  private flash = 0;
  private bombBorn = new Map<number, number>();
  private dying: Dying[] = [];
  private breaking: { x: number; y: number; t: number }[] = [];
  /** décharges électriques en cours d'affichage (bref) */
  private shocks: { x: number; y: number; cells: number[]; at: number }[] = [];
  /** souffles glacés en cours d'affichage */
  private frosts: { x: number; y: number; cells: number[]; at: number }[] = [];
  /** réaction en chaîne : étincelles qui voyagent d'une bombe à l'autre */
  private links: { x: number; y: number; toX: number; toY: number; at: number; delay: number; color?: string }[] = [];
  /** petits mots « arcade » (BOOM!, ZAP!, CHAÎNE x3…) : courts, peu nombreux */
  private callouts: { x: number; y: number; text: string; color: string; at: number; big: boolean }[] = [];
  /** Domination : ancienne zone qui s'efface et nouvelle zone qui apparaît */
  private hillShift: { fromX: number; fromY: number; x: number; y: number; at: number } | null = null;
  /** réaction en chaîne : cases qui vont sauter (pour compter le combo) */
  private chainTargets = new Map<number, number>();
  private combo = 0;
  private comboAt = 0;
  /** traînée des bombes lancées : dernière bouffée par bombe */
  private trailAt = new Map<number, number>();
  private landed = new Map<number, number>();
  private boomAt = -10;
  /** position des compagnons (ils suivent avec un peu de retard) */
  private pets = new Map<number, { x: number; y: number; face: number }>();
  private pfx = new Map<number, PlayerFx>();
  private ambientAcc = 0;
  localPlayer = -1;
  /** mode spectateur : joueur regardé (-1 = aucun) */
  watchId = -1;
  reducedMotion = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false })!;
  }

  reset(m: Match) {
    this.art = getArt(m.config.map.theme);
    this.particles.clear();
    this.bombBorn.clear();
    this.dying = [];
    this.breaking = [];
    this.shocks = [];
    this.frosts = [];
    this.links = [];
    this.callouts = [];
    this.hillShift = null;
    this.chainTargets.clear();
    this.combo = 0;
    this.trailAt.clear();
    this.landed.clear();
    this.pfx.clear();
    this.pets.clear();
    this.shake = 0;
    this.flash = 0;
    this.groundKey = "";
  }

  /** résolution maximale (baissée automatiquement si le téléphone peine) */
  maxDpr = 2;
  /** basse résolution (démo derrière les menus) */
  lowRes = false;

  resize(w: number, h: number) {
    this.dpr = Math.min(window.devicePixelRatio || 1, this.lowRes ? 1 : this.maxDpr);
    this.viewW = w;
    this.viewH = h;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.canvas.style.width = w + "px";
    this.canvas.style.height = h + "px";
    this.groundKey = "";
  }

  /**
   * Place l'arène au mieux dans le rectangle donné (zoom automatique).
   * `crop` : fraction de la haie de bordure autorisée hors cadre, pour
   * agrandir les cases sur petit écran. `top` : colle l'arène en haut.
   */
  fit(m: Match, area: Rect, crop = 0.4, top = false) {
    const { w, h } = m.grid;
    this.gw = w;
    this.gh = h;
    const cols = w - crop * 2;
    const rows = h - crop * 2 + LIFT;
    const s = Math.max(12, Math.floor(Math.min(area.w / cols, area.h / rows)));
    this.s = s;
    this.ox = Math.round(area.x + (area.w - w * s) / 2);
    const used = rows * s;
    const y0 = top ? area.y : area.y + (area.h - used) / 2;
    this.oy = Math.round(y0 - crop * s + LIFT * s);
  }

  // ------------------------------------------------------------ événements
  onEvents(m: Match, events: SimEvent[]) {
    const P = this.particles;
    // grosses réactions en chaîne : au-delà de quelques explosions dans la même image, effets allégés
    let fullBooms = 0;
    for (const e of events) {
      switch (e.t) {
        case "bombPlaced": {
          for (const b of m.bombs.values()) if (!this.bombBorn.has(b.id)) this.bombBorn.set(b.id, this.time);
          const o = m.players[e.owner];
          if (o) {
            this.fx(o.id).actionAt = this.time;
            abilityBurst(P, o.trailId, e.x + 0.5, e.y + 0.5);
            // petit anneau de poussière : la bombe vient d'être posée
            P.spawn("ring", e.x + 0.5, e.y + 0.5, { life: 0.3, size: 0.42, color: "#ffffff" });
          }
          break;
        }
        case "explode": {
          const full = fullBooms++ < 4;
          if (full) {
            P.explosion(e.x + 0.5, e.y + 0.5, m.players[e.owner]?.boomId);
            // impact : flash blanc très bref au centre (lisible, ne cache rien)
            P.spawn("glow", e.x + 0.5, e.y + 0.5, { z: 0.15, life: 0.1, size: 0.85, color: "#ffffff" });
          } else {
            P.spawn("ring", e.x + 0.5, e.y + 0.5, { life: 0.4, size: 0.6, color: "#ffd23f" });
            P.spawn("glow", e.x + 0.5, e.y + 0.5, { z: 0.2, life: 0.2, size: 0.5, color: "#fff2b0" });
          }
          // réaction en chaîne : combo qui monte
          const ck = m.grid.idx(e.x, e.y);
          if (this.chainTargets.has(ck)) {
            this.chainTargets.delete(ck);
            this.combo = this.time - this.comboAt < 0.8 ? this.combo + 1 : 2;
            this.comboAt = this.time;
            this.callout(e.x + 0.5, e.y + 0.2, `CHAÎNE x${this.combo}`, "#ffd23f", this.combo >= 4);
          }
          if (e.big) {
            this.callout(e.x + 0.5, e.y, "BOOM!", "#ff6a2b", true);
            this.particles.mark("scorch", e.x + 0.5, e.y + 0.5, { life: 8, size: 0.85 });
            // grosse bombe : onde de choc large, étincelles en plus, secousse plus forte (flash limité pour garder le jeu lisible)
            P.spawn("ring", e.x + 0.5, e.y + 0.5, { life: 0.45, size: 1.6, color: "#ffb347" });
            P.spawn("ring", e.x + 0.5, e.y + 0.5, { life: 0.6, size: 2.6, color: "#ff5a3c" });
            for (let k = 0; k < 16; k++) {
              const a = (k / 16) * Math.PI * 2;
              P.spawn("spark", e.x + 0.5, e.y + 0.5, { vx: Math.cos(a) * 5, vy: Math.sin(a) * 5, vz: 3 + Math.random() * 3, life: 0.55, size: 0.1, color: k % 2 ? "#ffd23f" : "#ff6a2b" });
            }
            this.shake = Math.min(1, this.shake + 0.6);
            this.flash = Math.min(0.32, this.flash + (fullBooms > 2 ? 0.06 : 0.22));
          } else {
            this.shake = Math.min(1, this.shake + 0.35 + e.cells * 0.02);
            // flash plafonné : plusieurs explosions d'un coup ne blanchissent plus tout l'écran
            this.flash = Math.min(fullBooms > 2 ? 0.22 : 0.4, this.flash + (fullBooms > 2 ? 0.04 : 0.16));
          }
          break;
        }
        case "shock": {
          this.shocks.push({ x: e.x, y: e.y, cells: e.cells, at: this.time });
          this.callout(e.x + 0.5, e.y - 0.1, "ZAP!", "#7fd4ff", false);
          P.spawn("ring", e.x + 0.5, e.y + 0.5, { life: 0.35, size: 1.2, color: "#7fd4ff" });
          for (let k = 0; k < 10; k++) {
            const a = (k / 10) * Math.PI * 2;
            P.spawn("spark", e.x + 0.5, e.y + 0.5, { vx: Math.cos(a) * 4, vy: Math.sin(a) * 4, vz: 2 + Math.random() * 2, life: 0.4, size: 0.08, color: k % 2 ? "#ffe45c" : "#9fe0ff" });
          }
          this.flash = Math.min(0.3, this.flash + 0.08);
          break;
        }
        case "frost": {
          this.frosts.push({ x: e.x, y: e.y, cells: e.cells, at: this.time });
          this.callout(e.x + 0.5, e.y - 0.1, "GEL!", "#c9f3ff", false);
          for (let k = 0; k < 6; k++) P.spawn("flake", e.x + 0.5 + (Math.random() - 0.5) * 1.6, e.y + 0.5 + (Math.random() - 0.5) * 1.6, { z: 0.8 + Math.random() * 0.6, vz: -0.4, life: 1.1, size: 0.1, color: "#ffffff" });
          P.spawn("ring", e.x + 0.5, e.y + 0.5, { life: 0.5, size: 1.3, color: "#c9f3ff" });
          // particules de glace : éclats qui partent du centre + flocons sur la zone
          for (let k = 0; k < 14; k++) {
            const a = (k / 14) * Math.PI * 2;
            P.spawn("spark", e.x + 0.5, e.y + 0.5, { vx: Math.cos(a) * 3.5, vy: Math.sin(a) * 3.5, vz: 2 + Math.random() * 2, life: 0.55, size: 0.09, color: k % 2 ? "#ffffff" : "#9be7ff" });
          }
          const gw = m.grid.w;
          for (const i of e.cells) {
            if (Math.random() < 0.5) continue;
            const x = i % gw;
            const y = (i - x) / gw;
            P.spawn("twinkle", x + 0.5 + (Math.random() - 0.5) * 0.7, y + 0.5 + (Math.random() - 0.5) * 0.7, { z: 0.3 + Math.random() * 0.6, vz: -0.2, life: 0.9, size: 0.09, color: Math.random() < 0.5 ? "#ffffff" : "#bff0ff" });
          }
          break;
        }
        case "bonusRefused": {
          // seulement pour soi : pourquoi le bonus reste par terre
          if (e.player === this.localPlayer) {
            const rp = m.players[e.player];
            if (rp) P.text(rp.x, rp.y - 0.9, e.reason === "same" ? "DÉJÀ ÉQUIPÉ" : "RÉSERVE PLEINE", "#ffffff");
          }
          break;
        }
        case "remoteDetonate": {
          P.spawn("ring", e.x + 0.5, e.y + 0.5, { life: 0.25, size: 0.6, color: "#ff3b3b" });
          // signal rouge du joueur vers sa bombe, puis « BOUM! »
          const rp = m.players[e.player];
          if (rp) this.links.push({ x: rp.x - 0.5, y: rp.y - 0.5, toX: e.x, toY: e.y, at: this.time, delay: 0.08, color: "#ff3b3b" });
          this.callout(e.x + 0.5, e.y, "BOUM!", "#ff4a4a", false);
          break;
        }
        case "chainLink": {
          this.chainTargets.set(m.grid.idx(e.toX, e.toY), this.time);
          if (this.chainTargets.size > 64) this.chainTargets.clear(); // borne de sécurité
          this.links.push({ x: e.x, y: e.y, toX: e.toX, toY: e.toY, at: this.time, delay: Math.max(0.05, e.delay) });
          if (this.links.length > 40) this.links.shift(); // borne : jamais trop de traits à dessiner
          P.spawn("ring", e.toX + 0.5, e.toY + 0.5, { life: Math.max(0.12, e.delay), size: 0.35, color: "#ffd23f" });
          break;
        }
        case "gas": {
          P.spawn("ring", e.x + 0.5, e.y + 0.5, { life: 0.5, size: 1.1, color: "#8fe85a" });
          this.callout(e.x + 0.5, e.y - 0.1, "TOXIQUE!", "#a6f06a", false);
          const gw = m.grid.w;
          for (const i of e.cells) {
            const x = i % gw;
            const y = (i - x) / gw;
            for (let k = 0; k < 2; k++)
              P.spawn("smoke", x + 0.5 + (Math.random() - 0.5) * 0.6, y + 0.5 + (Math.random() - 0.5) * 0.6, { life: 0.9, size: 0.28, color: k ? "#9a5ae0" : "#8fe85a" });
          }
          break;
        }
        case "poisoned": {
          const pp = m.players[e.player];
          if (pp) {
            for (let k = 0; k < 4; k++) P.spawn("twinkle", pp.x + (Math.random() - 0.5) * 0.5, pp.y - 0.3, { z: 0.3, vz: 0.8, life: 0.6, size: 0.08, color: k % 2 ? "#9a5ae0" : "#8fe85a" });
            if (e.player === this.localPlayer && e.dose === 1) P.text(pp.x, pp.y - 0.9, "GAZ TOXIQUE !", "#8fe85a");
          }
          break;
        }
        case "frozen": {
          const fp = m.players[e.player];
          if (fp) {
            P.spawn("ring", fp.x, fp.y, { life: 0.4, size: 0.5, color: "#c9f3ff" });
            if (e.player === this.localPlayer) P.text(fp.x, fp.y - 0.9, "GELÉ !", "#bff0ff");
          }
          break;
        }
        case "stunned": {
          const sp = m.players[e.player];
          if (sp) {
            P.spawn("ring", sp.x, sp.y, { life: 0.3, size: 0.45, color: "#ffe45c" });
            if (e.player === this.localPlayer) P.text(sp.x, sp.y - 0.9, "PARALYSÉ !", "#7fd4ff");
          }
          break;
        }
        case "potatoPass": {
          const a = m.players[e.from];
          const b = m.players[e.to];
          if (a && b) this.links.push({ x: a.x - 0.5, y: a.y - 1.3, toX: b.x - 0.5, toY: b.y - 1.3, at: this.time, delay: 0.12, color: "#ff8a2a" });
          this.callout(e.x, e.y - 0.6, "TIENS !", "#ffb347", e.from === this.localPlayer || e.to === this.localPlayer);
          break;
        }
        case "potatoBoom": {
          P.explosion(e.x, e.y);
          this.callout(e.x, e.y - 0.5, "BOUM!", "#ff6a2b", true);
          P.spawn("ring", e.x, e.y, { life: 0.5, size: 1.8, color: "#ffb347" });
          // éclats de patate
          for (let k = 0; k < 16; k++) {
            const a = (k / 16) * Math.PI * 2;
            P.spawn("spark", e.x, e.y, { vx: Math.cos(a) * 4.5, vy: Math.sin(a) * 4.5, vz: 3 + Math.random() * 3, life: 0.6, size: 0.12, color: k % 2 ? "#e9b872" : "#a86a32" });
          }
          this.shake = Math.min(1, this.shake + 0.6);
          this.flash = Math.min(0.32, this.flash + 0.2);
          break;
        }
        case "blockDestroyed": {
          this.breaking.push({ x: e.x, y: e.y, t: 0 });
          P.blockBreak(e.x + 0.5, e.y + 0.5, this.art.debris(e.x, e.y));
          break;
        }
        case "bombThrown": {
          const o = m.players[e.owner];
          if (o) this.fx(o.id).actionAt = this.time;
          P.spawn("ring", e.x + 0.5, e.y + 0.5, { life: 0.25, size: 0.35, color: "#ffd23f" });
          break;
        }
        case "bombLanded": {
          for (const b of m.bombs.values()) if (!this.bombBorn.has(b.id)) this.bombBorn.set(b.id, this.time);
          P.spawn("ring", e.x + 0.5, e.y + 0.5, { life: 0.35, size: 0.5, color: "#ffffff" });
          P.dust(e.x + 0.5, e.y + 0.5);
          this.shake = Math.max(this.shake ?? 0, 0.08);
          break;
        }
        case "bonusPicked": {
          const col = BONUS_COLORS[e.type]?.[0] ?? "#fff";
          P.pickup(e.x + 0.5, e.y + 0.5, col);
          const p = m.players[e.player];
          P.text(p.x, p.y - 0.9, BONUS_TEXT[e.type] ?? e.type, col);
          this.fx(p.id).happyAt = this.time;
          break;
        }
        case "bonusBurned":
          P.dust(e.x + 0.5, e.y + 0.5);
          break;
        case "playerDied": {
          this.dying.push({ id: e.player, x: e.x, y: e.y, t: 0 });
          { const dp = m.players[e.player]; P.death(e.x, e.y, lookOf(dp.characterId, dp.skinId).palette.main); }
          if (e.player === this.localPlayer) this.shake = 1;
          if (e.killer >= 0 && e.killer !== e.player) this.fx(e.killer).happyAt = this.time + 0.6;
          this.fx(e.player).emote = null;
          break;
        }
        case "bossHit": {
          // Aventure : le boss perd un cœur (gros impact, il clignote)
          const p = m.players[e.player];
          P.death(e.x, e.y, lookOf(p.characterId, p.skinId).palette.main);
          P.spawn("ring", p.x, p.y, { life: 0.5, size: 0.9, color: "#ff5d7a" });
          this.fx(p.id).hurtAt = this.time;
          this.bossHitAt = this.time;
          this.shake = Math.max(this.shake, 0.7);
          if (e.killer >= 0 && e.killer !== e.player) this.fx(e.killer).happyAt = this.time + 0.4;
          break;
        }
        case "shieldBlocked": {
          const p = m.players[e.player];
          P.spawn("ring", p.x, p.y, { life: 0.35, size: 0.4, color: "#9ae8ff" });
          this.fx(p.id).hurtAt = this.time;
          break;
        }
        case "shieldOn": {
          const p = m.players[e.player];
          for (let k = 0; k < 10; k++) P.spawn("twinkle", p.x + (Math.random() - 0.5) * 0.9, p.y + (Math.random() - 0.5) * 0.5, { z: 0.2 + Math.random() * 0.8, vz: 0.5, life: 0.6, size: 0.09, color: "#bdf2ff" });
          P.spawn("ring", p.x, p.y, { life: 0.4, size: 0.2, color: "#9ae8ff" });
          this.fx(p.id).actionAt = this.time;
          break;
        }
        case "respawn": {
          // réapparition : anneau et étincelles dorées
          for (let k = 0; k < 14; k++) P.spawn("twinkle", e.x + 0.5 + (Math.random() - 0.5) * 0.9, e.y + 0.5 + (Math.random() - 0.5) * 0.6, { z: 0.2 + Math.random() * 1, vz: 0.6, life: 0.7, size: 0.1, color: Math.random() < 0.5 ? "#ffe27a" : "#ffffff" });
          P.spawn("ring", e.x + 0.5, e.y + 0.5, { life: 0.5, size: 0.3, color: "#ffd64a" });
          break;
        }
        case "hillWarn":
          this.callout(e.x + 0.5, e.y - 0.2, "NOUVELLE ZONE", "#9fe6ff", true);
          break;
        case "hillMoved":
          this.hillShift = { fromX: e.fromX ?? e.x, fromY: e.fromY ?? e.y, x: e.x, y: e.y, at: this.time };
          if (e.fromX !== undefined && e.fromY !== undefined) for (let k = 0; k < 10; k++) P.spawn("twinkle", e.fromX + 0.5 + (Math.random() - 0.5) * 0.9, e.fromY + 0.5 + (Math.random() - 0.5) * 0.9, { z: 0.1, vz: 1.2, life: 0.5, size: 0.08, color: "#fff2b0" });
          this.callout(e.x + 0.5, e.y - 0.2, "ZONE ICI !", "#ffd64a", true);
          P.spawn("ring", e.x + 0.5, e.y + 0.5, { life: 0.7, size: 1.4, color: "#ffd64a" });
          for (let k = 0; k < 18; k++) P.spawn("twinkle", e.x + 0.5 + (Math.random() - 0.5) * 2.6, e.y + 0.5 + (Math.random() - 0.5) * 2.6, { z: 0.2 + Math.random(), vz: 0.8, life: 0.8, size: 0.1, color: "#ffe27a" });
          break;
        case "hillTaken":
          P.spawn("ring", m.players[e.player].x, m.players[e.player].y, { life: 0.45, size: 0.35, color: "#ffd64a" });
          break;
        // Ruée vers l'or
        case "goldPick": {
          const p = m.players[e.player];
          P.text(p.x, p.y - 0.9, `+${e.value} 🪙`, "#ffd23f");
          for (let k = 0; k < (e.value >= 5 ? 14 : 6); k++) P.spawn("twinkle", e.x + 0.5 + (Math.random() - 0.5) * 0.7, e.y + 0.5 + (Math.random() - 0.5) * 0.5, { z: 0.2 + Math.random() * 0.8, vz: 0.9, life: 0.5, size: 0.08, color: Math.random() < 0.6 ? "#ffd23f" : "#ffffff" });
          this.fx(p.id).happyAt = this.time;
          break;
        }
        case "goldDrop": {
          P.text(e.x, e.y - 1.1, `−${e.amount} 🪙`, "#ff8a5c");
          for (let k = 0; k < 16; k++)
            P.spawn("spark", e.x, e.y, { vx: (Math.random() - 0.5) * 4, vy: (Math.random() - 0.5) * 4, vz: 3 + Math.random() * 3, life: 0.7, size: 0.1, color: Math.random() < 0.7 ? "#ffd23f" : "#fff3a0" });
          break;
        }
        case "goldSpawn":
          P.spawn("ring", e.x + 0.5, e.y + 0.5, { life: 0.4, size: e.value >= 5 ? 0.45 : 0.25, color: "#ffe27a" });
          break;
        case "goldRush":
          this.flash = Math.min(0.5, this.flash + 0.25);
          break;
        case "veinRegrow":
          // le filon repousse : petit « pop » doré
          this.landed.set(m.grid.idx(e.x, e.y), this.time);
          P.spawn("ring", e.x + 0.5, e.y + 0.5, { life: 0.5, size: 0.5, color: "#ffd23f" });
          for (let k = 0; k < 10; k++) P.spawn("twinkle", e.x + 0.5 + (Math.random() - 0.5) * 0.9, e.y + 0.5 + (Math.random() - 0.5) * 0.6, { z: 0.3 + Math.random() * 0.8, vz: 0.7, life: 0.6, size: 0.08, color: "#ffe27a" });
          break;
        case "chaosStart":
          if (CHAOS_EVENTS.find((d) => d.id === e.id)?.countdown) {
            this.boomAt = this.time;
            this.shake = 1;
            this.flash = 0.5;
          }
          break;
        case "eruption":
          P.explosion(e.x + 0.5, e.y + 0.5);
          for (let k = 0; k < 10; k++)
            P.spawn("spark", e.x + 0.5, e.y + 0.5, { vx: (Math.random() - 0.5) * 3, vy: (Math.random() - 0.5) * 3, vz: 5 + Math.random() * 4, life: 0.8, size: 0.09, color: this.eruptionColor() });
          this.shake = Math.min(1, this.shake + 0.4);
          this.flash = Math.min(0.5, this.flash + 0.12);
          break;
        case "wallDrop":
          this.landed.set(m.grid.idx(e.x, e.y), this.time);
          P.dust(e.x + 0.5, e.y + 0.5);
          this.shake = Math.min(1, this.shake + 0.15);
          break;
      }
    }
  }

  private fx(id: number): PlayerFx {
    let f = this.pfx.get(id);
    if (!f) {
      f = { aura: { a: Math.random() }, trail: { t: 0, step: 0 }, actionAt: -10, hurtAt: -10, happyAt: -10, emote: null };
      this.pfx.set(id, f);
    }
    return f;
  }

  /** Affiche une emote au-dessus d'un joueur. */
  showEmote(playerId: number, emoteId: string) {
    const def = getEmote(emoteId);
    if (!def) return;
    this.fx(playerId).emote = { id: emoteId, at: this.time };
  }

  private eruptionColor(): string {
    const c = this.art.eruption ?? ["#ffcf4a", "#ff5a1f"];
    return c[Math.floor(Math.random() * c.length)];
  }

  /** Particules d'ambiance propres à chaque carte. */
  private ambient(m: Match, dt: number) {
    if (this.reducedMotion || dt <= 0) return;
    const { w, h } = m.grid;
    this.ambientAcc += dt * 5;
    const P = this.particles;
    const theme = m.config.map.theme;
    while (this.ambientAcc >= 1) {
      this.ambientAcc -= 1;
      const x = 1 + Math.random() * (w - 2);
      const y = 1 + Math.random() * (h - 2);
      switch (theme) {
        case "volcano":
          if (Math.random() < 0.6) P.spawn("ember", x, y, { z: 0.1, vz: 0.5 + Math.random() * 0.6, vx: 0.15, life: 1.6, size: 0.035, color: Math.random() < 0.5 ? "#ff8a2a" : "#ffcf4a" });
          else P.spawn("flake", x, y, { z: 1.4, vz: -0.3, vx: 0.2, life: 3, size: 0.04, color: "#8a7d76", vr: 1 });
          break;
        case "xmas":
        case "ice":
          P.spawn("flake", x, y, { z: 1.6, vz: -0.45, vx: 0.15, life: 3.2, size: 0.05 + Math.random() * 0.03, color: "#ffffff", vr: 1.5 });
          break;
        case "labyrinth":
          // braises des torches et poussière dorée
          if (Math.random() < 0.5) P.spawn("ember", x, y, { z: 0.4, vz: 0.4 + Math.random() * 0.4, vx: 0.05, life: 1.4, size: 0.03, color: Math.random() < 0.5 ? "#ffb347" : "#ffd27a" });
          else if (Math.random() < 0.5) P.spawn("glow", x, y, { z: 0.3 + Math.random() * 0.8, vz: 0.05, vx: (Math.random() - 0.5) * 0.3, life: 2.4, size: 0.04, color: "#ffe9a8" });
          break;
        case "mine":
          // poussière de mine et paillettes d'or dans la lumière des lanternes
          if (Math.random() < 0.6) P.spawn("glow", x, y, { z: 0.3 + Math.random() * 0.9, vz: 0.04, vx: (Math.random() - 0.5) * 0.2, life: 2.6, size: 0.035, color: Math.random() < 0.4 ? "#ffd23f" : "#e8c89a" });
          break;
        case "pyramid":
          // poussière dorée dans la lumière des torches
          if (Math.random() < 0.5) P.spawn("glow", x, y, { z: 0.3 + Math.random() * 0.9, vz: 0.04, vx: (Math.random() - 0.5) * 0.2, life: 2.4, size: 0.035, color: Math.random() < 0.5 ? "#ffd27a" : "#fff0c0" });
          break;
        case "island":
          if (Math.random() < 0.5) P.spawn("twinkle", x, y, { z: 0.05, life: 0.9, size: 0.07, color: "#fff8d6" });
          break;
        case "vault":
          // reflets métalliques
          if (Math.random() < 0.35) P.spawn("glow", x, y, { z: 0.4 + Math.random() * 0.8, vz: 0.03, life: 2, size: 0.03, color: Math.random() < 0.5 ? "#cfe2ff" : "#ffe9a8" });
          break;
        case "western":
          // sable soulevé par le vent
          if (Math.random() < 0.5) P.spawn("smoke", x, y, { z: 0.1, vx: 0.6 + Math.random() * 0.4, life: 1.6, size: 0.08, color: "#f0d29a" });
          break;
        case "factory":
          // poussière lumineuse et étincelles de soudure
          if (Math.random() < 0.55) P.spawn("glow", x, y, { z: 0.3 + Math.random() * 0.9, vz: 0.05, vx: (Math.random() - 0.5) * 0.25, life: 2.2, size: 0.035, color: Math.random() < 0.5 ? "#ffd27a" : "#cfe2ff" });
          else if (Math.random() < 0.35) P.spawn("ember", x, y, { z: 0.5, vz: 0.6 + Math.random() * 0.5, vx: (Math.random() - 0.5) * 0.6, life: 0.8, size: 0.025, color: "#ffb347" });
          break;
        case "beach":
          if (Math.random() < 0.5) P.spawn("twinkle", x, y, { z: 0.05, life: 0.9, size: 0.07, color: "#fff8d6" });
          else if (Math.random() < 0.3) P.spawn("petal", x, y, { z: 1.4, vz: -0.25, vx: 0.4, life: 3, size: 0.05, color: "#ffe1a8", vr: 3 });
          break;
        default:
          // forêt : lucioles et feuilles qui tombent
          if (Math.random() < 0.55) P.spawn("glow", x, y, { z: 0.3 + Math.random() * 0.8, vz: 0.08, vx: (Math.random() - 0.5) * 0.4, vy: (Math.random() - 0.5) * 0.3, life: 2.4, size: 0.05, color: "#d9ff7a" });
          else if (Math.random() < 0.4) P.spawn("petal", x, y, { z: 1.6, vz: -0.35, vx: 0.25, life: 3.5, size: 0.065, color: Math.random() < 0.5 ? "#9bd35d" : "#e3b448", vr: 3 });
      }
    }
  }

  /** Bombe à lancer en vol : arc, ombre au sol, cible d'atterrissage. */
  /** Grosse bombe : halo rouge au sol qui pulse (plus vite quand elle va sauter). */
  private drawBigAura(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, t: number, _range: number) {
    const pulse = 0.5 + 0.5 * Math.sin(t * 7);
    ctx.save();
    const g = ctx.createRadialGradient(cx, cy + s * 0.18, s * 0.1, cx, cy + s * 0.18, s * (0.62 + pulse * 0.08));
    g.addColorStop(0, "rgba(255,70,60,0.55)");
    g.addColorStop(1, "rgba(255,70,60,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx, cy + s * 0.18, s * 0.7, s * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /** Grosse bombe : cerclage métallique rouge + rivets (on la reconnaît d'un coup d'œil). */
  private drawBigBand(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number) {
    const y = cy + s * 0.12;
    ctx.save();
    ctx.strokeStyle = "#d61f33";
    ctx.lineWidth = Math.max(2, s * 0.07);
    ctx.beginPath();
    ctx.ellipse(cx, y, s * 0.4, s * 0.12, 0, 0.15, Math.PI - 0.15);
    ctx.stroke();
    ctx.fillStyle = "#ffd9a0";
    for (const k of [-0.24, 0, 0.24]) {
      ctx.beginPath();
      ctx.arc(cx + s * k, y + s * 0.1 * Math.cos((k / 0.4) * Math.PI / 2), Math.max(1.2, s * 0.028), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawFlyingBomb(m: Match, b: BombState) {
    const f = b.flight!;
    const ctx = this.ctx;
    const s = this.s;
    const t = this.time;
    const k = Math.min(1, f.t / f.dur);
    const sx = (f.fromX + 0.5) * s;
    const sy = (f.fromY + 0.5) * s;
    const ex = (b.tx + 0.5) * s;
    const ey = (b.ty + 0.5) * s;
    const x = sx + (ex - sx) * k;
    const y = sy + (ey - sy) * k;
    const lift = Math.sin(Math.PI * k) * THROW.arcHeight * s;
    // traînée : une petite bouffée toutes les 40 ms
    const last = this.trailAt.get(b.id) ?? -1;
    if (t - last > 0.04) {
      this.trailAt.set(b.id, t);
      if (this.trailAt.size > 32) this.trailAt.clear();
      this.particles.spawn("smoke", x / s, y / s, { z: lift / s, life: 0.35, size: 0.12, color: "#ffffff" });
    }
    ctx.save();
    // trajectoire en pointillés (reste du trajet)
    ctx.setLineDash([s * 0.08, s * 0.1]);
    ctx.strokeStyle = "rgba(255,255,255,0.55)";
    ctx.lineWidth = Math.max(1.5, s * 0.04);
    ctx.beginPath();
    for (let i = 0; i <= 12; i++) {
      const kk = k + ((1 - k) * i) / 12;
      const px = sx + (ex - sx) * kk;
      const py = sy + (ey - sy) * kk - Math.sin(Math.PI * kk) * THROW.arcHeight * s;
      if (i) ctx.lineTo(px, py);
      else ctx.moveTo(px, py);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    // cible d'atterrissage
    const pulse = 0.5 + 0.5 * Math.sin(t * 14);
    ctx.strokeStyle = `rgba(255,220,90,${0.6 + pulse * 0.4})`;
    ctx.lineWidth = Math.max(2, s * 0.06);
    ctx.beginPath();
    ctx.ellipse(ex, ey + s * 0.12, s * 0.34, s * 0.16, 0, 0, Math.PI * 2);
    ctx.stroke();
    // ombre au sol : plus petite et plus claire quand la bombe est haute
    const h = lift / (THROW.arcHeight * s || 1);
    ctx.fillStyle = `rgba(0,0,0,${0.35 - h * 0.15})`;
    ctx.beginPath();
    ctx.ellipse(x, y + s * 0.3, s * 0.28 * (1 - h * 0.35), s * 0.09 * (1 - h * 0.35), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    // la bombe (même dessin que posée), qui tourne un peu en vol
    const owner = b.ownerId >= 0 ? m.players[b.ownerId] : undefined;
    ctx.save();
    ctx.translate(x, y - lift);
    ctx.rotate(Math.sin(k * Math.PI) * 0.5);
    if (b.big) ctx.scale(BIG.scale, BIG.scale);
    drawBomb(ctx, 0, 0, s, 1, t, 1, 9, m.bombRules.warn, owner?.boomId ? getBoom(owner.boomId).bomb : undefined);
    if (b.elec) this.drawElecBomb(ctx, 0, 0, s, t);
    if (b.freeze) this.drawFrostBomb(ctx, 0, 0, s, t);
    if (b.toxic) this.drawToxicBomb(ctx, 0, 0, s, t);
    if (b.chainDepth === 0) this.drawChainBomb(ctx, 0, 0, s, t);
    if (b.remote) this.drawRemoteBomb(ctx, 0, 0, s, t);
    ctx.restore();
  }

  /** Une bombe va bientôt sauter tout près : petite tête inquiète. */
  private inDanger(m: Match, x: number, y: number): boolean {
    for (const b of m.bombs.values()) {
      if (b.fuse > m.bombRules.warn + 0.35) continue;
      const dx = Math.abs(b.tx + 0.5 - x);
      const dy = Math.abs(b.ty + 0.5 - y);
      if ((dx < 0.6 && dy <= b.range + 0.5) || (dy < 0.6 && dx <= b.range + 0.5)) return true;
    }
    return false;
  }

  /** Lumière d'ambiance (rayons de soleil, vignette) par-dessus l'arène. */
  private drawLight(theme: string) {
    const ctx = this.ctx;
    const W = this.viewW;
    const H = this.viewH;
    const t = this.time;
    if (theme === "forest" || theme === "beach") {
      // deux rayons de soleil très légers qui glissent lentement
      for (let i = 0; i < 2; i++) {
        const x = ((i * 0.5 + t * 0.012) % 1.3) * W - W * 0.15;
        const a = 0.045 + 0.02 * Math.sin(t * 0.6 + i * 2);
        ctx.fillStyle = theme === "beach" ? `rgba(255,240,200,${a})` : `rgba(255,250,200,${a})`;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x + W * 0.1, 0);
        ctx.lineTo(x + W * 0.32, H);
        ctx.lineTo(x + W * 0.18, H);
        ctx.closePath();
        ctx.fill();
      }
    } else if (theme === "volcano") {
      const a = 0.06 + 0.03 * Math.sin(t * 1.3);
      const g = ctx.createLinearGradient(0, H, 0, H * 0.4);
      g.addColorStop(0, `rgba(255,90,20,${a})`);
      g.addColorStop(1, "rgba(255,90,20,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    } else if (theme === "labyrinth") {
      // lumière chaude des torches, vignette sombre
      const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.max(W, H) * 0.75);
      g.addColorStop(0, `rgba(255,170,80,${0.035 + 0.01 * Math.sin(t * 3)})`);
      g.addColorStop(1, "rgba(0,0,0,0.22)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    } else if (theme === "mine") {
      // galerie : lumière chaude au centre, bords sombres
      const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.28, W / 2, H / 2, Math.max(W, H) * 0.72);
      g.addColorStop(0, `rgba(255,180,90,${0.04 + 0.012 * Math.sin(t * 2.6)})`);
      g.addColorStop(1, "rgba(0,0,0,0.3)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    } else if (theme === "vault") {
      // salle forte : éclairage froid, vignette
      const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.max(W, H) * 0.75);
      g.addColorStop(0, "rgba(160,190,255,0.04)");
      g.addColorStop(1, "rgba(0,0,0,0.3)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    } else if (theme === "pyramid") {
      const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.max(W, H) * 0.75);
      g.addColorStop(0, `rgba(255,170,80,${0.035 + 0.01 * Math.sin(t * 3)})`);
      g.addColorStop(1, "rgba(40,20,0,0.22)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    } else if (theme === "western") {
      // soleil du désert
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, "rgba(255,200,120,0.1)");
      g.addColorStop(1, "rgba(160,70,20,0.08)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    } else if (theme === "factory") {
      // éclairage d'usine : rouge à gauche, bleu à droite, vignette
      const a = 0.07 + 0.015 * Math.sin(t * 2.2);
      const gl = ctx.createLinearGradient(0, 0, W * 0.35, 0);
      gl.addColorStop(0, `rgba(255,50,50,${a})`);
      gl.addColorStop(1, "rgba(255,50,50,0)");
      ctx.fillStyle = gl;
      ctx.fillRect(0, 0, W * 0.35, H);
      const gr = ctx.createLinearGradient(W, 0, W * 0.65, 0);
      gr.addColorStop(0, `rgba(50,130,255,${a})`);
      gr.addColorStop(1, "rgba(50,130,255,0)");
      ctx.fillStyle = gr;
      ctx.fillRect(W * 0.65, 0, W * 0.35, H);
      const v = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
      v.addColorStop(0, "rgba(0,0,0,0)");
      v.addColorStop(1, "rgba(0,0,0,0.25)");
      ctx.fillStyle = v;
      ctx.fillRect(0, 0, W, H);
    } else if (theme === "ice") {
      const g = ctx.createLinearGradient(0, 0, 0, H * 0.5);
      g.addColorStop(0, "rgba(200,235,255,0.07)");
      g.addColorStop(1, "rgba(200,235,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
  }

  // ------------------------------------------------------------------ sol
  /** Bornes (en cases) de la zone de forêt couvrant tout l'écran. */
  private groundX0 = -1;
  private groundY0 = -1;
  private groundCols = 0;
  private groundRows = 0;

  private bakeGround(m: Match) {
    const key = `${this.s}|${this.dpr}|${m.config.seed}|${this.ox}|${this.oy}|${this.viewW}|${this.viewH}|${this.art.version?.() ?? 0}`;
    if (key === this.groundKey && this.ground) return;
    this.groundKey = key;
    const { w, h } = m.grid;
    const s = this.s;
    // la forêt déborde de l'arène jusqu'aux bords de l'écran (+1 case pour le tremblement)
    const x0 = Math.min(-1, Math.floor(-this.ox / s) - 1);
    const y0 = Math.min(-1, Math.floor(-this.oy / s) - 1);
    const x1 = Math.max(w, Math.ceil((this.viewW - this.ox) / s) + 1);
    const y1 = Math.max(h, Math.ceil((this.viewH - this.oy) / s) + 1);
    this.groundX0 = x0;
    this.groundY0 = y0;
    this.groundCols = x1 - x0 + 1;
    this.groundRows = y1 - y0 + 1;
    const c = document.createElement("canvas");
    c.width = Math.ceil(this.groundCols * s * this.dpr);
    c.height = Math.ceil(this.groundRows * s * this.dpr);
    const g = c.getContext("2d")!;
    g.scale(this.dpr, this.dpr);
    g.translate(-x0 * s, -y0 * s);
    const art = this.art;
    const g0 = m.grid;
    // fond
    g.fillStyle = art.background;
    g.fillRect(x0 * s, y0 * s, this.groundCols * s, this.groundRows * s);
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        art.floor(g, x * s, y * s, s, x, y);
        const k = g0.terrainAt(x, y);
        if (k !== TERRAIN.NONE) art.terrain(g, k, x * s, y * s, s, x, y);
      }
    // ombre intérieure le long de la bordure
    const grad = (gx0: number, gy0: number, gx1: number, gy1: number) => {
      const gr = g.createLinearGradient(gx0, gy0, gx1, gy1);
      gr.addColorStop(0, "rgba(0,0,0,0.25)");
      gr.addColorStop(1, "rgba(0,0,0,0)");
      return gr;
    };
    g.fillStyle = grad(0, s, 0, s * 1.5);
    g.fillRect(s, s, (w - 2) * s, s * 0.5);
    g.fillStyle = grad(s, 0, s * 1.4, 0);
    g.fillRect(s, s, s * 0.4, (h - 2) * s);
    // décor lointain (hors arène), assombri
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const outside = x < 0 || y < 0 || x > w - 1 || y > h - 1;
        if (outside) art.border(g, x * s, y * s, s, x, y, false);
      }
    // voile : l'œil reste sur l'arène, les commandes restent lisibles
    g.save();
    g.beginPath();
    g.rect(x0 * s, y0 * s, this.groundCols * s, this.groundRows * s);
    g.roundRect(-s * 0.2, -s * 0.2, (w + 0.4) * s, (h + 0.4) * s, s * 0.6);
    g.fillStyle = art.farVeil;
    g.fill("evenodd");
    g.restore();
    // bordure de l'arène, en pleine lumière
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const border = x === 0 || y === 0 || x === w - 1 || y === h - 1;
        if (border) art.border(g, x * s, y * s, s, x, y, true);
      }
    this.ground = c;
  }

  // ------------------------------------------------------------------ draw
  draw(m: Match, dt: number, prev: Float32Array | null, alpha: number) {
    this.time += dt;
    const ctx = this.ctx;
    const s = this.s;
    const art = this.art;
    const { w, h } = m.grid;
    const t = this.time;
    this.particles.update(dt);
    for (const d of this.dying) d.t += dt;
    this.dying = this.dying.filter((d) => d.t < 1.4);
    for (const b of this.breaking) b.t += dt;
    this.breaking = this.breaking.filter((b) => b.t < 0.35);

    this.bakeGround(m);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = art.background;
    ctx.fillRect(0, 0, this.viewW, this.viewH);

    // tremblement de caméra
    this.shake = Math.max(0, this.shake - dt * 2.8);
    const amp = this.reducedMotion ? 0 : this.shake * this.shake * s * 0.22;
    const sx = (Math.random() - 0.5) * 2 * amp;
    const sy = (Math.random() - 0.5) * 2 * amp;
    const ox = this.ox + sx;
    const oy = this.oy + sy;
    ctx.save();
    ctx.translate(ox, oy);

    if (this.ground)
      ctx.drawImage(this.ground, this.groundX0 * s, this.groundY0 * s, this.groundCols * s, this.groundRows * s);

    // sols animés (lave, eau, glace, cheminées)
    if (art.animate) {
      const gr = m.grid;
      for (let y = 1; y < h - 1; y++)
        for (let x = 1; x < w - 1; x++) {
          const k = gr.terrainAt(x, y);
          if (k === TERRAIN.NONE || gr.tiles[gr.idx(x, y)] === TILE.WALL) continue;
          let warn = 0;
          if (k === TERRAIN.VENT) {
            const v = m.vents.find((vv) => vv[0] === x && vv[1] === y);
            if (v && m.phase === "playing" && m.ventTimeLeft(v) <= RULES.ventWarn) warn = 1;
          }
          art.animate(ctx, k, x * s, y * s, s, x, y, t, warn);
        }
    }

    // traces au sol (brûlures, empreintes)
    this.particles.drawMarks(ctx, s);
    this.ambient(m, dt);

    // nuages toxiques : sous les bombes, les bonus et les joueurs (tout reste visible) ; le sol n'est jamais modifié
    if (m.toxicZones.length) this.drawToxic(m);

    const ch = m.chaos;
    // Speed chaos : traînées de poussière derrière les joueurs qui courent
    if (m.speedMul > 1 && Math.random() < 0.6) {
      for (const p of m.players) if (p.alive && p.moving) this.particles.spawn("smoke", p.x - p.faceX * 0.3, p.y + 0.25 - p.faceY * 0.3, { life: 0.35, size: 0.12, color: "#ffffff" });
    }

    // avertissements de mort subite
    for (const [x, y, left] of m.pendingDrops) {
      const k = 1 - left / RULES.suddenDeathWarn;
      ctx.fillStyle = `rgba(255,40,40,${0.18 + 0.25 * Math.abs(Math.sin(t * 14))})`;
      ctx.fillRect(x * s + 2, y * s + 2, s - 4, s - 4);
      ctx.fillStyle = "rgba(0,0,0,0.35)";
      ctx.beginPath();
      ctx.ellipse(x * s + s / 2, y * s + s * 0.6, s * 0.45 * k, s * 0.3 * k, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Roi de la colline : cases de la colline (dorées, rouges si disputée)
    if (m.hill) this.drawHill(m, t);
    // Ruée vers l'or : pépites par terre
    if (m.gold) this.drawGold(m, t);

    // index des joueurs par rangée (position interpolée)
    const px = (i: number) => (prev ? prev[i * 2] + (m.players[i].x - prev[i * 2]) * alpha : m.players[i].x);
    const py = (i: number) => (prev ? prev[i * 2 + 1] + (m.players[i].y - prev[i * 2 + 1]) * alpha : m.players[i].y);
    const rows: number[][] = Array.from({ length: h }, () => []);
    for (const p of m.players) if (p.alive) rows[Math.min(h - 1, Math.max(0, Math.floor(py(p.id))))].push(p.id);
    // auras, traînées et lignes de vitesse
    if (dt > 0)
      for (const p of m.players) {
        if (!p.alive) continue;
        const f = this.fx(p.id);
        const x = px(p.id);
        const y = py(p.id);
        const look = lookOf(p.characterId, p.skinId, p.accessoryId);
        emitAura(this.particles, look.aura, x, y - 0.25, look.palette, dt, f.aura, this.reducedMotion ? 0.3 : 1);
        if (p.moving) {
          const fast = p.speedLevel >= 2 || m.speedMul > 1;
          emitTrail(this.particles, p.trailId, x, y, p.faceX, p.faceY, dt, f.trail, fast);
          if (fast) speedLines(this.particles, x, y, p.faceX, p.faceY);
        }
      }

    const g = m.grid;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = g.idx(x, y);
        const tile = g.tiles[i];
        const border = x === 0 || y === 0 || x === w - 1 || y === h - 1;
        const X = x * s;
        const Y = y * s;
        if (tile === TILE.WALL && !border) {
          const landedAt = this.landed.get(i);
          if (landedAt !== undefined && t - landedAt < 0.2) {
            const k = (t - landedAt) / 0.2;
            ctx.save();
            ctx.translate(X + s / 2, Y + s);
            ctx.scale(1 + (1 - k) * 0.15, 1 - (1 - k) * 0.2);
            art.pillar(ctx, -s / 2, -s, s, x, y);
            ctx.restore();
          } else art.pillar(ctx, X, Y, s, x, y);
        } else if (tile === TILE.BLOCK) {
          art.block(ctx, X, Y, s, x, y);
        }
        const bonusId = g.bonusAt[i];
        if (bonusId >= 0) {
          const b = m.bonuses.get(bonusId);
          if (b) drawBonus(ctx, X + s / 2, Y + s / 2, s, b.type, t, b.age);
        }
        const bombId = g.bombAt[i];
        if (bombId >= 0) {
          const b = m.bombs.get(bombId);
          if (b) {
            if (!this.bombBorn.has(b.id)) this.bombBorn.set(b.id, t);
            const owner = b.ownerId >= 0 ? m.players[b.ownerId] : undefined;
            if (b.big) {
              this.drawBigAura(ctx, X + s / 2, Y + s / 2, s, t, b.range);
              ctx.save();
              ctx.translate(X + s / 2, Y + s * 0.62);
              ctx.scale(BIG.scale, BIG.scale);
              drawBomb(ctx, 0, -s * 0.12, s, b.fuse / b.fuseTotal, t, t - this.bombBorn.get(b.id)!, b.fuse, m.bombRules.warn, owner?.boomId ? getBoom(owner.boomId).bomb : undefined);
              ctx.restore();
              this.drawBigBand(ctx, X + s / 2, Y + s / 2, s);
            } else drawBomb(ctx, X + s / 2, Y + s / 2, s, b.fuse / b.fuseTotal, t, t - this.bombBorn.get(b.id)!, b.fuse, m.bombRules.warn, owner?.boomId ? getBoom(owner.boomId).bomb : undefined);
            if (b.elec) this.drawElecBomb(ctx, X + s / 2, Y + s / 2, s * (b.big ? BIG.scale : 1), t);
            if (b.freeze) this.drawFrostBomb(ctx, X + s / 2, Y + s / 2, s * (b.big ? BIG.scale : 1), t);
            if (b.toxic) this.drawToxicBomb(ctx, X + s / 2, Y + s / 2, s * (b.big ? BIG.scale : 1), t);
            if (b.chainDepth === 0) this.drawChainBomb(ctx, X + s / 2, Y + s / 2, s * (b.big ? BIG.scale : 1), t);
            if (b.remote) this.drawRemoteBomb(ctx, X + s / 2, Y + s / 2, s * (b.big ? BIG.scale : 1), t);
          }
        }
      }
      // blocs en train d'éclater
      for (const b of this.breaking) {
        if (b.y !== y) continue;
        const k = b.t / 0.35;
        ctx.save();
        ctx.globalAlpha = 1 - k;
        ctx.translate(b.x * s + s / 2, b.y * s + s / 2);
        ctx.scale(1 + k * 0.4, 1 - k * 0.6);
        art.block(ctx, -s / 2, -s / 2, s, b.x, b.y);
        ctx.restore();
      }
      // joueurs de la rangée, triés en profondeur
      rows[y].sort((a, b) => py(a) - py(b));
      for (const id of rows[y]) {
        this.drawFollower(m, id, px(id), py(id), dt);
        this.drawPlayer(m, id, px(id), py(id));
        // Roi de la colline : couronne au-dessus de celui qui marque
        if (m.hill && m.hill.holder === id) {
          const bob = Math.sin(this.time * 6) * s * 0.04;
          ctx.save();
          ctx.font = `${Math.round(s * 0.5)}px sans-serif`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText("👑", px(id) * s, (py(id) - 1.15) * s + bob);
          ctx.restore();
        }
      }
      for (const d of this.dying) if (Math.floor(d.y) === y) this.drawDying(m, d);
    }

    // bombes lancées : cible au sol, ombre qui suit et bombe en cloche par-dessus tout
    for (const b of m.bombs.values()) if (b.flight) this.drawFlyingBomb(m, b);

    // bombes électriques : zone de la décharge (voile bleu léger) + éclairs, très bref
    if (this.shocks.length) this.drawShocks(m);
    // bombes gelantes : givre sur les cases touchées, qui fond doucement
    if (this.frosts.length) this.drawFrosts(m);
    // Patate chaude : au-dessus de la tête de celui qui la tient
    if (m.potato && m.potato.holder >= 0 && m.players[m.potato.holder]?.alive) this.drawPotato(px(m.potato.holder), py(m.potato.holder), m.potato.fuse, m.potato.total, m.potato.holder === this.localPlayer);
    // réaction en chaîne : étincelles entre les bombes
    if (this.links.length) this.drawLinks();
    // mots « arcade » (au-dessus de tout, très brefs)
    if (this.callouts.length) this.drawCallouts();

    // mode Chaos : zones annoncées (rayures rouges qui pulsent)
    if (ch?.pending) {
      const urgency = 1 - ch.pendingLeft / Math.max(0.1, ch.pending.def.countdown);
      const pulse = 0.45 + 0.4 * Math.abs(Math.sin(t * (6 + urgency * 14)));
      for (const i of ch.pending.zone) {
        const X = (i % w) * s;
        const Y = Math.floor(i / w) * s;
        ctx.save();
        ctx.beginPath();
        ctx.rect(X + 1, Y + 1, s - 2, s - 2);
        ctx.clip();
        ctx.fillStyle = `rgba(255,40,40,${pulse * 0.55})`;
        ctx.fillRect(X, Y, s, s);
        ctx.strokeStyle = `rgba(255,60,60,${pulse})`;
        ctx.lineWidth = Math.max(2, s * 0.06);
        ctx.strokeRect(X + 2, Y + 2, s - 4, s - 4);
        ctx.strokeStyle = `rgba(255,220,220,${pulse})`;
        ctx.lineWidth = s * 0.08;
        for (let k = -1; k < 3; k++) {
          ctx.beginPath();
          ctx.moveTo(X + k * s * 0.5 - ((t * s) % (s * 0.5)), Y + s);
          ctx.lineTo(X + k * s * 0.5 + s - ((t * s) % (s * 0.5)), Y);
          ctx.stroke();
        }
        ctx.restore();
      }
    }
    // murs de mort subite en chute
    for (const [x, y, left] of m.pendingDrops) {
      const k = left / RULES.suddenDeathWarn;
      const fall = k * k * s * 4;
      art.pillar(ctx, x * s, y * s - fall, s, x, y);
    }

    // feu (3 couches pour des flammes bien lisibles)
    for (const layer of [0, 1, 2] as const) {
      for (let i = 0; i < g.fire.length; i++) {
        const f = g.fire[i];
        if (f <= 0) continue;
        const x = i % w;
        const y = Math.floor(i / w);
        drawFire(ctx, x * s, y * s, s, g.fireShape[i], f / m.bombRules.fireDuration, t, layer);
      }
    }

    this.particles.draw(ctx, 0, 0, s);
    for (const p of m.players) if (p.alive) this.drawEmote(p.id, px(p.id), py(p.id), headTopOffset(lookOf(p.characterId).kind));

    // mode spectateur : flèche et anneau qui suivent le joueur regardé
    const wp = this.watchId >= 0 ? m.players[this.watchId] : undefined;
    if (wp && wp.alive) {
      const x = px(wp.id) * s;
      const yy = py(wp.id) * s;
      const above = oy + yy - s * 1.6 > 0;
      const y = above ? yy - s * 1.1 + Math.sin(t * 5) * s * 0.07 : yy + s * 0.95 + Math.sin(t * 5) * s * 0.07;
      const dir = above ? 1 : -1;
      ctx.save();
      ctx.fillStyle = "#ffe066";
      ctx.strokeStyle = "rgba(30,20,0,0.85)";
      ctx.lineWidth = Math.max(1.5, s * 0.05);
      ctx.beginPath();
      ctx.moveTo(x - s * 0.2, y - s * 0.14 * dir);
      ctx.lineTo(x + s * 0.2, y - s * 0.14 * dir);
      ctx.lineTo(x, y + s * 0.14 * dir);
      ctx.closePath();
      ctx.stroke();
      ctx.fill();
      ctx.strokeStyle = `rgba(255,224,102,${0.55 + 0.35 * Math.sin(t * 6)})`;
      ctx.lineWidth = Math.max(1.5, s * 0.06);
      ctx.beginPath();
      ctx.ellipse(x, yy + s * 0.32, s * 0.46, s * 0.17, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    // repère « TOI » en début de partie
    const me = m.players[this.localPlayer];
    if (me && me.alive && m.time < 3) {
      const a = m.phase === "countdown" ? 1 : Math.max(0, 1 - m.time / 3);
      const x = px(me.id) * s;
      // repère au-dessus du perso, ou en dessous s'il sortirait de l'écran
      const above = oy + py(me.id) * s - s * 1.6 > 0;
      const y = above
        ? py(me.id) * s - s * 1.05 + Math.sin(t * 6) * s * 0.06
        : py(me.id) * s + s * 0.95 + Math.sin(t * 6) * s * 0.06;
      ctx.globalAlpha = a;
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      const dir = above ? 1 : -1;
      ctx.moveTo(x - s * 0.16, y - s * 0.1 * dir);
      ctx.lineTo(x + s * 0.16, y - s * 0.1 * dir);
      ctx.lineTo(x, y + s * 0.12 * dir);
      ctx.closePath();
      ctx.fill();
      ctx.font = `800 ${Math.round(s * 0.36)}px "Baloo 2", system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.lineWidth = Math.max(2, s * 0.1);
      ctx.strokeStyle = "#1a1626";
      const ty = above ? y - s * 0.35 : y + s * 0.38;
      ctx.strokeText("TOI", x, ty);
      ctx.fillText("TOI", x, ty);
      ctx.globalAlpha = 1;
    }

    ctx.restore();
    this.drawLight(m.config.map.theme);
    this.drawFog(m, dt);

    if (this.flash > 0.01) {
      ctx.fillStyle = `rgba(255,236,190,${this.flash * (this.reducedMotion ? 0.3 : 1)})`;
      ctx.fillRect(0, 0, this.viewW, this.viewH);
      this.flash = Math.max(0, this.flash - dt * 2.5);
    }

    // Chaos : bord de l'écran rouge, compte à rebours, puis BOOM
    if (ch?.pending) {
      const a = 0.25 + 0.2 * Math.sin(t * 10);
      const gr = ctx.createRadialGradient(this.viewW / 2, this.viewH / 2, Math.min(this.viewW, this.viewH) * 0.35, this.viewW / 2, this.viewH / 2, Math.max(this.viewW, this.viewH) * 0.7);
      gr.addColorStop(0, "rgba(255,0,0,0)");
      gr.addColorStop(1, `rgba(255,30,30,${a})`);
      ctx.fillStyle = gr;
      ctx.fillRect(0, 0, this.viewW, this.viewH);
      // (le compte à rebours est dans le petit bandeau en haut : le centre reste dégagé)
    }

    // compte à rebours
    if (m.phase === "countdown") {
      const n = Math.ceil(m.countdown);
      const frac = m.countdown - Math.floor(m.countdown);
      this.bigText(n > 0 ? String(n) : "GO !", 1 + frac * 0.35, Math.min(1, frac * 3 + 0.2));
    } else if (m.time < 0.7) {
      this.bigText("GO !", 1 + m.time * 0.6, 1 - m.time / 0.7);
    }
  }

  /** Malus « Brouillard » : on ne voit plus qu'autour de soi (les zones annoncées restent visibles). */
  private fogK = 0;
  private drawFog(m: Match, dt: number) {
    this.fogK += ((m.fog ? 1 : 0) - this.fogK) * Math.min(1, dt * 3);
    if (this.fogK < 0.02) return;
    const ctx = this.ctx;
    const s = this.s;
    const me = m.players[this.watchId >= 0 ? this.watchId : this.localPlayer];
    const cx = me && me.alive ? this.ox + me.x * s : this.ox + (m.grid.w * s) / 2;
    const cy = me && me.alive ? this.oy + me.y * s : this.oy + (m.grid.h * s) / 2;
    const r = s * (me && me.alive ? 2.4 : 4);
    const far = Math.hypot(this.viewW, this.viewH);
    const k = this.fogK;
    const g = ctx.createRadialGradient(cx, cy, r * 0.55, cx, cy, r * 1.35);
    g.addColorStop(0, "rgba(40,36,70,0)");
    g.addColorStop(1, `rgba(36,32,64,${0.94 * k})`);
    ctx.save();
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.viewW, this.viewH);
    // volutes qui bougent
    ctx.globalAlpha = 0.18 * k;
    ctx.fillStyle = "#b9b4e0";
    for (let i = 0; i < 6; i++) {
      const a = this.time * 0.15 + i;
      const x = cx + Math.cos(a * 1.3 + i) * far * 0.25;
      const y = cy + Math.sin(a + i * 2) * far * 0.15;
      if (Math.hypot(x - cx, y - cy) < r * 1.2) continue;
      ctx.beginPath();
      ctx.ellipse(x, y, s * 2.2, s * 1.1, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    // équité : les zones annoncées restent visibles à travers le brouillard
    const ch = m.chaos;
    if (ch?.pending) {
      ctx.strokeStyle = `rgba(255,70,70,${0.6 + 0.4 * Math.abs(Math.sin(this.time * 10))})`;
      ctx.lineWidth = Math.max(2, s * 0.08);
      for (const i of ch.pending.zone) ctx.strokeRect(this.ox + (i % m.grid.w) * s + 3, this.oy + Math.floor(i / m.grid.w) * s + 3, s - 6, s - 6);
    }
    ctx.restore();
  }

  private bigText(text: string, scale: number, alpha: number, color = "#ffd23f") {
    const ctx = this.ctx;
    const cx = this.ox + (this.s * this.gw) / 2;
    const cy = this.oy + (this.s * this.gh) / 2;
    ctx.save();
    ctx.globalAlpha = Math.max(0, alpha);
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.font = `${Math.round(this.s * 2)}px "Dela Gothic One", "Arial Black", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = this.s * 0.35;
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#1a1626";
    ctx.strokeText(text, 0, 0);
    ctx.fillStyle = color;
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }

  /** La patate brûlante : elle rougit, tremble et gonfle quand la mèche arrive au bout ; secondes affichées. */
  private drawPotato(x: number, y: number, fuse: number, total: number, mine: boolean) {
    const ctx = this.ctx;
    const s = this.s;
    const t = this.time;
    const hot = 1 - Math.max(0, Math.min(1, fuse / total));
    const rush = fuse < 4 ? 1 - fuse / 4 : 0;
    const cx = x * s;
    const gy = y * s;
    ctx.save();
    // cercle rouge au sol : on voit tout de suite qui fuir
    ctx.strokeStyle = `rgba(255,70,40,${0.55 + 0.4 * Math.abs(Math.sin(t * (4 + rush * 14)))})`;
    ctx.lineWidth = Math.max(2, s * 0.07);
    ctx.beginPath();
    ctx.ellipse(cx, gy + s * 0.32, s * 0.5, s * 0.19, 0, 0, Math.PI * 2);
    ctx.stroke();
    // au-dessus de la tête, ou en dessous si elle sortait de l'écran
    const above = this.oy + gy - s * 1.75 > 0;
    const cy = (above ? gy - s * 1.2 : gy + s * 0.95) + Math.sin(t * 5) * s * 0.04;
    const r = s * (0.27 + 0.05 * rush * (0.5 + 0.5 * Math.sin(t * 24)));
    ctx.translate(cx + (rush ? Math.sin(t * 60) * s * 0.02 * rush : 0), cy);
    // lueur
    const gl = ctx.createRadialGradient(0, 0, r * 0.4, 0, 0, r * 2.1);
    gl.addColorStop(0, `rgba(255,120,30,${0.35 + hot * 0.45})`);
    gl.addColorStop(1, "rgba(255,60,0,0)");
    ctx.fillStyle = gl;
    ctx.beginPath();
    ctx.arc(0, 0, r * 2.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.rotate(-0.3 + Math.sin(t * 3) * 0.08);
    const body = ctx.createRadialGradient(-r * 0.4, -r * 0.5, r * 0.1, 0, 0, r * 1.5);
    const warm = (a: number, b: number) => Math.round(a + (b - a) * hot);
    body.addColorStop(0, `rgb(${warm(250, 255)},${warm(214, 190)},${warm(150, 110)})`);
    body.addColorStop(1, `rgb(${warm(168, 226)},${warm(106, 50)},${warm(50, 24)})`);
    ctx.fillStyle = body;
    ctx.strokeStyle = "#3a1c0a";
    ctx.lineWidth = Math.max(1.5, s * 0.045);
    ctx.beginPath();
    ctx.moveTo(-r * 1.3, r * 0.1);
    ctx.bezierCurveTo(-r * 1.35, -r * 0.9, -r * 0.3, -r * 1.05, r * 0.3, -r * 0.8);
    ctx.bezierCurveTo(r * 1.25, -r * 0.6, r * 1.45, r * 0.5, r * 0.75, r * 0.85);
    ctx.bezierCurveTo(r * 0.1, r * 1.15, -r * 1.2, r * 1.05, -r * 1.3, r * 0.1);
    ctx.fill();
    ctx.stroke();
    // petits « yeux » de pomme de terre
    ctx.fillStyle = "rgba(70,30,10,0.55)";
    for (const [dx, dy] of [[-0.75, -0.2], [0.55, -0.45], [0.1, 0.62], [0.85, 0.3]]) {
      ctx.beginPath();
      ctx.ellipse(dx * r, dy * r, r * 0.13, r * 0.07, 0.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    // mèche qui raccourcit, avec son étincelle
    const len = r * (0.35 + 0.75 * (fuse / total));
    ctx.strokeStyle = "#3a1c0a";
    ctx.lineWidth = Math.max(1.5, s * 0.05);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(r * 0.35, -r * 0.8);
    ctx.quadraticCurveTo(r * 0.5, -r * 0.8 - len * 0.7, r * 0.5 + len * 0.6, -r * 0.8 - len);
    ctx.stroke();
    ctx.fillStyle = Math.floor(t * 16) % 2 ? "#fff3a0" : "#ff7a1a";
    ctx.beginPath();
    ctx.arc(r * 0.5 + len * 0.6, -r * 0.8 - len, r * (0.2 + 0.08 * Math.sin(t * 40)), 0, Math.PI * 2);
    ctx.fill();
    // secondes restantes
    ctx.font = `900 ${Math.round(r * (mine || fuse < 5 ? 1.35 : 1.15))}px "Baloo 2", system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(3, r * 0.32);
    ctx.strokeStyle = "#1b1c33";
    const n = String(Math.max(1, Math.ceil(fuse)));
    ctx.strokeText(n, 0, r * 0.1);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(n, 0, r * 0.1);
    ctx.restore();
  }

  /** Ruée vers l'or : pièces (petites valeurs) et grosses pépites qui brillent. */
  private drawGold(m: Match, t: number) {
    const ctx = this.ctx;
    const s = this.s;
    const w = m.grid.w;
    for (const [i, v] of m.gold!.nuggets) {
      const cx = (i % w) * s + s / 2;
      const cy = Math.floor(i / w) * s + s / 2;
      const bob = Math.sin(t * 3 + i * 0.7) * s * 0.035;
      const big = v >= 5;
      // ombre
      ctx.fillStyle = "rgba(0,0,0,0.28)";
      ctx.beginPath();
      ctx.ellipse(cx, cy + s * 0.27, s * (big ? 0.32 : 0.22), s * (big ? 0.1 : 0.07), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = Math.max(1.2, s * 0.045);
      ctx.strokeStyle = "#5a3500";
      if (big) {
        // grosse pépite : un tas de cailloux dorés
        const y0 = cy + s * 0.1 + bob;
        const rocks: [number, number, number][] = [[-0.16, 0.04, 0.16], [0.15, 0.06, 0.14], [0, -0.1, 0.18]];
        for (const [dx, dy, r] of rocks) {
          const X = cx + dx * s;
          const Y = y0 + dy * s;
          const g = ctx.createRadialGradient(X - r * s * 0.35, Y - r * s * 0.4, r * s * 0.1, X, Y, r * s * 1.1);
          g.addColorStop(0, "#fff6b0");
          g.addColorStop(0.45, "#ffcf2e");
          g.addColorStop(1, "#c77d00");
          ctx.fillStyle = g;
          ctx.beginPath();
          for (let k = 0; k < 7; k++) {
            const a = (k / 7) * Math.PI * 2;
            const rr = r * s * (0.85 + 0.2 * Math.sin(k * 2.3 + i));
            ctx.lineTo(X + Math.cos(a) * rr, Y + Math.sin(a) * rr * 0.85);
          }
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
      } else {
        // pièces empilées (1 à 3 visibles)
        const n = Math.min(3, v);
        for (let k = 0; k < n; k++) {
          const X = cx + (k - (n - 1) / 2) * s * 0.12;
          const Y = cy + s * 0.12 - k * s * 0.07 + bob;
          const r = s * 0.17;
          ctx.fillStyle = "#c77d00";
          ctx.beginPath();
          ctx.ellipse(X, Y + s * 0.03, r, r * 0.92, 0, 0, Math.PI * 2);
          ctx.fill();
          const g = ctx.createLinearGradient(X - r, Y - r, X + r, Y + r);
          g.addColorStop(0, "#fff3a0");
          g.addColorStop(0.5, "#ffd23f");
          g.addColorStop(1, "#e09a00");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.ellipse(X, Y, r, r * 0.92, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.strokeStyle = "rgba(160,95,0,0.8)";
          ctx.beginPath();
          ctx.ellipse(X, Y, r * 0.6, r * 0.55, 0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.strokeStyle = "#5a3500";
        }
      }
      // éclat qui scintille
      const ph = (t * 0.9 + i * 0.137) % 1;
      if (ph < 0.18) {
        const k = Math.sin((ph / 0.18) * Math.PI);
        const X = cx + s * (big ? 0.12 : 0.08);
        const Y = cy - s * (big ? 0.12 : 0.04) + bob;
        const r = s * 0.13 * k;
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.moveTo(X, Y - r);
        ctx.lineTo(X + r * 0.25, Y - r * 0.25);
        ctx.lineTo(X + r, Y);
        ctx.lineTo(X + r * 0.25, Y + r * 0.25);
        ctx.lineTo(X, Y + r);
        ctx.lineTo(X - r * 0.25, Y + r * 0.25);
        ctx.lineTo(X - r, Y);
        ctx.lineTo(X - r * 0.25, Y - r * 0.25);
        ctx.closePath();
        ctx.fill();
      }
      // valeur (tas de plusieurs pièces)
      if (v > 1) {
        const X = cx + s * 0.26;
        const Y = cy - s * 0.24 + bob;
        ctx.font = `900 ${Math.round(s * 0.26)}px "Baloo 2", system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.lineWidth = Math.max(2, s * 0.08);
        ctx.strokeStyle = "#3a2200";
        ctx.strokeText(String(v), X, Y);
        ctx.fillStyle = "#fff3a0";
        ctx.fillText(String(v), X, Y);
      }
    }
  }

  /** Colline : dalles dorées qui pulsent, liseré ; rouge si disputée ; couronne au centre. */
  private drawHill(m: Match, t: number) {
    const ctx = this.ctx;
    const s = this.s;
    const hill = m.hill!;
    const w = m.grid.w;
    const hot = hill.contested;
    const held = hill.holder >= 0;
    const pulse = 0.5 + 0.5 * Math.sin(t * (hot ? 10 : 3));
    // zone de départ peinte au sol (médaillon) : éteinte quand la zone est ailleurs, pour ne pas tromper
    if (hill.site !== 0 && hill.sites[0]) {
      const [hx, hy] = hill.sites[0].center;
      ctx.beginPath();
      ctx.arc(hx * s + s / 2, hy * s + s / 2, s * 0.5, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(18,22,32,0.62)";
      ctx.fill();
    }
    // déplacement : l'ancienne zone rétrécit et s'efface, la nouvelle « pousse » (0,5 s)
    const sh = this.hillShift;
    const age = sh ? t - sh.at : 99;
    if (sh && age < 0.6 && (sh.fromX !== sh.x || sh.fromY !== sh.y)) {
      const k = age / 0.6;
      const r = (1 - k) * s * 0.46;
      const X = sh.fromX * s + s / 2;
      const Y = sh.fromY * s + s / 2;
      ctx.fillStyle = `rgba(255,205,60,${0.35 * (1 - k)})`;
      ctx.fillRect(X - r, Y - r, r * 2, r * 2);
      ctx.strokeStyle = `rgba(255,235,150,${0.9 * (1 - k)})`;
      ctx.lineWidth = Math.max(1.5, s * 0.05);
      ctx.strokeRect(X - r, Y - r, r * 2, r * 2);
    }
    const pop = age < 0.35 ? 0.35 + 0.65 * Math.sin((age / 0.35) * Math.PI * 0.5) * 1.08 : 1;
    // faisceau lumineux au-dessus de la nouvelle zone pendant 2 s : repérable d'un coup d'œil
    if (sh && age < 2) {
      const a = age < 1.4 ? 1 : (2 - age) / 0.6;
      const X = sh.x * s + s / 2;
      const top = sh.y * s - s * 2.2;
      const grad = ctx.createLinearGradient(0, top, 0, sh.y * s + s);
      grad.addColorStop(0, "rgba(255,225,120,0)");
      grad.addColorStop(1, `rgba(255,225,120,${0.42 * a})`);
      ctx.fillStyle = grad;
      ctx.fillRect(X - s * 0.32, top, s * 0.64, sh.y * s + s - top);
    }
    const fill = hot ? `rgba(255,70,70,${0.18 + pulse * 0.18})` : `rgba(255,205,60,${0.16 + pulse * (held ? 0.2 : 0.1)})`;
    const edge = hot ? `rgba(255,110,110,${0.7 + pulse * 0.3})` : `rgba(255,225,120,${0.65 + pulse * 0.3})`;
    for (const i of hill.cells) {
      const X = (i % w) * s;
      const Y = Math.floor(i / w) * s;
      ctx.save();
      if (pop !== 1) {
        ctx.translate(X + s / 2, Y + s / 2);
        ctx.scale(pop, pop);
        ctx.translate(-X - s / 2, -Y - s / 2);
      }
      ctx.fillStyle = fill;
      ctx.fillRect(X + 1, Y + 1, s - 2, s - 2);
      ctx.strokeStyle = edge;
      ctx.lineWidth = Math.max(1.5, s * 0.05);
      ctx.setLineDash([s * 0.18, s * 0.1]);
      ctx.lineDashOffset = -t * s * 0.3;
      ctx.strokeRect(X + s * 0.08, Y + s * 0.08, s * 0.84, s * 0.84);
      ctx.restore();
    }
    ctx.setLineDash([]);
    // prochaine zone annoncée : contour bleu qui clignote + compte à rebours
    const next = hill.nextCells;
    if (next.length) {
      const blink = 0.5 + 0.5 * Math.sin(t * 12);
      ctx.strokeStyle = `rgba(120,220,255,${0.55 + blink * 0.45})`;
      ctx.fillStyle = `rgba(120,220,255,${0.08 + blink * 0.1})`;
      ctx.lineWidth = Math.max(1.5, s * 0.06);
      ctx.setLineDash([s * 0.12, s * 0.12]);
      ctx.lineDashOffset = t * s * 0.5;
      for (const i of next) {
        const X = (i % w) * s;
        const Y = Math.floor(i / w) * s;
        ctx.fillRect(X + 1, Y + 1, s - 2, s - 2);
        ctx.strokeRect(X + s * 0.1, Y + s * 0.1, s * 0.8, s * 0.8);
      }
      ctx.setLineDash([]);
      const nc = hill.sites[hill.next].center;
      const n = Math.max(1, Math.ceil(hill.moveIn));
      ctx.save();
      ctx.font = `900 ${Math.round(s * 0.62)}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineWidth = s * 0.1;
      ctx.strokeStyle = "rgba(10,30,60,0.85)";
      ctx.fillStyle = "#bff0ff";
      const X = nc[0] * s + s / 2;
      const Y = nc[1] * s + s / 2;
      ctx.strokeText(String(n), X, Y);
      ctx.fillText(String(n), X, Y);
      ctx.restore();
    }
    // couronne posée au sol au centre de la colline (repère visuel)
    const [cx, cy] = hill.center;
    const onCenter = hill.cellSet.has(m.grid.idx(cx, cy));
    if (onCenter && !held) {
      ctx.save();
      ctx.globalAlpha = 0.55 + pulse * 0.3;
      ctx.font = `${Math.round(s * 0.55)}px sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("👑", cx * s + s / 2, cy * s + s / 2);
      ctx.restore();
    }
  }

  /** dernier coup reçu par le boss (Aventure) */
  private bossHitAt = -10;

  /** Compagnon : il trottine derrière son maître, plus petit et un peu transparent pour ne rien cacher. */
  private drawFollower(m: Match, id: number, x: number, y: number, dt: number) {
    const p = m.players[id];
    if (!p.petId || m.adv?.bossId === id) return;
    let f = this.pets.get(id);
    if (!f || Math.hypot(f.x - x, f.y - y) > 3) this.pets.set(id, (f = { x: x - 0.4, y: y + 0.12, face: 1 }));
    // place visée : derrière quand il court, à côté sinon
    const tx = x - (p.moving ? p.faceX * 0.55 : 0.42 * f.face);
    const ty = y - (p.moving ? p.faceY * 0.5 : -0.12);
    const k = 1 - Math.exp(-dt * 9);
    const dx = tx - f.x;
    f.x += dx * k;
    f.y += (ty - f.y) * k;
    if (Math.abs(dx) > 0.08) f.face = Math.sign(dx);
    const s = this.s;
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = id === this.localPlayer ? 0.95 : 0.8;
    drawPet(ctx, f.x * s, (f.y + 0.34) * s, s * 0.42, p.petId, { t: this.time + id, face: f.face, moving: p.moving });
    ctx.restore();
  }

  private drawPlayer(m: Match, id: number, x: number, y: number) {
    const p = m.players[id];
    const boss = m.adv?.bossId === id;
    // le boss de l'Aventure est bien plus gros (même case au sol)
    const s = this.s * (boss ? 1.5 : 1);
    const ctx = this.ctx;
    const c = lookOf(p.characterId, p.skinId, p.accessoryId);
    const cx = x * this.s;
    const cy = y * this.s - (boss ? this.s * 0.22 : 0);
    const f = this.fx(id);
    const t = this.time;
    const hurt = t - f.hurtAt < 0.45 ? (t - f.hurtAt) / 0.45 : undefined;
    const action = t - f.actionAt < 0.35 ? (t - f.actionAt) / 0.35 : undefined;
    const won = (m.phase === "over" || m.phase === "ending") && m.winnerId >= 0 && (m.winnerId === id || m.sameTeam(m.winnerId, id));
    let expr: Expr = "normal";
    if (hurt !== undefined) expr = "scared";
    else if (won || (t - f.happyAt < 0.8 && t >= f.happyAt)) expr = "happy";
    else if (this.inDanger(m, p.x, p.y)) expr = "scared";
    else if (f.emote && getEmote(f.emote.id)?.emoji === "😡" && t - f.emote.at < 2) expr = "angry";
    else if (f.emote && getEmote(f.emote.id)?.taunt && t - f.emote.at < 2) expr = "happy";
    // anneau de couleur au sol : chaque joueur se repère d'un coup d'œil
    ctx.lineWidth = Math.max(1.5, s * (id === this.localPlayer ? 0.065 : 0.045));
    // équipes : anneau rouge / bleu sous chacun (le sien plus épais et plein)
    const team = m.teamOf(id);
    ctx.strokeStyle = team >= 0 ? TEAM_COLORS[team] : id === this.localPlayer ? "rgba(255,255,255,0.9)" : c.palette.main;
    ctx.globalAlpha = id === this.localPlayer || team >= 0 ? 1 : 0.7;
    ctx.beginPath();
    ctx.ellipse(cx, cy + s * 0.32, s * 0.34, s * 0.12, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
    drawCharacter(ctx, cx, cy, s, c, {
      faceX: p.faceX,
      faceY: p.faceY,
      walk: p.walkPhase,
      moving: p.moving,
      t: t + id * 1.7,
      action,
      hurt,
      expr,
      celebrate: won,
    }, this.art.ink);
    if (p.shieldTime > 0) drawShield(ctx, cx, cy - s * 0.12, s, t, p.shieldTime);
    if (boss && p.alive && m.adv) this.drawBossHp(ctx, cx, cy - s * 0.78, this.s, m.adv.bossHp, m.adv.rules.boss?.hp ?? 1, t);
    if (p.alive && p.toxDose > 0) this.drawPoisoned(ctx, cx, cy, s, t, p.toxDose);
    if (p.alive && p.slowTime > 0) this.drawFrozen(ctx, cx, cy, s, t, p.slowTime);
    if (p.alive && p.stunTime > 0) this.drawStunned(ctx, cx, cy, s, t, p.stunTime);
  }

  /** Cœurs du boss au-dessus de sa tête. */
  private drawBossHp(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, hp: number, max: number, t: number) {
    const r = s * 0.17;
    const gap = r * 2.3;
    const x0 = cx - ((max - 1) * gap) / 2;
    const pulse = t - this.bossHitAt < 0.5 ? 1 + 0.4 * (1 - (t - this.bossHitAt) / 0.5) : 1;
    ctx.save();
    ctx.fillStyle = "rgba(20,12,40,0.75)";
    ctx.beginPath();
    ctx.roundRect(x0 - r * 1.5, cy - r * 1.4, (max - 1) * gap + r * 3, r * 2.8, r * 1.4);
    ctx.fill();
    for (let i = 0; i < max; i++) {
      const x = x0 + i * gap;
      const on = i < hp;
      const k = on && i === hp - 1 ? pulse : 1;
      ctx.save();
      ctx.translate(x, cy);
      ctx.scale(k, k);
      ctx.fillStyle = on ? "#ff4d6d" : "rgba(255,255,255,0.22)";
      ctx.beginPath();
      ctx.moveTo(0, r * 0.75);
      ctx.bezierCurveTo(-r * 1.25, -r * 0.1, -r * 0.6, -r * 1.05, 0, -r * 0.35);
      ctx.bezierCurveTo(r * 0.6, -r * 1.05, r * 1.25, -r * 0.1, 0, r * 0.75);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  /** Nuages toxiques : nappe verte/violette animée, qui apparaît et s'efface en douceur. */
  private drawToxic(m: Match) {
    const ctx = this.ctx;
    const s = this.s;
    const g = m.grid;
    const t = this.time;
    // une case couverte par plusieurs nuages n'est dessinée qu'une fois (avec le plus long restant)
    const cover = new Map<number, number>();
    for (const z of m.toxicZones) {
      const fadeIn = Math.min(1, (z.duration - z.timeLeft) / 0.25);
      const fadeOut = Math.min(1, z.timeLeft / 0.6);
      const a = Math.max(0, Math.min(fadeIn, fadeOut));
      for (const i of z.cells) cover.set(i, Math.max(cover.get(i) ?? 0, a));
    }
    ctx.save();
    for (const [i, a] of cover) {
      if (a <= 0) continue;
      const x = i % g.w;
      const y = (i - x) / g.w;
      const X = x * s;
      const Y = y * s;
      // nappe de fond
      ctx.globalAlpha = 0.32 * a;
      ctx.fillStyle = "#5bbf2a";
      ctx.fillRect(X + 1, Y + 1, s - 2, s - 2);
      // volutes qui ondulent (vert + violet)
      for (let k = 0; k < 3; k++) {
        const ph = t * (0.9 + k * 0.3) + i * 1.7 + k * 2.1;
        const px = X + s * (0.5 + 0.22 * Math.cos(ph));
        const py = Y + s * (0.5 + 0.18 * Math.sin(ph * 1.3));
        const r = s * (0.3 + 0.06 * Math.sin(ph * 2));
        const grd = ctx.createRadialGradient(px, py, 0, px, py, r);
        const col = k === 1 ? "154,90,224" : "143,232,90";
        grd.addColorStop(0, `rgba(${col},${0.55 * a})`);
        grd.addColorStop(1, `rgba(${col},0)`);
        ctx.globalAlpha = 1;
        ctx.fillStyle = grd;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
      }
      // petites bulles qui montent
      const bp = (t * 0.8 + ((i * 37) % 10) / 10) % 1;
      ctx.globalAlpha = (1 - bp) * 0.8 * a;
      ctx.fillStyle = "#d7ffb0";
      ctx.beginPath();
      ctx.arc(X + s * (0.25 + ((i * 13) % 5) * 0.12), Y + s * (0.8 - bp * 0.6), s * 0.04, 0, Math.PI * 2);
      ctx.fill();
      // de temps en temps, une bulle qui éclate au-dessus du nuage (particule légère)
      if (a > 0.5 && Math.random() < 0.012) this.particles.spawn("bubble", x + 0.2 + Math.random() * 0.6, y + 0.3 + Math.random() * 0.5, { z: 0.1, vz: 0.6, life: 0.7, size: 0.07, color: Math.random() < 0.5 ? "#b6f06a" : "#b98af0" });
    }
    ctx.restore();
  }

  /** Mot « arcade » : au plus 5 à l'écran (les plus anciens partent). */
  private callout(x: number, y: number, text: string, color: string, big: boolean) {
    if (this.reducedMotion && !big) return;
    // beaucoup d'effets au même moment : on n'en garde que 2 (lisibilité), sauf les gros
    if (!big && this.callouts.filter((c) => this.time - c.at < 0.15).length >= 2) return;
    this.callouts.push({ x, y, text, color, at: this.time, big });
    if (this.callouts.length > 5) this.callouts.shift();
  }

  private drawCallouts() {
    const ctx = this.ctx;
    const s = this.s;
    const DUR = 0.55;
    this.callouts = this.callouts.filter((c) => this.time - c.at < DUR);
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    for (const c of this.callouts) {
      const k = (this.time - c.at) / DUR;
      const pop = k < 0.18 ? 0.5 + (k / 0.18) * 0.7 : k < 0.3 ? 1.2 - ((k - 0.18) / 0.12) * 0.2 : 1;
      const size = s * (c.big ? 0.62 : 0.44) * pop;
      ctx.globalAlpha = k > 0.7 ? 1 - (k - 0.7) / 0.3 : 1;
      ctx.font = `900 ${Math.round(size)}px "Baloo 2", system-ui, sans-serif`;
      const x = c.x * s;
      const y = (c.y - 0.55 - k * 0.35) * s;
      ctx.lineWidth = Math.max(3, size * 0.18);
      ctx.strokeStyle = "#1b1c33";
      ctx.strokeText(c.text, x, y);
      ctx.fillStyle = c.color;
      ctx.fillText(c.text, x, y);
    }
    ctx.restore();
  }

  /** Joueur intoxiqué : teinte verte légère, bulles et jauge de doses au-dessus de la tête. */
  private drawPoisoned(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, t: number, dose: number) {
    ctx.save();
    const vg = ctx.createRadialGradient(cx, cy - s * 0.15, s * 0.05, cx, cy - s * 0.15, s * 0.48);
    vg.addColorStop(0, `rgba(143,232,90,${0.18 + dose * 0.08})`);
    vg.addColorStop(1, "rgba(143,232,90,0)");
    ctx.fillStyle = vg;
    ctx.beginPath();
    ctx.arc(cx, cy - s * 0.15, s * 0.48, 0, Math.PI * 2);
    ctx.fill();
    // jauge : une pastille par dose (rouge à la dernière avant l'élimination)
    const n = TOXIC.lethalDoses;
    const w = s * 0.13;
    const y = cy - s * 0.92;
    for (let k = 0; k < n; k++) {
      const x = cx + (k - (n - 1) / 2) * w * 1.25;
      ctx.fillStyle = k < dose ? (dose >= n - 1 ? "#ff4a4a" : "#8fe85a") : "rgba(20,20,30,0.55)";
      ctx.strokeStyle = "#1b1b2e";
      ctx.lineWidth = Math.max(1, s * 0.025);
      ctx.beginPath();
      ctx.arc(x, y + (k < dose ? Math.sin(t * 10 + k) * s * 0.01 : 0), w / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Flocon simple (3 traits) — centre (x, y), rayon r. */
  private flake(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
    for (let j = 0; j < 3; j++) {
      const b = (j * Math.PI) / 3;
      ctx.beginPath();
      ctx.moveTo(x - Math.cos(b) * r, y - Math.sin(b) * r);
      ctx.lineTo(x + Math.cos(b) * r, y + Math.sin(b) * r);
      ctx.stroke();
    }
  }

  /** Bombe télécommandée : petite antenne et voyant rouge qui clignote. */
  private drawRemoteBomb(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, t: number) {
    ctx.save();
    // bombe armée : cible rouge au sol qui pulse (on voit tout de suite qu'elle peut sauter à tout moment)
    const ph = (t * 1.6) % 1;
    ctx.strokeStyle = `rgba(255,59,59,${0.75 * (1 - ph)})`;
    ctx.lineWidth = Math.max(1.5, s * 0.04);
    ctx.beginPath();
    ctx.ellipse(cx, cy + s * 0.3, s * (0.3 + ph * 0.2), s * (0.11 + ph * 0.07), 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = "#cfd3e0";
    ctx.lineWidth = Math.max(1.2, s * 0.03);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.12, cy - s * 0.2);
    ctx.lineTo(cx - s * 0.22, cy - s * 0.48);
    ctx.stroke();
    const on = Math.floor(t * 4) % 2 === 0;
    ctx.fillStyle = on ? "#ff3b3b" : "#7a1a1a";
    ctx.beginPath();
    ctx.arc(cx - s * 0.22, cy - s * 0.5, s * 0.055, 0, Math.PI * 2);
    ctx.fill();
    if (on) {
      ctx.globalAlpha = 0.35;
      ctx.beginPath();
      ctx.arc(cx - s * 0.22, cy - s * 0.5, s * 0.12, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /** Bombe « réaction en chaîne » : anneau doré et maillons qui tournent autour. */
  private drawChainBomb(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, t: number) {
    ctx.save();
    ctx.strokeStyle = "#ffd23f";
    ctx.lineWidth = Math.max(1.5, s * 0.045);
    ctx.setLineDash([s * 0.07, s * 0.05]);
    ctx.lineDashOffset = -t * s * 0.6;
    ctx.beginPath();
    ctx.arc(cx, cy, s * 0.44, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    // trois maillons
    ctx.lineWidth = Math.max(1.2, s * 0.035);
    for (let k = 0; k < 3; k++) {
      const a = t * 2.2 + (k * Math.PI * 2) / 3;
      const x = cx + Math.cos(a) * s * 0.44;
      const y = cy + Math.sin(a) * s * 0.44;
      ctx.fillStyle = "#3a2a00";
      ctx.beginPath();
      ctx.ellipse(x, y, s * 0.075, s * 0.045, a + Math.PI / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Étincelle qui court d'une bombe à la suivante pendant le délai de la cascade, puis s'efface. */
  private drawLinks() {
    const ctx = this.ctx;
    const s = this.s;
    this.links = this.links.filter((l) => this.time - l.at < l.delay + 0.25);
    ctx.save();
    ctx.lineCap = "round";
    for (const l of this.links) {
      const age = this.time - l.at;
      const k = Math.min(1, age / l.delay);
      const fade = age > l.delay ? 1 - (age - l.delay) / 0.25 : 1;
      const x1 = (l.x + 0.5) * s;
      const y1 = (l.y + 0.5) * s;
      const x2 = (l.toX + 0.5) * s;
      const y2 = (l.toY + 0.5) * s;
      const hx = x1 + (x2 - x1) * k;
      const hy = y1 + (y2 - y1) * k;
      // traînée lumineuse
      ctx.globalAlpha = 0.85 * fade;
      ctx.strokeStyle = l.color ?? "#ffb31a";
      ctx.lineWidth = Math.max(2, s * 0.08);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(hx, hy);
      ctx.stroke();
      ctx.strokeStyle = "#fff6c8";
      ctx.lineWidth = Math.max(1, s * 0.03);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(hx, hy);
      ctx.stroke();
      // tête de l'étincelle
      if (k < 1) {
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(hx, hy, s * 0.09, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  /** Bombe toxique : reflet vert, symbole ☣ et petite fumée verte/violette qui s'échappe. */
  private drawToxicBomb(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, t: number) {
    ctx.save();
    const g = ctx.createRadialGradient(cx, cy, s * 0.12, cx, cy, s * 0.5);
    g.addColorStop(0, "rgba(143,232,90,0)");
    g.addColorStop(0.65, "rgba(143,232,90,0.3)");
    g.addColorStop(1, "rgba(143,232,90,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, s * 0.5, 0, Math.PI * 2);
    ctx.fill();
    // bande verte
    ctx.strokeStyle = "#7dd63f";
    ctx.lineWidth = Math.max(1.5, s * 0.05);
    ctx.beginPath();
    ctx.ellipse(cx, cy + s * 0.04, s * 0.3, s * 0.09, 0, 0.1, Math.PI - 0.1);
    ctx.stroke();
    // volutes qui s'échappent de la mèche
    for (let k = 0; k < 3; k++) {
      const ph = (t * 0.9 + k / 3) % 1;
      ctx.globalAlpha = (1 - ph) * 0.7;
      ctx.fillStyle = k % 2 ? "#9a5ae0" : "#8fe85a";
      ctx.beginPath();
      ctx.arc(cx + s * (0.12 + Math.sin(ph * 6 + k) * 0.06), cy - s * (0.3 + ph * 0.35), s * (0.05 + ph * 0.06), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /** Bombe gelante : reflet glacé, givre sur le dessus et petit flocon. */
  private drawFrostBomb(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, t: number) {
    ctx.save();
    const g = ctx.createRadialGradient(cx, cy, s * 0.12, cx, cy, s * 0.52);
    g.addColorStop(0, "rgba(200,245,255,0.0)");
    g.addColorStop(0.65, "rgba(200,245,255,0.32)");
    g.addColorStop(1, "rgba(200,245,255,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, s * 0.52, 0, Math.PI * 2);
    ctx.fill();
    // calotte de givre
    ctx.fillStyle = "rgba(230,250,255,0.85)";
    ctx.beginPath();
    ctx.ellipse(cx - s * 0.04, cy - s * 0.17, s * 0.17, s * 0.07, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = Math.max(1.2, s * 0.035);
    ctx.lineCap = "round";
    this.flake(ctx, cx + s * 0.02, cy + s * 0.04, s * 0.1);
    // cristaux qui scintillent autour
    for (let k = 0; k < 3; k++) {
      const a = t * 1.5 + (k * Math.PI * 2) / 3;
      ctx.globalAlpha = 0.5 + 0.5 * Math.sin(t * 5 + k);
      this.flake(ctx, cx + Math.cos(a) * s * 0.42, cy + Math.sin(a) * s * 0.36, s * 0.05);
    }
    ctx.restore();
  }

  /** Souffle glacé : voile blanc-bleu et éclats de givre sur les cases touchées (≈ 0,7 s). */
  private drawFrosts(m: Match) {
    const ctx = this.ctx;
    const s = this.s;
    const g = m.grid;
    const DUR = 0.7;
    this.frosts = this.frosts.filter((f) => this.time - f.at < DUR);
    for (const f of this.frosts) {
      const k = (this.time - f.at) / DUR;
      const a = 1 - k;
      const grow = Math.min(1, k * 4);
      ctx.save();
      // éclats de glace qui jaillissent du centre (début seulement)
      if (k < 0.5) {
        const cx = (f.x + 0.5) * s;
        const cy = (f.y + 0.5) * s;
        const len = s * (0.25 + 0.55 * Math.min(1, k * 5));
        ctx.globalAlpha = 1 - k * 2;
        ctx.fillStyle = "#e8fbff";
        ctx.strokeStyle = "#7fd4ff";
        ctx.lineWidth = Math.max(1, s * 0.025);
        for (let j = 0; j < 8; j++) {
          const a = (j / 8) * Math.PI * 2 + 0.2;
          const w = s * 0.07;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a + Math.PI / 2) * w, cy + Math.sin(a + Math.PI / 2) * w);
          ctx.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
          ctx.lineTo(cx + Math.cos(a - Math.PI / 2) * w, cy + Math.sin(a - Math.PI / 2) * w);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
      for (const i of f.cells) {
        const x = i % g.w;
        const y = (i - x) / g.w;
        const d = Math.abs(x - f.x) + Math.abs(y - f.y);
        // l'onde de froid part du centre
        if (d > grow * 6) continue;
        ctx.fillStyle = `rgba(190,240,255,${0.3 * a})`;
        ctx.fillRect(x * s + 2, y * s + 2, s - 4, s - 4);
        ctx.strokeStyle = `rgba(255,255,255,${0.7 * a})`;
        ctx.lineWidth = Math.max(1, s * 0.03);
        ctx.strokeRect(x * s + 2, y * s + 2, s - 4, s - 4);
        // éclats de glace aux coins de la case
        ctx.fillStyle = `rgba(255,255,255,${0.8 * a})`;
        const h = ((i * 37) % 5) / 5;
        ctx.beginPath();
        ctx.moveTo(x * s + s * (0.2 + h * 0.5), y * s + s * 0.22);
        ctx.lineTo(x * s + s * (0.26 + h * 0.5), y * s + s * 0.42);
        ctx.lineTo(x * s + s * (0.14 + h * 0.5), y * s + s * 0.38);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
  }

  /** Joueur gelé : voile glacé léger sur le personnage, givre au sol, flocon et jauge. */
  private drawFrozen(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, t: number, left: number) {
    ctx.save();
    // voile glacé (le personnage reste bien visible dessous)
    const vg = ctx.createRadialGradient(cx, cy - s * 0.15, s * 0.05, cx, cy - s * 0.15, s * 0.5);
    vg.addColorStop(0, "rgba(200,245,255,0.4)");
    vg.addColorStop(1, "rgba(200,245,255,0)");
    ctx.fillStyle = vg;
    ctx.beginPath();
    ctx.arc(cx, cy - s * 0.15, s * 0.5, 0, Math.PI * 2);
    ctx.fill();
    // plaque de givre au sol
    ctx.fillStyle = "rgba(210,248,255,0.45)";
    ctx.beginPath();
    ctx.ellipse(cx, cy + s * 0.32, s * 0.36, s * 0.13, 0, 0, Math.PI * 2);
    ctx.fill();
    // jauge du temps restant
    ctx.strokeStyle = "#e8fbff";
    ctx.lineWidth = Math.max(2, s * 0.05);
    ctx.beginPath();
    ctx.ellipse(cx, cy + s * 0.32, s * 0.4, s * 0.15, 0, -Math.PI / 2, -Math.PI / 2 + Math.min(1, left / FREEZE.duration) * Math.PI * 2);
    ctx.stroke();
    // cristaux qui tournent autour
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = Math.max(1, s * 0.03);
    ctx.lineCap = "round";
    for (let k = 0; k < 3; k++) {
      const a = t * 2 + (k * Math.PI * 2) / 3;
      ctx.globalAlpha = 0.6 + 0.4 * Math.sin(t * 6 + k);
      this.flake(ctx, cx + Math.cos(a) * s * 0.38, cy - s * 0.1 + Math.sin(a) * s * 0.28, s * 0.06);
    }
    ctx.globalAlpha = 1;
    ctx.font = `${Math.round(s * 0.32)}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("❄️", cx - s * 0.3, cy - s * 0.78 + Math.sin(t * 4) * s * 0.03);
    ctx.restore();
  }

  /** Éclair en zigzag entre deux points (pixels). */
  private bolt(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, jag: number, steps = 5) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    const nx = -(y2 - y1);
    const ny = x2 - x1;
    const len = Math.hypot(nx, ny) || 1;
    for (let k = 1; k < steps; k++) {
      const f = k / steps;
      const o = (Math.random() - 0.5) * 2 * jag;
      ctx.lineTo(x1 + (x2 - x1) * f + (nx / len) * o, y1 + (y2 - y1) * f + (ny / len) * o);
    }
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  /** Bombe électrique : reflet bleu + petits arcs qui crépitent autour. */
  private drawElecBomb(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, t: number) {
    ctx.save();
    const g = ctx.createRadialGradient(cx, cy, s * 0.15, cx, cy, s * 0.55);
    g.addColorStop(0, "rgba(90,180,255,0.0)");
    g.addColorStop(0.6, "rgba(90,180,255,0.28)");
    g.addColorStop(1, "rgba(90,180,255,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, s * 0.55, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const n = 2 + (Math.floor(t * 14) % 2);
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2;
      ctx.strokeStyle = k % 2 ? "#ffe45c" : "#bfeaff";
      ctx.lineWidth = Math.max(1.2, s * 0.035);
      this.bolt(ctx, cx + Math.cos(a) * s * 0.22, cy + Math.sin(a) * s * 0.22, cx + Math.cos(a + 0.4) * s * 0.46, cy + Math.sin(a + 0.4) * s * 0.46, s * 0.05, 3);
    }
    // petit éclair sur la bombe
    ctx.fillStyle = "#ffe45c";
    ctx.beginPath();
    ctx.moveTo(cx + s * 0.03, cy - s * 0.12);
    ctx.lineTo(cx - s * 0.07, cy + s * 0.03);
    ctx.lineTo(cx, cy + s * 0.03);
    ctx.lineTo(cx - s * 0.03, cy + s * 0.14);
    ctx.lineTo(cx + s * 0.08, cy - s * 0.02);
    ctx.lineTo(cx + s * 0.01, cy - s * 0.02);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  /** Décharge : voile bleu léger sur les cases touchées + éclairs depuis le centre (≈ 0,4 s). */
  private drawShocks(m: Match) {
    const ctx = this.ctx;
    const s = this.s;
    const g = m.grid;
    const DUR = 0.4;
    this.shocks = this.shocks.filter((sh) => this.time - sh.at < DUR);
    for (const sh of this.shocks) {
      const k = (this.time - sh.at) / DUR;
      const a = 1 - k;
      ctx.save();
      ctx.fillStyle = `rgba(110,190,255,${0.26 * a})`;
      for (const i of sh.cells) {
        const x = i % g.w;
        const y = (i - x) / g.w;
        ctx.fillRect(x * s + 1, y * s + 1, s - 2, s - 2);
      }
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      const cx = (sh.x + 0.5) * s;
      const cy = (sh.y + 0.5) * s;
      const far = sh.cells.filter((_, j) => j % 2 === 0).slice(0, 10);
      for (const [j, i] of far.entries()) {
        const x = i % g.w;
        const y = (i - x) / g.w;
        ctx.globalAlpha = a;
        ctx.strokeStyle = j % 3 === 0 ? "#ffe45c" : "#bfeaff";
        ctx.lineWidth = Math.max(2, s * 0.07 * a + 1);
        this.bolt(ctx, cx, cy, (x + 0.5) * s, (y + 0.5) * s, s * 0.14, 4);
      }
      ctx.restore();
    }
  }

  /** Joueur paralysé : arcs électriques autour du corps + jauge de temps restant. */
  private drawStunned(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, t: number, left: number) {
    ctx.save();
    // halo bleu discret autour du personnage (il reste bien visible)
    const hg = ctx.createRadialGradient(cx, cy - s * 0.15, s * 0.15, cx, cy - s * 0.15, s * 0.6);
    hg.addColorStop(0, "rgba(120,200,255,0)");
    hg.addColorStop(0.7, `rgba(120,200,255,${0.22 + 0.12 * Math.sin(t * 30)})`);
    hg.addColorStop(1, "rgba(120,200,255,0)");
    ctx.fillStyle = hg;
    ctx.beginPath();
    ctx.arc(cx, cy - s * 0.15, s * 0.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (let k = 0; k < 4; k++) {
      const a = Math.random() * Math.PI * 2;
      ctx.strokeStyle = k % 2 ? "#ffe45c" : "#bfeaff";
      ctx.lineWidth = Math.max(2, s * 0.06);
      this.bolt(ctx, cx + Math.cos(a) * s * 0.18, cy - s * 0.15 + Math.sin(a) * s * 0.28, cx + Math.cos(a + 0.9) * s * 0.36, cy - s * 0.15 + Math.sin(a + 0.9) * s * 0.4, s * 0.06, 3);
    }
    // jauge : anneau bleu au sol qui se vide
    ctx.strokeStyle = "#7fd4ff";
    ctx.lineWidth = Math.max(2, s * 0.06);
    ctx.beginPath();
    ctx.ellipse(cx, cy + s * 0.32, s * 0.4, s * 0.15, 0, -Math.PI / 2, -Math.PI / 2 + Math.min(1, left / SHOCK.stun) * Math.PI * 2);
    ctx.stroke();
    // petit éclair au-dessus de la tête
    const bob = Math.sin(t * 18) * s * 0.03;
    ctx.font = `${Math.round(s * 0.34)}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("⚡", cx + s * 0.28, cy - s * 0.78 + bob);
    ctx.restore();
  }

  private drawEmote(id: number, x: number, y: number, head: number) {
    const f = this.pfx.get(id);
    if (!f?.emote) return;
    const def = getEmote(f.emote.id);
    const age = this.time - f.emote.at;
    if (!def || age > EMOTE_DURATION) {
      f.emote = null;
      return;
    }
    if (def.anim === "party" && !f.emote.burst) {
      f.emote.burst = true;
      this.particles.confetti(x, y - head - 0.4, 26);
    }
    // bulle au-dessus de la tête, ou sur le côté si elle sortirait de l'écran
    let bx = x * this.s;
    let by = (y - head - 0.62) * this.s;
    let below = false;
    if (this.oy + by - this.s * 0.45 < 0) {
      bx += this.s * 0.95;
      by = (y - 0.55) * this.s;
      below = true;
    } else if (def.taunt && this.oy + by - this.s * 0.85 < 0) below = true;
    drawEmoteBubble(this.ctx, bx, by, this.s, def, age, false, below);
  }

  private drawDying(m: Match, d: Dying) {
    const p = m.players[d.id];
    const c = lookOf(p.characterId, p.skinId, p.accessoryId);
    const s = this.s;
    const ctx = this.ctx;
    const cx = d.x * s;
    const cy = d.y * s;
    if (d.t < 0.45) {
      const k = d.t / 0.45;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(k * Math.PI * 3);
      ctx.scale(1 - k * 0.7, 1 - k * 0.7);
      ctx.globalAlpha = 1 - k * 0.3;
      drawCharacter(ctx, 0, 0, s, c, { faceX: 0, faceY: 1, walk: 0, moving: false, t: this.time, squash: 1, expr: "dizzy", hurt: Math.floor(d.t * 20) % 2 === 0 ? 0 : 0.9 }, this.art.ink);
      ctx.restore();
    } else {
      // petit fantôme qui s'envole
      const k = (d.t - 0.45) / 0.95;
      const gy = cy - k * s * 1.4;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - k);
      ctx.fillStyle = c.palette.light;
      ctx.beginPath();
      ctx.arc(cx, gy - s * 0.1, s * 0.22, Math.PI, 0);
      ctx.lineTo(cx + s * 0.22, gy + s * 0.15);
      for (let i = 0; i < 4; i++) {
        const xx = cx + s * 0.22 - (i + 0.5) * s * 0.11;
        ctx.lineTo(xx, gy + s * (i % 2 ? 0.15 : 0.08) + Math.sin(this.time * 10 + i) * s * 0.02);
      }
      ctx.lineTo(cx - s * 0.22, gy + s * 0.15);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = this.art.ink;
      ctx.beginPath();
      ctx.arc(cx - s * 0.07, gy - s * 0.1, s * 0.03, 0, Math.PI * 2);
      ctx.arc(cx + s * 0.07, gy - s * 0.1, s * 0.03, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
}
