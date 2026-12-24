/**
 * Navigateur d'objets : sert à la fois la BOUTIQUE et la COLLECTION.
 *  - à gauche : grand aperçu animé de l'objet sélectionné + action
 *  - à droite : onglets par catégorie (+ filtre par personnage pour les
 *    skins) et grille de cartes.
 */
import { audio } from "../audio/audio";
import { CHARACTERS, RARITY_LABEL, RARITY_ORDER, getCharacter } from "../core/characters";
import { CATALOG, getItem, isBuyable, type CatalogItem, type ItemKind } from "../meta/catalog";
import { rankStepFor, unlockText } from "../meta/unlocks";
import { countOwned, equip, equippedSkin, featured, isEquipped, owns, priceOf } from "../meta/store";
import { PET_LEVEL_MAX, perkTexts, petState, petXpNeed } from "../meta/pets";
import { icon } from "../ui/icons";
import { itemCard } from "../ui/items";
import { Stage } from "../ui/stage";
import { drawPortrait } from "../ui/thumbs";
import { fmt, type AppCtx } from "./ctx";
import { renderBank } from "./bank";
import { confirmPurchase } from "./purchase";

/** Onglets regroupés (moins d'onglets) : persos + skins, « style » = accessoires + effets + bombes. */
type Group = "persos" | "pet" | "style" | "emote";
type Tab = "featured" | "bank" | Group;
const GROUPS: { id: Group; label: string; ic: string; kinds: ItemKind[] }[] = [
  { id: "persos", label: "Persos", ic: "🦊", kinds: ["character", "skin"] },
  { id: "pet", label: "Compagnons", ic: "🐾", kinds: ["pet"] },
  { id: "style", label: "Style", ic: "✨", kinds: ["accessory", "trail", "boom"] },
  { id: "emote", label: "Emotes", ic: "😀", kinds: ["emote", "title"] },
];
const groupOf = (k: ItemKind): Group => GROUPS.find((g) => g.kinds.includes(k))?.id ?? "persos";
const KIND_HEAD: Partial<Record<ItemKind, string>> = { accessory: "🎩 Accessoires", trail: "👣 Effets", boom: "💥 Bombes", emote: "😀 Emotes", title: "🏷️ Titres" };
/** ancien nom d'onglet (catégorie) → onglet regroupé */
function normTab(t: string): Tab {
  if (t === "featured" || t === "bank" || GROUPS.some((g) => g.id === t)) return t as Tab;
  return groupOf(t as ItemKind);
}

export class ItemBrowser {
  private stage: Stage;
  private tabsEl: HTMLElement;
  private subEl: HTMLElement;
  private gridEl: HTMLElement;
  private nameEl: HTMLElement;
  private rarEl: HTMLElement;
  private descEl: HTMLElement;
  private actEl: HTMLElement;
  private tab: Tab;
  private charFilter = "";
  private selected: string | null = null;

  constructor(
    root: HTMLElement,
    private mode: "shop" | "collection",
    private ctx: AppCtx,
  ) {
    root.innerHTML = `
      <aside class="preview panel">
        <canvas class="stage"></canvas>
        <div class="pv-info"><span class="rar-tag"></span><b class="pv-name"></b><p class="pv-desc"></p></div>
        <div class="pv-actions"></div>
      </aside>
      <div class="browse">
        <nav class="tabs" role="tablist"></nav>
        <div class="subtabs"></div>
        <div class="grid"></div>
      </div>`;
    this.stage = new Stage(root.querySelector<HTMLCanvasElement>(".stage")!, { y: 0.6 });
    this.tabsEl = root.querySelector(".tabs")!;
    this.subEl = root.querySelector(".subtabs")!;
    this.gridEl = root.querySelector(".grid")!;
    this.nameEl = root.querySelector(".pv-name")!;
    this.rarEl = root.querySelector(".rar-tag")!;
    this.descEl = root.querySelector(".pv-desc")!;
    this.actEl = root.querySelector(".pv-actions")!;
    this.tab = mode === "shop" ? "featured" : "persos";
  }

  /** Affichage de l'écran (éventuellement sur un objet précis). */
  open(itemId?: string, tab?: string) {
    const p = this.ctx.profile;
    this.charFilter = this.charFilter || p.characterId;
    if (tab && !getItem(tab)) this.tab = normTab(tab);
    if ((tab === "skin" || tab === "persos") && !itemId) this.charFilter = p.characterId;
    if (itemId) {
      const it = getItem(itemId);
      if (it) {
        if (!tab || getItem(tab)) this.tab = groupOf(it.kind);
        if (it.kind === "skin" || it.kind === "character") this.charFilter = it.characterId!;
        this.selected = it.id;
      }
    }
    this.render();
    if (!this.selected || !getItem(this.selected)) this.selectFirst();
    else this.select(this.selected, false);
    this.stage.start();
    if (this.mode === "shop") this.updateTimer();
  }

  private updateTimer() {
    const el = document.getElementById("shopTimer");
    if (!el) return;
    const ms = featured().refreshIn;
    const h = Math.floor(ms / 3600000);
    const m = Math.floor((ms % 3600000) / 60000);
    el.textContent = `Nouvelle sélection dans ${h} h ${String(m).padStart(2, "0")}`;
  }

  // ------------------------------------------------------------- onglets
  private tabs(): { id: Tab; label: string }[] {
    const list: { id: Tab; label: string }[] = GROUPS.filter((g) => this.mode === "collection" || CATALOG.some((i) => g.kinds.includes(i.kind) && isBuyable(i))).map((g) => ({ id: g.id, label: `${g.ic} ${g.label}` }));
    if (this.mode === "shop") list.unshift({ id: "featured", label: "Du jour" }, { id: "bank", label: "Bombers" });
    return list;
  }

  private render() {
    const p = this.ctx.profile;
    this.tabsEl.innerHTML = "";
    for (const t of this.tabs()) {
      const b = document.createElement("button");
      b.className = "tab" + (t.id === this.tab ? " sel" : "");
      b.setAttribute("role", "tab");
      b.dataset.tab = t.id;
      if (this.mode === "collection" && t.id !== "featured" && t.id !== "bank") {
        const c = GROUPS.find((g) => g.id === t.id)!.kinds.map((k) => countOwned(p, k)).reduce((a, x) => ({ owned: a.owned + x.owned, total: a.total + x.total }), { owned: 0, total: 0 });
        b.innerHTML = `${t.label} <small>${c.owned}/${c.total}</small>`;
      } else b.textContent = t.label;
      if (t.id === "featured") b.insertAdjacentHTML("afterbegin", "⭐ ");
      if (t.id === "bank") {
        b.classList.add("tab-bank");
        b.insertAdjacentHTML("afterbegin", '<i class="bomber"></i> ');
      }
      b.addEventListener("click", () => {
        audio.play("tab");
        this.tab = t.id;
        this.render();
        this.selectFirst();
      });
      this.tabsEl.appendChild(b);
    }
    // filtre par personnage (skins)
    this.subEl.innerHTML = "";
    this.subEl.hidden = this.tab !== "persos";
    if (this.tab === "persos") {
      for (const c of CHARACTERS) {
        const b = document.createElement("button");
        const own = p.ownedCharacters.includes(c.id);
        b.className = (c.id === this.charFilter ? "sel" : "") + (own ? "" : " locked") + (c.id === p.characterId ? " cur" : "");
        b.title = own ? c.name : `${c.name} (à débloquer)`;
        b.setAttribute("aria-label", `Skins de ${c.name}`);
        const cv = document.createElement("canvas");
        cv.width = cv.height = 72;
        b.appendChild(cv);
        drawPortrait(cv, c.id, equippedSkin(p, c.id), 1, 0, null, 0.98);
        b.addEventListener("click", () => {
          audio.play("tab");
          this.charFilter = c.id;
          this.render();
          this.selectFirst();
        });
        this.subEl.appendChild(b);
      }
    }
    this.renderGrid();
    if (this.mode === "collection") this.updateProgress();
  }

  private items(): CatalogItem[] {
    if (this.tab === "featured") return featured().items;
    if (this.tab === "bank") return [];
    const kinds = GROUPS.find((g) => g.id === this.tab)?.kinds ?? [];
    let list = CATALOG.filter((i) => kinds.includes(i.kind));
    // boutique : uniquement ce qui se vend (les exclusifs se gagnent)
    // … sauf les personnages de Compétition, montrés avec leur palier pour donner envie
    if (this.mode === "shop") list = list.filter((i) => isBuyable(i) || i.free || (i.kind === "character" && i.exclusive === "rank"));
    if (this.tab === "persos") list = list.filter((i) => i.characterId === this.charFilter);
    const rank = (i: CatalogItem) => (i.free ? -1 : RARITY_ORDER.indexOf(i.rarity));
    // le personnage avant ses skins ; dans « Style », regroupé par sorte d'objet
    const kindRank = (i: CatalogItem) => (i.kind === "character" ? -1 : kinds.indexOf(i.kind));
    return list.slice().sort((a, b) => kindRank(a) - kindRank(b) || rank(a) - rank(b) || a.price - b.price);
  }

  private renderGrid() {
    const p = this.ctx.profile;
    const grid = this.gridEl;
    grid.innerHTML = "";
    if (this.tab === "bank") {
      renderBank(this.ctx, grid, () => {
        this.ctx.wallet.sync();
        this.renderGrid();
      });
      return;
    }
    const wearer = { characterId: p.characterId, skinId: equippedSkin(p, p.characterId) };
    const feat = this.tab === "featured" ? featured() : null;
    if (feat) {
      const ms = feat.refreshIn;
      const head = document.createElement("div");
      head.className = "featured-head";
      head.style.gridColumn = "1 / -1";
      // compte à rebours en direct jusqu'à la nouvelle sélection (minuit)
      const end = Date.now() + ms;
      const hms = () => {
        const r = Math.max(0, end - Date.now());
        const h = Math.floor(r / 3600000);
        const m = Math.floor((r % 3600000) / 60000);
        const s = Math.floor((r % 60000) / 1000);
        return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
      };
      head.innerHTML = `<b>🔥 Sélection du jour</b><span class="fh-clock">⏱ <em>${hms()}</em></span><span>nouvelle sélection à minuit</span>`;
      const clock = head.querySelector("em")!;
      const tick = window.setInterval(() => {
        if (!head.isConnected) return window.clearInterval(tick);
        clock.textContent = hms();
      }, 1000);
      grid.appendChild(head);
    }
    let lastKind: ItemKind | null = null;
    this.items().forEach((it, i) => {
      // « Style » : petit titre à chaque sorte d'objet (accessoires, effets, bombes)
      if ((this.tab === "style" || (this.tab === "emote" && this.mode === "collection")) && it.kind !== lastKind && KIND_HEAD[it.kind]) {
        const h = document.createElement("div");
        h.className = "featured-head kind-head";
        h.style.gridColumn = "1 / -1";
        h.innerHTML = `<b>${KIND_HEAD[it.kind]}</b>`;
        grid.appendChild(h);
      }
      lastKind = it.kind;
      const own = owns(p, it.id);
      const pr = priceOf(it.id);
      const card = itemCard(
        it,
        {
          owned: own,
          equipped: own && isEquipped(p, it.id),
          price: it.exclusive && !own ? undefined : pr.price,
          fullPrice: pr.full,
          deal: pr.deal,
          affordable: p.coins >= pr.price || (!!pr.bombers && p.bombers >= pr.bombers),
          bombers: this.mode === "shop" && !it.exclusive ? pr.bombers : undefined,
          sub: it.exclusive && !own ? (it.exclusive === "rank" ? "🏆 Compétition" : it.exclusive === "pass" ? "⭐ Pass" : it.exclusive === "adventure" ? "🗺️ Aventure" : it.exclusive === "tower" ? "🗼 Tour" : it.exclusive === "advent" ? "🎄 Noël" : "🔒 Exclusif") : it.kind === "pet" ? `Niv. ${petState(p, it.id).level}` : it.kind === "skin" && (this.tab === "featured" || this.mode === "collection") ? getCharacter(it.characterId!).name : undefined,
          isNew: !!feat && !p.seen.includes(it.id) && !it.free,
          dim: this.mode === "collection" ? undefined : false,
          big: !!feat && i === 0,
        },
        wearer,
      );
      card.style.animationDelay = `${Math.min(i, 14) * 25}ms`;
      if (it.id === this.selected) card.classList.add("sel");
      card.addEventListener("click", () => {
        audio.play("tab");
        this.select(it.id);
      });
      grid.appendChild(card);
    });
  }

  private updateProgress() {
    const c = countOwned(this.ctx.profile);
    const t = document.getElementById("collProgressText");
    const bar = document.getElementById("collProgress");
    if (t) t.textContent = `${c.owned}/${c.total}`;
    if (bar) bar.style.width = `${(c.owned / c.total) * 100}%`;
  }

  private selectFirst() {
    if (this.tab === "bank") return this.showBankInfo();
    const list = this.items();
    const p = this.ctx.profile;
    const eq = list.find((i) => owns(p, i.id) && isEquipped(p, i.id));
    const pick = this.mode === "shop" ? list.find((i) => !owns(p, i.id)) ?? list[0] : eq ?? list[0];
    if (pick) this.select(pick.id, false);
  }

  /** Panneau de gauche quand l'onglet Bombers est ouvert. */
  private showBankInfo() {
    const p = this.ctx.profile;
    this.selected = null;
    this.stage.setMode("idle");
    this.stage.showEmote(null);
    this.stage.boomPreview = null;
    this.stage.petPreview = false;
    this.stage.set({ characterId: p.characterId, skinId: equippedSkin(p, p.characterId), accessoryId: p.equipped.accessory, trailId: p.equipped.trail, petId: p.equipped.pet }, "legend");
    this.rarEl.textContent = "Monnaie premium";
    this.rarEl.dataset.r = "epic";
    this.nameEl.innerHTML = `<i class="bomber"></i> ${fmt(p.bombers)} bombers`;
    this.descEl.textContent = "Achète skins, personnages et effets en bombers, ou échange-les contre des pièces. Gagnes-en aussi le 7e jour de connexion.";
    this.actEl.innerHTML = "";
  }

  // ---------------------------------------------------------- sélection
  select(id: string, scroll = true) {
    const it = getItem(id);
    if (!it) return;
    const p = this.ctx.profile;
    this.selected = id;
    if (this.mode === "shop" && !p.seen.includes(id)) {
      p.seen.push(id);
      if (p.seen.length > 400) p.seen.splice(0, p.seen.length - 400);
      this.ctx.persist();
      this.gridEl.querySelector(`.item[data-id="${id}"] .new`)?.remove();
    }
    this.gridEl.querySelectorAll(".item").forEach((el) => el.classList.toggle("sel", (el as HTMLElement).dataset.id === id));
    if (scroll) this.gridEl.querySelector(`.item[data-id="${id}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    // aperçu
    const skin = equippedSkin(p, p.characterId);
    this.stage.setMode(it.kind === "trail" ? "run" : "idle");
    this.stage.showEmote(null);
    this.stage.boomPreview = it.kind === "boom" ? it.id : null;
    this.stage.petPreview = it.kind === "pet";
    switch (it.kind) {
      case "skin":
        this.stage.set({ characterId: it.characterId!, skinId: it.id, trailId: p.equipped.trail }, it.rarity);
        break;
      case "character":
        this.stage.set({ characterId: it.characterId! }, it.rarity);
        break;
      case "accessory":
        this.stage.set({ characterId: p.characterId, skinId: skin, accessoryId: it.id, trailId: p.equipped.trail }, it.rarity);
        break;
      case "pet":
        this.stage.set({ characterId: p.characterId, skinId: skin, accessoryId: p.equipped.accessory, trailId: p.equipped.trail, petId: it.id }, it.rarity);
        break;
      case "trail":
        this.stage.set({ characterId: p.characterId, skinId: skin, accessoryId: p.equipped.accessory, trailId: it.id }, it.rarity);
        break;
      case "emote":
        this.stage.set({ characterId: p.characterId, skinId: skin, accessoryId: p.equipped.accessory, trailId: p.equipped.trail, petId: p.equipped.pet }, it.rarity);
        this.stage.showEmote(it.id, true);
        break;
      case "boom":
      case "title":
        this.stage.set({ characterId: p.characterId, skinId: skin, accessoryId: p.equipped.accessory, trailId: p.equipped.trail, petId: p.equipped.pet }, it.rarity);
        break;
    }
    this.rarEl.textContent = RARITY_LABEL[it.rarity];
    this.rarEl.dataset.r = it.rarity;
    this.nameEl.textContent = it.kind === "skin" ? `${getCharacter(it.characterId!).name} ${it.name}` : it.name;
    this.descEl.textContent = it.desc;
    if (it.kind === "pet") {
      // niveau, expérience et bonus (celui du niveau maximum pour donner envie)
      const st = petState(p, it.id);
      const max = st.level >= PET_LEVEL_MAX;
      const now = perkTexts(it.id, st.level);
      const best = perkTexts(it.id, PET_LEVEL_MAX);
      this.descEl.insertAdjacentHTML(
        "beforeend",
        `<span class="pet-lv"><b>Niv. ${st.level}</b><span class="xpbar"><i style="width:${max ? 100 : (st.xp / petXpNeed(st.level)) * 100}%"></i></span><small>${max ? "MAX" : `${st.xp} / ${petXpNeed(st.level)}`}</small></span><span class="pet-perks">${now.map((x) => `<b>${x}</b>`).join("")}</span>${max ? "" : `<small class="how"><span>Niveau ${PET_LEVEL_MAX} :</span> <span>${best.join("</span> <span>")}</span></small>`}`,
      );
    }
    if (this.mode === "collection" || (it.exclusive && !owns(p, it.id))) {
      const how = owns(p, it.id) ? "✔ Possédé" : `Comment l'obtenir : ${unlockText(it.id)}`;
      this.descEl.insertAdjacentHTML("beforeend", `<br><small class="how">${how}</small>`);
    }
    this.renderAction(it);
  }

  private renderAction(it: CatalogItem) {
    const p = this.ctx.profile;
    const el = this.actEl;
    el.innerHTML = "";
    const btn = document.createElement("button");
    btn.className = "btn";
    el.appendChild(btn);
    const own = owns(p, it.id);
    const eq = own && isEquipped(p, it.id);
    const charLocked = it.kind === "skin" && !p.ownedCharacters.includes(it.characterId!);
    if (own) {
      if (eq && (it.kind === "accessory" || it.kind === "pet" || (it.kind === "emote" && p.equipped.emotes.length > 1))) {
        btn.classList.add("btn-ghost");
        btn.innerHTML = `<span>RETIRER</span>`;
        btn.addEventListener("click", () => this.doEquip(it, true));
        const ok = document.createElement("button");
        ok.className = "btn btn-green";
        ok.disabled = true;
        ok.innerHTML = `${icon("check")}<span>ÉQUIPÉ</span>`;
        el.appendChild(ok);
      } else if (eq) {
        btn.classList.add("btn-green");
        btn.disabled = true;
        btn.innerHTML = `${icon("check")}<span>ÉQUIPÉ</span>`;
      } else if (charLocked) {
        btn.classList.add("btn-purple");
        btn.innerHTML = `<span>DÉBLOQUE ${getCharacter(it.characterId!).name.toUpperCase()}</span>`;
        btn.addEventListener("click", () => this.ctx.openShop(`chr-${it.characterId}`));
      } else {
        btn.classList.add("btn-blue");
        btn.innerHTML = `<span>ÉQUIPER</span>`;
        btn.addEventListener("click", () => this.doEquip(it, false));
      }
      return;
    }
    if (it.exclusive) {
      btn.classList.add("btn-ghost");
      btn.disabled = true;
      const step = rankStepFor(it.id);
      btn.innerHTML = step ? `<span>🏆 ${step.toUpperCase()}</span>` : `${icon("lock")}<span>${unlockText(it.id)}</span>`;
      return;
    }
    if (this.mode === "collection") {
      btn.classList.add("btn-yellow");
      btn.innerHTML = `${icon("shop")}<span>VOIR EN BOUTIQUE</span>`;
      btn.addEventListener("click", () => {
        this.ctx.click();
        this.ctx.openShop(it.id);
      });
      return;
    }
    if (charLocked) {
      btn.classList.add("btn-purple");
      btn.innerHTML = `${icon("lock")}<span>DÉBLOQUE ${getCharacter(it.characterId!).name.toUpperCase()}</span>`;
      btn.addEventListener("click", () => {
        this.ctx.click();
        this.open(`chr-${it.characterId}`, "character");
      });
      return;
    }
    const pr = priceOf(it.id);
    const afterBuy = (equipped: boolean) => {
      this.render();
      this.select(it.id, false);
      if (equipped) this.stage.flash();
    };
    // second bouton : payer en bombers
    if (pr.bombers) {
      const bb = document.createElement("button");
      const okB = p.bombers >= pr.bombers;
      bb.className = "btn btn-purple";
      bb.innerHTML = `<i class="bomber"></i><span>${fmt(pr.bombers)}</span>`;
      bb.setAttribute("aria-label", `Acheter pour ${pr.bombers} bombers`);
      bb.addEventListener("click", () => {
        this.ctx.click();
        if (okB) confirmPurchase(this.ctx, it.id, afterBuy, "bombers");
        else {
          audio.play("deny");
          this.ctx.toast(`Il te manque ${fmt(pr.bombers - p.bombers)} bombers`, "bad");
          this.open(undefined, "bank");
        }
      });
      el.appendChild(bb);
    }
    if (p.coins >= pr.price) {
      btn.classList.add("btn-green");
      btn.innerHTML = `<i class="coin"></i><span>${fmt(pr.price)}</span>`;
      btn.setAttribute("aria-label", `Acheter pour ${pr.price} pièces`);
      btn.addEventListener("click", () => {
        this.ctx.click();
        confirmPurchase(this.ctx, it.id, afterBuy);
      });
    } else {
      btn.classList.add("btn-yellow");
      btn.innerHTML = `<i class="coin"></i><span>${fmt(pr.price)}</span>`;
      if (!pr.bombers || p.bombers < pr.bombers) this.descEl.insertAdjacentHTML("beforeend", `<br><b style="color:#ffb3ad">Il te manque ${fmt(pr.price - p.coins)} pièces</b>`);
      btn.addEventListener("click", () => {
        audio.play("deny");
        btn.classList.remove("shake");
        void btn.offsetWidth;
        btn.classList.add("shake");
        this.ctx.toast(`Il te manque ${fmt(pr.price - p.coins)} pièces : joue des parties et fais tes missions !`, "bad");
      });
    }
  }

  private doEquip(it: CatalogItem, toggle: boolean) {
    const p = this.ctx.profile;
    if (!equip(p, it.id, { toggle })) return;
    this.ctx.persist();
    this.ctx.lookChanged();
    audio.play("equip");
    this.ctx.fx.sparkle(this.ctx.fx.center(this.stage.canvas).x, this.ctx.fx.center(this.stage.canvas).y, 14);
    if (!toggle) this.stage.flash();
    if (!toggle) this.ctx.toast(it.kind === "title" ? `🏷️ Titre « ${it.name} » équipé !` : `${it.name} équipé !`, "good");
    this.render();
    this.select(it.id, false);
  }
}
