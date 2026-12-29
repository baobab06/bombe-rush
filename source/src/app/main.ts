import { LANGS, getLang, setLang, t, type Lang } from "../i18n/i18n"; // en premier : traduit la page et les canvas dès le départ
import { getItem } from "../meta/catalog";
import { AdventUI } from "./advent-ui";
import { adventInfo } from "../meta/advent";
import { drawCharacter, lookOf } from "../render/bodies";
import { AdventureScreen } from "./adventure-screen";
import { advClaimable, advMatchConfig, currentLevel, advStars as advStarsOf, GOAL_ICON, goalText, type AdvLevel } from "../meta/adventure";
import { resultSheet, ChallengeScreen, TowerScreen, isChallengeLevel, isTowerLevel } from "./solo-screens";
import { challengeConfig, challengeScore } from "../meta/challenge";
import { recordTower, towerFloor } from "../meta/tower";
import { getPet } from "../core/pets";
import { FIRST_COINS, FIRST_LEVEL, freshUnlocks, isFirstLevel, isLocked, isNewcomer, UNLOCKS } from "../meta/first-steps";
import { grantAll } from "../meta/grants";
import { setTutorial } from "../meta/tutorial-state";
import { announceBombers, listenPurchases } from "./bank";
import { AccountUI } from "./account-ui";
import "../platform/polyfills";
import { audio } from "../audio/audio";
import { CHARACTERS, getCharacter, getSkin } from "../core/characters";
import { EMOTE_SLOTS, getEmote } from "../core/cosmetics";
import { MODES, isTeamModeId } from "../core/modes";
import type { Difficulty } from "../core/types";
import { MAPS, RANDOM_MAP, mapAllows } from "../maps";
import { activeEvents } from "../meta/economy";
import { applyMatch, xpToNext, type RewardSummary } from "../meta/progression";
import { ONLINE_STAKE, STAKES, STAKE_ORDER, placeMedal, placeName, type StakeId } from "../meta/economy";
import { beginMatch, isSettled, maxLoss, settleAbandoned, settleMatch, stakeOf, stakeTable, type CoinTransaction, type MatchContext } from "../meta/rewards";
import type { Profile } from "../meta/profile";
import { SaveSystem } from "../meta/save";
import { cleanName, countOwned, dailyState, ensureMissions, equippedSkin, featured, grantStarterGift, missionsToClaim, priceOf, renameCost } from "../meta/store";
import { openRename } from "./rename";
import { haptics } from "../platform/haptics";
import { bonusIconURL, drawMapThumb, drawPortrait } from "../ui/thumbs";
import { viewport } from "../platform/viewport";
import { notify } from "../platform/notify";
import { copyText, shareInvite } from "../platform/share";
import { inviteUrl, joinCodeFromUrl } from "../net/config";
import { normalizeCode } from "../net/protocol";
import { androidApp } from "../platform/native";
import { serverBase } from "../net/config";
import { UiFx } from "../ui/fx";
import { hydrateIcons, icon } from "../ui/icons";
import { Stage } from "../ui/stage";
import { ItemBrowser } from "./browser";
import { Modal, Wallet, fmt, type AppCtx, type ScreenId } from "./ctx";
import { offerTutorial, shouldOfferTutorial, TrainingCoach, TutorialScreen } from "./tutorial";
import { notifications } from "../platform/notifications";
import { OnlineController } from "./online";
import { openDaily, showGranted } from "./rewards";
import { maybeInterstitial, watchRewarded } from "./ads-ui";
import { ads } from "../ads/service";
import { doubleAmount, noteGamePlayed } from "../meta/ad-rewards";
import { MissionsScreen } from "./missions-screen";
import { ProfileScreen } from "./profile-screen";
import { RankScreen } from "./rank-screen";
import { WorldScreen } from "./world-screen";
import { WorldRank, type WorldTicket } from "../net/world";
import { ChestsScreen } from "./chests-screen";
import { achievementsToClaim, checkAchievements } from "../meta/achievements";
import { chestCount, nextLevelReward, rewardText, type Granted } from "../meta/grants";
import { masteryOf } from "../meta/mastery";
import { catchUpRankCharacters, compBots, compMode, compStake, rankProgress, rollSeason, trophyDelta } from "../meta/rank";
import { ensureWeekly, weeklyToClaim } from "../meta/weekly";
import { setServerTime } from "../meta/clock";
import { getTitle } from "../core/cosmetics";
import { CHESTS, levelXp, masteryXp, MASTERY_MAX, RANK_RULES } from "../meta/progress-config";
import { GameScreen, type GameResult, type GameSetup, type StandingRow } from "./game";
import { QuickSearch, Referral } from "./online-hub";
import { PassScreen } from "./pass-ui";
import { passSeason, passTier, passToClaim } from "../meta/pass";
import { QUICK_MODES } from "../net/protocol";
import { maybeAskReview } from "../platform/review";
import { UpdateChecker } from "../meta/update-check";
import { UpdateUI } from "./update-ui";
import { appVersion } from "../platform/app-version";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** écrans interdits tant qu'une mise à jour obligatoire n'est pas faite */
const BLOCKED_BY_UPDATE: ScreenId[] = ["setup", "game", "pause", "private", "lobby", "invite"];
const MODE_ICONS: Record<string, string> = { classic: "🎮", chaos: "💀", koth: "👑", gold: "💰", team: "🤝", potato: "🥔" };
const SCREENS: ScreenId[] = ["home", "setup", "settings", "pause", "results", "private", "lobby", "boot", "welcome", "invite", "shop", "collection", "missions", "pass", "profile", "rank", "chests", "tutorial", "world", "adventure", "tower", "challenge"];
const MENU_SCREENS: ScreenId[] = ["setup", "settings", "private", "lobby", "welcome", "invite", "shop", "collection", "missions", "pass", "profile", "rank", "chests", "tutorial", "world", "adventure", "tower", "challenge"];

class App implements AppCtx {
  private save = new SaveSystem();
  private _profile: Profile = this.save.load();
  get profile() {
    return this._profile;
  }
  game: GameScreen;
  private screen: ScreenId = "home";
  private history: ScreenId[] = [];
  private setupState = { ...this._profile.lastSetup };
  readonly fx = new UiFx($<HTMLCanvasElement>("uiFx"));
  readonly wallet = new Wallet(() => this._profile.coins, () => this._profile.bombers);
  readonly modal = new Modal();
  /** compte Google + sauvegarde en ligne */
  private account: AccountUI | null = null;
  private shop: ItemBrowser;
  private coll: ItemBrowser;
  private homeStage: Stage;
  private resStage: Stage;
  private identStages: Record<"welcome" | "invite", Stage>;
  private dailyShown = false;
  private missionsScr: MissionsScreen;
  private profileScr: ProfileScreen;
  private rankScr: RankScreen;
  private worldScr: WorldScreen;
  readonly world: WorldRank;
  /** partie classée mondiale en cours (ticket du serveur) */
  private worldTicket: WorldTicket | null = null;
  private tutorial!: TutorialScreen;
  private coach!: TrainingCoach;
  private chestsScr: ChestsScreen;

  constructor() {
    hydrateIcons();
    // paysage uniquement : pivote l'interface si l'écran est en portrait
    viewport.init($("app"), () => this.showRotateHint());
    this.game = new GameScreen($<HTMLCanvasElement>("game"));
    this.game.onLayout = (a) => this.layoutHud(a);
    this.game.onFinished = (r) => this.showResults(r);
    this.game.onOutcome = (r) => this.settleOutcome(r);
    this.game.onEnding = () => {
      const pend = this._profile.pending;
      if (pend && pend.matchId === this.game.matchKey) {
        pend.ending = true;
        this.persist();
      }
    };
    this.game.onHud = () => this.updateHud();
    this.game.onBanner = (k, t, h) => this.banner(k, t, h);
    this.game.onAnnounce = (t, sub, tone) => this.announce(t, sub, tone);
    this.game.onSpectate = () => this.updateSpectate();
    this.game.onMalus = (phase, emoji, label, hint) => this.malus(phase, emoji, label, hint);
    this.game.controls.onPause = () => {
      if (this.screen === "game") this.pause();
      else if (this.screen === "pause") this.resume();
    };
    this.shop = new ItemBrowser($("shopBrowser"), "shop", this);
    listenPurchases(this);
    this.coll = new ItemBrowser($("collBrowser"), "collection", this);
    this.missionsScr = new MissionsScreen(this, () => this.renderBadges());
    this.profileScr = new ProfileScreen(this, () => this.renderBadges(), {
      rename: () => this.askRename(),
      titles: () => {
        this.coll.open(undefined, "title");
        this.go("collection");
      },
      rank: () => this.go("rank"),
    });
    this.rankScr = new RankScreen(this);
    this.world = new WorldRank(() => this._profile, () => this.persist());
    this.worldScr = new WorldScreen(this, this.world, () => this.renderBadges());
    this.chalScr = new ChallengeScreen(this, this.world, (l) => this.startAdventure(l), () => this.renderBadges());
    setTimeout(() => void this.world.flush(), 4000);
    this.world.onResult = (r) => {
      if (r.ok && r.delta !== undefined) {
        const pos = r.weekPos ? ` · ${r.weekPos}e cette semaine` : "";
        this.toast(`🌍 Classement mondial : ${r.delta > 0 ? "+" : r.delta < 0 ? "−" : "±"}${Math.abs(r.delta)} 🏆${pos}`, r.delta > 0 ? "good" : "");
      }
    };
    this.tutorial = new TutorialScreen(this, {
      practice: () => this.startPractice(),
      exit: () => {
        this.history = [];
        this.go("home", false);
      },
    });
    this.coach = new TrainingCoach(this, () => this.practiceDone());
    this.game.onTraining = (m) => this.coach.update(m);
    this.chestsScr = new ChestsScreen(this, () => this.renderBadges());
    this.homeStage = new Stage($<HTMLCanvasElement>("homeStage"), { y: 0.58, scale: 1.05 });
    this.resStage = new Stage($<HTMLCanvasElement>("resStage"), { y: 0.56 });
    this.identStages = {
      welcome: new Stage($<HTMLCanvasElement>("welcomeHero"), { y: 0.56 }),
      invite: new Stage($<HTMLCanvasElement>("inviteHero"), { y: 0.5 }),
    };
    ensureMissions(this._profile);
    ensureWeekly(this._profile);
    // succès déjà mérités par les anciens profils (débloqués sans fenêtre)
    checkAchievements(this._profile);
    this.persist();
    this.syncServerTime();
    this.applySettings();
    this.wire();
    this.wireOnline();
    this.wireHud();
    this.wireAccount();
    this.renderHome();
    this.game.startDemo();
    this.wireIdent();
    this.inviteCode = joinCodeFromUrl();
    if (this.inviteCode) {
      history.replaceState?.(null, "", location.pathname.replace(/\/(j|join)\/[A-Za-z0-9]+\/?$/, "/") + location.hash);
      // on demande l'aperçu de la salle pendant le chargement
      this.online.peek(this.inviteCode);
    }
    // rechargement pendant une partie en ligne : on reprend sa place
    else if (this.online.available && this.online.wasInRoom) this.online.connect();
    this.wireUpdates();
    this.boot();
    const capApp = (window as unknown as { Capacitor?: { Plugins?: { App?: { addListener(e: string, cb: (d: { url: string }) => void): void } } } })
      .Capacitor?.Plugins?.App;
    capApp?.addListener("appUrlOpen", (d) => {
      const c = joinCodeFromUrl(d.url);
      if (c) {
        this.inviteCode = c;
        this.online.peek(c);
        this.go("invite");
      }
    });

    // l'audio ne peut démarrer qu'après un geste de l'utilisateur
    let locked = false;
    const unlock = () => {
      audio.unlock();
      if (!locked) {
        locked = true;
        void viewport.lockLandscape();
      }
    };
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    // iOS Safari : l'audio ne se débloque qu'au relâchement du doigt
    window.addEventListener("touchend", () => audio.unlock());
    window.addEventListener("click", () => audio.unlock());
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        // en ligne la partie continue sans nous : pas de pause
        if (this.screen === "game" && !this.game.online) this.pause();
        audio.suspend();
        // rappels (récompense du jour, retour dans l'arène) : reprogrammés à chaque départ
        notifications.scheduleReminders(this._profile);
      } else {
        audio.resume();
        this.startStages();
        // retour au premier plan : on vérifie tout de suite la connexion
        if (this.online.conn && this.online.status !== "online") this.online.connect();
        // et, de temps en temps, s'il existe une nouvelle version du jeu
        if (this.updates.due()) void this.updates.check().then((r) => this.applyUpdate(r));
      }
    });
    this.wallet.sync();
    this.wireAndroid();
  }

  // ------------------------------------------------------------ Android
  /** Appli Android : bouton retour du téléphone + adresse du serveur. */
  private wireAndroid() {
    const app = androidApp();
    (window as unknown as { __bombeRushBack: () => boolean }).__bombeRushBack = () => {
      // mise à jour obligatoire : le bouton retour quitte l'appli (rien d'autre n'est accessible)
      if (this.updateUI?.blocking) return false;
      if (this.updateUI?.back()) return true;
      if (document.querySelector(".reveal")) return true;
      if (this.chestsScr.cinematicOpen) {
        this.chestsScr.closeCinematic();
        return true;
      }
      if (this.modal.isOpen) {
        if ($("modal").dataset.closable !== "0") this.modal.close();
        return true;
      }
      if (!$("emoteWheel").hidden) return void ($("emoteWheel").hidden = true), true;
      switch (this.screen) {
        case "game":
          if (!this.game.online) this.pause();
          else this.go("pause");
          return true;
        case "pause":
          this.resume();
          return true;
        case "results":
          $("btnMenu").click();
          return true;
        case "lobby":
          $("btnLeaveRoom").click();
          return true;
        case "home":
        case "boot":
        case "welcome":
          return false; // l'appli passe en arrière-plan
        default:
          this.click();
          this.back();
          return true;
      }
    };
    if (!app) return;
    $("serverRow").hidden = false;
    const input = $<HTMLInputElement>("serverUrl");
    input.value = serverBase() ?? "";
    $("serverHint").textContent = "Colle ici l'adresse de ton serveur Render. Elle est enregistrée sur ce téléphone.";
    $("btnServer").addEventListener("click", () => {
      let v = input.value.trim().replace(/\/+$/, "");
      if (v && !/^https?:\/\//.test(v)) v = "https://" + v;
      try {
        if (v) localStorage.setItem("bomberush.server", v);
        else localStorage.removeItem("bomberush.server");
      } catch {
        /* stockage indisponible */
      }
      this.toast("Serveur enregistré : redémarrage…", "good");
      window.setTimeout(() => location.reload(), 700);
    });
  }

  // ------------------------------------------------------------ navigation
  go(id: ScreenId, push = true) {
    // mise à jour obligatoire : pas de partie, de salle ni de multijoueur
    if (this.updateUI?.blocking && BLOCKED_BY_UPDATE.includes(id)) return;
    if (push && this.screen !== id && this.screen !== "game" && this.screen !== "pause") this.history.push(this.screen);
    if (this.history.length > 12) this.history.splice(0, this.history.length - 12);
    const prev = this.screen;
    this.screen = id;
    if (this.modal.isOpen) this.modal.close();
    // quitter pendant l'ouverture d'un coffre : la récompense est déjà enregistrée
    if (id !== "chests") this.chestsScr?.closeCinematic();
    $("emoteWheel").hidden = true;
    for (const s of SCREENS) $(s).hidden = s !== id;
    const inGame = id === "game" || id === "pause";
    this.game.background = !inGame;
    $("hud").hidden = !inGame;
    if (id !== "game") this.hideMalus(true);
    $("veil").classList.toggle("off", inGame);
    $("veil").classList.toggle("deep", id === "results");
    $("veil").classList.toggle("dim", MENU_SCREENS.includes(id));
    if (id === "home") {
      this.renderHome();
      this.world.warm();
    }
    if (id === "setup") this.renderSetup();
    if (id === "shop" && prev !== "shop") this.shop.open(this.shopTarget?.id, this.shopTarget?.tab);
    if (id === "collection" && prev !== "collection") this.coll.open(this.collTab ?? undefined, this.collTab ?? undefined);
    this.collTab = null;
    if (id === "missions") this.missionsScr.render();
    if (id === "pass") this.passScr.render();
    if (id === "adventure" && prev !== "adventure") this.advScr.render();
    if (id === "tower") this.towerScr.render();
    if (id === "challenge") this.chalScr.render();
    if (id === "profile") this.profileScr.render();
    if (id === "rank") this.rankScr.render();
    if (id === "world") this.worldScr.render();
    if (id === "chests") this.chestsScr.render();
    if (id === "tutorial" && prev !== "tutorial") this.tutorial.open(0);
    if (prev === "tutorial" && id !== "tutorial") this.tutorial.close();
    $("tutCoach").hidden = !(inGame && this.game.training);
    this.shopTarget = null;
    if (id === "settings") this.renderSettings();
    if (id === "private") this.renderPrivate();
    if (id === "lobby") this.renderLobby();
    if (id === "welcome" || id === "invite") this.renderIdent(id);
    if (this.deferredUpdate && id !== "game" && id !== "pause") this.applyUpdate(this.deferredUpdate);
    if (id === "home") window.setTimeout(() => this.updateUI?.flush(), 600);
    $("netOverlay").hidden = !(this.game.online && (id === "game" || id === "pause") && this.online.status !== "online");
    // menu pause en ligne : la partie continue, pas de « Recommencer »
    $("btnRestart").hidden = this.game.online;
    // entraînement : ni minuteur ni compteur de joueurs
    $("hud").classList.toggle("training", this.game.training);
    $("btnAgain").querySelector("span")!.textContent = this.game.online && !this.quickGame ? "SALON" : "REJOUER";
    audio.playMusic(inGame ? "game" : "menu");
    if (!inGame && prev !== id && prev !== "boot") audio.play("whoosh", 0.35);
    this.wallet.sync();
    this.startStages();
    if (id === "home") this.afterHome();
  }

  private collTab: string | null = null;

  /** Heure du serveur (si joignable) : les renouvellements ne dépendent plus de l'horloge du téléphone. */
  private syncServerTime() {
    const base = serverBase();
    if (!base) return;
    const ctl = new AbortController();
    const to = window.setTimeout(() => ctl.abort(), 9000);
    const t0 = Date.now();
    fetch(`${base}/health`, { signal: ctl.signal, cache: "no-store" })
      .then((r) => r.json())
      .then((j: { now?: number }) => {
        if (typeof j.now !== "number") return;
        setServerTime(this._profile, j.now + (Date.now() - t0) / 2, Date.now());
        this.persist();
      })
      .catch(() => {})
      .finally(() => window.clearTimeout(to));
  }

  private startStages() {
    for (const st of [this.homeStage, this.resStage, this.identStages.welcome, this.identStages.invite]) st.start();
  }

  private back() {
    const prev = this.history.pop() ?? "home";
    this.go(prev, false);
  }

  click() {
    audio.unlock();
    audio.play("click");
  }

  private shopTarget: { id?: string; tab?: string } | null = null;
  openShop(itemId?: string, tab?: string) {
    this.shopTarget = { id: itemId, tab };
    if (this.screen === "shop") {
      this.shop.open(itemId, tab);
      this.shopTarget = null;
    } else this.go("shop");
  }

  lookChanged() {
    this.online.updateIdentity();
    drawPortrait($<HTMLCanvasElement>("homeAvatar"), this._profile.characterId, this.equippedSkin(this._profile.characterId), 1, 0, this._profile.equipped.accessory);
  }

  private wire() {
    document.querySelectorAll<HTMLElement>("[data-back]").forEach((b) =>
      b.addEventListener("click", () => {
        this.click();
        this.back();
      }),
    );
    document.querySelectorAll<HTMLElement>("[data-bank]").forEach((b) =>
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        this.click();
        this.openShop(undefined, "bank");
      }),
    );
    document.querySelectorAll<HTMLElement>("[data-go]").forEach((b) =>
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        this.click();
        this.openShop(undefined, "featured");
      }),
    );
    const nav = (id: string, to: ScreenId) =>
      $(id).addEventListener("click", () => {
        this.click();
        this.go(to);
      });
    // carte « mode » : ouvre le choix du mode (Compétition ou partie libre)
    $("homeModeCard").addEventListener("click", () => {
      this.click();
      this.openModePicker();
    });
    nav("btnSettings", "settings");
    nav("homeProfile", "profile");
    nav("btnMissions", "pass");
    nav("btnRanking", "rank");
    this.setupSectionTabs();
    // JOUER : partie immédiate avec le mode choisi et les derniers réglages
    // JOUER : cherche de vrais joueurs quelques secondes, sinon partie contre l'ordinateur
    $("btnPlay").addEventListener("click", () => {
      this.click();
      this.play();
    });
    $("btnShop").addEventListener("click", () => {
      this.click();
      this.openShop(undefined, "featured");
    });
    $("btnDaily").addEventListener("click", () => {
      this.click();
      openDaily(this, () => {
        this.renderBadges();
        if (this.screen === "missions") this.missionsScr.render();
      });
    });
    $("btnRandomMap").addEventListener("click", () => {
      this.click();
      this.setupState.mapId = RANDOM_MAP;
      this.renderSetup();
    });
    $("btnLaunch").addEventListener("click", () => {
      this.click();
      this.launch();
    });
    $("btnPause").addEventListener("click", () => {
      this.click();
      this.pause();
    });
    $("btnResume").addEventListener("click", () => {
      this.click();
      this.resume();
    });
    $("btnRestart").addEventListener("click", () => {
      this.click();
      if (this.game.adventure && this.advRun) {
        // la Tour : recommencer un étage en cours = le rater (on repart du palier)
        if (isTowerLevel(this.advRun)) {
          if (!this.game.session?.match.adv?.done) recordTower(this._profile, this.advRun.n, false);
          this.persist();
          return this.startAdventure(towerFloor(this._profile.tower.floor));
        }
        return this.startAdventure(this.advRun);
      }
      // recommencer une partie en cours = l'abandonner (pas d'esquive d'une défaite)
      this.abandonLive();
      if (this.game.training) {
        this.game.restart();
        this.coach.reset();
        this.game.setPaused(false);
        this.startStake();
        this.go("game");
      } else void this.relaunch();
    });
    $("btnQuit").addEventListener("click", () => {
      this.click();
      if (this.game.adventure) {
        const l = this.advRun;
        if (l && isFirstLevel(l)) return this.endFirstGame(null);
        this.advRun = null;
        // la Tour : quitter un étage en cours = le rater
        if (l && isTowerLevel(l) && !this.game.session?.match.adv?.done) {
          recordTower(this._profile, l.n, false);
          this.persist();
        }
        this.game.setPaused(false);
        this.game.startDemo();
        this.history = [];
        return this.go(l ? this.soloScreen(l) : "adventure");
      }
      this.abandonLive();
      if (this.game.online) {
        this.online.leaveRoom();
        this.game.setPaused(false);
        this.game.startDemo();
        if (this.quickGame) this.toMenu();
        else this.go("private", false);
      } else this.toMenu();
    });
    $("btnAgain").addEventListener("click", async () => {
      this.click();
      // pub éventuelle ENTRE deux parties (fréquence limitée, jamais en combat)
      if (!this.game.online || this.quickGame) await maybeInterstitial(this, this.sessionGames);
      if (this.screen !== "results") return;
      if (this.game.online && this.quickGame) {
        // partie avec de vrais joueurs : nouvelle recherche
        this.online.leaveRoom();
        this.play();
        return;
      }
      if (this.game.online) {
        // retour au salon : l'hôte relance quand tout le monde est prêt
        this.game.startDemo();
        this.go("lobby", false);
        return;
      }
      // Compétition : nouvelle recherche de joueurs (nouveau tirage)
      if (this.game.setup?.comp) return this.play();
      void this.relaunch();
    });
    $("btnMenu").addEventListener("click", async () => {
      this.click();
      if (this.game.online || this.online.room) this.online.leaveRoom();
      else await maybeInterstitial(this, this.sessionGames);
      if (this.screen !== "results") return;
      this.toMenu();
    });
    // segments
    this.segment("segBots", (v) => (this.setupState.botCount = Number(v)));

    // réglages
    const bind = (id: string, key: "music" | "sfx" | "vibration") => {
      const el = $<HTMLInputElement>(id);
      el.addEventListener("change", () => {
        this._profile.settings[key] = el.checked;
        this.persist();
        this.applySettings();
        if (key === "vibration" && el.checked) haptics.pulse(40);
      });
    };
    bind("setMusic", "music");
    bind("setSfx", "sfx");
    bind("setVibe", "vibration");
    $<HTMLInputElement>("setLefty").addEventListener("change", (e) => {
      this._profile.settings.leftHanded = (e.target as HTMLInputElement).checked;
      this.persist();
      this.applySettings();
    });
    // langue : drapeaux, nom de chaque langue dans sa langue ; le jeu redémarre pour tout réafficher
    $("langPick").innerHTML = LANGS.map(
      (l) => `<button data-l="${l.id}" role="radio" aria-checked="${l.id === getLang()}" class="${l.id === getLang() ? "on" : ""}"><i>${l.flag}</i><span>${l.name}</span></button>`,
    ).join("");
    $("langPick").querySelectorAll<HTMLButtonElement>("button").forEach((b) =>
      b.addEventListener("click", () => {
        this.click();
        if (b.dataset.l === getLang()) return;
        this.persist();
        setLang(b.dataset.l as Lang);
      }),
    );
    $("segCtrl").querySelectorAll<HTMLButtonElement>("button").forEach((b) =>
      b.addEventListener("click", () => {
        this.click();
        this._profile.settings.ctrlSize = b.dataset.v as "s" | "m" | "l";
        this.persist();
        this.applySettings();
        this.renderCtrlSeg();
      }),
    );
    $<HTMLInputElement>("setNotify").addEventListener("change", async (e) => {
      const el = e.target as HTMLInputElement;
      const st = notifications.state();
      if (!el.checked) {
        notifications.setEnabled(false);
        notifications.cancelReminders();
      } else if (st === "off") notifications.setEnabled(true);
      else if (st === "default") await notifications.request();
      else if (st === "denied") this.toast("Les notifications sont bloquées par Android : active-les dans les réglages du téléphone.", "bad");
      this.renderSettings();
    });
    $("btnAdsPrivacy").addEventListener("click", () => {
      this.click();
      ads.showPrivacyOptions();
    });
    $<HTMLInputElement>("setAdsPerso").addEventListener("change", (e) => {
      const v = (e.target as HTMLInputElement).checked;
      this._profile.ads.personalized = v;
      ads.setConsent(v);
      this.persist();
    });
    $("btnRename").addEventListener("click", () => {
      this.click();
      this.askRename();
    });
    $("inviteName").addEventListener("click", () => {
      if (!this._profile.named) return;
      this.click();
      this.askRename();
    });
    $("btnTutorial").addEventListener("click", () => {
      this.click();
      this.go("tutorial");
    });
    $("btnReset").addEventListener("click", () => {
      $("resetConfirm").hidden = false;
    });
    $("btnResetNo").addEventListener("click", () => {
      $("resetConfirm").hidden = true;
    });
    $("btnResetYes").addEventListener("click", () => {
      const settings = this._profile.settings;
      const name = this._profile.name;
      const named = this._profile.named;
      this._profile = this.save.reset();
      this._profile.settings = settings;
      this._profile.name = name;
      this._profile.named = named;
      ensureMissions(this._profile);
      this.persist();
      $("resetConfirm").hidden = true;
      this.wallet.sync();
      this.renderSettings();
      this.toast("Progression réinitialisée", "");
    });
  }

  private segment(id: string, onPick: (v: string) => void) {
    const root = $(id);
    root.querySelectorAll<HTMLButtonElement>("button").forEach((b) =>
      b.addEventListener("click", () => {
        this.click();
        onPick(b.dataset.v!);
        this.renderSetup();
      }),
    );
  }

  private applySettings() {
    const st = this._profile.settings;
    audio.setMusic(st.music);
    audio.setSfx(st.sfx);
    haptics.setEnabled(st.vibration);
    this.game.controls.scale = st.ctrlSize === "s" ? 0.82 : st.ctrlSize === "l" ? 1.2 : 1;
    this.game.controls.mirror = st.leftHanded;
    this.game.relayout();
  }

  private renderCtrlSeg() {
    const v = this._profile.settings.ctrlSize;
    $("segCtrl").querySelectorAll<HTMLButtonElement>("button").forEach((b) => {
      b.classList.toggle("on", b.dataset.v === v);
      b.setAttribute("aria-checked", String(b.dataset.v === v));
    });
    $<HTMLInputElement>("setLefty").checked = this._profile.settings.leftHanded;
  }

  persist() {
    // succès : vérifiés à chaque sauvegarde (achat, coffre, mission, partie…)
    const fresh = checkAchievements(this._profile);
    this.save.save(this._profile);
    // compte Google : envoi en ligne quelques secondes plus tard (rien si non connecté)
    this.account?.cloud.markDirty();
    if (fresh.length && this.screen !== "game" && this.screen !== "boot")
      fresh.forEach((a, i) => window.setTimeout(() => this.toast(`🏅 Succès débloqué : ${a.name} — récupère ta récompense dans le Profil !`, "good"), 300 + i * 1300));
    if (fresh.length) this.renderBadges();
  }

  // ------------------------------------------------------------------ accueil
  private renderHome() {
    // nouvelle saison (chaque mois) : tout le monde repart de 0 trophée
    {
      const before = this._profile.rank.month;
      const ended = rollSeason(this._profile);
      if (before !== this._profile.rank.month) this.persist();
      if (ended)
        window.setTimeout(() => {
          const sub = `Saison terminée en ${ended.step.rank.icon} ${ended.step.name} avec ${fmt(ended.points)} 🏆. Tout le monde repart de 0 : à toi de remonter !`;
          if (ended.granted.length) showGranted(this, "🏆 Nouvelle saison !", ended.granted, { sub });
          else this.toast(`🏆 Nouvelle saison ! ${sub}`, "good");
          this.renderBadges();
        }, 700);
      // nouveaux personnages de Compétition : donnés à ceux qui ont déjà passé le palier
      const caught = catchUpRankCharacters(this._profile);
      if (caught.length) {
        this.persist();
        window.setTimeout(() => showGranted(this, "🎉 Nouveau personnage !", caught, { sub: "Ta récompense du mode Compétition" }), ended ? 2600 : 700);
      }
    }
    const p = this._profile;
    $("homeName").textContent = p.name;
    // connexion en avance : JOUER trouve plus vite les autres joueurs
    if (this.online.available && this.online.status === "idle") this.online.connect();
    $("homeLevel").textContent = String(p.level);
    $("homeXpBar").style.width = `${(p.xp / xpToNext(p.level)) * 100}%`;
    $("homeTitle").textContent = getTitle(p.equipped.title)?.name ?? "";
    const nx = nextLevelReward(p);
    $("homeNext").innerHTML = nx ? `🎁 Niv. ${nx.level} : <b>${nx.rewards.map(rewardText).join(" + ")}</b>` : "";
    const rp = rankProgress(p.rank.points);
    $("homeRankIco").textContent = rp.rank.icon;
    $("homeRankIco").title = rp.step.name;
    const c = getCharacter(p.characterId);
    const skin = getSkin(c.id, this.equippedSkin(c.id));
    drawPortrait($<HTMLCanvasElement>("homeAvatar"), p.characterId, skin.id, 1, 0, p.equipped.accessory);
    this.homeStage.set({ characterId: c.id, skinId: skin.id, accessoryId: p.equipped.accessory, trailId: p.equipped.trail, petId: p.equipped.pet }, skin.free ? null : skin.rarity);
    this.homeStage.idleEmotes = p.equipped.emotes;
    // mode de jeu : une seule carte (Compétition ou partie libre)
    const modeId = MODES.some((m) => m.id === p.lastSetup.modeId && !m.hidden) ? p.lastSetup.modeId : "classic";
    const comp = !!p.lastSetup.comp;
    const ev = activeEvents();
    const allEv = ev.find((e) => !e.modeId);
    const card = $("homeModeCard");
    card.dataset.mode = comp ? "comp" : modeId;
    if (comp) {
      const lose = trophyDelta(4, Math.max(p.rank.points, 20));
      $("homeModeIco").textContent = "🏆";
      $("homeModeName").textContent = "COMPÉTITION";
      $("playSub").innerHTML = `${rp.rank.icon} ${esc(rp.step.name)} · <b>${fmt(p.rank.points)}</b> 🏆 <span class="ps-win">🥇 +${RANK_RULES.places[0]}</span> <span class="ps-loss">💀 −${-lose}</span>`;
    } else {
      const m = MODES.find((x) => x.id === modeId)!;
      $("homeModeIco").textContent = MODE_ICONS[modeId] ?? "🎮";
      $("homeModeName").textContent = m.name.toUpperCase();
      $("playSub").innerHTML = this.freeSetupLabel(allEv);
    }
    const deal = featured();
    const dp = priceOf(deal.dealId);
    this.renderNews();
    $("shopRibbon").hidden = !dp.deal;
    $("shopRibbon").textContent = `-${Math.round((1 - dp.price / dp.full) * 100)}%`;
    // événement en cours sur le mode choisi : rappelé au début de la ligne
    $("homeEvent").hidden = true;
    const chaosEv = !comp && modeId === "chaos" ? ev.find((e) => e.modeId === "chaos") : undefined;
    if (chaosEv)
      $("playSub").insertAdjacentHTML("afterbegin", `<span class="ps-ev" title="${esc(chaosEv.name)} : ${esc(chaosEv.desc)}">${chaosEv.icon} ×${String(chaosEv.coinMultiplier).replace(".", ",")}</span> `);
    this.renderBadges();
  }

  /** Réglages de la partie libre (difficulté, adversaires, carte, gains). */
  private freeSetupLabel(allEv?: { icon: string; name: string; coinMultiplier: number }): string {
    const p = this._profile;
    const modeId = MODES.some((m) => m.id === p.lastSetup.modeId && !m.hidden) ? p.lastSetup.modeId : "classic";
    const map = MAPS.find((m) => m.id === p.lastSetup.mapId && mapAllows(m, modeId))?.name ?? "Carte au hasard";
    const sid = (p.lastSetup.difficulty as StakeId) in STAKES ? (p.lastSetup.difficulty as StakeId) : "normal";
    const tbl = stakeTable(sid, isTeamModeId(modeId) ? 4 : p.lastSetup.botCount + 1);
    const bots = p.lastSetup.botCount;
    const who = isTeamModeId(modeId) ? "2 contre 2" : `${bots} bot${bots > 1 ? "s" : ""}`;
    const mapLbl = modeId === "classic" ? "🎲 carte surprise" : map;
    return `${allEv ? `<span class="ps-ev" title="${esc(allEv.name)}">${allEv.icon} ×${String(allEv.coinMultiplier).replace(".", ",")}</span> ` : ""}${STAKES[sid].label} · ${who} · ${mapLbl} <span class="ps-win">🥇 ${signed(tbl[0].amount)}</span> <span class="ps-loss">💀 ${signed(tbl[tbl.length - 1].amount)}</span>`;
  }

  /** Fenêtre « Choisis ton mode » : Compétition en grand, parties libres à côté. */
  private openModePicker() {
    const p = this._profile;
    const comp = !!p.lastSetup.comp;
    const cur = MODES.some((m) => m.id === p.lastSetup.modeId && !m.hidden) ? p.lastSetup.modeId : "classic";
    const rp = rankProgress(p.rank.points);
    const lose = trophyDelta(4, Math.max(p.rank.points, 20));
    const ev = activeEvents();
    const chaosEv = ev.find((e) => e.modeId === "chaos");
    const free = [
      { id: "classic", desc: "Le dernier debout gagne" },
      { id: "chaos", desc: "Malus surprises, explosions max" },
      { id: "koth", desc: "2 contre 2 · tiens la zone" },
      { id: "gold", desc: "Ramasse le plus d'or" },
      { id: "team", desc: "2 contre 2 · dernière équipe debout" },
      { id: "potato", desc: "Refile-la avant qu'elle explose" },
    ];
    this.modal.open(
      (sheet, close) => {
        sheet.innerHTML += `<h2 class="mp-title">CHOISIS TON MODE</h2>
          <div class="mp-grid">
            <button class="mp-comp${comp ? " sel" : ""}" data-pick="comp">
              ${comp ? '<span class="mp-on">✔ CHOISI</span>' : ""}
              <span class="mp-big">🏆</span><b>COMPÉTITION</b>
              <small>Mode tiré au hasard 🎲<br>1er <b class="w">+${RANK_RULES.places[0]} 🏆</b> · 4e <b class="l">−${-lose} 🏆</b></small>
              <span class="mp-league">${rp.rank.icon} ${esc(rp.step.name)} · ${fmt(p.rank.points)} 🏆</span>
            </button>
            <div class="mp-free">
              <small class="mp-label">PARTIE LIBRE · sans trophées</small>
              <div class="mp-list">${free
                .map((f) => {
                  const m = MODES.find((x) => x.id === f.id)!;
                  const on = !comp && cur === f.id;
                  const tag = f.id === "chaos" && chaosEv ? `<em class="ev-tag">×${String(chaosEv.coinMultiplier).replace(".", ",")} 🪙</em>` : "";
                  return `<button class="mp-mode${on ? " sel" : ""}" data-pick="${f.id}" data-mode="${f.id}"><span class="mp-ico">${MODE_ICONS[f.id]}</span><span class="mp-txt"><b>${esc(m.name.toUpperCase())}</b><small>${f.desc}</small></span>${on ? '<span class="mp-on">✔</span>' : ""}${tag}</button>`;
                })
                .join("")}</div>
              <button class="mp-opts" data-pick="opts"><span>⚙️ Options :</span> <b>${this.freeSetupLabel()}</b></button>
            </div>
          </div>`;
        sheet.querySelectorAll<HTMLButtonElement>("[data-pick]").forEach((b) =>
          b.addEventListener("click", () => {
            const v = b.dataset.pick!;
            audio.play("tab");
            if (v === "opts") {
              close();
              this.go("setup");
              return;
            }
            if (v === "comp") p.lastSetup.comp = true;
            else {
              p.lastSetup.comp = false;
              p.lastSetup.modeId = v;
              this.setupState.modeId = v;
            }
            this.persist();
            close();
            this.renderHome();
          }),
        );
      },
      { cls: "mode-picker" },
    );
  }

  /**
   * Écrans regroupés derrière des onglets dans l'en-tête :
   * Boutique (offres, coffres, collection) et Classement (ma ligue, mondial).
   * Passer d'un onglet à l'autre ne s'empile pas : « retour » ramène à l'accueil.
   */
  private setupSectionTabs() {
    const groups: { title: string; tabs: [ScreenId, string, string][] }[] = [
      { title: "Boutique", tabs: [["shop", "⭐", "Offres"], ["chests", "🎁", "Coffres"], ["collection", "🎒", "Collection"]] },
      { title: "Classement", tabs: [["rank", "🏅", "Ma ligue"], ["world", "🌍", "Mondial"]] },
      { title: "Aventure", tabs: [["adventure", "🗺️", "Mondes"], ["tower", "🗼", "Tour"], ["challenge", "🏆", "Défi"]] },
      { title: "Pass", tabs: [["pass", "⭐", "Saison"], ["missions", "📋", "Missions"]] },
    ];
    for (const g of groups)
      for (const [id] of g.tabs) {
        const bar = $(id).querySelector("header.bar");
        const h2 = bar?.querySelector("h2");
        if (!bar || !h2) continue;
        h2.textContent = g.title;
        const navEl = document.createElement("nav");
        navEl.className = "sect-tabs";
        navEl.setAttribute("role", "tablist");
        navEl.innerHTML = g.tabs
          .map(
            ([to, ico, label]) =>
              `<button role="tab" data-to="${to}" class="${to === id ? "sel" : ""}" aria-selected="${to === id}"><span class="st-ico">${ico}</span><span class="st-lbl">${label}</span>${to === "chests" ? '<span class="dot" data-chest-dot hidden>1</span>' : to === "missions" ? '<span class="dot" data-mis-dot hidden>1</span>' : to === "pass" ? '<span class="dot" data-pass-dot hidden>1</span>' : ""}</button>`,
          )
          .join("");
        h2.after(navEl);
        navEl.querySelectorAll<HTMLButtonElement>("button").forEach((b) =>
          b.addEventListener("click", () => {
            if (b.dataset.to === id) return;
            audio.play("tab");
            this.go(b.dataset.to as ScreenId, false);
          }),
        );
      }
  }

  private renderBadges() {
    const p = this._profile;
    // nouveau joueur : l'accueil s'ouvre petit à petit
    for (const u of UNLOCKS) $("home").classList.toggle(`lk-${u.id}`, isLocked(p, u.id));
    const daily = dailyState(p).available;
    $("btnDaily").classList.toggle("has", daily);
    $("dailyDot").hidden = !daily;
    const nm = missionsToClaim(p) + weeklyToClaim(p) + (daily ? 1 : 0);
    const np = passToClaim(p);
    const n = nm + np;
    $("missionDot").hidden = !n;
    $("missionDot").textContent = String(n);
    $("btnMissions").classList.toggle("has", n > 0);
    $("passLv").textContent = String(passTier(p));
    // Noël : bouton du calendrier, neige, musique de Noël
    this.adventUI.renderButton();
    audio.setXmas(adventInfo(p).season);
    // Aventure : niveau en cours, cadeau d'étoiles à récupérer
    const advReady = advClaimable(p).length;
    $("advDot").hidden = !advReady;
    const cl = currentLevel(p);
    $("advHomeSub").textContent = advStarsOf(p) >= 120 ? "⭐ 120 / 120" : cl.goal === "boss" ? `Boss ${cl.world}` : `Niveau ${cl.id}`;
    document.querySelectorAll<HTMLElement>("[data-mis-dot]").forEach((d) => ((d.hidden = !nm), (d.textContent = String(nm))));
    document.querySelectorAll<HTMLElement>("[data-pass-dot]").forEach((d) => ((d.hidden = !np), (d.textContent = String(np))));
    const a = achievementsToClaim(p);
    $("profileDot").hidden = !a;
    $("profileDot").textContent = String(a);
    // coffres : rangés dans la Boutique (onglet « Coffres »)
    const ch = chestCount(p);
    $("chestDot").hidden = !ch;
    $("chestDot").textContent = String(ch);
    $("btnShop").classList.toggle("has", ch > 0);
    document.querySelectorAll<HTMLElement>("[data-chest-dot]").forEach((d) => {
      d.hidden = !ch;
      d.textContent = String(ch);
    });
  }

  /** Arrivée sur l'accueil : cadeau de bienvenue, puis récompense du jour. */
  private afterHome() {
    const p = this._profile;
    if (p.first > 0) {
      const open = freshUnlocks(p);
      if (open.length) {
        this.persist();
        open.forEach((x, i) => window.setTimeout(() => this.toast(x, "good"), 500 + i * 700));
      }
      // les deux premières fois : aucune fenêtre, juste JOUER
      if (isNewcomer(p) && p.played < 2) return;
    }
    // pass de saison : changement de saison (récompenses oubliées données d'office)
    if (!this.modal.isOpen && p.pass.season && p.pass.season !== passSeason().id) return this.passScr.checkSeasonEnd();
    // fenêtre « Noter l'appli » de Google (après une victoire, avec parcimonie)
    if (this.reviewDue && !this.modal.isOpen) {
      this.reviewDue = false;
      if (maybeAskReview(p.played)) return;
    }
    // parrainage : coffres gagnés grâce aux amis
    if (!this.refChecked && this.online.base && !this.inviteCode) {
      this.refChecked = true;
      window.setTimeout(() => {
        if (this.screen === "home" && !this.modal.isOpen) void this.referral.claim();
      }, 1800);
    }
    // notifications : proposées après quelques parties (2 fois au plus), jamais au lancement
    if (notifications.supported && notifications.state() === "default" && !this.inviteCode && ((p.notifyAsks === 0 && p.played >= 2) || (p.notifyAsks === 1 && p.played >= 10)) && !shouldOfferTutorial(p)) {
      window.setTimeout(() => {
        if (this.screen !== "home" || this.modal.isOpen) return;
        this.offerNotifications();
      }, 600);
      return;
    }
    // tutoriel : proposé une fois (premier lancement, ou joueur qui ne l'a jamais vu) ; jamais imposé
    if (shouldOfferTutorial(p) && p.named && !this.inviteCode && !this.updateUI?.blocking) {
      window.setTimeout(() => {
        if (this.screen !== "home" || this.modal.isOpen || !shouldOfferTutorial(p)) return;
        offerTutorial(
          this,
          () => this.go("tutorial"),
          () => this.afterHome(),
        );
      }, 450);
      return;
    }
    // 1.8.4 : retour des personnages d'origine. Ceux qui avaient été remboursés gardent leurs pièces.
    const q = p as typeof p & { legacyRefund?: number; accRefund?: number; classicBackSeen?: boolean };
    if (((q.legacyRefund ?? 0) > 0 || (q.accRefund ?? 0) > 0) && !q.classicBackSeen) {
      q.classicBackSeen = true;
      this.persist();
      window.setTimeout(() => this.toast("🦊 Les personnages d'origine sont de retour ! Tes pièces remboursées te permettent de racheter tes skins.", "good"), 600);
    }
    if (!p.starterGift) {
      window.setTimeout(() => {
        if (this.screen !== "home" || p.starterGift) return;
        const before = p.coins;
        const got = grantStarterGift(p);
        this.persist();
        this.modal.open(
          (sheet, close) => {
            sheet.insertAdjacentHTML(
              "beforeend",
              `<h2>Cadeau de bienvenue !</h2><p class="sub">La boutique est ouverte : voici de quoi te faire plaisir.</p>
               <div class="buy" style="grid-template-columns:1fr"><div class="cost" style="justify-content:center;font-size:1.8em"><i class="coin"></i>+${fmt(got)}</div></div>`,
            );
            const actions = document.createElement("div");
            actions.className = "sheet-actions";
            const b = document.createElement("button");
            b.className = "btn btn-yellow";
            b.innerHTML = `${icon("gift")}<span>RÉCUPÉRER</span>`;
            b.addEventListener("click", () => {
              audio.play("unlock");
              this.wallet.earn(this.fx, b, got, before);
              const c = this.fx.center(b);
              this.fx.confetti(c.x, c.y, 60);
              b.disabled = true;
              window.setTimeout(() => {
                close();
              }, 900);
            });
            actions.appendChild(b);
            sheet.appendChild(actions);
          },
          { closable: false, onClose: () => this.wallet.sync() },
        );
      }, 450);
      return;
    }
    if (!p.bomberGift) {
      window.setTimeout(() => {
        if (this.screen !== "home" || p.bomberGift) return;
        announceBombers(this);
      }, 450);
      return;
    }
    if (!this.dailyShown && dailyState(p).available) {
      this.dailyShown = true;
      window.setTimeout(() => {
        if (this.screen === "home" && !this.modal.isOpen) openDaily(this, () => this.renderBadges());
      }, 600);
    }
  }

  // ---------------------------------------------------------- préparation
  private renderSetup() {
    const st = this.setupState;
    const modeRow = $("modeRow");
    modeRow.innerHTML = "";
    for (const m of MODES.filter((x) => !x.hidden)) {
      const b = document.createElement("button");
      b.className = "choice" + (m.id === st.modeId ? " sel" : "") + (m.available ? "" : " locked");
      b.dataset.mode = m.id;
      b.innerHTML = `<b><i class="mc-emo">${m.emoji ?? "🎮"}</i> ${m.name}</b><span>${m.tagline}</span>${m.available ? "" : '<em class="tag">Bientôt</em>'}`;
      b.disabled = !m.available;
      b.setAttribute("aria-pressed", String(m.id === st.modeId));
      b.addEventListener("click", () => {
        this.click();
        st.modeId = m.id;
        this.renderSetup();
      });
      modeRow.appendChild(b);
    }
    $("modeDesc").textContent = MODES.find((m) => m.id === st.modeId)?.tagline ?? "";
    const mapRow = $("mapRow");
    if (!mapRow.childElementCount) {
      for (const m of MAPS) {
        const b = document.createElement("button");
        b.className = "map";
        b.dataset.id = m.id;
        const c = document.createElement("canvas");
        c.width = 260;
        c.height = 240;
        b.appendChild(c);
        const n = document.createElement("span");
        n.className = "map-name";
        n.textContent = m.name;
        b.appendChild(n);
        b.addEventListener("click", () => {
          this.click();
          st.mapId = m.id;
          this.renderSetup();
        });
        mapRow.appendChild(b);
        drawMapThumb(c, m);
      }
    }
    // seules les cartes du mode (Domination : ses cartes à elle)
    const okMap = (id?: string) => !!id && MAPS.some((mm) => mm.id === id && mapAllows(mm, st.modeId));
    if (st.mapId !== RANDOM_MAP && !okMap(st.mapId)) st.mapId = RANDOM_MAP;
    mapRow.querySelectorAll<HTMLElement>(".map[data-id]").forEach((el) => {
      el.hidden = !okMap(el.dataset.id);
      el.classList.toggle("sel", el.dataset.id === st.mapId);
    });
    const rnd = $("btnRandomMap");
    // Classique : carte tirée au hasard, on ne la choisit pas
    const surprise = st.modeId === "classic";
    mapRow.hidden = surprise;
    rnd.hidden = surprise;
    $("mapSurprise").hidden = !surprise;
    rnd.classList.toggle("sel", st.mapId === RANDOM_MAP);
    rnd.setAttribute("aria-pressed", String(st.mapId === RANDOM_MAP));
    const mark = (id: string, v: string) =>
      $(id).querySelectorAll<HTMLButtonElement>("button").forEach((b) => {
        b.classList.toggle("sel", b.dataset.v === v);
        b.setAttribute("aria-checked", String(b.dataset.v === v));
      });
    mark("segBots", String(st.botCount));
    // Domination = 2 contre 2 (toujours 3 bots) : pas de choix du nombre d'adversaires
    const koth = isTeamModeId(st.modeId);
    $("segBots").hidden = koth;
    $("teamInfo").hidden = !koth;
    const nPlayers = koth ? 4 : st.botCount + 1;
    // difficulté = mise : ce qu'on peut gagner / perdre
    const diff = $("segDiff");
    diff.innerHTML = "";
    for (const id of STAKE_ORDER) {
      const k = STAKES[id];
      const tb = stakeTable(id, nPlayers);
      const b = document.createElement("button");
      b.className = "stake-card" + (id === st.difficulty ? " sel" : "");
      b.dataset.v = id;
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(id === st.difficulty));
      b.innerHTML = `<b>${k.label}</b><span class="gain">🥇 ${signed(tb[0].amount)}<i class="coin"></i></span><span class="risk">💀 ${signed(tb[tb.length - 1].amount)}<i class="coin"></i></span>`;
      b.addEventListener("click", () => {
        this.click();
        st.difficulty = id as Difficulty;
        this.renderSetup();
      });
      diff.appendChild(b);
    }
    this.renderStakeBanner($("stakeBanner"), st.difficulty as StakeId, nPlayers);
  }

  /** Bandeau « risque / récompense » : pièces selon la place finale. */
  private renderStakeBanner(el: HTMLElement, id: StakeId, players: number) {
    const k = STAKES[id];
    el.dataset.tier = id;
    el.innerHTML = `<div class="sb-title"><b>${k.label.toUpperCase()} ${k.emoji}</b><small>${k.tag}</small></div>
      <div class="sb-places">${stakeTable(id, players)
        .map((r) => `<span class="sbp ${r.amount > 0 ? "up" : "down"}" title="${placeName(r.place)}"><i>${placeMedal(r.place, players)}</i><b>${signed(r.amount)}</b></span>`)
        .join("")}</div>`;
  }

  // ------------------------------------------------- mises et règlement
  private currentStake(): MatchContext {
    const pend = this._profile.pending;
    if (pend && pend.matchId === this.game.matchKey) return pend;
    return {
      matchId: this.game.matchKey,
      stake: this.game.online ? (this.quickComp && this.quickGame ? compStake(this._profile.rank.points) : ONLINE_STAKE) : ((this.game.setup?.difficulty ?? "normal") as StakeId),
      comp: this.game.online ? this.quickComp && this.quickGame : !!this.game.setup?.comp,
      modeId: this.game.session?.match.config.modeId ?? "classic",
      online: this.game.online,
      players: this.game.session?.match.players.length ?? 4,
    };
  }

  /** Une partie démarre : elle est notée « en cours » (quitter = défaite). */
  private startStake() {
    const key = this.game.matchKey;
    if (!key || isSettled(this._profile, key) || this._profile.pending?.matchId === key) return;
    beginMatch(this._profile, this.currentStake());
    this.persist();
  }

  /** Quitter / recommencer une partie en cours : dernière place. */
  private abandonLive(): CoinTransaction | null {
    if (!this.game.live) return null;
    const ctx = this.currentStake();
    const n = ctx.players ?? 4;
    const tx = settleMatch(this._profile, ctx, { place: n, players: n, abandon: true });
    this.persist();
    if (tx) this.toast(`Partie abandonnée : −${fmt(-tx.applied)} 🪙${tx.rank && tx.rank.delta < 0 ? ` · −${-tx.rank.delta} 🏆` : ""}`, "bad");
    return tx;
  }

  private lastSummary: RewardSummary | null = null;
  /** parties terminées depuis l'ouverture du jeu (pubs entre deux parties) */
  private sessionGames = 0;
  private lastTx: CoinTransaction | null = null;

  /** L'issue est connue : UNE transaction, enregistrée tout de suite. */
  private settleOutcome(r: GameResult) {
    // Aventure : pas de mise ni de trophées (réglé à l'écran de fin du niveau)
    if (this.game.adventure) return;
    const summary = applyMatch(this._profile, r, this.currentStake());
    // classement mondial : le serveur rejoue la partie et compte les points
    const replay = this.worldTicket && summary ? this.game.rankedReplay() : null;
    if (this.worldTicket && replay) this.world.submit(this.worldTicket, replay);
    this.worldTicket = null;
    this.lastSummary = summary;
    this.lastTx = summary?.tx ?? null;
    if (summary) {
      noteGamePlayed(this._profile);
      this.sessionGames++;
      void this.referral.gamePlayed();
      if (r.won) this.reviewDue = true;
    }
    this.persist();
  }

  /** victoire récente : la demande de note est proposée au retour à l'accueil */
  private reviewDue = false;
  /** coffres du parrainage vérifiés une fois par session */
  private refChecked = false;

  private launching = false;
  private async launch(fixedMap = false) {
    if (this.launching) return;
    const p = this._profile;
    p.lastSetup = { ...this.setupState };
    this.persist();
    await this.startSolo({
      ...this.setupState,
      fixedMap,
      characterId: p.characterId,
      skinId: this.equippedSkin(p.characterId),
      accessoryId: p.equipped.accessory ?? undefined,
      trailId: p.equipped.trail,
      boomId: p.equipped.boom,
      petId: p.equipped.pet ?? undefined,
      playerName: "Toi",
    });
    this.history = [];
  }

  /** Rejouer : mêmes réglages en partie libre, nouveau tirage en Compétition. */
  private async relaunch() {
    const setup = this.game.setup;
    if (!setup || this.launching) return;
    this.game.setPaused(false);
    if (setup.comp) return this.launchComp();
    await this.startSolo(setup);
  }

  /**
   * COMPÉTITION : mode de jeu tiré au hasard, 4 joueurs, adversaires de plus
   * en plus forts avec les trophées. Connecté, c'est le serveur qui tire le
   * mode, la graine et le niveau (partie vérifiée pour le classement mondial) ;
   * hors ligne, le jeu fait le tirage lui-même (trophées personnels seulement).
   */
  private async launchComp() {
    if (this.launching) return;
    const p = this._profile;
    this.launching = true;
    document.body.classList.add("launching");
    this.worldTicket = null;
    try {
      const t = await this.world.ticket().catch(() => undefined);
      this.worldTicket = t ?? null;
      const modeId = t?.modeId ?? compMode();
      const bots = t?.bots ?? compBots(p.rank.points);
      this.game.start({
        comp: true,
        modeId,
        mapId: RANDOM_MAP,
        botCount: RANK_RULES.bots,
        botDifficulties: bots,
        difficulty: compStake(p.rank.points),
        characterId: p.characterId,
        skinId: this.equippedSkin(p.characterId),
        accessoryId: p.equipped.accessory ?? undefined,
        trailId: p.equipped.trail,
        boomId: p.equipped.boom,
        petId: p.equipped.pet ?? undefined,
        playerName: "Toi",
        seed: t?.seed,
      });
      const m = MODES.find((x) => x.id === modeId);
      this.toast(`🎲 Mode tiré au sort : ${m?.emoji ?? ""} ${(m?.name ?? modeId).toUpperCase()}`, "good");
    } finally {
      this.launching = false;
      document.body.classList.remove("launching");
    }
    this.history = [];
    this.startStake();
    this.go("game");
  }

  /** Partie libre contre les bots (aucun trophée en jeu). */
  private async startSolo(setup: GameSetup) {
    this.launching = true;
    document.body.classList.add("launching");
    this.worldTicket = null;
    try {
      this.game.start({ ...setup, comp: false, botDifficulties: undefined, seed: undefined });
    } finally {
      this.launching = false;
      document.body.classList.remove("launching");
    }
    this.startStake();
    this.go("game");
  }

  /** Proposition d'activer les notifications (explique avant la fenêtre d'Android). */
  private offerNotifications() {
    const p = this._profile;
    p.notifyAsks += 1;
    this.persist();
    this.modal.open(
      (sheet, close) => {
        sheet.insertAdjacentHTML(
          "beforeend",
          `<div class="tut-offer"><p class="kicker">Reste au courant</p><h2>🔔 Activer les notifications ?</h2>
           <ul class="tut-goals"><li><span>🚀</span>Nouvelles mises à jour</li><li><span>🎁</span>Récompense du jour</li><li><span>🎉</span>Événements</li></ul>
           <p class="tut-note">Pas de spam : seulement l'essentiel. Tu peux les couper à tout moment dans les Paramètres.</p></div>`,
        );
        const actions = document.createElement("div");
        actions.className = "sheet-actions";
        const later = document.createElement("button");
        later.className = "btn btn-ghost";
        later.innerHTML = "<span>Plus tard</span>";
        later.addEventListener("click", () => {
          this.click();
          close();
          this.afterHome();
        });
        const yes = document.createElement("button");
        yes.className = "btn btn-yellow";
        yes.id = "btnNotifyYes";
        yes.innerHTML = "<span>🔔 ACTIVER</span>";
        yes.addEventListener("click", async () => {
          this.click();
          close();
          const st = await notifications.request();
          if (st === "granted") this.toast("🔔 Notifications activées !", "good");
          this.afterHome();
        });
        actions.append(later, yes);
        sheet.appendChild(actions);
      },
      { closable: false },
    );
  }

  /** Terrain d'entraînement du tutoriel : aucune mise, aucune récompense. */
  private startPractice() {
    const p = this._profile;
    this.game.startTraining({
      name: "Toi",
      characterId: p.characterId,
      skinId: this.equippedSkin(p.characterId),
      accessoryId: p.equipped.accessory ?? undefined,
      trailId: p.equipped.trail,
      boomId: p.equipped.boom,
      petId: p.equipped.pet ?? undefined,
      isBot: false,
    });
    this.coach.reset();
    this.history = [];
    this.go("game");
  }

  /** Tous les objectifs de l'entraînement sont réussis. */
  private practiceDone() {
    if (!this.game.training || this.screen !== "game") return;
    audio.play("unlock");
    const c = { x: window.innerWidth / 2, y: window.innerHeight / 3 };
    this.fx.confetti(c.x, c.y, 80);
    this.game.setPaused(true);
    this.modal.open(
      (sheet, close) => {
        sheet.insertAdjacentHTML("beforeend", `<div class="tut-offer"><p class="kicker">Entraînement réussi</p><h2>Bravo, tu es prêt ! 🏆</h2><p class="sub">Tu sais te déplacer, poser des bombes, te mettre à l'abri, casser des caisses et ramasser des bonus. Place aux vraies parties !</p></div>`);
        const actions = document.createElement("div");
        actions.className = "sheet-actions";
        const stay = document.createElement("button");
        stay.className = "btn btn-ghost";
        stay.innerHTML = "<span>Continuer l'entraînement</span>";
        stay.addEventListener("click", () => {
          this.click();
          close();
          this.game.setPaused(false);
        });
        const play = document.createElement("button");
        play.className = "btn btn-yellow";
        play.id = "btnTutGoPlay";
        play.innerHTML = "<span>▶ ALLER JOUER</span>";
        play.addEventListener("click", () => {
          this.click();
          close();
          this.toMenu();
        });
        actions.append(stay, play);
        sheet.appendChild(actions);
      },
      { closable: false },
    );
  }

  private equippedSkin(characterId: string): string {
    return equippedSkin(this._profile, characterId);
  }

  // ---------------------------------------------------------------- réglages
  /** Compte Google : connexion, synchronisation, progression récupérée. */
  private wireAccount() {
    this.account = new AccountUI({
      modal: this.modal,
      toast: (t, k) => this.toast(t, k),
      profile: () => this._profile,
      replaced: (p) => {
        // progression du compte récupérée : on l'enregistre et on réaffiche tout
        this._profile = p;
        ensureMissions(this._profile);
        ensureWeekly(this._profile);
        this.save.save(this._profile);
        this.applySettings();
        this.wallet.sync();
        this.renderHome();
        this.renderBadges();
        this.online.updateIdentity();
        this.lookChanged();
        if (this.screen === "welcome" && this._profile.named) this.go("home");
        if (this.screen === "settings") this.renderSettings();
      },
    });
    this.account.onChange = () => {
      if (this.screen === "settings") this.account!.renderBox($("accountBox"));
      $("btnWelcomeGoogle").hidden = !this.account!.cloud.enabled || this.account!.cloud.signedIn;
    };
    $("btnWelcomeGoogle").addEventListener("click", () => {
      this.click();
      this.account!.openSignIn(true, () => {
        if (this._profile.named && this.screen === "welcome") this.go("home");
      });
    });
    this.account.start();
  }

  private renderSettings() {
    if (this.account) this.account.renderBox($("accountBox"));
    const st = this._profile.settings;
    $<HTMLInputElement>("setMusic").checked = st.music;
    $<HTMLInputElement>("setSfx").checked = st.sfx;
    $<HTMLInputElement>("setVibe").checked = st.vibration;
    this.renderCtrlSeg();
    $("adsSettings").hidden = !ads.enabled || ads.nativeConsent;
    $("adsPrivacy").hidden = !ads.nativeConsent || !ads.privacyOptionsRequired();
    $<HTMLInputElement>("setAdsPerso").checked = this._profile.ads.personalized === true;
    $("notifySettings").hidden = !notifications.supported;
    if (notifications.supported) {
      const ns = notifications.state();
      $<HTMLInputElement>("setNotify").checked = ns === "granted";
      $("notifyHint").textContent = ns === "denied" ? "Bloquées par Android : active-les dans les réglages du téléphone (Applis › Bombe Rush › Notifications)." : "Mises à jour, annonces et récompense du jour.";
    }
    const p = this._profile;
    const cc = countOwned(p);
    const rows: [string, string][] = [
      [String(p.played), "Parties"],
      [String(p.wins), "Victoires"],
      [String(p.kills), "Éliminations"],
      [fmt(p.blocksDestroyed), "Blocs détruits"],
      [fmt(p.coinsEarned), "Pièces gagnées"],
      [`${cc.owned}/${cc.total}`, "Collection"],
    ];
    $("setName").textContent = p.name;
    $("renameCostLbl").textContent = fmt(renameCost(p, p.name + "!"));
    $("profileStats").innerHTML = rows.map(([v, l]) => `<div><b>${v}</b><span>${l}</span></div>`).join("");
  }

  // ==================================================== PARTIE PRIVÉE
  private online = new OnlineController(() => ({
    name: this._profile.name,
    characterId: this._profile.characterId,
    skinId: this.equippedSkin(this._profile.characterId),
    accessoryId: this._profile.equipped.accessory ?? undefined,
    trailId: this._profile.equipped.trail,
    boomId: this._profile.equipped.boom,
    petId: this._profile.equipped.pet ?? undefined,
  }));
  private notifAsked = false;

  private ensurePseudo() {
    if (!this._profile.name || this._profile.name === "Joueur") {
      this._profile.name = `Joueur ${100 + Math.floor(Math.random() * 900)}`;
      this.persist();
    }
  }

  toast(text: string, kind: "" | "hot" | "bad" | "good" = "") {
    const el = document.createElement("div");
    el.className = "toast" + (kind ? " " + kind : "");
    el.textContent = text;
    $("toasts").appendChild(el);
    while ($("toasts").childElementCount > 3) $("toasts").firstElementChild?.remove();
    window.setTimeout(() => el.remove(), 2900);
  }

  private askNotifications() {
    if (this.notifAsked) return;
    this.notifAsked = true;
    void notify.requestPermission();
    void notify.registerPush((token) => this.online.registerPush("android", token));
  }

  // ======================================== CHARGEMENT / PSEUDO / INVITATION
  private inviteCode: string | null = null;
  private peeked: Extract<import("../net/protocol").ServerMsg, { t: "peek" }> | null = null;

  // ======================================== MISES À JOUR DU JEU
  private updates!: UpdateChecker;
  private updateUI!: UpdateUI;

  /**
   * Au lancement : décision immédiate avec la dernière réponse connue (une mise
   * à jour obligatoire reste obligatoire hors ligne), puis vérification auprès
   * du serveur. Revérifié au retour dans l'appli au plus toutes les 30 minutes.
   */
  private wireUpdates() {
    this.updates = new UpdateChecker({ base: () => serverBase(), version: () => appVersion() });
    this.updateUI = new UpdateUI($("modal").parentElement!, () => this.screen === "home" && !this.modal.isOpen && !this.chestsScr?.cinematicOpen);
    this.updateUI.onBlockChange = (blocked) => {
      this.online.blocked = blocked;
      if (!blocked) return;
      // salle privée : on la quitte (la progression est conservée)
      if (this.online.room) this.online.leaveRoom();
      this.online.disconnect();
    };
    this.online.onUpdateRequired = () => void this.updates.check().then((r) => this.applyUpdate(r));
    const cached = this.updates.fromCache();
    if (cached.status === "mandatory") this.applyUpdate(cached);
    void this.updates.check().then((r) => this.applyUpdate(r));
  }

  /** une partie en cours n'est jamais interrompue : la fenêtre attend la fin */
  private deferredUpdate: import("../meta/update-check").UpdateResult | null = null;
  private applyUpdate(r: import("../meta/update-check").UpdateResult) {
    if (r.status === "mandatory" && (this.screen === "game" || this.screen === "pause")) {
      this.deferredUpdate = r;
      return;
    }
    this.deferredUpdate = null;
    this.updateUI.apply(r);
  }

  /** Écran de chargement : polices, puis « touche pour jouer » (débloque son + plein écran). */
  private boot() {
    this.go("boot", false);
    const bar = $("bootBar");
    let p = 0;
    const tick = window.setInterval(() => {
      p = Math.min(90, p + 7 + Math.random() * 10);
      bar.style.width = p + "%";
    }, 90);
    const fonts = (document as Document & { fonts?: { ready: Promise<unknown> } }).fonts?.ready ?? Promise.resolve();
    const ready = Promise.race([fonts, new Promise((r) => setTimeout(r, 2500))]);
    void ready.then(() => {
      window.setTimeout(() => {
        window.clearInterval(tick);
        bar.style.width = "100%";
        $("bootTap").hidden = false;
        const tip = $("bootTip");
        const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
        const standalone = (navigator as Navigator & { standalone?: boolean }).standalone || matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches;
        if (ios && !standalone) {
          tip.hidden = false;
          tip.textContent = "Astuce iPhone : bouton Partager → « Sur l'écran d'accueil » pour jouer en plein écran comme une vraie app.";
        }
      }, 250);
    });
    const start = () => {
      if ($("bootTap").hidden || this.screen !== "boot") return;
      audio.unlock();
      void viewport.lockLandscape();
      haptics.pulse(15);
      this.afterBoot();
    };
    $("boot").addEventListener("click", start);
    window.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") start();
    });
  }

  /** Partie restée « en cours » (rechargement, appli fermée…) = abandon. */
  private settlePendingAtBoot() {
    const pend = this._profile.pending;
    if (!pend) return;
    const settle = () => {
      if (!this._profile.pending || this._profile.pending.matchId !== pend.matchId) return;
      if (this.game.matchKey === pend.matchId && this.game.live) return; // partie en ligne reprise
      const tx = settleAbandoned(this._profile);
      this.persist();
      this.wallet.sync();
      if (tx) this.toast(tx.outcome === "abandon" ? `Partie quittée en cours : dernière place, −${fmt(-tx.applied)} 🪙` : `Partie quittée à la fin : ${signed(tx.applied)} 🪙`, tx.applied < 0 ? "bad" : "good");
    };
    // en ligne, on laisse au joueur le temps de reprendre sa place
    if (pend.online && this.online.wasInRoom) window.setTimeout(settle, 10000);
    else settle();
  }

  private afterBoot() {
    this.settlePendingAtBoot();
    if (this.inviteCode) return this.go("invite");
    if (this.online.room) return this.go("lobby");
    // nouveau joueur : on joue d'abord, le pseudo viendra après
    if (!this._profile.named && !this._profile.first && !this._profile.played && !this.updateUI?.blocking) return this.startAdventure(FIRST_LEVEL);
    if (!this._profile.named) return this.go("welcome");
    this.go("home");
  }

  /** Fin de la toute première partie (gagnée, perdue ou passée) : pseudo, puis accueil. */
  private endFirstGame(won: boolean | null) {
    const p = this._profile;
    const gift = !p.first && won !== null;
    p.first = Math.max(1, p.first);
    setTutorial(p, "skipped");
    const granted = gift ? grantAll(p, [{ kind: "coins", amount: FIRST_COINS }], [], "Première partie") : [];
    this.advRun = null;
    this.persist();
    this.game.setPaused(false);
    this.game.startDemo();
    this.history = [];
    this.go(p.named ? "home" : "welcome", false);
    if (won === null) return;
    const next: [string, string, () => void] = ["btn-yellow", "<span>CONTINUER</span>", () => {}];
    const retry: [string, string, () => void] = ["btn-ghost", "<span>↻ RÉESSAYER</span>", () => this.startAdventure(FIRST_LEVEL)];
    resultSheet(this, {
      won,
      top: "🥔 PATATE CHAUDE",
      kick: won ? "TU AS GAGNÉ !" : "PRESQUE !",
      lines: `<p class="ar-facts">${won ? "Et ce n'est que le début…" : "La prochaine est pour toi !"}</p>`,
      rewards: granted.map((g) => g.reward),
      buttons: won ? [next] : [retry, next],
    });
    if (won) audio.play("win");
  }

  /** Premières parties : une seule consigne à la fois, au bon moment. */
  private updateFirstHint() {
    const el = $("firstHint");
    const m = this.game.session?.match;
    const p = this._profile;
    const first = !!this.advRun && isFirstLevel(this.advRun);
    const classic = !first && p.first > 0 && p.played === 0 && !this.game.online && m?.config.modeId === "classic";
    const me = m?.players[0];
    let txt = "";
    if (m && me?.alive && m.phase !== "over") {
      if (first) {
        const h = m.potato?.holder ?? -1;
        txt = h === 0 ? "🥔 Touche quelqu'un, vite !" : h > 0 ? "🏃 Cours ! Ne le laisse pas te toucher" : "👆 Glisse ton pouce à gauche pour courir";
      } else if (classic) {
        const mine = [...m.bombs.values()].some((b) => b.ownerId === 0);
        if (mine) txt = "🏃 Éloigne-toi de la bombe !";
        else if (me.stats.blocksDestroyed < 2) txt = "💣 Pose une bombe à côté d'une caisse";
        else if (!me.stats.bonusesPicked) txt = "✨ Ramasse les bonus dans les caisses";
        else if (!me.stats.kills && m.time < 60) txt = "😈 Piège un adversaire avec tes bombes";
      }
    }
    el.hidden = !txt && !first;
    $("btnFirstSkip").hidden = !first;
    if ($("firstHintTxt").dataset.k !== txt) {
      $("firstHintTxt").dataset.k = txt;
      $("firstHintTxt").textContent = txt;
      el.classList.remove("pop");
      void el.offsetWidth;
      el.classList.add("pop");
    }
  }

  /** Salle à créer puis à partager tout de suite (bouton « Défie un pote »). */
  private dare: { modeId?: string; mapId?: string } | null = null;
  /** arrivé par un lien d'invitation : prêt d'office */
  private viaInvite = false;
  /** « Défie un pote » : crée une salle avec le même mode et ouvre le partage du lien. */
  private dareFriend() {
    const cfg = this.game.session?.match.config;
    this.dare = { modeId: cfg?.modeId, mapId: cfg?.map.id };
    if (this.game.online || this.online.room) this.online.leaveRoom();
    this.ensurePseudo();
    this.game.setPaused(false);
    this.game.startDemo();
    this.history = ["home"];
    this.go("private", false);
    this.online.createRoom();
  }

  private async shareRoom(dare: string | null) {
    const o = this.online;
    const r = o.room;
    if (!r || !o.base) return;
    const url = inviteUrl(o.base, r.code);
    const text = dare
      ? `😈 ${this._profile.name} te défie sur BOMBE RUSH !\n${dare}\nTu joues direct, sans rien installer :\n\n👉 ${url}`
      : `🎮 Viens jouer avec nous !\nRejoins ma partie privée sur BOMBE RUSH 🔥\n\n👉 ${url}\n\nCode : ${r.code}\n\nÀ toi de jouer 😈`;
    const res = await shareInvite({ title: "BOMBE RUSH — partie privée", text, url });
    if (res === "copied") this.toast("Invitation copiée : colle-la dans WhatsApp, Discord…", "hot");
    if (res === "failed") this.toast("Partage impossible ici : utilise « Copier le lien ».", "bad");
  }

  private identChar = "";
  private renderIdent(id: "welcome" | "invite") {
    const p = this._profile;
    if (!this.identChar) this.identChar = p.characterId;
    const name = $<HTMLInputElement>(id === "welcome" ? "welcomeName" : "inviteName");
    if (!name.value || p.named) name.value = p.named ? p.name : "";
    // une fois le pseudo choisi, le modifier passe par la fenêtre payante
    name.readOnly = p.named;
    name.classList.toggle("tap-edit", p.named);
    const grid = $(id === "welcome" ? "welcomeChars" : "inviteChars");
    grid.innerHTML = "";
    for (const c of CHARACTERS.filter((ch) => p.ownedCharacters.includes(ch.id))) {
      const b = document.createElement("button");
      b.className = c.id === this.identChar ? "sel" : "";
      b.title = c.name;
      b.setAttribute("aria-label", c.name);
      const cv = document.createElement("canvas");
      cv.width = cv.height = 72;
      b.appendChild(cv);
      drawPortrait(cv, c.id, this.equippedSkin(c.id));
      b.addEventListener("click", () => {
        this.click();
        this.identChar = c.id;
        this.identStages[id].poke();
        this.renderIdent(id);
      });
      grid.appendChild(b);
    }
    const st = this.identStages[id];
    st.set({ characterId: this.identChar, skinId: this.equippedSkin(this.identChar), accessoryId: p.equipped.accessory, trailId: p.equipped.trail, petId: p.equipped.pet });
    st.idleEmotes = ["emo-hello"];
    if (id === "invite") this.renderInvite();
  }

  private renderInvite() {
    const pk = this.peeked;
    const room = $("inviteRoom");
    const btn = $<HTMLButtonElement>("btnInviteJoin");
    const title = $("inviteTitle");
    const kicker = $("inviteKicker");
    room.innerHTML = "";
    if (!this.online.available) {
      kicker.textContent = "Invitation";
      title.textContent = "Ouvre ce lien depuis le site du jeu";
      btn.disabled = true;
      return;
    }
    if (!pk) {
      kicker.textContent = `Partie ${this.inviteCode}`;
      title.textContent = this.online.status === "unavailable" ? "Serveur injoignable…" : "Connexion à la partie…";
      btn.disabled = this.online.status !== "online";
      return;
    }
    if (!pk.found) {
      kicker.textContent = `Partie ${pk.code}`;
      title.textContent = "Cette partie n'existe plus";
      room.innerHTML = "<span>Demande un nouveau lien à ton ami</span>";
      btn.disabled = true;
      return;
    }
    kicker.textContent = "🎮 Invitation";
    title.textContent = `${pk.hostName} t'invite à jouer !`;
    const md = MODES.find((x) => x.id === pk.modeId) ?? MODES[0];
    const mode = `<span${md.id === "chaos" ? ' class="chaos"' : ""}>${md.emoji ?? "🎮"} ${md.name}</span>`;
    const map = pk.modeId === "classic" ? "🎲 Surprise" : MAPS.find((m) => m.id === pk.mapId)?.name ?? "🎲 Aléatoire";
    room.innerHTML = `${mode}<span>🗺️ ${map}</span><span>👥 ${pk.players}/${pk.max}</span>`;
    const full = (pk.players ?? 0) >= (pk.max ?? 4);
    btn.disabled = full || this.online.status !== "online";
    btn.querySelector("span")!.textContent = full ? "SALLE PLEINE" : pk.playing ? "REJOINDRE (manche en cours)" : "REJOINDRE LA PARTIE";
  }

  /** Changement de pseudo payant, puis mise à jour de tous les écrans. */
  private askRename() {
    openRename(this, () => {
      this.online.updateIdentity();
      $<HTMLInputElement>("pseudo").value = this._profile.name;
      $<HTMLInputElement>("inviteName").value = this._profile.name;
      $("homeName").textContent = this._profile.name;
      if (this.screen === "settings") this.renderSettings();
    });
  }

  /** Enregistre pseudo + personnage choisis sur l'écran d'identité. */
  private saveIdent(input: string): boolean {
    // déjà nommé : le pseudo ne change que via askRename (payant)
    const v = this._profile.named ? this._profile.name : cleanName($<HTMLInputElement>(input).value);
    if (v.length < 2) {
      this.toast("Choisis un pseudo (2 caractères minimum)", "bad");
      $<HTMLInputElement>(input).focus();
      return false;
    }
    this._profile.name = v;
    this._profile.named = true;
    this._profile.characterId = this.identChar || this._profile.characterId;
    this.persist();
    this.online.updateIdentity();
    return true;
  }

  private wireIdent() {
    $("btnWelcome").addEventListener("click", () => {
      if (!this.saveIdent("welcomeName")) return;
      this.click();
      this.go("home");
    });
    $<HTMLInputElement>("welcomeName").addEventListener("keydown", (e) => {
      if (e.key === "Enter") $("btnWelcome").click();
    });
    $("btnInviteJoin").addEventListener("click", () => {
      if (!this.inviteCode) return;
      // pas de pseudo : on en donne un, il le changera plus tard
      const nm = $<HTMLInputElement>("inviteName");
      if (!this._profile.named && cleanName(nm.value).length < 2) {
        this.ensurePseudo();
        this._profile.characterId = this.identChar || this._profile.characterId;
        this.persist();
        this.online.updateIdentity();
      } else if (!this.saveIdent("inviteName")) return;
      this.viaInvite = true;
      this.click();
      this.askNotifications();
      this.online.joinRoom(normalizeCode(this.inviteCode));
    });
    $<HTMLInputElement>("inviteName").addEventListener("keydown", (e) => {
      if (e.key === "Enter") $("btnInviteJoin").click();
    });
    $("btnInviteMenu").addEventListener("click", () => {
      this.click();
      this.inviteCode = null;
      this.go(this._profile.named ? "home" : "welcome");
    });
    this.online.onPeek = (pk) => {
      this.peeked = pk;
      if (this.screen === "invite") this.renderInvite();
    };
  }

  private netLabel(): [string, string] {
    switch (this.online.status) {
      case "online": return ["online", "En ligne"];
      case "connecting": return ["connecting", "Connexion…"];
      case "reconnecting": return ["reconnecting", "Reconnexion…"];
      case "unavailable": return ["unavailable", "Serveur injoignable"];
      default: return ["", "Hors ligne"];
    }
  }

  private wireOnline() {
    const o = this.online;
    this.game.sendEmote = (id) => o.sendEmote(id);
    o.onEmote = (player, id) => this.game.remoteEmote(player, id);
    $("homeNews").addEventListener("click", () => {
      this.click();
      this.news[this.newsIdx]?.go();
    });
    $("btnAdvent").addEventListener("click", () => {
      this.click();
      this.adventUI.open();
    });
    $("btnAdventure").addEventListener("click", () => {
      this.click();
      this.go("adventure");
    });
    $("btnPrivate").addEventListener("click", () => {
      this.click();
      this.ensurePseudo();
      this.go("private");
      if (o.available) o.connect();
    });
    $("btnInviteFriend").addEventListener("click", () => {
      this.click();
      this.referral.open();
    });
    o.onQueue = (q, solo) => this.quickSearch.update(q, solo);
    $("pseudo").addEventListener("click", () => {
      this.click();
      this.askRename();
    });
    $("btnCreateRoom").addEventListener("click", () => {
      this.click();
      this.askNotifications();
      o.createRoom();
    });
    const join = () => {
      const code = normalizeCode($<HTMLInputElement>("joinCode").value);
      if (code.length < 5) return this.privateInfo("Le code fait 5 caractères (ex. K7XP2).", true);
      this.click();
      this.askNotifications();
      o.joinRoom(code);
    };
    $("btnJoinRoom").addEventListener("click", join);
    $<HTMLInputElement>("joinCode").addEventListener("keydown", (e) => {
      if (e.key === "Enter") join();
    });
    $<HTMLInputElement>("joinCode").addEventListener("input", (e) => {
      const el = e.target as HTMLInputElement;
      el.value = normalizeCode(el.value);
    });
    $("btnLeaveRoom").addEventListener("click", () => {
      this.click();
      o.leaveRoom();
      this.go("private", false);
    });
    $("btnLobbyMain").addEventListener("click", () => {
      this.click();
      const r = o.room;
      if (!r) return;
      if (o.isHost) o.start();
      else {
        const me = r.players.find((p) => p.id === o.you);
        o.setReady(!me?.ready);
      }
    });
    $("lobbyModes").querySelectorAll<HTMLButtonElement>("button").forEach((b) =>
      b.addEventListener("click", () => {
        if (!o.isHost) return;
        this.click();
        o.setSettings({ modeId: b.dataset.mode });
      }),
    );
    $<HTMLInputElement>("lobbyBots").addEventListener("change", (e) => {
      if (o.isHost) o.setSettings({ fillBots: (e.target as HTMLInputElement).checked });
    });
    const maps = $("lobbyMaps");
    for (const m of [...MAPS.map((mm) => ({ id: mm.id, name: mm.name })), { id: RANDOM_MAP, name: "🎲 Aléatoire" }]) {
      const b = document.createElement("button");
      b.className = "chip";
      b.dataset.map = m.id;
      b.textContent = m.name;
      b.addEventListener("click", () => {
        if (!o.isHost) return;
        this.click();
        o.setSettings({ mapId: m.id });
      });
      maps.appendChild(b);
    }
    $("btnInvite").addEventListener("click", () => {
      this.click();
      void this.shareRoom(null);
    });
    $("btnDare").addEventListener("click", () => {
      this.click();
      this.dareFriend();
    });
    $("btnFirstSkip").addEventListener("click", () => {
      this.click();
      this.endFirstGame(null);
    });
    $("btnCopyCode").addEventListener("click", async () => {
      this.click();
      if (o.room) this.toast((await copyText(o.room.code)) ? `Code ${o.room.code} copié` : "Copie impossible", "hot");
    });
    $("btnCopyLink").addEventListener("click", async () => {
      this.click();
      if (o.room && o.base) this.toast((await copyText(inviteUrl(o.base, o.room.code))) ? "Lien copié" : "Copie impossible", "hot");
    });

    // ------------------------------------------- événements réseau
    o.onStatus = () => {
      if (this.screen === "invite") this.renderInvite();
      $("netOverlay").hidden = !(this.game.online && (this.screen === "game" || this.screen === "pause") && o.status !== "online");
      if (this.screen === "private") this.renderPrivate();
      if (this.screen === "lobby") this.renderLobby();
      const [cls, label] = this.netLabel();
      for (const id of ["netStatus", "lobbyNet"]) {
        $(id).className = "net " + cls;
        $(id).textContent = label;
      }
      if (o.status === "reconnecting" && (this.screen === "game" || this.screen === "lobby")) this.toast("Connexion perdue… reconnexion en cours", "bad");
    };
    o.onRoom = (r) => {
      // partie rapide : pas de salon, la partie démarre directement
      if (r?.quick) return;
      if (r && ["private", "home", "invite", "welcome"].includes(this.screen)) {
        this.inviteCode = null;
        this.go("lobby");
        // invité par un lien : rien d'autre à toucher, il est prêt
        if (this.viaInvite && !o.isHost) o.setReady(true);
        this.viaInvite = false;
        const d = this.dare;
        this.dare = null;
        if (d && o.isHost) {
          const md = MODES.find((x) => x.id === d.modeId && !x.hidden);
          o.setSettings({ modeId: md?.id, mapId: d.mapId, fillBots: true });
          void this.shareRoom(`${md?.emoji ?? "💣"} ${md?.name ?? "Classique"}`);
        }
      } else if (this.screen === "lobby") {
        if (r) this.renderLobby();
        else this.go("private", false);
      }
    };
    o.onRoomEvent = (kind, name) => {
      const msg: Record<string, [string, "" | "hot" | "bad"]> = {
        joined: [`🔥 ${name} a rejoint la partie !`, "hot"],
        left: [`${name} a quitté la partie.`, ""],
        kicked: [`${name} a été exclu de la salle.`, "bad"],
        disconnected: [`📶 ${name} a perdu la connexion… on l'attend.`, "bad"],
        reconnected: [`✅ ${name} est de retour !`, "hot"],
        host: [`👑 ${name} est le nouvel hôte.`, ""],
      };
      const [text, k] = msg[kind];
      this.toast(text, k);
      if (kind === "joined") audio.play("pickup");
      if (kind === "joined") void notify.show("Bombe Rush", `🔥 ${name} a rejoint ta partie !`);
    };
    o.onError = (m) => {
      this.dare = null;
      this.viaInvite = false;
      this.toast(m, "bad");
      if (this.screen === "invite" && this.inviteCode) this.online.peek(this.inviteCode);
      if (this.screen === "private") this.privateInfo(m, true);
    };
    o.onKicked = () => {
      // exclu par l'hôte : ce n'est pas un abandon, la partie ne coûte rien
      if (this.game.live && this.game.online) settleMatch(this._profile, this.currentStake(), { place: 1, players: 4, void: true });
      this.persist();
      this.toast("Tu as été exclu de la salle par l'hôte.", "bad");
      if (this.screen === "game" || this.screen === "pause") this.game.startDemo();
      this.go("private", false);
    };
    o.onMatchStart = (session) => {
      this.quickGame = !!o.room?.quick;
      this.quickComp = !!o.room?.comp;
      this.quickSearch.matched();
      void notify.show("Bombe Rush", "💣 La partie commence !");
      this.game.setPaused(false);
      this.game.startOnline(session);
      this.startStake();
      this.history = [];
      this.go("game");
    };
    o.onMatchEnd = () => {
      /* l'écran de résultats s'affiche via la fin de partie locale */
    };
  }

  /** partie en ligne en cours lancée par la « Partie rapide » */
  private quickGame = false;
  private quickSearch = new QuickSearch(this, this.online, () => ({ name: this._profile.name, characterId: this._profile.characterId }));
  private referral = new Referral(this, this.online);
  private passScr = new PassScreen(this, () => this.renderBadges());
  private adventUI = new AdventUI(this, () => this.renderBadges());
  private advScr = new AdventureScreen(this, (l) => this.startAdventure(l), () => this.renderBadges());
  private towerScr = new TowerScreen(this, (l) => this.startAdventure(l), () => this.renderBadges());
  private chalScr!: ChallengeScreen;
  /** écran d'où vient un niveau (carte de l'Aventure, Tour, Défi) */
  private soloScreen(l: AdvLevel): ScreenId {
    return isTowerLevel(l) ? "tower" : isChallengeLevel(l) ? "challenge" : "adventure";
  }
  /** niveau d'Aventure en cours */
  private advRun: AdvLevel | null = null;

  /** Lance un niveau du mode Aventure (pas de mise, pas de classement). */
  private startAdventure(l: AdvLevel) {
    const p = this._profile;
    this.advRun = l;
    this.worldTicket = null;
    this.game.setPaused(false);
    const me = { name: "Toi", characterId: p.characterId, skinId: this.equippedSkin(p.characterId), accessoryId: p.equipped.accessory ?? undefined, trailId: p.equipped.trail, boomId: p.equipped.boom, petId: p.equipped.pet ?? undefined, isBot: false };
    // Défi : la même partie pour tous (graine de la semaine), enregistrée pour le classement
    if (isChallengeLevel(l)) this.game.startAdventure(challengeConfig(l.id.slice(2), me), true);
    else this.game.startAdventure(advMatchConfig(l, me, (Math.random() * 1e9) | 0));
    this.history = [];
    this.go("game");
    this.updateFirstHint();
    if (!isFirstLevel(l)) this.toast(`${GOAL_ICON[l.goal]} ${goalText(l)} !`, "good");
  }

  /** Fin d'un niveau d'Aventure : étoiles, récompenses, retour à la carte. */
  private finishAdventure() {
    const l = this.advRun;
    const m = this.game.session?.match;
    if (!l || !m?.adv) return this.toMenu();
    const a = m.adv;
    if (isFirstLevel(l)) return this.endFirstGame(a.won);
    const score = challengeScore(m);
    const log = this.game.recordedLog();
    const characterId = m.players[0].characterId;
    this.advRun = null;
    this.game.setPaused(false);
    this.game.startDemo();
    this.history = [];
    this.go(this.soloScreen(l));
    const res = { won: a.won, stars: a.stars(), time: a.doneAt, why: a.why };
    if (isTowerLevel(l)) return this.towerScr.finish(l, res);
    if (isChallengeLevel(l)) return this.chalScr.finish(l, res, score, log, characterId);
    this.advScr.finish(l, { won: a.won, stars: a.stars(), time: a.doneAt, why: a.why }, {
      map: () => this.advScr.render(false),
      retry: () => this.startAdventure(l),
      next: (n) => this.startAdventure(n),
    });
    this.renderBadges();
  }

  /** partie en ligne de Compétition (trophées en jeu) */
  private quickComp = false;

  /**
   * JOUER : cherche de vrais joueurs qui ont choisi la même chose (quelques
   * secondes). Trouvés : partie en ligne, bots en renfort jusqu'à 4. Personne,
   * pas d'internet ou serveur en veille : partie contre l'ordinateur, comme avant.
   */
  private play() {
    if (this.launching || this.quickSearch.open) return;
    const p = this._profile;
    // toute première partie « normale » : Classique, très facile, sans attente
    if (p.first > 0 && p.played === 0) {
      const keep = p.lastSetup;
      this.setupState = { ...keep, comp: false, modeId: "classic", mapId: "forest", botCount: 2, difficulty: "easy" };
      void this.launch(true);
      p.lastSetup = keep;
      this.persist();
      return;
    }
    const comp = !!p.lastSetup.comp;
    const local = () => {
      if (comp) return void this.launchComp();
      this.setupState = { ...p.lastSetup };
      void this.launch();
    };
    const modeId = MODES.some((m) => m.id === p.lastSetup.modeId && !m.hidden) ? p.lastSetup.modeId : "classic";
    if (!this.online.available || (!comp && !QUICK_MODES.includes(modeId))) return local();
    this.ensurePseudo();
    const m = MODES.find((x) => x.id === modeId);
    const label = comp ? "🏆 Compétition" : `${m?.emoji ?? "🎮"} ${m?.name ?? modeId}`;
    this.quickSearch.start(comp ? "comp" : modeId, label, comp ? compBots(p.rank.points) : undefined, local);
  }

  private privateInfo(text: string, err = false) {
    const el = $("privateInfo");
    el.textContent = text;
    el.classList.toggle("err", err);
  }

  private renderPrivate() {
    const o = this.online;
    $<HTMLInputElement>("pseudo").value = this._profile.name;
    const can = o.available && o.status !== "unavailable";
    $<HTMLButtonElement>("btnCreateRoom").disabled = !can;
    $<HTMLButtonElement>("btnJoinRoom").disabled = !can;
    const [cls, label] = this.netLabel();
    $("netStatus").className = "net " + cls;
    $("netStatus").textContent = label;
    if (!o.available || o.status === "unavailable") {
      this.privateInfo(
        o.base
          ? androidApp()
            ? "Impossible de joindre le serveur de jeu. Vérifie ta connexion internet, et l'adresse du serveur dans Paramètres."
            : "Impossible de joindre le serveur de jeu. Vérifie ta connexion, puis réessaie dans un instant."
          : "Les parties privées passent par le serveur de jeu : ouvre le jeu depuis son adresse en ligne.",
        true,
      );
    } else if (o.status === "online") this.privateInfo("Le plus simple : ouvre le lien d'invitation reçu, tu rejoins la salle automatiquement.");
  }

  private renderLobby() {
    const o = this.online;
    const r = o.room;
    if (!r) return;
    const host = o.isHost;
    $("roomName").textContent = r.name;
    $("roomCode").textContent = r.code;
    const [cls, label] = this.netLabel();
    $("lobbyNet").className = "net " + cls;
    $("lobbyNet").textContent = label;
    $("modeHint").textContent = host ? "" : "(choisi par l'hôte)";
    const ot = stakeTable(ONLINE_STAKE, Math.max(2, r.players.length));
    $("lobbyStake").innerHTML = `· pièces : ${ot.map((x) => `<span class="${x.amount > 0 ? "ps-win" : "ps-loss"}">${placeMedal(x.place, ot.length)} ${signed(x.amount)}</span>`).join(" ")} 🪙`;
    $("lobbyModes").querySelectorAll<HTMLButtonElement>("button").forEach((b) => {
      b.classList.toggle("sel", b.dataset.mode === r.modeId);
      b.disabled = !host;
    });
    $("lobbyMaps").querySelectorAll<HTMLButtonElement>("button").forEach((b) => {
      const mp = MAPS.find((mm) => mm.id === b.dataset.map);
      b.hidden = !!mp && !mapAllows(mp, r.modeId);
      b.classList.toggle("sel", b.dataset.map === r.mapId);
      b.disabled = !host;
    });
    $("lobbyMaps").hidden = r.modeId === "classic";
    $("lobbySurprise").hidden = r.modeId !== "classic";
    const bots = $<HTMLInputElement>("lobbyBots");
    bots.checked = r.fillBots;
    bots.disabled = !host;
    $("playerCount").textContent = `${r.players.length}/${r.maxPlayers}`;
    const ul = $("lobbySlots");
    ul.innerHTML = "";
    for (let i = 0; i < r.maxPlayers; i++) {
      const p = r.players[i];
      const li = document.createElement("li");
      if (!p) {
        li.className = "slot empty";
        li.textContent = r.fillBots ? "🤖 Un bot prendra cette place" : "En attente d'un joueur…";
        ul.appendChild(li);
        continue;
      }
      li.className = "slot" + (p.connected ? "" : " off");
      const cv = document.createElement("canvas");
      cv.width = cv.height = 64;
      li.appendChild(cv);
      drawPortrait(cv, p.characterId, p.skinId, 1, 0, p.accessoryId);
      const who = document.createElement("div");
      who.className = "who";
      const b = document.createElement("b");
      b.textContent = p.name;
      if (p.id === o.you) b.insertAdjacentHTML("beforeend", "<em>(toi)</em>");
      const st = document.createElement("span");
      st.textContent = `${getCharacter(p.characterId).name} · ${getSkin(p.characterId, p.skinId).name}`;
      who.append(b, st);
      li.appendChild(who);
      const badge = document.createElement("span");
      if (!p.connected) {
        badge.className = "badge off";
        badge.textContent = "DÉCONNECTÉ";
      } else if (p.isHost) {
        badge.className = "badge host";
        badge.textContent = "👑 HÔTE";
      } else if (p.ready) {
        badge.className = "badge ready";
        badge.textContent = "PRÊT ✓";
      } else {
        badge.className = "badge wait";
        badge.textContent = "PAS PRÊT";
      }
      li.appendChild(badge);
      if (host && p.id !== o.you) {
        const k = document.createElement("button");
        k.className = "kick";
        k.textContent = "✕";
        k.title = `Exclure ${p.name}`;
        k.setAttribute("aria-label", `Exclure ${p.name}`);
        k.addEventListener("click", () => {
          this.click();
          o.kick(p.id);
        });
        li.appendChild(k);
      }
      ul.appendChild(li);
    }
    // bouton principal : PRÊT (invité) ou LANCER (hôte)
    const btn = $<HTMLButtonElement>("btnLobbyMain");
    const lbl = btn.querySelector("span")!;
    const me = r.players.find((p) => p.id === o.you);
    let why = "";
    if (r.state === "playing") {
      btn.disabled = true;
      lbl.textContent = "PARTIE EN COURS";
      why = "Une manche est en cours.";
    } else if (host) {
      const humans = r.players.length;
      const total = r.fillBots ? Math.max(humans, r.maxPlayers) : humans;
      const notReady = r.players.filter((p) => !p.isHost && (!p.ready || !p.connected));
      if (total < 2) why = "Invite au moins un ami, ou active « Compléter avec des bots ».";
      else if (notReady.length) why = `En attente : ${notReady.map((p) => p.name).join(", ")}.`;
      btn.disabled = !!why || o.status !== "online";
      btn.classList.remove("on");
      lbl.textContent = "LANCER LA PARTIE";
    } else {
      btn.disabled = o.status !== "online";
      btn.classList.toggle("on", !!me?.ready);
      lbl.textContent = me?.ready ? "PRÊT ✓" : "JE SUIS PRÊT";
      why = me?.ready ? "L'hôte va lancer la partie." : "Appuie sur « Je suis prêt » quand tu es prêt.";
    }
    $("lobbyWhy").textContent = why;
  }

  private pause() {
    if (this.screen !== "game") return;
    this.game.setPaused(true);
    this.go("pause");
    const live = this.game.live;
    const cs = this.currentStake();
    const loss = maxLoss(cs.stake, cs.players ?? 4);
    if (this.game.adventure) {
      $("btnRestart").querySelector("span")!.textContent = this.advRun && isTowerLevel(this.advRun) ? "Recommencer (étage raté)" : "Recommencer le niveau";
      $("btnQuit").querySelector("span")!.textContent = this.advRun && isTowerLevel(this.advRun) ? "Quitter (étage raté)" : "Retour à la carte";
      return;
    }
    $("btnRestart").querySelector("span")!.textContent = this.game.training ? "Recommencer l'entraînement" : live ? `Recommencer (−${fmt(loss)} 🪙)` : "Recommencer";
    $("btnQuit").querySelector("span")!.textContent = this.game.training ? "Quitter l'entraînement" : live ? `Abandonner (−${fmt(loss)} 🪙)` : "Quitter la partie";
  }
  private resume() {
    this.game.setPaused(false);
    this.go("game");
  }
  private toMenu() {
    this.game.setPaused(false);
    this.history = [];
    this.game.startDemo();
    this.go("home", false);
  }

  private showRotateHint() {
    const el = $("rotateHint");
    el.hidden = true;
    void el.offsetWidth;
    el.hidden = false;
    window.setTimeout(() => (el.hidden = true), 2900);
  }

  // ------------------------------------------------------------------ HUD
  /** Mode spectateur : interface affichée / joueur regardé. */
  private updateSpectate() {
    const on = this.game.spectating;
    const box = $("hudSpec");
    $("hud").classList.toggle("spectating", on);
    if (on && box.hidden) $("emoteWheel").hidden = true;
    box.hidden = !on;
    if (!on) return;
    const h = this.game.hudState();
    const sp = h?.spectate;
    if (!sp) return;
    $("specText").textContent = sp.name || "—";
    ($("specDot") as HTMLElement).style.background = sp.color;
    const many = sp.count > 1;
    ($("btnSpecPrev") as HTMLButtonElement).disabled = !many;
    ($("btnSpecNext") as HTMLButtonElement).disabled = !many;
  }

  private wireHud() {
    $("btnSpecPrev").addEventListener("click", () => this.game.watchStep(-1));
    $("btnSpecNext").addEventListener("click", () => this.game.watchStep(1));
    const wheel = $("emoteWheel");
    $("btnEmote").addEventListener("click", () => {
      this.click();
      if (!wheel.hidden) return void (wheel.hidden = true);
      wheel.innerHTML = "";
      for (const id of this._profile.equipped.emotes.slice(0, EMOTE_SLOTS)) {
        const def = getEmote(id);
        if (!def) continue;
        const b = document.createElement("button");
        b.textContent = def.emoji;
        b.title = def.name;
        b.setAttribute("aria-label", def.name);
        b.addEventListener("click", () => {
          this.game.emote(id);
          wheel.hidden = true;
        });
        wheel.appendChild(b);
      }
      wheel.hidden = false;
    });
    window.addEventListener("keydown", (e) => {
      if (this.screen !== "game") return;
      const n = Number(e.key);
      if (n >= 1 && n <= EMOTE_SLOTS) {
        const id = this._profile.equipped.emotes[n - 1];
        if (id) this.game.emote(id);
      }
    });
  }

  /** Aligne le HUD sur les colonnes libres à gauche et à droite de l'arène. */
  private layoutHud(a: { x: number; w: number }) {
    const app = $("app");
    const colL = a.x;
    const colR = viewport.w - (a.x + a.w);
    app.style.setProperty("--colL", colL + "px");
    app.style.setProperty("--colR", colR + "px");
    $("hud").classList.toggle("compact", Math.min(colL - viewport.safe.l, colR - viewport.safe.r) < 150 || viewport.h < 340);
  }

  private updateHud() {
    const h = this.game.hudState();
    if (!h) return;
    this.updateFirstHint();
    if (this.game.spectating) this.updateSpectate();
    if (this.malusWarn) $("malusTime").textContent = this.malusLeft();
    const timer = $("hudTimer");
    timer.textContent = h.timer;
    timer.style.setProperty("--k", String(Math.max(0, Math.min(1, h.timeK))));
    timer.classList.toggle("low", h.timeK < 0.2);
    // danger : bords rouges qui pulsent (plus vite quand le boum approche)
    const dz = $("dangerFx");
    dz.hidden = !h.danger;
    if (h.danger) dz.style.setProperty("--speed", `${Math.max(0.18, Math.min(0.6, h.danger * 0.3))}s`);
    timer.classList.toggle("hot", h.hot);
    $("hudChaos").hidden = !h.chaos;
    // en CHAOS, le badge prend de la place : bonus en version compacte (jamais sous les boutons)
    $("hud").classList.toggle("chaos", h.chaos);
    const pw0 = $("hudPowers");
    // les capacités (lancer, BOUM) existent dans tous les modes : la colonne de droite
    // reste libre pour leurs boutons, les pouvoirs vont à gauche partout
    const col = document.querySelector("#hud .hud-l")!;
    if (pw0.parentElement !== col) col.appendChild(pw0);
    const ci = h.chaosInfo;
    if (ci) {
      const sig = JSON.stringify(ci);
      const box = $("hudChaos");
      if (box.dataset.sig !== sig) {
        box.dataset.sig = sig;
        const nxt = ci.next === null ? "" : ci.next <= 3 ? `<em class="hc-soon">malus dans ${ci.next} s</em>` : `<em>malus dans ${ci.next} s</em>`;
        const rows = [
          ...(ci.warn ? [`<span class="hc-row warn">${ci.warn.emoji} ${ci.warn.left} s</span>`] : []),
          ...ci.active.map((a) => `<span class="hc-row">${a.emoji} ${a.left} s</span>`),
        ];
        box.innerHTML = `<b>💀 CHAOS</b>${nxt}${rows.join("")}`;
      }
    }
    const alive = h.players.filter((p) => p.alive).length;
    $("hudAlive").textContent = `${alive} en vie`;
    // tableau des joueurs : tête, nom, éliminations, éliminé ou non
    const board = $("hudBoard");
    const showBoard = !h.hill && !h.gold && !h.adv && h.players.length > 1;
    board.hidden = !showBoard;
    if (showBoard) {
      const pot = h.potato;
      const bsig = h.players.map((p) => `${p.alive ? 1 : 0}${p.kills}`).join() + (pot ? `|${pot.holder}|${pot.left}` : "");
      if (board.dataset.sig !== bsig) {
        board.dataset.sig = bsig;
        board.innerHTML = h.players
          .map((p) => `<span class="pb-row${h.teams ? " team" : ""}${p.me ? " me" : ""}${pot?.holder === p.id ? " hot" : ""}${p.alive ? "" : " out"}" style="--c:${p.color}"><img src="${this.headURL(p.characterId, p.skinId)}" alt=""><b>${p.me ? "Toi" : esc(p.name)}</b><em>${pot?.holder === p.id ? `🥔${pot.left}` : p.alive ? (p.kills ? `💥${p.kills}` : "") : "💀"}</em></span>`)
          .join("");
      }
    }
    // Roi de la colline : tableau des points à la place du compteur « en vie »
    const hb = $("hudHill");
    $("hudAlive").hidden = !!(h.hill || h.gold);
    hb.hidden = !(h.hill || h.gold);
    if (h.gold) {
      // Ruée vers l'or : or de chacun, du plus riche au moins riche
      const gd = h.gold;
      const sig = JSON.stringify(gd);
      if (hb.dataset.sig !== sig) {
        hb.dataset.sig = sig;
        const rows = [...gd.rows].sort((a, b) => b.points - a.points || a.id - b.id);
        const top = Math.max(10, ...rows.map((r) => r.points));
        const state = gd.myRespawn > 0 ? `<span class="hb-state dead">💀 retour dans ${gd.myRespawn} s</span>` : gd.rush ? '<span class="hb-state rush">🔥 RUÉE FINALE : or ×2</span>' : "";
        hb.innerHTML = `<span class="hb-title">💰 LE PLUS RICHE GAGNE</span>${rows
          .map((r) => `<span class="hb-row gold${r.me ? " me" : ""}${r.id === gd.leader ? " holder" : ""}"><i class="hb-dot" style="background:${r.color}"></i><span class="hb-bar"><i style="width:${Math.min(100, (r.points / top) * 100)}%"></i></span><b>${r.points}</b></span>`)
          .join("")}${state}`;
      }
    } else if (h.hill) {
      const hl = h.hill;
      const sig = JSON.stringify(hl);
      if (hb.dataset.sig !== sig) {
        hb.dataset.sig = sig;
        // 2 contre 2 : rouges puis bleus (ordre fixe) ; sinon du meilleur au moins bon
        const teams = hl.team !== undefined && hl.team >= 0;
        const rows = teams ? hl.rows : [...hl.rows].sort((a, b) => b.points - a.points);
        const state = hl.myRespawn > 0 && hl.moveIn > 0
          ? `<span class="hb-state dead">💀 retour dans ${hl.myRespawn} s</span><span class="hb-state move">🔀 zone bouge : ${hl.moveIn} s</span>`
          : hl.moveIn > 0 ? `<span class="hb-state move">🔀 zone bouge : ${hl.moveIn} s</span>`
          : hl.myRespawn > 0
          ? `<span class="hb-state dead">💀 retour dans ${hl.myRespawn} s</span>`
          : hl.contested ? '<span class="hb-state contested">⚔️ zone disputée</span>'
          : hl.holder < 0 ? '<span class="hb-state">zone libre</span>' : "";
        hb.innerHTML = `<span class="hb-title">👑 ${teams ? "ÉQUIPE" : "PREMIER"} À ${hl.target}</span>${rows
          .map((r) => `<span class="hb-row${r.me ? " me" : ""}${r.holder ? " holder" : ""}${teams ? " team" : ""}"><i class="hb-dot" style="background:${r.color}"></i>${"label" in r && r.label ? `<em class="hb-team" style="color:${r.color}">${r.label}${r.me ? " (toi)" : ""}</em>` : ""}<span class="hb-bar"><i style="width:${Math.min(100, (r.points / hl.target) * 100)}%;${teams ? `background:${r.color}` : ""}"></i></span><b>${r.points}</b></span>`)
          .join("")}${state}`;
      }
    }
    // Aventure : objectif et avancement (à la place du compteur « en vie »)
    const ab = $("hudAdv");
    ab.hidden = !h.adv;
    if (h.adv) {
      $("hudAlive").hidden = true;
      const ad = h.adv;
      const [cur, goal] = ad.progress;
      const [s2, s3] = ad.stars;
      const label = { crates: "🧱 Caisses", gold: "💰 Or", survive: "⏱️ Tenir", boss: "👹 Coups", win: "💥 Éliminés" }[ad.goal];
      let hint = "";
      // Tour et Défi : pas d'étoiles
      if (s2 >= 999) hint = "";
      else if (ad.goal === "survive") hint = ad.kills >= s3 ? "⭐⭐⭐ assurées" : `💥 ${ad.kills} / ${ad.kills >= s2 ? s3 : s2} élim. → ${"⭐".repeat(ad.kills >= s2 ? 3 : 2)}`;
      else if (ad.time < s3) hint = `⭐⭐⭐ avant ${Math.floor(s3 / 60)}:${String(s3 % 60).padStart(2, "0")}`;
      else if (ad.time < s2) hint = `⭐⭐ avant ${Math.floor(s2 / 60)}:${String(s2 % 60).padStart(2, "0")}`;
      const boss = ad.bossMax ? `<span class="ah-boss"><em>${ad.bossName}</em>${"❤️".repeat(ad.bossHp)}${"🤍".repeat(Math.max(0, ad.bossMax - ad.bossHp))}</span>` : "";
      const sig = `${ad.goal}|${cur}|${goal}|${hint}|${ad.bossHp}`;
      if (ab.dataset.sig !== sig) {
        ab.dataset.sig = sig;
        ab.innerHTML = `<span class="ah-title">🎯 OBJECTIF</span>${boss}<span class="ah-row"><b>${label}</b><span class="ah-bar"><i style="width:${goal ? Math.min(100, (cur / goal) * 100) : 0}%"></i></span><em>${cur}/${goal}</em></span>${hint ? `<span class="ah-hint">${hint}</span>` : ""}`;
      }
    }
    // bas du bloc d'infos en haut à droite (chrono, joueurs en vie, tableau des points) : les boutons ne montent pas dessus
    let topReserved = 0;
    for (const el of document.querySelectorAll<HTMLElement>("#hud .hud-r > *")) {
      if (el.hidden || !el.offsetParent) continue;
      topReserved = Math.max(topReserved, el.getBoundingClientRect().bottom);
    }
    this.game.controls.topReserved = topReserved;
    const pw = $("hudPowers");
    const psig = h.powers.map((p) => `${p.type}:${p.value}`).join();
    if (pw.dataset.sig !== psig) {
      const old = (pw.dataset.sig ?? "").split(",").map((v) => v.split(":")[1]);
      pw.dataset.sig = psig;
      // pouvoirs (bombes, portée, vitesse) puis UNE pastille compacte pour les capacités en réserve
      const base = h.powers.filter((p) => !String(p.value).includes("/"));
      const caps = h.powers.filter((p) => String(p.value).includes("/"));
      pw.innerHTML =
        base.map((p, i) => `<span class="pw${old[i] && old[i] !== String(p.value) ? " up" : ""}" title="${p.label}"><img src="${bonusIconURL(p.type)}" alt="" width="20" height="20" class="pwi">${p.value}<small>${p.label}</small></span>`).join("") +
        (caps.length
          ? `<span class="pw caps" title="${caps.map((c) => c.label).join(", ")}">${caps.map((c) => `<img src="${bonusIconURL(c.type)}" alt="" width="20" height="20" class="pwi">`).join("")}<small>${caps.length}/${String(caps[0].value).split("/")[1]}</small></span>`
          : "");
    }
  }

  /**
   * Malus CHAOS : petit bandeau semi-transparent en haut de l'écran (icône,
   * nom, compte à rebours discret). Annonce → reste affiché pendant le compte
   * à rebours ; activation → « ACTIF » puis disparaît tout seul.
   */
  private malusTimer = 0;
  private malusWarn = false;
  private malus(phase: "warn" | "start", emoji: string, label: string, hint?: string) {
    const bar = $("malusBar");
    window.clearTimeout(this.malusTimer);
    $("malusIcon").textContent = emoji;
    $("malusName").textContent = label;
    $("malusHint").textContent = hint ?? "";
    this.malusWarn = phase === "warn";
    $("malusTime").textContent = phase === "warn" ? this.malusLeft() : "ACTIF";
    bar.classList.toggle("on", phase === "start");
    bar.classList.toggle("narrow", viewport.w < 900);
    bar.classList.remove("out");
    if (bar.hidden) {
      bar.hidden = false;
    }
    if (phase === "start") this.malusTimer = window.setTimeout(() => this.hideMalus(), 1800);
  }
  private malusLeft(): string {
    const w = this.game.hudState()?.chaosInfo?.warn;
    return w ? `${w.left} s` : "";
  }
  private hideMalus(now = false) {
    const bar = $("malusBar");
    window.clearTimeout(this.malusTimer);
    this.malusWarn = false;
    if (bar.hidden) return;
    if (now) {
      bar.hidden = true;
      return;
    }
    bar.classList.add("out");
    this.malusTimer = window.setTimeout(() => {
      bar.hidden = true;
      bar.classList.remove("out");
    }, 200);
  }

  // ------------------------------------------------------------ à la une (accueil)
  private news: { ic: string; t: string; s: string; tone: string; go: () => void }[] = [];
  private newsIdx = 0;
  private newsTimer = 0;

  /** Bandeau « à la une » de l'accueil : les nouveautés défilent toutes seules. */
  private renderNews() {
    const p = this._profile;
    const items: typeof this.news = [];
    const av = adventInfo(p);
    if (av.season)
      items.push({ ic: "🎄", t: "Calendrier de l'Avent", s: av.claimable.length ? `🎁 ${av.claimable.length} cadeau${av.claimable.length > 1 ? "x" : ""} à ouvrir !` : av.open ? "Reviens demain !" : `Ouverture dans ${av.startsIn} j`, tone: "red", go: () => this.adventUI.open() });
    const cl = currentLevel(p);
    items.push({ ic: "🗺️", t: "Mode Aventure", s: advStarsOf(p) >= 120 ? "120 ⭐ : bravo !" : cl.goal === "boss" ? `Boss : ${cl.boss!.name}` : `Niveau ${cl.id} · ⭐ ${advStarsOf(p)}/120`, tone: "orange", go: () => this.go("adventure") });
    items.push({ ic: "🏆", t: "Défi de la semaine", s: p.chal.best && p.chal.week === this.chalScr.week() ? `Ton score : ${fmt(p.chal.best)}` : "La même partie pour tous !", tone: "red", go: () => this.go("challenge") });
    items.push({ ic: "🗼", t: "Tour infinie", s: `Étage ${p.tower.floor}`, tone: "purple", go: () => this.go("tower") });
    items.push({ ic: "🐾", t: "Compagnons", s: "Adopte ton petit animal !", tone: "pink", go: () => this.openShop(undefined, "pet") });
    const f = featured();
    const it = getItem(f.dealId);
    const fp = priceOf(f.dealId);
    if (it && fp.deal) items.push({ ic: "🔥", t: `Offre du jour −${Math.round((1 - fp.price / fp.full) * 100)} %`, s: it.name, tone: "pink", go: () => this.go("shop") });
    const np = passToClaim(p);
    items.push({ ic: "⭐", t: "Pass de saison", s: np ? `🎁 ${np} récompense${np > 1 ? "s" : ""} à prendre` : `Palier ${passTier(p)} / 100`, tone: "purple", go: () => this.go("pass") });
    items.push({ ic: "🥔", t: "Nouveau : Patate chaude", s: "Refile-la avant qu'elle explose !", tone: "gold", go: () => this.openModePicker() });
    items.push({ ic: "🤝", t: "Nouveau : Équipes", s: "2 contre 2, dernière équipe debout", tone: "blue", go: () => this.openModePicker() });
    const rp = rankProgress(p.rank.points);
    items.push({ ic: rp.rank.icon, t: "Compétition", s: `${rp.step.name} · ${fmt(p.rank.points)} 🏆`, tone: "blue", go: () => this.go("rank") });
    this.news = items;
    this.newsIdx %= items.length;
    this.showNews(false);
    if (!this.newsTimer)
      this.newsTimer = window.setInterval(() => {
        if (this.screen !== "home" || this.modal.isOpen || document.hidden) return;
        this.newsIdx = (this.newsIdx + 1) % this.news.length;
        this.showNews(true);
      }, 4500);
  }

  private showNews(anim: boolean) {
    const n = this.news[this.newsIdx];
    if (!n) return;
    const card = $("newsCard");
    card.className = `nw-card ${n.tone}${anim ? " in" : ""}`;
    card.innerHTML = `<span class="nw-ic">${n.ic}</span><span class="nw-t"><b>${esc(n.t)}</b><small>${esc(n.s)}</small></span>`;
    $("newsDots").innerHTML = this.news.map((_, i) => `<i class="${i === this.newsIdx ? "on" : ""}"></i>`).join("");
  }

  /** Grosse annonce animée (DOUBLE K.O., DERNIER SURVIVANT…). */
  private announceTimer = 0;
  private announce(text: string, sub = "", tone: "gold" | "red" | "blue" = "blue") {
    const a = $("announce");
    $("annText").textContent = text;
    $("annSub").textContent = sub;
    a.className = tone;
    a.hidden = true;
    void a.offsetWidth;
    a.hidden = false;
    window.clearTimeout(this.announceTimer);
    this.announceTimer = window.setTimeout(() => (a.hidden = true), 1500);
  }

  /** Têtes des personnages pour le tableau des joueurs (mises en cache). */
  private heads = new Map<string, string>();
  private headURL(characterId: string, skinId?: string): string {
    const k = `${characterId}|${skinId ?? ""}`;
    let u = this.heads.get(k);
    if (!u) {
      const cv = document.createElement("canvas");
      cv.width = cv.height = 64;
      drawCharacter(cv.getContext("2d")!, 32, 40, 58, lookOf(characterId, skinId), { faceX: 0, faceY: 1, walk: 0, moving: false, t: 0.3, expr: "normal" });
      u = cv.toDataURL();
      this.heads.set(k, u);
    }
    return u;
  }

  private banner(kicker: string, text: string, hint?: string) {
    const b = $("banner");
    $("bannerKicker").textContent = kicker;
    $("bannerText").textContent = text;
    $("bannerHint").textContent = hint ?? "";
    b.classList.toggle("malus", kicker.includes("MALUS"));
    b.hidden = true;
    void b.offsetWidth;
    b.hidden = false;
    window.setTimeout(() => (b.hidden = true), 2300);
  }

  // ------------------------------------------------------------ résultats
  private rankTimer = 0;
  private rankSig = "";

  /** Ambiance de l'écran de fin selon la place (colonne du barème). */
  private tierOf(r: GameResult, tx: CoinTransaction | null): "gold" | "silver" | "bronze" | "ko" | "draw" {
    if (r.won) return "gold";
    if (r.draw) return "draw";
    const col = tx?.column ?? (r.place === r.players ? 4 : r.place === 2 ? 2 : 3);
    return col <= 1 ? "gold" : col === 2 ? "silver" : col === 3 ? "bronze" : "ko";
  }

  private showResults(r: GameResult) {
    if (this.game.adventure) return this.finishAdventure();
    const p = this._profile;
    // le règlement a eu lieu à la fin de la partie (une seule fois) ;
    // filet de sécurité si l'issue n'avait pas été signalée
    if (!this.lastSummary || this.lastTx?.matchId !== this.game.matchKey) this.settleOutcome(r);
    const summary = this.lastSummary;
    const tx = this.lastTx;
    this.go("results");
    $("btnDare").hidden = !this.online.available || this.game.training || (this.game.online && !this.quickGame);
    const tier = this.tierOf(r, tx);
    const ord = placeName(r.place);
    const medal = r.draw ? "🤝" : placeMedal(r.place, r.players);
    const KICK = { gold: "VICTOIRE !", silver: "BIEN JOUÉ !", bronze: "PRESQUE…", ko: "AÏE… DERNIER", draw: "ÉGALITÉ !" } as const;
    $("resKicker").textContent = KICK[tier];
    const title = $("resTitle");
    title.innerHTML = r.draw ? `<small>Personne ne gagne</small><span class="rt-place">${medal} ${ord} ex aequo</span>` : `<small>Tu termines</small><span class="rt-place">${medal} ${t(`${ord} !`)}</span>`;
    title.className = `res-title t-${tier}`;
    // « 1er ex aequo », « 1.º empatados »… : le titre rapetisse s'il dépasse de sa colonne
    requestAnimationFrame(() => {
      const el = title.querySelector<HTMLElement>(".rt-place");
      const box = title.parentElement;
      if (!el || !box) return;
      el.style.fontSize = "";
      const room = box.clientWidth * 0.96;
      if (el.scrollWidth > room) el.style.fontSize = `${Math.max(0.45, room / el.scrollWidth).toFixed(3)}em`;
    });
    const hero = $("resHero");
    hero.className = `res-hero-col t-${tier}`;
    void hero.offsetWidth;
    hero.classList.add("go");
    this.resStage.set({ characterId: r.characterId, skinId: r.skinId, accessoryId: p.equipped.accessory, trailId: p.equipped.trail, petId: p.equipped.pet }, null);
    this.resStage.setMode(tier === "gold" ? "win" : tier === "silver" ? "happy" : tier === "bronze" ? "sad" : tier === "ko" ? "ko" : "idle");
    this.resStage.showEmote(tier === "gold" ? (p.equipped.emotes.includes("emo-party") ? "emo-party" : "emo-gg") : tier === "ko" ? "emo-cry" : null);
    // classement : affiché tout de suite, complété en direct si la partie continue
    this.rankSig = "";
    this.renderRanking(r.standings, r.players, true);
    window.clearInterval(this.rankTimer);
    const key = this.game.matchKey;
    this.rankTimer = window.setInterval(() => {
      if (this.screen !== "results" || this.game.matchKey !== key || !this.game.session) return window.clearInterval(this.rankTimer);
      const rows = this.game.standings();
      if (!rows.length) return;
      this.renderRanking(rows, r.players, false);
      if (rows.every((x) => x.decided)) window.clearInterval(this.rankTimer);
    }, 200);
    const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
    $("resFacts").innerHTML = [`💣 <b>${r.bombsPlaced}</b> bombes`, `💥 <b>${r.kills}</b> élim.`, `🧱 <b>${r.blocksDestroyed}</b> blocs`, `⏱️ <b>${mmss(r.survivalTime)}</b>`, ...(summary?.pass.stars ? [`⭐ <b>+${summary.pass.stars}</b> Pass`] : []), ...(summary?.pet ? [`🐾 <b>+${summary.pet.xp}</b> XP`] : [])].map((t) => `<span>${t}</span>`).join("");
    this.animateStake(tx, tier);
    this.renderDouble(tx);
    // célébration selon la place
    window.setTimeout(() => {
      if (this.screen !== "results") return;
      const c = this.fx.center(title);
      const st = this.fx.center($("resStage"));
      if (tier === "gold") {
        this.fx.confetti(c.x, c.y, 110, 1.4);
        window.setTimeout(() => this.screen === "results" && this.fx.confetti(st.x, st.y, 60, 1.1), 450);
        this.fx.sparkle(st.x, st.y, 24, "#ffd23f");
      } else if (tier === "silver") {
        this.fx.confetti(c.x, c.y, 34, 0.9);
        this.fx.sparkle(st.x, st.y, 14, "#dfe8ff");
      } else if (tier === "ko") {
        haptics.pulse(120);
        audio.play("thud");
      }
    }, 350);
    const petUp = summary?.pet && summary.pet.after > summary.pet.before ? summary.pet : null;
    const notes = [
      ...(petUp ? [`🐾 ${getPet(petUp.id)!.name} passe niveau ${petUp.after} : son bonus augmente !`] : []),
      ...(summary && summary.pass.after > summary.pass.before ? [`⭐ Pass : palier ${summary.pass.after} atteint ! Va récupérer ta récompense`] : []),
      ...(summary?.missionsDone ?? []).map((d) => `🎯 Mission du jour terminée : ${d.label.replace("{n}", String(d.goal))}`),
      ...(summary?.weeklyDone ?? []).map((d) => `📆 Mission de la semaine terminée : ${d.label.replace("{n}", String(d.goal))}`),
      ...(summary?.achievements ?? []).map((a) => `🏅 Succès débloqué : ${a.name} !`),
    ];
    notes.forEach((t, i) => window.setTimeout(() => this.screen === "results" && this.toast(t, "good"), 2600 + i * 1300));
    this.renderProgress(summary);
    if (summary) this.animateXp(summary);
  }

  /** Vidéo récompensée « doubler les gains » (seulement si une régie est branchée). */
  private renderDouble(tx: CoinTransaction | null) {
    const b = $<HTMLButtonElement>("btnDouble");
    const amt = ads.enabled ? doubleAmount(this._profile, tx) : 0;
    b.hidden = !amt;
    b.disabled = false;
    if (!amt || !tx) return;
    $("doubleAmt").textContent = `+${fmt(amt)}`;
    b.onclick = async () => {
      if (b.disabled) return;
      b.disabled = true;
      this.click();
      const before = this._profile.coins;
      const got = await watchRewarded(this, "double", tx);
      if (got) {
        this.wallet.earn(this.fx, b, got.reduce((a, g) => a + g.coins, 0), before);
        this.toast(`📺 Gains doublés : +${fmt(amt)} 🪙`, "good");
        b.hidden = true;
      } else b.disabled = false;
    };
  }

  /** Classement final : médaille, portrait, pseudo ; le joueur est mis en avant. */
  private renderRanking(rows: StandingRow[], players: number, first: boolean) {
    const sorted = [...rows].sort((a, b) => Number(b.decided === false) - Number(a.decided === false) || a.place - b.place || a.id - b.id);
    const sig = sorted.map((x) => `${x.id}:${x.place}:${x.decided}`).join("|");
    if (sig === this.rankSig) return;
    const prev = this.rankSig;
    this.rankSig = sig;
    const ol = $("resRank");
    ol.innerHTML = "";
    const n = sorted.length;
    sorted.forEach((x, i) => {
      const li = document.createElement("li");
      const tie = rows.filter((o) => o.decided && x.decided && o.place === x.place).length > 1;
      li.className = `rk${x.me ? " me" : ""}${x.decided ? ` p${Math.min(x.place, 4)}${x.place === players ? " last" : ""}` : " pending"}`;
      // apparition du dernier vers le premier, pour le suspense
      if (first) li.style.animationDelay = `${0.12 + (n - 1 - i) * 0.12}s`;
      else if (prev && !prev.includes(`${x.id}:${x.place}:${x.decided}`)) li.classList.add("flip");
      const medal = !x.decided ? "⏳" : placeMedal(x.place, players);
      const face = document.createElement("canvas");
      face.className = "rk-face";
      face.width = face.height = 64;
      drawPortrait(face, x.characterId, x.skinId, 1, 0, x.accessoryId ?? null, 0.95);
      li.innerHTML = `<span class="rk-medal">${medal}</span>`;
      li.appendChild(face);
      li.insertAdjacentHTML(
        "beforeend",
        `<span class="rk-name"><b>${esc(x.me ? this._profile.name : x.name)}</b>${x.me ? '<em class="rk-you">TOI</em>' : ""}</span>
        <span class="rk-place">${x.decided ? `${placeName(x.place)}${tie ? " ex aequo" : ""}` : "en jeu…"}</span>
        ${x.points !== undefined ? (this.game.session?.match.gold ? `<span class="rk-pts" title="Or ramassé">💰 ${x.points}</span>` : `<span class="rk-pts" title="Points de domination">👑 ${x.points}</span>`) : `<span class="rk-kills" title="Éliminations">💥 ${x.kills}</span>`}`,
      );
      ol.appendChild(li);
    });
  }

  /** Bloc « pièces » des résultats : gain doré ou perte rouge, animés. */
  private animateStake(tx: CoinTransaction | null, tier: string) {
    const box = $("resStake");
    const delta = $("resDelta");
    const note = $("resNote");
    const mods = $("resMods");
    if (!tx) {
      box.className = "stake-result neutral";
      $("resDiff").textContent = "";
      delta.textContent = "0";
      note.textContent = "Cette partie a déjà été comptée.";
      mods.innerHTML = "";
      this.wallet.sync();
      return;
    }
    const k = stakeOf(tx.stake);
    const gain = tx.requested > 0;
    const kind = gain ? "win" : tx.requested < 0 ? "loss" : "neutral";
    box.className = `stake-result ${kind} t-${tier}`;
    box.dataset.tier = tx.stake;
    const placeLbl = tx.outcome === "draw" ? "égalité" : tx.outcome === "abandon" ? "abandon" : `${placeName(tx.place)} place`;
    const rk = tx.rank;
    $("resDiff").innerHTML = rk
      ? `🏆 COMPÉTITION · <b>${placeLbl}</b> <span class="sr-trophy ${rk.delta > 0 ? "up" : rk.delta < 0 ? "down" : ""}">${rk.delta > 0 ? "+" : rk.delta < 0 ? "−" : "±"}${Math.abs(rk.delta)} 🏆</span>`
      : `${k.label.toUpperCase()} ${k.emoji} · <b>${placeLbl}</b>${this.game.online ? " · en ligne" : ""}`;
    mods.innerHTML = tx.modifiers.length
      ? [`<span>Barème <b>${signed(tx.base)}</b></span>`, ...tx.modifiers.map((m) => `<span>${m.icon ?? "✨"} ${m.label} <b>+${fmt(m.amount)}</b></span>`)].join("")
      : "";
    note.textContent =
      kind === "loss" && tx.applied !== tx.requested
        ? `Solde protégé : tu ne descends jamais sous 0 🪙 (−${fmt(-tx.applied)} réellement)`
        : kind === "loss"
          ? `Ton solde passe de ${fmt(tx.before)} à ${fmt(tx.after)} 🪙`
          : kind === "win"
            ? tx.outcome === "draw"
              ? "Égalité pour la 1re place : récompense de 2e"
              : "Ajouté à ton solde (boutique, personnage…)"
            : "Ni gain ni perte";
    // le compteur part de l'ancien solde
    document.querySelectorAll<HTMLElement>("[data-coins]").forEach((el) => (el.textContent = fmt(tx.before)));
    const sign = kind === "loss" ? "−" : "+";
    const total = Math.abs(tx.requested);
    delta.textContent = `${sign}0`;
    box.classList.remove("go");
    void box.offsetWidth;
    box.classList.add("go");
    // laisse le classement apparaître d'abord
    const t0 = performance.now() + 900;
    const tick = (now: number) => {
      if (this.screen !== "results") return;
      const kk = Math.max(0, Math.min(1, (now - t0) / 650));
      delta.textContent = `${sign}${fmt(total * (1 - Math.pow(1 - kk, 3)))}`;
      if (kk < 1) return void requestAnimationFrame(tick);
      if (kind === "win") {
        audio.play("buy");
        const c = this.fx.center(delta);
        this.fx.sparkle(c.x, c.y, tier === "gold" ? 26 : 14, "#ffd23f");
        this.wallet.earn(this.fx, delta, tx.after - tx.before, tx.before);
      } else if (kind === "loss") {
        audio.play("deny");
        haptics.pulse(tier === "ko" ? 90 : 50);
        this.wallet.lose(this.fx, delta, tx.before - tx.after, tx.before);
      } else this.wallet.sync();
    };
    requestAnimationFrame(tick);
  }

  /** Maîtrise, rang, série et récompenses gagnées pendant la partie. */
  private renderProgress(s: RewardSummary | null) {
    const box = $("resProg");
    const gr = $("resGrants");
    box.innerHTML = "";
    gr.innerHTML = "";
    if (!s) return;
    const chips: string[] = [];
    if (s.mastery) {
      const m = s.mastery;
      const c = getCharacter(m.characterId);
      const max = m.levelAfter >= MASTERY_MAX;
      chips.push(
        `<div class="rp mast${m.levelAfter > m.levelBefore ? " up" : ""}"><small title="Maîtrise ${esc(c.name)}">Maîtrise</small><b><span class="lvl">${m.levelAfter}</span>${m.levelAfter > m.levelBefore ? " ⬆️" : ""}</b><span class="xpbar"><i style="width:${max ? 100 : (m.xpAfter / masteryXp(m.levelAfter)) * 100}%"></i></span><em>+${m.xp}</em></div>`,
      );
    }
    const rk = s.tx.rank;
    if (rk) {
      const rp = rankProgress(rk.after);
      const sgn = rk.delta > 0 ? `+${rk.delta}` : rk.delta < 0 ? `−${-rk.delta}` : "±0";
      const up = rk.stepAfter > rk.stepBefore, down = rk.stepAfter < rk.stepBefore;
      chips.push(
        `<div class="rp rank${up ? " up" : down ? " down" : ""}" style="--rc:${rp.rank.color}"><small>${fmt(rk.after)} 🏆</small><b>${rp.rank.icon} ${esc(rp.step.name)}${up ? " ⬆️" : down ? " ⬇️" : ""}</b><span class="xpbar"><i style="width:${rp.ratio * 100}%"></i></span><em class="${rk.delta < 0 ? "neg" : ""}">${sgn} 🏆${rk.protected ? " 🛡️" : ""}</em></div>`,
      );
    } else chips.push(`<div class="rp rank off"><small>Trophées</small><b>Partie libre</b><em>${this.game.online ? "partie en ligne" : "joue en Compétition 🏆"}</em></div>`);
    const st = s.tx.streak ?? 0;
    chips.push(`<div class="rp streak${st >= 3 ? " hot" : ""}"><small>Série</small><b>🔥 ${st}</b><em>${st ? `victoire${st > 1 ? "s" : ""} d'affilée` : "remise à zéro"}</em></div>`);
    box.innerHTML = chips.join("");
    if (s.granted.length) {
      const items = s.granted.filter((g) => g.reward.kind !== "xp");
      gr.innerHTML = items
        .map((g, i) => `<span class="rg" style="animation-delay:${2.2 + i * 0.25}s" title="${esc(g.source ?? "")}">${g.icon} ${esc(g.label)}${g.source ? ` <small>${esc(g.source)}</small>` : ""}</span>`)
        .join("");
      const chest = s.granted.find((g) => g.chest);
      if (chest) window.setTimeout(() => this.screen === "results" && this.toast(`🎁 ${CHESTS[chest.chest!].name} gagné ! Ouvre-le dans COFFRES`, "good"), 2400);
    }
  }

  private animateXp(s: RewardSummary) {
    const bar = $("resXpBar");
    const lvl = $("resLevel");
    const txt = $("resXpText");
    const up = $("resLevelUp");
    up.hidden = true;
    lvl.textContent = String(s.levelBefore);
    bar.style.transition = "none";
    bar.style.width = `${(s.xpBefore / xpToNext(s.levelBefore)) * 100}%`;
    txt.textContent = `${s.xpBefore} / ${xpToNext(s.levelBefore)} XP`;
    void bar.offsetWidth;
    bar.style.transition = "";
    window.setTimeout(() => {
      if (s.levelsGained > 0) {
        bar.style.width = "100%";
        window.setTimeout(() => {
          lvl.textContent = String(s.levelAfter);
          const lvlCoins = s.granted.filter((g) => g.source?.startsWith("Niveau") && g.reward.kind === "coins").reduce((a, g) => a + g.coins, 0);
          up.textContent = `NIVEAU ${s.levelAfter} !${lvlCoins ? ` +${fmt(lvlCoins)} 🪙` : ""}`;
          up.hidden = false;
          audio.play("levelup");
          bar.style.transition = "none";
          bar.style.width = "0%";
          void bar.offsetWidth;
          bar.style.transition = "";
          bar.style.width = `${(s.xpAfter / xpToNext(s.levelAfter)) * 100}%`;
          txt.textContent = `+${s.xp} XP · ${s.xpAfter} / ${xpToNext(s.levelAfter)}`;
        }, 950);
      } else {
        bar.style.width = `${(s.xpAfter / xpToNext(s.levelAfter)) * 100}%`;
        txt.textContent = `+${s.xp} XP · ${s.xpAfter} / ${xpToNext(s.levelAfter)}`;
      }
    }, 450);
  }
}

/** « +70 » / « −25 » (vrai signe moins) */
function esc(t: string): string {
  return t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

function signed(n: number): string {
  return n > 0 ? `+${fmt(n)}` : n < 0 ? `−${fmt(-n)}` : "0";
}

const app = new App();
// accès de débogage (tests automatisés, console)
(window as unknown as { __bombeRush: unknown }).__bombeRush = app;
