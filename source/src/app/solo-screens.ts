/**
 * Écrans TOUR INFINIE et DÉFI DE LA SEMAINE (onglets de l'Aventure).
 * Règles : meta/tower.ts et meta/challenge.ts ; objectifs en jeu : core/adventure.ts.
 */
import { audio } from "../audio/audio";
import { getMode } from "../core/modes";
import { getMap } from "../maps";
import { GOAL_ICON, goalText, type AdvLevel } from "../meta/adventure";
import {
  challengeEnd, challengeLevel, challengeMedals, challengeName, challengeWeek, ensureChallenge, recordChallenge,
} from "../meta/challenge";
import { trustedNow } from "../meta/clock";
import { grantAll, type Granted } from "../meta/grants";
import { addPassStars } from "../meta/pass";
import { PET_SOLO_XP, addPetXp } from "../meta/pets";
import type { Reward } from "../meta/progress-config";
import { TOWER_PASS_STARS, nextTowerGift, recordTower, towerBase, towerFloor, towerReward } from "../meta/tower";
import type { WorldRank } from "../net/world";
import { head, rewardChips, tip, type AdvResult } from "./adventure-screen";
import { fmt, type AppCtx } from "./ctx";
import { showGranted } from "./rewards";
import { weeklyPrize } from "./world-screen";

const $ = (id: string) => document.getElementById(id)!;
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const DIFF: Record<string, string> = { easy: "facile", normal: "moyen", hard: "fort", expert: "expert" };

export const isTowerLevel = (l: AdvLevel) => l.id.startsWith("T-");
export const isChallengeLevel = (l: AdvLevel) => l.id.startsWith("C-");

function foesText(l: AdvLevel): string {
  if (l.goal === "boss") return `👹 <b>${l.boss!.name}</b> · ${l.rules.boss!.hp} ❤️`;
  const n = l.bots.length;
  if (!n) return "🎯 Seul sur la carte";
  return `⚔️ ${n} adversaire${n > 1 ? "s" : ""} (${[...new Set(l.bots.map((d) => DIFF[d]))].join(", ")})`;
}
function tags(l: AdvLevel): string {
  const mode = getMode(l.modeId);
  return `<span>${mode.emoji ?? ""} ${mode.name}</span><span>🗺️ ${getMap(l.mapId).name}</span><span>⏱️ ${mmss(l.rules.duration)}</span>`;
}

/** Fenêtre de fin (étage ou défi). */
export function resultSheet(ctx: AppCtx, o: { won: boolean; top: string; kick: string; lines: string; rewards?: Reward[]; tip?: string; buttons: [string, string, () => void][] }) {
  ctx.modal.open(
    (sheet, close) => {
      sheet.classList.add("adv-res", o.won ? "won" : "lost");
      sheet.insertAdjacentHTML(
        "beforeend",
        `<p class="ar-lvl">${o.top}</p><h2 class="ar-kick">${o.kick}</h2>${o.lines}
        ${o.rewards?.length ? `<div class="ar-rw">${rewardChips(o.rewards)}</div>` : ""}${o.tip ? `<p class="ar-tip">${o.tip}</p>` : ""}`,
      );
      const row = document.createElement("div");
      row.className = "ar-actions";
      for (const [cls, html, fn] of o.buttons) {
        const b = document.createElement("button");
        b.className = `btn ${cls}`;
        b.innerHTML = html;
        b.addEventListener("click", () => {
          ctx.click();
          close();
          fn();
        });
        row.appendChild(b);
      }
      sheet.appendChild(row);
    },
    { closable: false },
  );
}

// ================================================================== Tour
export class TowerScreen {
  constructor(
    private ctx: AppCtx,
    private onPlay: (l: AdvLevel) => void,
    private onChange: () => void = () => {},
  ) {
    $("twGo").addEventListener("click", () => {
      ctx.click();
      this.onPlay(towerFloor(ctx.profile.tower.floor));
    });
  }

  render() {
    const p = this.ctx.profile;
    const f = p.tower.floor;
    const l = towerFloor(f);
    $("towerBest").innerHTML = `🏆 Record : <b>${p.tower.best}</b>`;
    // la tour : quelques étages autour du joueur, le plus haut en premier
    const from = Math.max(1, f - 2);
    let html = "";
    for (let k = from + 6; k >= from; k--) {
      const t = towerFloor(k);
      const gift = k % 5 === 0 ? (k === 20 || k === 50 ? "🐾" : "🎁") : "";
      html += `<div class="tw-floor${k === f ? " cur" : k < f ? " done" : ""}${t.goal === "boss" ? " boss" : ""}${towerBase(k) === k ? " base" : ""}" data-f="${k}">
        <span class="tw-n">${k}</span><span class="tw-ic">${k < f ? "✓" : t.modeId === "potato" ? "🥔" : GOAL_ICON[t.goal]}</span><span class="tw-w"><i></i><i></i></span>${gift && k > p.tower.best ? `<em>${gift}</em>` : ""}</div>`;
    }
    $("twStack").innerHTML = html;
    $("twStack").querySelector(".cur .tw-w")?.replaceChildren(head(p.characterId, p.equippedSkins[p.characterId], 52, "tw-me", "happy"));
    const fresh = f > p.tower.best;
    const base = towerBase(f);
    const gift = nextTowerGift(p);
    $("twInfo").innerHTML = `<div class="as-head"><span class="as-num">${l.goal === "boss" ? "BOSS · " : ""}ÉTAGE ${f}</span><h2>${l.modeId === "potato" ? "🥔" : GOAL_ICON[l.goal]} ${goalText(l)}</h2></div>
      <p class="as-tags">${tags(l)}</p><p class="as-foes">${foesText(l)}</p>
      <p class="as-rw">${fresh ? `<span>Récompense :</span> ${rewardChips(towerReward(f))}` : "✅ Récompense déjà gagnée"}</p>
      <p class="tw-rule">${f === base ? "🛡️ Palier : tu ne peux pas descendre plus bas." : `⚠️ Si tu perds, tu redescends à l'étage ${base}.`}</p>
      <p class="tw-next"><span>Prochain cadeau à l'étage <b>${gift.floor}</b></span> ${rewardChips([gift.reward])}</p>`;
    this.onChange();
  }

  /** Fin d'un étage : enregistre, récompense, propose la suite. */
  finish(l: AdvLevel, r: AdvResult) {
    const p = this.ctx.profile;
    const o = recordTower(p, l.n, r.won);
    const pass = r.won ? addPassStars(p, TOWER_PASS_STARS) : null;
    const pet = r.won ? addPetXp(p, PET_SOLO_XP) : null;
    this.ctx.persist();
    this.ctx.wallet.countTo();
    this.render();
    const why = r.why === "time" ? "⏱️ Temps écoulé" : "💥 Tu as été touché";
    const back: [string, string, () => void] = ["btn-ghost", "<span>🗼 Tour</span>", () => this.render()];
    resultSheet(this.ctx, {
      won: r.won,
      top: `TOUR · ÉTAGE ${l.n}`,
      kick: r.won ? "ÉTAGE RÉUSSI !" : "RATÉ…",
      lines: r.won
        ? `<p class="ar-facts">${o.record ? '<em class="ar-rec">NOUVEAU RECORD !</em>' : ""}${pass?.stars ? ` <span>⭐ +${pass.stars} Pass</span>` : ""}${pet ? ` <span>🐾 +${pet.xp} XP</span>` : ""}</p>`
        : `<p class="ar-why">${why}</p><p class="ar-facts">${o.next === l.n ? `Tu restes à l'étage ${o.next}` : `Tu redescends à l'étage ${o.next}`}</p>`,
      rewards: o.granted.map((g) => g.reward),
      tip: r.won ? undefined : tip(l),
      buttons: r.won ? [back, ["btn-yellow", `<span>ÉTAGE ${o.next} ▶</span>`, () => this.onPlay(towerFloor(o.next))]] : [back, ["btn-yellow", "<span>↻ RÉESSAYER</span>", () => this.onPlay(towerFloor(o.next))]],
    });
    if (r.won) audio.play(o.record ? "levelup" : "win");
  }
}

// ================================================================== Défi
export class ChallengeScreen {
  private seq = 0;

  constructor(
    private ctx: AppCtx,
    private world: WorldRank,
    private onPlay: (l: AdvLevel) => void,
    private onChange: () => void = () => {},
  ) {
    $("chGo").addEventListener("click", () => {
      ctx.click();
      this.onPlay(challengeLevel(this.week()));
    });
  }

  week(): string {
    return challengeWeek(trustedNow(this.ctx.profile).getTime());
  }

  private left(week: string): string {
    const h = Math.max(0, Math.floor((challengeEnd(week) - trustedNow(this.ctx.profile).getTime()) / 3600_000));
    return h >= 48 ? `${Math.floor(h / 24)} jours` : h >= 1 ? `${h} h` : "moins d'une heure";
  }

  render(load = true) {
    const p = this.ctx.profile;
    const week = this.week();
    const c = ensureChallenge(p, week);
    const l = challengeLevel(week);
    $("chalLeft").innerHTML = `⏳ Fin dans <b>${this.left(week)}</b>`;
    const top = Math.max(1, challengeMedals(week)[2].score);
    $("chInfo").innerHTML = `<div class="as-head"><span class="as-num">${challengeName(week).toUpperCase()}</span><h2>${l.modeId === "potato" ? "🥔" : GOAL_ICON[l.goal]} ${goalText(l)}</h2></div>
      <p class="as-tags">${tags(l)}<span>${foesText(l)}</span></p>
      <div class="ch-medals">${challengeMedals(week)
        .map((m, i) => `<div class="ch-m${i < c.medals ? " on" : ""}"><span>${m.icon}</span><b>${fmt(m.score)}</b><small>${i < c.medals ? "✓ Gagnée" : rewardChips(m.reward)}</small></div>`)
        .join("")}</div>
      <div class="ch-best"><span>Ton meilleur score</span><b>${fmt(c.best)}</b><span class="xpbar"><i style="width:${Math.min(100, (c.best / top) * 100)}%"></i></span></div>
      <p class="tw-rule">Même partie pour tout le monde. Essaie autant que tu veux, seul ton meilleur score compte !</p>`;
    this.onChange();
    if (load) void this.loadBoard();
  }

  private async loadBoard() {
    const list = $("chList");
    if (!this.world.available) {
      list.innerHTML = `<p class="world-empty">🌐 Le classement mondial a besoin d'internet.</p>`;
      return;
    }
    if (!list.childElementCount) list.innerHTML = `<p class="world-empty">Chargement…</p>`;
    const n = ++this.seq;
    try {
      // une partie jouée sans connexion part d'abord
      await this.world.challengeFlush();
      const b = await this.world.challengeBoard();
      if (n !== this.seq) return;
      list.innerHTML = b.entries.length
        ? `<ol class="world-rows">${b.entries.map((e, i) => `<li class="${e.me ? "me" : ""}${i < 3 ? ` top${i + 1}` : ""}"><span class="wr-pos"><i>${i + 1}</i></span><b class="wr-name" data-no-i18n>${esc(e.n)}</b><span class="wr-pts">${fmt(e.p)}</span></li>`).join("")}</ol>`
        : `<p class="world-empty">Personne n'a encore relevé le défi cette semaine.<br><b>Sois le premier !</b></p>`;
      $("chMe").innerHTML = b.me ? `Ta place : <b>${b.me.pos}</b> sur ${b.total}` : "";
      const last = b.last;
      const p = this.ctx.profile;
      if (last?.pos && p.chal.prize !== last.week) {
        p.chal.prize = last.week;
        const granted = grantAll(p, weeklyPrize(last.pos), [], "Défi de la semaine");
        this.ctx.persist();
        this.onChange();
        showGranted(this.ctx, `🏆 ${last.pos === 1 ? "1er" : `${last.pos}e`} du défi !`, granted, { sub: "Ta récompense du Défi de la semaine" });
      }
    } catch {
      if (n === this.seq) list.innerHTML = `<p class="world-empty">😕 Classement indisponible pour le moment.</p>`;
    }
  }

  finish(l: AdvLevel, r: AdvResult, score: number, log: number[] | null, characterId: string) {
    const p = this.ctx.profile;
    const week = l.id.slice(2);
    // la semaine a changé pendant la partie : l'essai ne compte plus
    const live = week === this.week();
    const res = live ? recordChallenge(p, week, score) : { record: false, medals: [] };
    const granted: Granted[] = [];
    for (const m of res.medals) grantAll(p, m.reward, granted, "Défi de la semaine");
    const pet = r.won ? addPetXp(p, PET_SOLO_XP) : null;
    this.ctx.persist();
    this.ctx.wallet.countTo();
    this.render(false);
    if (live && res.record && log) {
      void this.world.challengeSubmit({ week, characterId, score, log }).then((x) => {
        if (x?.ok && x.pos) this.ctx.toast(`🏆 Défi : tu es ${x.pos}e du classement !`, "good");
        void this.loadBoard();
      });
    } else void this.loadBoard();
    const next = challengeMedals(week)[p.chal.medals];
    resultSheet(this.ctx, {
      won: r.won,
      top: "DÉFI DE LA SEMAINE",
      kick: `${fmt(score)} PTS`,
      lines: `<p class="ar-facts">${res.record ? '<em class="ar-rec">NOUVEAU RECORD !</em>' : `Ton meilleur score : <b>${fmt(p.chal.best)}</b>`}${pet ? ` <span>🐾 +${pet.xp} XP</span>` : ""}</p>${
        res.medals.length ? `<p class="ch-won">${res.medals.map((m) => m.icon).join(" ")}</p>` : next ? `<p class="ar-facts">${next.icon} Prochaine médaille à <b>${fmt(next.score)}</b></p>` : ""
      }`,
      rewards: granted.map((g) => g.reward),
      tip: r.won ? undefined : tip(l),
      buttons: [["btn-ghost", "<span>🏆 Défi</span>", () => this.render()], ["btn-yellow", "<span>↻ RÉESSAYER</span>", () => this.onPlay(challengeLevel(this.week()))]],
    });
    if (r.won || res.medals.length) audio.play(res.medals.length ? "levelup" : "win");
  }
}
