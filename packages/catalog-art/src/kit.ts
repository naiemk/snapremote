/** Shared palette, shading and drawing primitives. Light always comes from the top-left. */
export type Col = "saffron" | "tomato" | "leaf" | "olive" | "cream" | "wheat" | "brown" | "plum" | "sky" | "teal" | "charcoal" | "white";

export const PALETTE: Record<Col, string> = {
  saffron: "#F2A33A",
  tomato: "#D9482F",
  leaf: "#5BA650",
  olive: "#8A8F3A",
  cream: "#F6E7C8",
  wheat: "#E0B565",
  brown: "#8B5A3C",
  plum: "#8E4A6B",
  sky: "#5AA9D6",
  teal: "#2F9C95",
  charcoal: "#3B3A3F",
  white: "#FFFFFF",
};
export const BG = "#FFF8EE";

const mix = (hex: string, to: number, t: number): string => {
  const v = parseInt(hex.slice(1), 16);
  const ch = [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((x) => Math.round(x + (to - x) * t));
  return "#" + ch.map((x) => x.toString(16).padStart(2, "0")).join("");
};

export class Ctx {
  used = new Set<Col>();
  fill(c: Col): string {
    this.used.add(c);
    return `url(#g-${c})`;
  }
  defs(): string {
    return [...this.used]
      .map((c) => {
        const base = PALETTE[c];
        const dark = c === "white" ? 0.17 : c === "cream" ? 0.22 : 0.3;
        return `<linearGradient id="g-${c}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${mix(base, 255, 0.4)}"/><stop offset="0.45" stop-color="${base}"/><stop offset="1" stop-color="${mix(base, 0, dark)}"/></linearGradient>`;
      })
      .join("");
  }
}

export const n = (v: number): string => String(Math.round(v * 10) / 10);

export const rect = (c: Ctx, x: number, y: number, w: number, h: number, col: Col, rx = 0, ex = ""): string =>
  `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${n(rx)}" fill="${c.fill(col)}" ${ex}/>`;
export const ell = (c: Ctx, cx: number, cy: number, rx: number, ry: number, col: Col, ex = ""): string =>
  `<ellipse cx="${n(cx)}" cy="${n(cy)}" rx="${n(rx)}" ry="${n(ry)}" fill="${c.fill(col)}" ${ex}/>`;
export const circ = (c: Ctx, cx: number, cy: number, r: number, col: Col, ex = ""): string => ell(c, cx, cy, r, r, col, ex);
export const path = (c: Ctx, d: string, col: Col, ex = ""): string => `<path d="${d}" fill="${c.fill(col)}" ${ex}/>`;
/** Darkening / lightening overlays used for side faces and tops. */
export const dim = (d: string, op = 0.16): string => `<path d="${d}" fill="#2a1a10" opacity="${op}"/>`;
export const lite = (d: string, op = 0.28): string => `<path d="${d}" fill="#fff" opacity="${op}"/>`;
export const gloss = (x: number, y: number, rx: number, ry: number, rot = -25, op = 0.42): string =>
  `<ellipse cx="${n(x)}" cy="${n(y)}" rx="${n(rx)}" ry="${n(ry)}" fill="#fff" opacity="${op}" transform="rotate(${rot} ${n(x)} ${n(y)})"/>`;
export const line = (d: string, col: Col, w = 3, op = 1): string =>
  `<path d="${d}" fill="none" stroke="${mix(PALETTE[col], 0, col === "white" ? 0.2 : 0.12)}" stroke-width="${n(w)}" stroke-linecap="round" stroke-linejoin="round" opacity="${op}"/>`;
export const g = (tf: string, inner: string): string => `<g transform="${tf}">${inner}</g>`;
export const at = (x: number, y: number, rot: number, s: number, inner: string): string => g(`translate(${n(x)} ${n(y)}) rotate(${n(rot)}) scale(${n(s)})`, inner);

export function rng(seed: string): () => number {
  let a = 0;
  for (const ch of seed) a = (Math.imul(a, 31) + ch.charCodeAt(0)) | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- motifs (label decorations)
export type Motif = "grain" | "tomato" | "drop" | "leaf" | "lemon" | "flower" | "star" | "bubbles" | "heart" | "cross" | "sun" | "wheat" | "fish" | "hex" | "wave" | "stripes" | "egg" | "none";

const leafD = (len: number, wd: number): string => `M0 0C${n(-wd)} ${n(-len * 0.3)} ${n(-wd * 0.8)} ${n(-len * 0.85)} 0 ${n(-len)}C${n(wd * 0.8)} ${n(-len * 0.85)} ${n(wd)} ${n(-len * 0.3)} 0 0Z`;
export const leafPath = leafD;

export function motif(c: Ctx, kind: Motif, cx: number, cy: number, s: number, col: Col = "white"): string {
  switch (kind) {
    case "grain":
      return [[-0.5, -0.5, 20], [0.5, -0.4, -25], [0, 0.05, 5], [-0.6, 0.55, -15], [0.55, 0.55, 30]].map(([dx, dy, r]) => ell(c, cx + dx! * s, cy + dy! * s, s * 0.5, s * 0.22, col, `transform="rotate(${r} ${n(cx + dx! * s)} ${n(cy + dy! * s)})"`)).join("");
    case "tomato":
      return circ(c, cx, cy + s * 0.1, s * 0.85, "tomato") + at(cx, cy - s * 0.65, 0, s / 40, path(c, "M0 0L-26 -12L-8 -4L-2 -26L4 -6L26 -14L8 2Z", "leaf")) + gloss(cx - s * 0.3, cy - s * 0.2, s * 0.22, s * 0.12);
    case "drop":
      return path(c, `M${n(cx)} ${n(cy - s)}C${n(cx + s * 0.2)} ${n(cy - s * 0.5)} ${n(cx + s * 0.8)} ${n(cy)} ${n(cx + s * 0.8)} ${n(cy + s * 0.3)}A${n(s * 0.8)} ${n(s * 0.8)} 0 0 1 ${n(cx - s * 0.8)} ${n(cy + s * 0.3)}C${n(cx - s * 0.8)} ${n(cy)} ${n(cx - s * 0.2)} ${n(cy - s * 0.5)} ${n(cx)} ${n(cy - s)}Z`, col);
    case "leaf":
      return at(cx, cy + s * 0.9, 30, s / 60, path(c, leafD(120, 45), col)) + at(cx - s * 0.2, cy + s * 0.9, -25, s / 75, path(c, leafD(120, 45), col));
    case "lemon":
      return ell(c, cx, cy, s * 0.95, s * 0.65, "saffron", `transform="rotate(-20 ${n(cx)} ${n(cy)})"`) + gloss(cx - s * 0.3, cy - s * 0.25, s * 0.25, s * 0.12);
    case "flower":
      return [0, 72, 144, 216, 288].map((a) => circ(c, cx + Math.cos((a * Math.PI) / 180) * s * 0.55, cy + Math.sin((a * Math.PI) / 180) * s * 0.55, s * 0.4, col)).join("") + circ(c, cx, cy, s * 0.3, "saffron");
    case "star": {
      const pts = Array.from({ length: 10 }, (_, i) => {
        const r = i % 2 ? s * 0.42 : s;
        const a = (Math.PI * i) / 5 - Math.PI / 2;
        return `${n(cx + Math.cos(a) * r)} ${n(cy + Math.sin(a) * r)}`;
      });
      return path(c, `M${pts.join("L")}Z`, col);
    }
    case "bubbles":
      return circ(c, cx - s * 0.4, cy + s * 0.2, s * 0.5, col, 'opacity=".85"') + circ(c, cx + s * 0.5, cy - s * 0.15, s * 0.35, col, 'opacity=".85"') + circ(c, cx + s * 0.1, cy - s * 0.6, s * 0.22, col, 'opacity=".85"');
    case "heart":
      return path(c, `M${n(cx)} ${n(cy + s * 0.9)}C${n(cx - s * 1.3)} ${n(cy)} ${n(cx - s * 0.7)} ${n(cy - s * 0.9)} ${n(cx)} ${n(cy - s * 0.3)}C${n(cx + s * 0.7)} ${n(cy - s * 0.9)} ${n(cx + s * 1.3)} ${n(cy)} ${n(cx)} ${n(cy + s * 0.9)}Z`, col);
    case "cross":
      return rect(c, cx - s * 0.25, cy - s * 0.8, s * 0.5, s * 1.6, col, s * 0.1) + rect(c, cx - s * 0.8, cy - s * 0.25, s * 1.6, s * 0.5, col, s * 0.1);
    case "sun":
      return Array.from({ length: 8 }, (_, i) => rect(c, cx - s * 0.08, cy - s * 1.0, s * 0.16, s * 0.35, col, s * 0.05, `transform="rotate(${i * 45} ${n(cx)} ${n(cy)})"`)).join("") + circ(c, cx, cy, s * 0.5, col);
    case "wheat":
      return line(`M${n(cx)} ${n(cy + s)}L${n(cx)} ${n(cy - s * 0.6)}`, col, s * 0.1) + [-0.5, -0.1, 0.3].map((dy) => ell(c, cx - s * 0.28, cy + dy * s, s * 0.26, s * 0.12, col, `transform="rotate(-35 ${n(cx - s * 0.28)} ${n(cy + dy * s)})"`) + ell(c, cx + s * 0.28, cy + dy * s, s * 0.26, s * 0.12, col, `transform="rotate(35 ${n(cx + s * 0.28)} ${n(cy + dy * s)})"`)).join("") + ell(c, cx, cy - s * 0.85, s * 0.13, s * 0.28, col);
    case "fish":
      return ell(c, cx - s * 0.1, cy, s * 0.8, s * 0.42, col) + path(c, `M${n(cx + s * 0.6)} ${n(cy)}L${n(cx + s * 1.1)} ${n(cy - s * 0.4)}L${n(cx + s * 1.1)} ${n(cy + s * 0.4)}Z`, col) + circ(c, cx - s * 0.5, cy - s * 0.1, s * 0.07, "charcoal");
    case "hex":
      return [[0, 0], [-0.9, 0.5], [0.9, 0.5], [0, 1.05], [-0.9, -0.55], [0.9, -0.55], [0, -1.05]].map(([dx, dy]) => path(c, `M${n(cx + dx! * s * 0.9 + s * 0.4)} ${n(cy + dy! * s * 0.9)}L${n(cx + dx! * s * 0.9 + s * 0.2)} ${n(cy + dy! * s * 0.9 + s * 0.35)}L${n(cx + dx! * s * 0.9 - s * 0.2)} ${n(cy + dy! * s * 0.9 + s * 0.35)}L${n(cx + dx! * s * 0.9 - s * 0.4)} ${n(cy + dy! * s * 0.9)}L${n(cx + dx! * s * 0.9 - s * 0.2)} ${n(cy + dy! * s * 0.9 - s * 0.35)}L${n(cx + dx! * s * 0.9 + s * 0.2)} ${n(cy + dy! * s * 0.9 - s * 0.35)}Z`, col)).join("");
    case "wave":
      return line(`M${n(cx - s)} ${n(cy - s * 0.3)}q${n(s * 0.25)} ${n(-s * 0.4)} ${n(s * 0.5)} 0t${n(s * 0.5)} 0t${n(s * 0.5)} 0t${n(s * 0.5)} 0`, col, s * 0.16) + line(`M${n(cx - s)} ${n(cy + s * 0.3)}q${n(s * 0.25)} ${n(-s * 0.4)} ${n(s * 0.5)} 0t${n(s * 0.5)} 0t${n(s * 0.5)} 0t${n(s * 0.5)} 0`, col, s * 0.16);
    case "stripes":
      return [-0.5, 0, 0.5].map((dy) => rect(c, cx - s, cy + dy * s - s * 0.1, s * 2, s * 0.2, col, s * 0.1)).join("");
    case "egg":
      return ell(c, cx, cy, s * 0.6, s * 0.8, col) + gloss(cx - s * 0.2, cy - s * 0.3, s * 0.15, s * 0.28);
    default:
      return "";
  }
}

// ---------------------------------------------------------------- containers
export interface Look {
  cx: number;
  base: number;
  w: number;
  h: number;
  body: Col;
  band?: Col;
  trim?: Col;
  motif?: Motif;
  mcol?: Col;
  /** Label band proportions (fraction of height from the top, and its height). */
  by?: number;
  bh?: number;
}

const bandBox = (c: Ctx, l: Look, x: number, top: number, w: number): string => {
  if (!l.band) return "";
  const by = top + l.h * (l.by ?? 0.4);
  const bh = l.h * (l.bh ?? 0.36);
  return rect(c, x, by, w, bh, l.band, 8) + (l.motif ? motif(c, l.motif, x + w / 2, by + bh / 2, Math.min(w, bh) * 0.34, l.mcol ?? "white") : "");
};

export function sack(c: Ctx, l: Look): string {
  const x0 = l.cx - l.w / 2, x1 = l.cx + l.w / 2, top = l.base - l.h, h = l.h;
  const d = `M${n(x0 + 10)} ${n(top + h * 0.14)}Q${n(x0 - 12)} ${n(top + h * 0.55)} ${n(x0 + 2)} ${n(l.base - 12)}Q${n(x0 + 4)} ${n(l.base)} ${n(x0 + 24)} ${n(l.base)}L${n(x1 - 24)} ${n(l.base)}Q${n(x1 - 4)} ${n(l.base)} ${n(x1 - 2)} ${n(l.base - 12)}Q${n(x1 + 12)} ${n(top + h * 0.55)} ${n(x1 - 10)} ${n(top + h * 0.14)}Z`;
  return (
    path(c, d, l.body) +
    rect(c, x0 + 4, top, l.w - 8, h * 0.17, l.trim ?? l.body, 12) +
    line(`M${n(x0 + l.w * 0.25)} ${n(top + 6)}l0 ${n(h * 0.1)}M${n(l.cx)} ${n(top + 6)}l0 ${n(h * 0.1)}M${n(x0 + l.w * 0.75)} ${n(top + 6)}l0 ${n(h * 0.1)}`, l.trim ?? l.body, 3, 0.5) +
    bandBox(c, l, x0 + 8, top, l.w - 16) +
    gloss(x0 + l.w * 0.16, top + h * 0.38, l.w * 0.05, h * 0.16, 4, 0.3)
  );
}

/** Pillow-style packet / pouch with crimped top and bottom. */
export function packet(c: Ctx, l: Look, bulge = 6): string {
  const x0 = l.cx - l.w / 2, x1 = l.cx + l.w / 2, top = l.base - l.h;
  const d = `M${n(x0)} ${n(top)}L${n(x1)} ${n(top)}Q${n(x1 + bulge)} ${n(top + l.h / 2)} ${n(x1)} ${n(l.base)}L${n(x0)} ${n(l.base)}Q${n(x0 - bulge)} ${n(top + l.h / 2)} ${n(x0)} ${n(top)}Z`;
  const crimp = (y: number) => line(Array.from({ length: Math.floor(l.w / 9) }, (_, i) => `M${n(x0 + 6 + i * 9)} ${n(y)}l0 12`).join(""), l.trim ?? l.body, 2.5, 0.45);
  return (
    path(c, d, l.body) +
    lite(`M${n(x0)} ${n(top)}L${n(x1)} ${n(top)}L${n(x1)} ${n(top + 16)}L${n(x0)} ${n(top + 16)}Z`, 0.22) +
    dim(`M${n(x0)} ${n(l.base - 16)}L${n(x1)} ${n(l.base - 16)}L${n(x1)} ${n(l.base)}L${n(x0)} ${n(l.base)}Z`, 0.1) +
    crimp(top + 2) + crimp(l.base - 14) +
    bandBox(c, l, x0 + 6, top, l.w - 12) +
    gloss(x0 + l.w * 0.14, top + l.h * 0.3, l.w * 0.04, l.h * 0.14, 4, 0.3)
  );
}

export function bottle(c: Ctx, l: Look & { cap?: Col; neck?: number; pump?: boolean; spray?: boolean; handle?: boolean }): string {
  const x0 = l.cx - l.w / 2, top = l.base - l.h;
  const nw = l.w * (l.neck ?? 0.36);
  const capCol = l.cap ?? "white";
  const bodyTop = top + l.h * 0.22;
  let s = "";
  if (l.handle) s += rect(c, l.cx + l.w * 0.22, top + l.h * 0.16, l.w * 0.4, l.h * 0.4, l.body, l.w * 0.12) + rect(c, l.cx + l.w * 0.3, top + l.h * 0.24, l.w * 0.24, l.h * 0.24, "white", l.w * 0.08, 'fill-opacity="0"') ;
  s += rect(c, l.cx - nw / 2, top + l.h * 0.08, nw, l.h * 0.2, l.body, nw * 0.2);
  s += rect(c, x0, bodyTop, l.w, l.h * 0.78, l.body, l.w * 0.22);
  if (l.pump) {
    s += rect(c, l.cx - nw * 0.38, top - 2, nw * 0.76, l.h * 0.1, capCol, 4) + rect(c, l.cx - nw * 0.12, top + l.h * 0.08, nw * 0.24, l.h * 0.06, capCol, 2);
    s += path(c, `M${n(l.cx - nw * 0.38)} ${n(top + 2)}L${n(l.cx + nw * 1.5)} ${n(top + 2)}L${n(l.cx + nw * 1.5)} ${n(top + l.h * 0.06)}L${n(l.cx - nw * 0.38)} ${n(top + l.h * 0.06)}Z`, capCol);
  } else if (l.spray) {
    s += rect(c, l.cx - nw * 0.7, top + l.h * 0.0, nw * 1.4, l.h * 0.12, capCol, 5) + path(c, `M${n(l.cx - nw * 0.7)} ${n(top + 4)}L${n(l.cx - nw * 1.6)} ${n(top + 10)}L${n(l.cx - nw * 1.6)} ${n(top + l.h * 0.09)}L${n(l.cx - nw * 0.7)} ${n(top + l.h * 0.1)}Z`, capCol) + rect(c, l.cx + nw * 0.1, top + l.h * 0.1, nw * 0.5, l.h * 0.2, capCol, 4);
  } else s += rect(c, l.cx - nw * 0.6, top, nw * 1.2, l.h * 0.12, capCol, 5);
  s += bandBox(c, l, x0 + 4, top, l.w - 8) + gloss(x0 + l.w * 0.16, bodyTop + l.h * 0.22, l.w * 0.05, l.h * 0.15, 3, 0.32);
  return s;
}

export function jar(c: Ctx, l: Omit<Look, "body"> & { body?: Col } & { lid?: Col; fill: Col; fillFrac?: number }): string {
  const x0 = l.cx - l.w / 2, top = l.base - l.h, lidH = l.h * 0.14;
  const bodyTop = top + lidH - 2;
  const bh = l.h - lidH + 2;
  const ff = l.fillFrac ?? 0.86;
  return (
    rect(c, x0 + l.w * 0.04, bodyTop - 4, l.w * 0.92, 10, "white", 4) +
    rect(c, x0, bodyTop + 4, l.w, bh - 4, "white", l.w * 0.16, 'opacity=".55"') +
    rect(c, x0 + 5, bodyTop + 4 + (bh - 4) * (1 - ff), l.w - 10, (bh - 4) * ff - 5, l.fill, l.w * 0.13) +
    bandBox(c, { ...l, body: l.body ?? l.fill }, x0 + 5, top, l.w - 10) +
    rect(c, x0 + l.w * 0.03, top, l.w * 0.94, lidH, l.lid ?? "charcoal", 7) +
    line(Array.from({ length: 6 }, (_, i) => `M${n(x0 + l.w * (0.14 + i * 0.14))} ${n(top + 4)}l0 ${n(lidH - 8)}`).join(""), l.lid ?? "charcoal", 2.5, 0.35) +
    gloss(x0 + l.w * 0.14, bodyTop + bh * 0.4, l.w * 0.045, bh * 0.22, 3, 0.5)
  );
}

export function tin(c: Ctx, l: Look & { lidCol?: Col }): string {
  const x0 = l.cx - l.w / 2, x1 = l.cx + l.w / 2, ery = l.w * 0.16, top = l.base - l.h;
  const body = `M${n(x0)} ${n(top + ery)}L${n(x0)} ${n(l.base - ery)}Q${n(l.cx)} ${n(l.base + ery)} ${n(x1)} ${n(l.base - ery)}L${n(x1)} ${n(top + ery)}Z`;
  let s = path(c, body, l.body);
  if (l.band) {
    const y1 = top + l.h * (l.by ?? 0.22), y2 = y1 + l.h * (l.bh ?? 0.56);
    s += path(c, `M${n(x0)} ${n(y1)}Q${n(l.cx)} ${n(y1 + 2 * ery)} ${n(x1)} ${n(y1)}L${n(x1)} ${n(y2)}Q${n(l.cx)} ${n(y2 + 2 * ery)} ${n(x0)} ${n(y2)}Z`, l.band);
    if (l.motif) s += motif(c, l.motif, l.cx, (y1 + y2) / 2 + ery, Math.min(l.w * 0.3, (y2 - y1) * 0.36), l.mcol ?? "white");
  }
  s += line(`M${n(x0)} ${n(top + ery + 8)}Q${n(l.cx)} ${n(top + 3 * ery + 8)} ${n(x1)} ${n(top + ery + 8)}`, l.body, 2.5, 0.4);
  s += ell(c, l.cx, top + ery, l.w / 2, ery, l.lidCol ?? "white") + ell(c, l.cx, top + ery, l.w / 2 - 9, ery - 4, l.lidCol ?? "cream");
  return s + gloss(x0 + l.w * 0.13, top + l.h * 0.5, l.w * 0.035, l.h * 0.3, 2, 0.35);
}

export function carton(c: Ctx, l: Look): string {
  const x0 = l.cx - l.w / 2, x1 = l.cx + l.w / 2, top = l.base - l.h, gh = l.h * 0.2;
  const sideX = x1 - l.w * 0.22;
  const roof = `M${n(x0)} ${n(top + gh)}L${n(x0 + l.w * 0.16)} ${n(top + 8)}L${n(x1 - l.w * 0.16)} ${n(top + 8)}L${n(x1)} ${n(top + gh)}Z`;
  return (
    rect(c, l.cx - l.w * 0.3, top, l.w * 0.6, 14, l.trim ?? "white", 3) +
    path(c, roof, l.trim ?? l.body) +
    lite(roof, 0.22) +
    rect(c, x0, top + gh, l.w, l.h - gh, l.body, 6) +
    dim(`M${n(sideX)} ${n(top + gh)}L${n(x1)} ${n(top + gh)}L${n(x1)} ${n(l.base - 6)}L${n(sideX)} ${n(l.base - 6)}Z`, 0.14) +
    bandBox(c, { ...l, by: l.by ?? 0.42, bh: l.bh ?? 0.36 }, x0 + 8, top, l.w - l.w * 0.22 - 14) +
    gloss(x0 + l.w * 0.1, top + l.h * 0.5, l.w * 0.03, l.h * 0.2, 2, 0.3)
  );
}

export function box(c: Ctx, l: Look & { depth?: number }): string {
  const d = l.depth ?? l.w * 0.28, top = l.base - l.h;
  const x0 = l.cx - (l.w + d) / 2, x1 = x0 + l.w, dy = d * 0.55;
  const side = `M${n(x1)} ${n(top)}L${n(x1 + d)} ${n(top - dy)}L${n(x1 + d)} ${n(l.base - dy)}L${n(x1)} ${n(l.base)}Z`;
  const topf = `M${n(x0)} ${n(top)}L${n(x0 + d)} ${n(top - dy)}L${n(x1 + d)} ${n(top - dy)}L${n(x1)} ${n(top)}Z`;
  return (
    rect(c, x0, top, l.w, l.h, l.body, 3) +
    path(c, side, l.trim ?? l.body) + dim(side, 0.2) +
    path(c, topf, l.trim ?? l.body) + lite(topf, 0.3) +
    bandBox(c, l, x0 + 8, top, l.w - 16) +
    gloss(x0 + l.w * 0.1, top + l.h * 0.3, l.w * 0.03, l.h * 0.14, 2, 0.28)
  );
}

export function tube(c: Ctx, l: { cx: number; cy: number; len: number; th: number; rot: number; body: Col; band?: Col; cap: Col; motif?: Motif }): string {
  const x0 = -l.len / 2, th = l.th;
  const inner =
    rect(c, x0, -th / 2, l.len * 0.74, th, l.body, th * 0.12) +
    path(c, `M${n(x0 + l.len * 0.72)} ${n(-th / 2)}L${n(x0 + l.len * 0.86)} ${n(-th * 0.22)}L${n(x0 + l.len * 0.86)} ${n(th * 0.22)}L${n(x0 + l.len * 0.72)} ${n(th / 2)}Z`, l.body) +
    rect(c, x0 + l.len * 0.84, -th * 0.2, l.len * 0.16, th * 0.4, l.cap, th * 0.08) +
    (l.band ? rect(c, x0 + l.len * 0.12, -th / 2, l.len * 0.4, th, l.band, 0) : "") +
    (l.motif ? motif(c, l.motif, x0 + l.len * 0.32, 0, th * 0.3) : "") +
    line(Array.from({ length: 6 }, (_, i) => `M${n(x0 + 8 + i * 6)} ${n(-th / 2 + 3)}l0 ${n(th - 6)}`).join(""), l.body, 2, 0.35) +
    gloss(x0 + l.len * 0.35, -th * 0.28, l.len * 0.18, th * 0.07, 0, 0.4);
  return at(l.cx, l.cy, l.rot, 1, inner);
}

export function roll(c: Ctx, cx: number, cy: number, len: number, r: number, col: Col = "white", core: Col = "wheat"): string {
  const x0 = cx - len / 2;
  return (
    rect(c, x0, cy - r, len, r * 2, col, 0) +
    ell(c, x0, cy, r * 0.38, r, col) +
    line(`M${n(x0 + len * 0.3)} ${n(cy - r + 4)}l0 ${n(r * 2 - 8)}M${n(x0 + len * 0.6)} ${n(cy - r + 4)}l0 ${n(r * 2 - 8)}`, "brown", 1.5, 0.12) +
    ell(c, x0 + len, cy, r * 0.38, r, col) +
    ell(c, x0 + len, cy, r * 0.17, r * 0.45, core) +
    ell(c, x0 + len, cy + r * 0.08, r * 0.1, r * 0.3, "brown", 'opacity=".5"') +
    gloss(cx - len * 0.1, cy - r * 0.55, len * 0.3, r * 0.14, 0, 0.5)
  );
}

export function bowl(c: Ctx, o: { cx: number; base: number; w: number; h: number; col: Col; inner?: Col }, contents: string): string {
  const hw = o.w / 2, x0 = o.cx - hw, x1 = o.cx + hw, rimY = o.base - o.h, ery = o.w * 0.1;
  return (
    ell(c, o.cx, rimY, hw, ery, o.inner ?? "cream") +
    ell(c, o.cx, rimY + 3, hw - 8, ery - 3, "brown", 'opacity=".35"') +
    contents +
    path(c, `M${n(x0)} ${n(rimY)}A${n(hw)} ${n(o.h + ery)} 0 0 0 ${n(x1)} ${n(rimY)}A${n(hw)} ${n(ery)} 0 0 0 ${n(x0)} ${n(rimY)}Z`, o.col) +
    gloss(x0 + hw * 0.32, rimY + o.h * 0.5, hw * 0.1, o.h * 0.22, 40, 0.38)
  );
}

/** A dome of small pieces, drawn back-to-front. */
export function heap(c: Ctx, o: { cx: number; cy: number; w: number; h: number; n: number; seed: string }, piece: (x: number, y: number, i: number, r: () => number) => string): string {
  const r = rng(o.seed);
  const pts: { x: number; y: number }[] = [];
  while (pts.length < o.n) {
    const u = r() * 2 - 1, v = r();
    if (v <= Math.sqrt(1 - u * u)) pts.push({ x: o.cx + (u * o.w) / 2, y: o.cy - v * o.h });
  }
  pts.sort((a, b) => a.y - b.y);
  return pts.map((p, i) => piece(p.x, p.y, i, r)).join("");
}

export function powder(c: Ctx, o: { cx: number; cy: number; w: number; h: number; col: Col }): string {
  const x0 = o.cx - o.w / 2, x1 = o.cx + o.w / 2;
  return path(c, `M${n(x0)} ${n(o.cy)}C${n(x0 + o.w * 0.1)} ${n(o.cy - o.h * 0.9)} ${n(o.cx - o.w * 0.2)} ${n(o.cy - o.h)} ${n(o.cx)} ${n(o.cy - o.h)}C${n(o.cx + o.w * 0.2)} ${n(o.cy - o.h)} ${n(x1 - o.w * 0.1)} ${n(o.cy - o.h * 0.9)} ${n(x1)} ${n(o.cy)}Z`, o.col) + gloss(o.cx - o.w * 0.15, o.cy - o.h * 0.6, o.w * 0.14, o.h * 0.1, -20, 0.35);
}

export function tray(c: Ctx, cx: number, cy: number, w: number): { back: string; front: string } {
  const x0 = cx - w / 2;
  return {
    back: rect(c, x0, cy - 14, w, 40, "white", 14) + rect(c, x0 + 8, cy - 8, w - 16, 20, "cream", 10),
    front: rect(c, x0, cy + 4, w, 38, "white", 16) + line(`M${n(x0 + 18)} ${n(cy + 14)}L${n(x1(cx, w) - 18)} ${n(cy + 14)}`, "cream", 3, 0.7),
  };
}
const x1 = (cx: number, w: number) => cx + w / 2;
