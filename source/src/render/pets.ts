/** Dessin des compagnons (créatures originales, tout en formes simples). */
import { getPet } from "../core/pets";

type Ctx = CanvasRenderingContext2D;
const INK = "#1a1626";

export interface PetPose {
  t: number;
  /** -1 = regarde à gauche, 1 = à droite */
  face?: number;
  moving?: boolean;
  happy?: boolean;
}

/** (x, y) = point au sol sous le compagnon, s = taille (hauteur approximative). */
export function drawPet(ctx: Ctx, x: number, y: number, s: number, id: string, pose: PetPose) {
  if (!getPet(id)) return;
  const { t } = pose;
  const fly = id === "pet-braisy" || id === "pet-grisou" || id === "pet-cosmo" || id === "pet-glagla";
  const hop = fly ? s * (0.2 + 0.07 * Math.sin(t * 4)) : pose.moving || pose.happy ? Math.abs(Math.sin(t * 9)) * s * 0.16 : 0;
  ctx.save();
  ctx.fillStyle = "rgba(0,0,0,0.25)";
  ctx.beginPath();
  ctx.ellipse(x, y, s * (0.34 - hop / s / 4), s * 0.1, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.translate(x, y - hop);
  const sq = fly ? 1 : 1 + Math.sin(t * (pose.moving ? 18 : 3)) * 0.035;
  ctx.scale((pose.face ?? 1) < 0 ? -s : s, s * sq);
  ctx.lineWidth = 0.055;
  ctx.lineJoin = ctx.lineCap = "round";
  ctx.strokeStyle = INK;
  DRAW[id]?.(ctx, t, !!pose.happy);
  ctx.restore();
}

// ---- petits outils (repère : 1 = taille du compagnon, y = 0 au sol, négatif = vers le haut)
function blob(c: Ctx, x: number, y: number, rx: number, ry: number, fill: string | CanvasGradient, rot = 0, line = true) {
  c.fillStyle = fill;
  c.beginPath();
  c.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
  c.fill();
  if (line) c.stroke();
}
function shape(c: Ctx, fill: string | CanvasGradient, path: () => void, line = true) {
  c.fillStyle = fill;
  c.beginPath();
  path();
  c.closePath();
  c.fill();
  if (line) c.stroke();
}
function shade(c: Ctx, y: number, r: number, a: string, b: string) {
  const g = c.createRadialGradient(-r * 0.35, y - r * 0.5, r * 0.1, 0, y, r * 1.25);
  g.addColorStop(0, a);
  g.addColorStop(1, b);
  return g;
}
/** Yeux brillants, joues roses, petite bouche. */
function face(c: Ctx, t: number, y: number, gap: number, r: number, happy: boolean, dx = 0.05, mouth = true) {
  const blink = t % 3.4 < 0.12;
  for (const k of [-1, 1]) {
    const x = dx + k * gap;
    if (blink || happy) {
      c.beginPath();
      c.arc(x, y + r * 0.4, r * 0.9, Math.PI * 1.1, Math.PI * 1.9);
      c.stroke();
    } else {
      blob(c, x, y, r, r * 1.2, INK, 0, false);
      blob(c, x + r * 0.3, y - r * 0.45, r * 0.4, r * 0.4, "#fff", 0, false);
    }
    blob(c, x + k * r * 1.3, y + r * 1.7, r * 0.75, r * 0.45, "rgba(255,110,140,0.5)", 0, false);
  }
  if (!mouth) return;
  c.save();
  c.lineWidth = 0.04;
  c.beginPath();
  c.arc(dx, y + r * 1.1, r * 0.7, 0.15 * Math.PI, 0.85 * Math.PI);
  c.stroke();
  c.restore();
}

const DRAW: Record<string, (c: Ctx, t: number, happy: boolean) => void> = {
  // boule de gelée menthe, une petite pousse sur la tête
  "pet-mochi"(c, t, h) {
    shape(c, shade(c, -0.36, 0.42, "#d9ffe9", "#4fcf96"), () => {
      c.moveTo(-0.42, -0.04);
      c.bezierCurveTo(-0.5, -0.5, -0.28, -0.74, 0, -0.74);
      c.bezierCurveTo(0.28, -0.74, 0.5, -0.5, 0.42, -0.04);
      c.quadraticCurveTo(0, 0.05, -0.42, -0.04);
    });
    blob(c, -0.2, -0.55, 0.09, 0.05, "rgba(255,255,255,0.8)", -0.6, false);
    const w = Math.sin(t * 3) * 0.05;
    c.beginPath();
    c.moveTo(0, -0.74);
    c.lineTo(w, -0.86);
    c.stroke();
    blob(c, w - 0.09, -0.9, 0.1, 0.055, "#8be05a", 0.4);
    blob(c, w + 0.09, -0.9, 0.1, 0.055, "#8be05a", -0.4);
    face(c, t, -0.36, 0.15, 0.055, h);
  },
  // hamster aux grosses joues
  "pet-noisette"(c, t, h) {
    for (const k of [-1, 1]) {
      blob(c, k * 0.24, -0.72, 0.11, 0.11, "#d98b45");
      blob(c, k * 0.24, -0.71, 0.055, 0.055, "#ffc9b5", 0, false);
      blob(c, k * 0.18, -0.03, 0.1, 0.05, "#ffc9b5");
    }
    blob(c, 0, -0.38, 0.4, 0.37, shade(c, -0.38, 0.4, "#ffd08a", "#d98b45"));
    blob(c, 0.03, -0.27, 0.27, 0.22, "#fff3df", 0, false);
    blob(c, -0.22, -0.32, 0.12, 0.1, "#fff3df", 0, false);
    blob(c, 0.28, -0.32, 0.12, 0.1, "#fff3df", 0, false);
    face(c, t, -0.45, 0.15, 0.052, h, 0.03, false);
    blob(c, 0.03, -0.37, 0.035, 0.025, "#c25a5a", 0, false);
    // sa noisette
    blob(c, 0.04, -0.14, 0.09, 0.085, "#a5622c");
    shape(c, "#6f3f1a", () => c.ellipse(0.04, -0.19, 0.1, 0.045, 0, Math.PI, 0));
  },
  // petite tirelire rose
  "pet-rosie"(c, t, h) {
    for (const x of [-0.24, 0.2]) shape(c, "#e2688f", () => c.roundRect(x - 0.07, -0.16, 0.15, 0.16, 0.05));
    c.beginPath();
    c.arc(-0.5, -0.4, 0.07, 0, Math.PI * 1.5);
    c.stroke();
    blob(c, 0, -0.38, 0.44, 0.33, shade(c, -0.38, 0.44, "#ffd6e3", "#f2789f"));
    shape(c, "#f2789f", () => { c.moveTo(0.02, -0.66); c.lineTo(0.08, -0.84); c.lineTo(0.22, -0.62); });
    shape(c, "#f2789f", () => { c.moveTo(-0.24, -0.62); c.lineTo(-0.2, -0.8); c.lineTo(-0.05, -0.67); });
    blob(c, 0.27, -0.33, 0.12, 0.09, "#ff9dbd");
    blob(c, 0.23, -0.33, 0.02, 0.03, "#8a2c4c", 0, false);
    blob(c, 0.31, -0.33, 0.02, 0.03, "#8a2c4c", 0, false);
    face(c, t, -0.48, 0.14, 0.05, h, 0.14, false);
    // fente et pièce qui saute
    const j = Math.max(0, Math.sin(t * 2.2)) * 0.16;
    blob(c, -0.12, -0.78 - j, 0.09, 0.09, "#ffd23f");
    c.beginPath();
    c.moveTo(-0.22, -0.68);
    c.lineTo(-0.03, -0.71);
    c.stroke();
  },
  // hibou à lunettes
  "pet-plumeau"(c, t, h) {
    for (const k of [-1, 1]) {
      shape(c, "#5a4fb8", () => { c.moveTo(k * 0.12, -0.72); c.lineTo(k * 0.34, -0.92); c.lineTo(k * 0.36, -0.6); });
      blob(c, k * 0.12, -0.02, 0.08, 0.04, "#ffb13d");
    }
    blob(c, 0, -0.42, 0.38, 0.4, shade(c, -0.42, 0.4, "#a99bff", "#5a4fb8"));
    blob(c, 0, -0.25, 0.23, 0.2, "#e9e4ff", 0, false);
    const f = Math.sin(t * 5) * 0.12;
    for (const k of [-1, 1]) blob(c, k * 0.38, -0.36, 0.1, 0.22, "#473d9c", k * (0.25 + f));
    for (const k of [-1, 1]) {
      blob(c, k * 0.15, -0.52, 0.15, 0.15, "#fff");
      if (h || t % 4 < 0.12) {
        c.beginPath();
        c.arc(k * 0.15, -0.49, 0.07, Math.PI * 1.1, Math.PI * 1.9);
        c.stroke();
      } else {
        blob(c, k * 0.15 + 0.02, -0.52, 0.075, 0.08, INK, 0, false);
        blob(c, k * 0.15 + 0.045, -0.55, 0.028, 0.028, "#fff", 0, false);
      }
    }
    shape(c, "#ffb13d", () => { c.moveTo(-0.05, -0.43); c.lineTo(0.05, -0.43); c.lineTo(0, -0.33); });
  },
  // flammèche
  "pet-braisy"(c, t, h) {
    const w = Math.sin(t * 9) * 0.05;
    const flame = (k: number, col: string, line: boolean) =>
      shape(c, col, () => {
        c.moveTo(0, -0.04);
        c.bezierCurveTo(-0.5 * k, -0.04, -0.46 * k, -0.42 * k - 0.04, -0.24 * k, -0.6 * k);
        c.bezierCurveTo(-0.22 * k, -0.45 * k, -0.12 * k, -0.45 * k, -0.1 * k, -0.55 * k);
        c.bezierCurveTo(-0.1 * k, -0.75 * k, 0.02, -0.85 * k, (0.12 + w) * k, -1 * k);
        c.bezierCurveTo(0.12 * k, -0.75 * k, 0.5 * k, -0.6 * k, 0.4 * k, -0.25 * k);
        c.bezierCurveTo(0.36 * k, -0.08, 0.2 * k, -0.04, 0, -0.04);
      }, line);
    flame(1, "#ff5a1f", true);
    flame(0.78, "#ffa32e", false);
    flame(0.55, "#ffe27a", false);
    face(c, t, -0.3, 0.13, 0.05, h, 0.02);
  },
  // chauve-souris
  "pet-grisou"(c, t, h) {
    const f = Math.sin(t * 14) * 0.2;
    for (const k of [-1, 1])
      shape(c, "#6b4a9c", () => {
        c.moveTo(k * 0.22, -0.5);
        c.quadraticCurveTo(k * 0.45, -0.8 - f, k * 0.72, -0.62 - f);
        c.quadraticCurveTo(k * 0.62, -0.48 - f * 0.6, k * 0.6, -0.32 - f * 0.4);
        c.quadraticCurveTo(k * 0.46, -0.4, k * 0.4, -0.24);
        c.quadraticCurveTo(k * 0.3, -0.34, k * 0.2, -0.3);
      });
    for (const k of [-1, 1]) {
      shape(c, "#4a3370", () => { c.moveTo(k * 0.06, -0.66); c.lineTo(k * 0.26, -0.94); c.lineTo(k * 0.28, -0.56); });
      shape(c, "#ff9ec4", () => { c.moveTo(k * 0.13, -0.68); c.lineTo(k * 0.23, -0.84); c.lineTo(k * 0.24, -0.62); }, false);
    }
    blob(c, 0, -0.42, 0.3, 0.29, shade(c, -0.42, 0.3, "#9a7bd0", "#4a3370"));
    face(c, t, -0.46, 0.12, 0.055, h, 0);
    for (const k of [-1, 1]) shape(c, "#fff", () => { c.moveTo(k * 0.03, -0.35); c.lineTo(k * 0.08, -0.35); c.lineTo(k * 0.055, -0.28); }, false);
  },
  // mini robot à hélice
  "pet-cosmo"(c, t, h) {
    c.beginPath();
    c.moveTo(0, -0.72);
    c.lineTo(0, -0.86);
    c.stroke();
    blob(c, 0, -0.88, 0.3 * Math.abs(Math.cos(t * 20)) + 0.05, 0.035, "#cfe6ff");
    shape(c, "#ffb13d", () => { c.moveTo(-0.13, -0.12); c.lineTo(0.13, -0.12); c.lineTo(0, 0.04 + Math.sin(t * 30) * 0.05); }, false);
    for (const k of [-1, 1]) blob(c, k * 0.4, -0.4, 0.07, 0.11, "#ffd23f");
    const g = c.createLinearGradient(0, -0.72, 0, -0.1);
    g.addColorStop(0, "#ffffff");
    g.addColorStop(1, "#9fb6e0");
    shape(c, g, () => c.roundRect(-0.37, -0.72, 0.74, 0.62, 0.22));
    shape(c, "#1b2350", () => c.roundRect(-0.27, -0.62, 0.54, 0.34, 0.13));
    const col = "#5ff0ff";
    c.save();
    c.shadowColor = col;
    c.strokeStyle = c.fillStyle = col;
    for (const k of [-1, 1]) {
      c.beginPath();
      if (h || t % 3 < 0.12) c.arc(k * 0.12, -0.42, 0.06, Math.PI * 1.1, Math.PI * 1.9);
      else {
        c.ellipse(k * 0.12, -0.46, 0.05, 0.075, 0, 0, Math.PI * 2);
        c.fill();
        continue;
      }
      c.stroke();
    }
    c.restore();
    blob(c, 0, -0.19, 0.045, 0.045, Math.floor(t * 2) % 2 ? "#ff5d8f" : "#8a2c4c");
  },
  // esprit des neiges
  "pet-glagla"(c, t, h) {
    shape(c, shade(c, -0.4, 0.42, "#ffffff", "#8fd0ff"), () => {
      c.moveTo(-0.36, -0.42);
      c.bezierCurveTo(-0.36, -0.82, 0.36, -0.82, 0.36, -0.42);
      c.bezierCurveTo(0.38, -0.2, 0.3, -0.1, 0.24 + Math.sin(t * 4) * 0.04, 0);
      c.quadraticCurveTo(0.14, -0.14, 0.04, -0.03);
      c.quadraticCurveTo(-0.06, -0.14, -0.18, -0.01 + Math.sin(t * 4 + 1) * 0.03);
      c.quadraticCurveTo(-0.34, -0.16, -0.36, -0.42);
    });
    // couronne de glaçons
    for (const [x, hh, r] of [[-0.18, 0.16, -0.3], [0, 0.24, 0], [0.18, 0.16, 0.3]] as const) {
      c.save();
      c.translate(x, -0.68 + Math.abs(x) * 0.25);
      c.rotate(r);
      shape(c, "#c9f1ff", () => { c.moveTo(-0.07, 0); c.lineTo(0, -hh); c.lineTo(0.07, 0); });
      c.restore();
    }
    face(c, t, -0.42, 0.14, 0.055, h);
    c.save();
    c.strokeStyle = "#ffffff";
    c.lineWidth = 0.03;
    for (let k = 0; k < 3; k++) {
      const a = t * 1.4 + (k * Math.PI * 2) / 3;
      const x = Math.cos(a) * 0.55;
      const y = -0.4 + Math.sin(a) * 0.18;
      for (let j = 0; j < 3; j++) {
        const b = (j * Math.PI) / 3;
        c.beginPath();
        c.moveTo(x - Math.cos(b) * 0.05, y - Math.sin(b) * 0.05);
        c.lineTo(x + Math.cos(b) * 0.05, y + Math.sin(b) * 0.05);
        c.stroke();
      }
    }
    c.restore();
  },
  // bébé dragon turquoise
  "pet-fumi"(c, t, h) {
    const f = Math.sin(t * 7) * 0.14;
    shape(c, "#1f9f95", () => {
      c.moveTo(-0.22, -0.14);
      c.quadraticCurveTo(-0.6, -0.02, -0.62, -0.34);
      c.lineTo(-0.7, -0.32);
      c.lineTo(-0.6, -0.5);
      c.lineTo(-0.5, -0.34);
      c.quadraticCurveTo(-0.46, -0.2, -0.24, -0.32);
    });
    shape(c, "#ff9a3d", () => { c.moveTo(-0.16, -0.5); c.quadraticCurveTo(-0.44, -0.86 - f, -0.6, -0.72 - f); c.quadraticCurveTo(-0.5, -0.56, -0.44, -0.42); c.quadraticCurveTo(-0.3, -0.46, -0.16, -0.34); });
    for (const x of [-0.14, 0.14]) blob(c, x, -0.04, 0.1, 0.06, "#1f9f95");
    blob(c, 0, -0.26, 0.28, 0.24, shade(c, -0.26, 0.28, "#7df0d8", "#23b5a8"));
    blob(c, 0.04, -0.2, 0.17, 0.16, "#fff0b8", 0, false);
    for (const k of [-1, 1]) shape(c, "#ffe27a", () => { c.moveTo(0.05 + k * 0.12, -0.82); c.lineTo(0.05 + k * 0.24, -1); c.lineTo(0.05 + k * 0.26, -0.76); });
    blob(c, 0.05, -0.6, 0.34, 0.28, shade(c, -0.6, 0.34, "#8df7e0", "#23b5a8"));
    blob(c, 0.16, -0.5, 0.2, 0.12, "#b8ffee", 0, false);
    blob(c, 0.1, -0.53, 0.02, 0.025, "#0f5f58", 0, false);
    blob(c, 0.24, -0.53, 0.02, 0.025, "#0f5f58", 0, false);
    face(c, t, -0.66, 0.15, 0.06, h, 0.1, false);
    // petit rond de fumée
    const k = (t * 0.6) % 1;
    c.save();
    c.globalAlpha = (1 - k) * 0.7;
    blob(c, 0.42 + k * 0.2, -0.56 - k * 0.2, 0.05 + k * 0.07, 0.05 + k * 0.07, "#ffffff", 0, false);
    c.restore();
  },
};
