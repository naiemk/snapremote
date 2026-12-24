import * as F from "./foods.js";
import { type Col, type Ctx, at, bottle, bowl, box, carton, circ, ell, gloss, heap, jar, leafPath, lite, line, motif, n, packet, path, powder, rect, roll, sack, tin, tray, tube } from "./kit.js";

export const B = 510;
const X = 320;
export type Draw = (c: Ctx) => string;
export interface Item {
  cat: string;
  draw: Draw;
}

// ---------------------------------------------------------------- pieces for heaps
type Piece = (c: Ctx) => (x: number, y: number, i: number, r: () => number) => string;
const rot = (x: number, y: number, r: () => number) => `transform="rotate(${Math.round(r() * 180)} ${n(x)} ${n(y)})"`;
const P: Record<string, Piece> = {
  lentil: (c) => (x, y, _i, r) => ell(c, x, y, 9, 6.5, "saffron", rot(x, y, r)) + circ(c, x - 2, y - 2, 1.6, "white", 'opacity=".6"'),
  split: (c) => (x, y, _i, r) => ell(c, x, y, 9, 7, "wheat", rot(x, y, r)) + line(`M${n(x - 5)} ${n(y)}l10 0`, "brown", 1.4, 0.4),
  chick: (c) => (x, y) => circ(c, x, y, 10.5, "wheat") + path(c, `M${n(x - 4)} ${n(y - 9)}L${n(x + 1)} ${n(y - 14)}L${n(x + 4)} ${n(y - 8)}Z`, "wheat") + circ(c, x - 3, y - 3, 2, "white", 'opacity=".55"'),
  kidney: (c) => (x, y, _i, r) => ell(c, x, y, 13, 8, "tomato", rot(x, y, r)) + circ(c, x - 4, y - 3, 2, "white", 'opacity=".5"') + ell(c, x + 2, y + 3, 5, 1.6, "plum", 'opacity=".5"'),
  white: (c) => (x, y, _i, r) => ell(c, x, y, 12, 8, "white", rot(x, y, r)) + ell(c, x + 2, y + 2, 5, 1.8, "wheat", 'opacity=".7"'),
  pinto: (c) => (x, y, _i, r) => ell(c, x, y, 12, 8, "wheat", rot(x, y, r)) + circ(c, x - 3, y, 2.4, "brown", 'opacity=".7"') + circ(c, x + 4, y + 2, 2, "brown", 'opacity=".7"') + circ(c, x + 1, y - 3, 1.6, "brown", 'opacity=".6"'),
  soy: (c) => (x, y) => circ(c, x, y, 8.5, "olive") + circ(c, x - 2.5, y - 2.5, 2, "white", 'opacity=".5"'),
  walnut: (c) => (x, y, _i, r) => circ(c, x, y, 15, "wheat", rot(x, y, r)) + line(`M${n(x - 9)} ${n(y)}Q${n(x)} ${n(y - 10)} ${n(x + 9)} ${n(y)}Q${n(x)} ${n(y + 10)} ${n(x - 9)} ${n(y)}`, "brown", 2, 0.5) + line(`M${n(x)} ${n(y - 14)}l0 28`, "brown", 2, 0.4),
  almond: (c) => (x, y, _i, r) => at(x, y, Math.round(r() * 180), 1, path(c, "M-15 0C-8 -11 8 -11 16 0C8 11 -8 11 -15 0Z", "brown") + gloss(-3, -4, 6, 2, 0, 0.45)),
  pistachio: (c) => (x, y, _i, r) => at(x, y, Math.round(r() * 180), 1, ell(c, 0, 0, 14, 10, "cream") + ell(c, 1, 0, 8, 6, "leaf") + line("M-12 0L12 0", "brown", 1.5, 0.45)),
  raisin: (c) => (x, y, _i, r) => ell(c, x, y, 10, 7, "plum", rot(x, y, r)) + line(`M${n(x - 5)} ${n(y)}q5 -3 10 0`, "charcoal", 1.4, 0.4) + circ(c, x - 3, y - 2, 1.6, "white", 'opacity=".35"'),
  fig: (c) => (x, y, _i, r) => at(x, y, Math.round(r() * 60 - 30), 1, path(c, "M0 -16C6 -8 14 -6 14 4C14 12 7 16 0 16C-7 16 -14 12 -14 4C-14 -6 -6 -8 0 -16Z", "plum") + circ(c, 0, 6, 2, "cream", 'opacity=".6"')),
  mulberry: (c) => (x, y, _i, r) => ell(c, x, y, 13, 4.5, "cream", rot(x, y, r)) + ell(c, x, y + 1, 13, 2.5, "wheat", `opacity=".6" ${rot(x, y, r)}`),
  apricot: (c) => (x, y, _i, r) => ell(c, x, y, 14, 10, "saffron", rot(x, y, r)) + line(`M${n(x - 5)} ${n(y - 6)}q6 6 0 12`, "brown", 1.6, 0.4),
  cashew: (c) => (x, y, _i, r) => at(x, y, Math.round(r() * 180), 1, path(c, "M-14 -2C-10 -12 8 -14 14 -4C16 2 10 6 6 4C2 2 0 6 -4 8C-10 10 -16 4 -14 -2Z", "cream") + gloss(-2, -6, 5, 1.8, 0, 0.55)),
  hazel: (c) => (x, y) => circ(c, x, y, 12, "brown") + path(c, `M${n(x - 11)} ${n(y - 3)}Q${n(x)} ${n(y - 14)} ${n(x + 11)} ${n(y - 3)}Z`, "cream") + gloss(x - 4, y + 2, 3, 2, 0, 0.4),
  berry: (c) => (x, y) => circ(c, x, y, 6, "tomato") + circ(c, x - 2, y - 2, 1.4, "white", 'opacity=".6"'),
  pepper: (c) => (x, y) => circ(c, x, y, 7, "charcoal") + circ(c, x - 2, y - 2, 1.6, "white", 'opacity=".4"'),
  limeo: (c) => (x, y) => circ(c, x, y, 16, "brown") + circ(c, x - 5, y - 5, 4, "white", 'opacity=".25"') + circ(c, x, y - 15, 3, "charcoal", 'opacity=".5"'),
};

function bowlOf(c: Ctx, piece: string, o: { bowl?: Col; n?: number; w?: number; scatter?: boolean } = {}): string {
  const w = o.w ?? 300, h = 120, rimY = B - 10 - h;
  const pc = P[piece]!(c);
  const inner = heap(c, { cx: X, cy: rimY + 14, w: w - 40, h: 100, n: o.n ?? 110, seed: piece }, pc);
  let s = bowl(c, { cx: X, base: B - 10, w, h, col: o.bowl ?? "cream" }, inner);
  s += heap(c, { cx: X + 110, cy: B - 4, w: 120, h: 12, n: 5, seed: piece + "x" }, pc) ;
  return s;
}
function spiceBowl(c: Ctx, col: Col, o: { grains?: string; w?: number; label?: boolean } = {}): string {
  const w = o.w ?? 300, h = 100;
  const inner = powder(c, { cx: X, cy: B - 10 - h + 8, w: w - 50, h: 120, col });
  return bowl(c, { cx: X, base: B - 10, w, h, col: "cream" }, inner + (o.grains ? heap(c, { cx: X, cy: B - 100, w: w - 90, h: 90, n: 36, seed: o.grains }, P[o.grains]!(c)) : ""));
}

function tub(c: Ctx, o: { cx?: number; base?: number; wTop: number; wBot: number; h: number; body: Col; band: Col; m?: Parameters<typeof motif>[1]; mcol?: Col; lid: Col }): string {
  const cx = o.cx ?? X, base = o.base ?? B, top = base - o.h;
  const b = `M${n(cx - o.wTop / 2)} ${n(top)}L${n(cx + o.wTop / 2)} ${n(top)}L${n(cx + o.wBot / 2)} ${n(base - 6)}Q${n(cx + o.wBot / 2 - 4)} ${n(base)} ${n(cx + o.wBot / 2 - 14)} ${n(base)}L${n(cx - o.wBot / 2 + 14)} ${n(base)}Q${n(cx - o.wBot / 2 + 4)} ${n(base)} ${n(cx - o.wBot / 2)} ${n(base - 6)}Z`;
  const k = (f: number) => o.wTop + (o.wBot - o.wTop) * f;
  const y1 = top + o.h * 0.28, y2 = top + o.h * 0.82;
  return path(c, b, o.body) + path(c, `M${n(cx - k(0.28) / 2)} ${n(y1)}L${n(cx + k(0.28) / 2)} ${n(y1)}L${n(cx + k(0.82) / 2)} ${n(y2)}L${n(cx - k(0.82) / 2)} ${n(y2)}Z`, o.band) + (o.m ? motif(c, o.m, cx, (y1 + y2) / 2, o.h * 0.17, o.mcol ?? "white") : "") + rect(c, cx - o.wTop / 2 - 8, top - 14, o.wTop + 16, 24, o.lid, 10) + gloss(cx - o.wTop * 0.38, top + o.h * 0.5, 6, o.h * 0.22, 8, 0.3);
}

const steam = (c: Ctx, x: number, y: number) => [0, 1, 2].map((i) => line(`M${n(x + i * 22 - 22)} ${n(y)}q-10 -16 0 -30t0 -30`, "white", 6, 0.9)).join("");

// ---------------------------------------------------------------- products
const I: Record<string, Item> = {};
const add = (key: string, cat: string, draw: Draw) => {
  I[key] = { cat, draw };
};

// bread
add("sangak", "bread", (c) => F.sangak(c, X, B - 110, 400, 190, -8) + F.sangak(c, X + 10, B - 170, 340, 160, 14));
add("barbari", "bread", (c) => F.barbari(c, X - 20, B - 110, 330, 170, -6) + F.barbari(c, X + 30, B - 190, 300, 150, 12));
add("lavash", "bread", (c) => F.lavash(c, X, B - 90, 380, 150, -4) + F.lavash(c, X + 10, B - 130, 360, 140, 5) + F.lavashRoll(c, X - 20, B - 250, 280, 44));

// staples
add("rice-irani", "staples", (c) => sack(c, { cx: X, base: B, w: 270, h: 340, body: "cream", trim: "wheat", band: "olive", motif: "grain", mcol: "cream", by: 0.32, bh: 0.4 }));
add("rice-economy", "staples", (c) => sack(c, { cx: X, base: B, w: 270, h: 340, body: "wheat", trim: "brown", band: "tomato", motif: "grain", mcol: "cream", by: 0.32, bh: 0.4 }));
add("oil-liquid", "staples", (c) => bottle(c, { cx: X, base: B, w: 140, h: 360, body: "saffron", cap: "leaf", band: "cream", motif: "drop", mcol: "saffron", by: 0.36, bh: 0.34 }));
add("oil-solid", "staples", (c) => tin(c, { cx: X, base: B, w: 250, h: 250, body: "white", band: "olive", motif: "drop", mcol: "cream", lidCol: "cream", by: 0.2, bh: 0.6 }));
add("oil-frying", "staples", (c) => bottle(c, { cx: X - 10, base: B, w: 210, h: 330, body: "saffron", cap: "tomato", handle: true, neck: 0.34, band: "tomato", motif: "sun", mcol: "cream", by: 0.4, bh: 0.34 }));
add("olive-oil", "staples", (c) => bottle(c, { cx: X, base: B, w: 130, h: 370, body: "olive", cap: "charcoal", neck: 0.3, band: "cream", motif: "leaf", mcol: "leaf", by: 0.4, bh: 0.32 }) + F.round(c, 210, B - 30, 30, "olive") + F.round(c, 440, B - 30, 30, "charcoal") + at(440, B - 52, 20, 0.35, path(c, leafPath(100, 38), "leaf")));
add("spaghetti", "staples", (c) => {
  let s = "";
  for (let i = 0; i < 16; i++) s += line(`M${n(X - 70 + i * 9)} ${n(B - 330)}L${n(X - 70 + i * 9 + (i - 8) * 1.2)} ${n(B - 10)}`, "wheat", 4);
  return s + packet(c, { cx: X, base: B - 60, w: 190, h: 230, body: "wheat", trim: "saffron", band: "tomato", motif: "wheat", mcol: "cream", by: 0.3, bh: 0.4 }, 0) .replace(/^/, "") + rect(c, X - 100, B - 200, 200, 26, "tomato", 4);
});
add("macaroni", "staples", (c) => packet(c, { cx: X, base: B, w: 230, h: 330, body: "saffron", trim: "wheat", band: "cream", motif: "wheat", mcol: "saffron", by: 0.36, bh: 0.34 }) + [[-70, -20], [60, -10], [10, -34]].map(([dx, dy], i) => at(X + dx!, B + dy! - 10, i * 40, 1, path(c, "M-26 -10Q0 -22 26 -10L26 10Q0 -2 -26 10Z", "wheat") + ell(c, 0, 0, 22, 5, "brown", 'opacity=".25"'))).join(""));
add("tomato-paste", "staples", (c) => tin(c, { cx: X, base: B, w: 230, h: 240, body: "tomato", band: "cream", motif: "tomato", lidCol: "white", by: 0.2, bh: 0.62 }));
add("sugar-cubes", "staples", (c) => box(c, { cx: X, base: B, w: 230, h: 220, body: "sky", band: "white", motif: "stripes", mcol: "sky", by: 0.35, bh: 0.35 }) + [[-90, 0], [-40, 6], [-120, -42]].map(([dx, dy]) => cube(c, X + dx! - 80, B - 36 + dy!, 22, "white")).join(""));
add("sugar", "staples", (c) => packet(c, { cx: X, base: B, w: 250, h: 330, body: "white", trim: "cream", band: "sky", motif: "star", mcol: "white", by: 0.34, bh: 0.34 }));
add("salt", "staples", (c) => tin(c, { cx: X, base: B, w: 190, h: 330, body: "white", band: "sky", motif: "star", mcol: "white", lidCol: "sky", by: 0.28, bh: 0.5 }) + rect(c, X - 40, B - 350, 80, 18, "sky", 6));
add("honey", "staples", (c) => jar(c, { cx: X, base: B, w: 240, h: 290, fill: "saffron", lid: "brown", band: "cream", motif: "hex", mcol: "saffron", by: 0.42, bh: 0.34 }));
add("jam", "staples", (c) => jar(c, { cx: X, base: B, w: 240, h: 270, fill: "tomato", lid: "cream", band: "cream", motif: "heart", mcol: "tomato", by: 0.4, bh: 0.34, fillFrac: 0.9 }) + F.round(c, X + 150, B - 28, 26, "tomato", { lf: true }));
const cube = F.cube;

// legumes
const legume = (key: string, piece: string, bowlCol: Col = "cream") => add(key, "legumes", (c) => bowlOf(c, piece, { bowl: bowlCol }));
legume("lentils", "lentil", "brown"); legume("split-peas", "split", "olive"); legume("chickpeas", "chick", "teal"); legume("kidney-beans", "kidney", "cream"); legume("white-beans", "white", "plum"); legume("pinto-beans", "pinto", "sky"); legume("soy", "soy", "leaf");

// meat
const onTray = (c: Ctx, body: (c: Ctx) => string): string => { const t = tray(c, X, B - 36, 380); return t.back + body(c) + t.front; };
add("veal-stew", "meat", (c) => onTray(c, (c2) => [[-100, -4], [-30, 6], [50, -2], [-70, -50], [10, -54], [80, -44], [-30, -100], [40, -100]].map(([dx, dy]) => cube(c2, X + dx!, B - 56 + dy!, 40)).join("")));
add("lamb", "meat", (c) => onTray(c, (c2) => F.lambLeg(c2, X - 10, B - 130, 1.15, -10)));
add("ground-meat", "meat", (c) => onTray(c, (c2) => F.meatMound(c2, X, B - 50, 330, 160)));
add("chicken-whole", "meat", (c) => F.chickenWhole(c, X, B - 190, 1.35));
add("chicken-breast", "meat", (c) => onTray(c, (c2) => F.breast(c2, X - 70, B - 90, 1.0, -8) + F.breast(c2, X + 70, B - 86, 0.9, 12)));
add("chicken-thigh", "meat", (c) => onTray(c, (c2) => F.drumstick(c2, X - 90, B - 130, 1.1, -30, "saffron") + F.drumstick(c2, X + 20, B - 135, 1.1, 20, "saffron") + F.drumstick(c2, X + 120, B - 125, 0.9, 40, "saffron")));
add("chicken-fillet", "meat", (c) => onTray(c, (c2) => F.strip(c2, X - 20, B - 110, 280, -6) + F.strip(c2, X + 30, B - 74, 260, 4) + F.strip(c2, X - 40, B - 144, 250, 5)));
add("trout", "meat", (c) => F.fish(c, X, B - 180, 1.45, -8));
add("eggs", "meat", (c) => F.eggCarton(c, X, B, 340) + F.egg(c, X - 160, B - 30, 34, "white") + F.egg(c, X + 170, B - 26, 34, "cream"));

// dairy
add("milk-low-fat", "dairy", (c) => carton(c, { cx: X, base: B, w: 210, h: 370, body: "white", trim: "sky", band: "sky", motif: "drop", mcol: "white", by: 0.42, bh: 0.34 }));
add("milk-full-fat", "dairy", (c) => carton(c, { cx: X, base: B, w: 210, h: 370, body: "white", trim: "tomato", band: "tomato", motif: "drop", mcol: "white", by: 0.42, bh: 0.34 }));
add("milk-lactose-free", "dairy", (c) => carton(c, { cx: X, base: B, w: 210, h: 370, body: "white", trim: "teal", band: "teal", motif: "leaf", mcol: "white", by: 0.42, bh: 0.34 }));
add("yogurt-low-fat", "dairy", (c) => tub(c, { wTop: 250, wBot: 200, h: 270, body: "white", band: "sky", m: "drop", lid: "sky" }));
add("yogurt-full-fat", "dairy", (c) => tub(c, { wTop: 250, wBot: 200, h: 270, body: "white", band: "saffron", m: "sun", mcol: "cream", lid: "saffron" }));
add("feta", "dairy", (c) => { const d = `M${X - 120} ${B - 20}L${X - 40} ${B - 120}L${X + 120} ${B - 120}L${X + 120} ${B - 20}Z`; return rect(c, X - 140, B - 130, 280, 120, "white", 10, '') .replace(/.*/, "") + path(c, `M${X - 150} ${B - 150}L${X - 90} ${B - 230}L${X + 90} ${B - 230}L${X + 150} ${B - 150}Z`, "white") + rect(c, X - 150, B - 150, 300, 140, "cream", 8) + path(c, `M${X - 150} ${B - 150}L${X - 90} ${B - 230}L${X + 90} ${B - 230}L${X + 150} ${B - 150}Z`, "white") + lite(d, 0) + [[-90, 60], [-20, 90], [60, 50], [100, 100], [10, 40]].map(([dx, dy]) => circ(c, X + dx!, B - 150 + dy!, 5, "wheat", 'opacity=".7"')).join("") + rect(c, X - 150, B - 40, 300, 30, "sky", 6) + [-100, -30, 40, 110].map((dx) => motif(c, "drop", X + dx, B - 25, 9, "white")).join(""); });
add("butter", "dairy", (c) => box(c, { cx: X, base: B, w: 270, h: 140, body: "saffron", trim: "cream", band: "wheat", motif: "stripes", mcol: "saffron", by: 0.18, bh: 0.64 }) + path(c, `M${X - 150} ${B - 140}L${X + 100} ${B - 140}L${X + 120} ${B - 160}L${X - 130} ${B - 160}Z`, "cream", 'opacity="0"'));
add("cream", "dairy", (c) => tub(c, { wTop: 190, wBot: 160, h: 220, body: "cream", band: "plum", m: "flower", mcol: "white", lid: "plum" }) + F.apple(c, X + 140, B - 24, 26, "tomato", false));
add("doogh", "dairy", (c) => bottle(c, { cx: X, base: B, w: 150, h: 370, body: "white", cap: "teal", neck: 0.34, band: "teal", motif: "leaf", mcol: "white", by: 0.38, bh: 0.34 }));
add("kashk", "dairy", (c) => jar(c, { cx: X, base: B, w: 240, h: 240, fill: "cream", lid: "teal", band: "teal", motif: "wave", mcol: "white", by: 0.42, bh: 0.34 }));

// fruit
add("apple", "fruit", (c) => F.apple(c, X + 70, B - 140, 120, "tomato") + F.apple(c, X - 90, B - 100, 100, "leaf", false));
add("orange", "fruit", (c) => F.round(c, X - 60, B - 130, 130, "saffron", { dots: true, lf: true }) + F.orangeHalf(c, X + 120, B - 78, 80));
add("banana", "fruit", (c) => F.banana(c, X, B - 190, 190, -8));
add("tangerine", "fruit", (c) => F.round(c, X + 60, B - 100, 90, "saffron", { dots: true, lf: true, ry: 78 }) + F.round(c, X - 80, B - 80, 80, "saffron", { dots: true, lf: true, ry: 70 }) + F.round(c, X - 10, B - 170, 76, "saffron", { dots: true, lf: true, ry: 66 }));
add("kiwi", "fruit", (c) => F.round(c, X - 100, B - 90, 90, "brown", { ry: 70 }) + F.kiwiHalf(c, X + 30, B - 165, 100) + F.kiwiHalf(c, X + 120, B - 80, 76));
add("pear", "fruit", (c) => F.pear(c, X - 70, B - 150, 100, "olive") + F.pear(c, X + 100, B - 110, 80, "wheat"));
add("pomegranate", "fruit", (c) => F.pomegranate(c, X - 70, B - 140, 125) + F.pomegranateHalf(c, X + 120, B - 100, 90));
add("grapes", "fruit", (c) => F.grapes(c, X, B - 330, 34, "plum"));
add("watermelon", "fruit", (c) => F.melon(c, X, B, 190));
add("seasonal-fruit", "fruit", (c) => rect(c, X - 190, B - 120, 380, 110, "wheat", 22) + line(`M${X - 170} ${B - 90}l340 0M${X - 160} ${B - 50}l320 0`, "brown", 3, 0.3) + F.grapes(c, X + 80, B - 380, 24, "plum").replace(/^/, "") + F.apple(c, X - 80, B - 170, 70, "tomato") + F.round(c, X + 40, B - 150, 68, "saffron", { lf: true }) + F.apple(c, X - 20, B - 100, 62, "leaf", false) + rect(c, X - 190, B - 70, 380, 60, "brown", 16) );

// vegetables
add("potato", "vegetables", (c) => F.potato(c, X - 100, B - 70, 80, -10) + F.potato(c, X + 90, B - 76, 84, 12) + F.potato(c, X - 10, B - 160, 88, -4));
add("onion", "vegetables", (c) => F.onion(c, X - 90, B - 100, 95, "saffron") + F.onion(c, X + 95, B - 90, 85, "brown") + F.onion(c, X, B - 190, 80, "plum"));
add("tomato", "vegetables", (c) => F.tomato(c, X - 90, B - 90, 95) + F.tomato(c, X + 100, B - 80, 85) + F.tomato(c, X + 5, B - 185, 90));
add("cucumber", "vegetables", (c) => F.cucumber(c, X, B - 70, 360, -6) + F.cucumber(c, X + 10, B - 160, 340, 6, "olive") + F.cucumber(c, X - 10, B - 250, 320, -4));
add("carrot", "vegetables", (c) => F.carrot(c, X - 80, B - 200, 380, -18) + F.carrot(c, X + 20, B - 200, 400, 4) + F.carrot(c, X + 120, B - 190, 360, 22));
add("lettuce", "vegetables", (c) => F.lettuce(c, X, B - 170, 170));
add("eggplant", "vegetables", (c) => F.eggplant(c, X - 90, B - 160, 1.25, -10) + F.eggplant(c, X + 100, B - 140, 1.1, 14));
add("garlic", "vegetables", (c) => F.garlic(c, X - 80, B - 130, 100) + F.garlic(c, X + 110, B - 100, 80));
add("lime", "vegetables", (c) => F.lime(c, X - 30, B - 90, 110, "leaf") + F.lime(c, X + 110, B - 160, 90, "olive") + F.lime(c, X - 70, B - 200, 95, "leaf") + F.lime(c, X + 90, B - 60, 70, "leaf"));
add("herbs-fresh", "vegetables", (c) => F.greens(c, X, B, 1.1));
add("herbs-stew", "vegetables", (c) => F.greens(c, X - 90, B, 0.85, ["olive", "leaf", "olive", "leaf", "olive"], "tomato") + F.greens(c, X + 90, B, 0.85, ["leaf", "leaf", "olive", "leaf", "leaf"], "saffron"));

// canned & ready
add("tuna", "canned", (c) => tin(c, { cx: X, base: B, w: 280, h: 180, body: "sky", band: "cream", motif: "fish", mcol: "sky", lidCol: "white", by: 0.26, bh: 0.58 }));
add("canned-pinto", "canned", (c) => tin(c, { cx: X, base: B, w: 230, h: 270, body: "olive", band: "cream", motif: "star", mcol: "tomato", lidCol: "white", by: 0.22, bh: 0.58 }) + heap(c, { cx: X + 160, cy: B - 6, w: 80, h: 14, n: 4, seed: "cp" }, P.pinto!(c)).replace(/^/, ""));
add("instant-soup", "canned", (c) => packet(c, { cx: X - 90, base: B, w: 190, h: 280, body: "tomato", trim: "saffron", band: "cream", motif: "sun", mcol: "tomato", by: 0.36, bh: 0.36 }) + ell(c, X + 110, B - 10, 100, 18, "white") + path(c, `M${X + 10} ${B - 80}A100 90 0 0 0 ${X + 210} ${B - 80}Z`, "cream") + ell(c, X + 110, B - 80, 100, 18, "saffron") + steam(c, X + 110, B - 110));
add("pickles", "canned", (c) => jar(c, { cx: X, base: B, w: 240, h: 320, fill: "olive", lid: "tomato", band: "cream", motif: "leaf", mcol: "leaf", by: 0.44, bh: 0.32 }) + [-60, 0, 60].map((dx) => F.cucumber(c, X + dx, B - 190, 130, 90, "leaf").replace(/^/, "")).join(""));
add("olives", "canned", (c) => jar(c, { cx: X, base: B, w: 230, h: 290, fill: "olive", lid: "charcoal", band: "cream", motif: "leaf", mcol: "olive", by: 0.44, bh: 0.3 }) + [[-40, -190], [30, -180], [-10, -150]].map(([dx, dy]) => ell(c, X + dx!, B + dy!, 20, 15, "charcoal", 'opacity="0"')).join("") + F.round(c, X + 160, B - 26, 26, "olive") + F.round(c, X - 160, B - 24, 24, "charcoal"));

// beverages
add("tea-irani", "beverages", (c) => tin(c, { cx: X - 80, base: B, w: 190, h: 300, body: "tomato", band: "saffron", motif: "flower", mcol: "tomato", lidCol: "wheat", by: 0.26, bh: 0.52 }) + F.teaGlass(c, X + 120, B - 10, 1.0));
add("tea-foreign", "beverages", (c) => box(c, { cx: X, base: B, w: 200, h: 310, body: "teal", band: "cream", motif: "leaf", mcol: "teal", by: 0.3, bh: 0.4 }) + rect(c, X + 70, B - 40, 60, 40, "white", 6, "").replace(/^/, ""));
add("tea-green", "beverages", (c) => box(c, { cx: X - 40, base: B, w: 190, h: 300, body: "leaf", band: "cream", motif: "leaf", mcol: "leaf", by: 0.3, bh: 0.4 }) + F.round(c, X + 150, B - 40, 40, "cream", { lf: false, ry: 18 }) + ell(c, X + 150, B - 34, 34, 12, "leaf") + path(c, `M${X + 100} ${B - 40}Q${X + 100} ${B} ${X + 150} ${B}Q${X + 200} ${B} ${X + 200} ${B - 40}Z`, "white"));
add("herbal-tea", "beverages", (c) => box(c, { cx: X - 60, base: B, w: 170, h: 280, body: "plum", band: "cream", motif: "flower", mcol: "plum", by: 0.3, bh: 0.4 }) + ell(c, X + 130, B - 6, 70, 12, "white") + path(c, `M${X + 70} ${B - 80}Q${X + 70} ${B - 6} ${X + 130} ${B - 6}Q${X + 190} ${B - 6} ${X + 190} ${B - 80}Z`, "cream") + ell(c, X + 130, B - 80, 60, 11, "tomato") + rect(c, X + 184, B - 66, 30, 12, "cream", 6) + steam(c, X + 130, B - 100));
add("coffee", "beverages", (c) => sack(c, { cx: X, base: B, w: 230, h: 320, body: "brown", trim: "charcoal", band: "cream", motif: "star", mcol: "brown", by: 0.34, bh: 0.34 }) + [[-170, -14, 30], [-140, -22, 70], [170, -16, 10], [140, -12, -50]].map(([dx, dy, r]) => at(X + dx!, B + dy!, r!, 1, ell(c, 0, 0, 20, 14, "brown") + line("M-16 0Q0 -6 16 0", "charcoal", 3, 0.55))).join(""));
add("mineral-water", "beverages", (c) => bottle(c, { cx: X, base: B, w: 140, h: 380, body: "sky", cap: "white", neck: 0.34, band: "white", motif: "drop", mcol: "sky", by: 0.42, bh: 0.3 }));
add("juice", "beverages", (c) => carton(c, { cx: X - 40, base: B, w: 190, h: 350, body: "saffron", trim: "wheat", band: "cream", motif: "sun", mcol: "saffron", by: 0.42, bh: 0.32 }) + F.round(c, X + 140, B - 70, 62, "saffron", { lf: true }) + F.orangeHalf(c, X + 170, B - 30, 40).replace(/^/, ""));

// nuts & dried fruit
const nutBowl = (key: string, piece: string, bowlCol: Col = "wheat") => add(key, "nuts", (c) => bowlOf(c, piece, { bowl: bowlCol, n: 90 }));
nutBowl("walnut", "walnut"); nutBowl("almond", "almond"); nutBowl("pistachio", "pistachio", "teal"); nutBowl("raisins", "raisin", "cream"); nutBowl("dried-figs", "fig", "cream"); nutBowl("dried-mulberry", "mulberry", "brown"); nutBowl("dried-apricot", "apricot", "cream"); nutBowl("cashew", "cashew", "teal"); nutBowl("hazelnut", "hazel", "cream");

// spices
add("turmeric", "spices", (c) => spiceBowl(c, "saffron"));
add("black-pepper", "spices", (c) => spiceBowl(c, "charcoal", { grains: "pepper" }));
add("red-pepper", "spices", (c) => spiceBowl(c, "tomato") + at(X + 150, B - 40, 20, 1, path(c, "M-40 0C-20 -22 20 -22 40 -4C20 10 -20 14 -40 0Z", "tomato") + line("M40 -4l10 -8", "leaf", 5)));
add("cinnamon", "spices", (c) => spiceBowl(c, "brown", { w: 280 }) + [[-90, 0], [-60, -10], [-30, -18], [0, -26], [30, -34]].map(([dx, dy], i) => at(X + dx! - 20, B - 130 + dy!, -60 + i * 4, 1, rect(c, -80, -12, 160, 24, "brown", 12) + ell(c, 80, 0, 10, 12, "wheat") + line("M-70 -4l130 0", "wheat", 3, 0.5))).join(""));
add("saffron", "spices", (c) => jar(c, { cx: X, base: B, w: 190, h: 200, fill: "tomato", lid: "saffron", band: "cream", motif: "flower", mcol: "plum", by: 0.38, bh: 0.4, fillFrac: 0.7 }) + [0, 1, 2, 3, 4, 5, 6].map((i) => line(`M${X - 150 + i * 12} ${B - 10}q${20} ${-30 - i * 4} ${60 + i * 8} ${-60 + i * 2}`, "tomato", 4)).join("") + [-1, 1].map((s2) => at(X + 160 * s2, B - 40, s2 * 20, 1, [0, 72, 144, 216, 288].map((a) => at(0, 0, a, 1, path(c, "M0 0C-18 -20 -10 -50 0 -56C10 -50 18 -20 0 0Z", "plum"))).join("") + circ(c, 0, 0, 7, "saffron"))).join(""));
add("barberry", "spices", (c) => bowlOf(c, "berry", { bowl: "plum", n: 220, w: 280 }));
add("dried-lime", "spices", (c) => bowlOf(c, "limeo", { bowl: "cream", n: 26, w: 300 }));
add("lemon-juice", "spices", (c) => bottle(c, { cx: X, base: B, w: 130, h: 300, body: "saffron", cap: "leaf", neck: 0.34, band: "cream", motif: "lemon", mcol: "saffron", by: 0.4, bh: 0.34 }) + F.lime(c, X + 150, B - 40, 50, "saffron") + F.lime(c, X - 140, B - 40, 46, "saffron"));
add("verjuice", "spices", (c) => bottle(c, { cx: X, base: B, w: 130, h: 300, body: "leaf", cap: "charcoal", neck: 0.34, band: "cream", motif: "drop", mcol: "leaf", by: 0.4, bh: 0.34 }) + F.grapes(c, X + 160, B - 100, 14, "leaf"));
add("vinegar", "spices", (c) => bottle(c, { cx: X, base: B, w: 130, h: 340, body: "wheat", cap: "brown", neck: 0.3, band: "cream", motif: "grain", mcol: "brown", by: 0.4, bh: 0.32 }) + F.apple(c, X + 160, B - 34, 36, "tomato", false));

// household
add("dish-liquid", "household", (c) => bottle(c, { cx: X, base: B, w: 150, h: 360, body: "leaf", cap: "saffron", pump: true, neck: 0.34, band: "cream", motif: "bubbles", mcol: "sky", by: 0.4, bh: 0.34 }) + motif(c, "bubbles", X + 160, B - 100, 30, "sky") );
add("laundry-powder", "household", (c) => box(c, { cx: X, base: B, w: 230, h: 330, body: "sky", band: "white", motif: "bubbles", mcol: "sky", by: 0.28, bh: 0.44 }));
add("laundry-liquid", "household", (c) => bottle(c, { cx: X - 10, base: B, w: 220, h: 330, body: "teal", cap: "white", handle: true, neck: 0.34, band: "cream", motif: "bubbles", mcol: "teal", by: 0.42, bh: 0.32 }));
add("hand-soap", "household", (c) => bottle(c, { cx: X, base: B, w: 150, h: 330, body: "plum", cap: "cream", pump: true, neck: 0.34, band: "cream", motif: "heart", mcol: "plum", by: 0.42, bh: 0.32 }));
add("bleach", "household", (c) => bottle(c, { cx: X, base: B, w: 170, h: 350, body: "white", cap: "sky", neck: 0.36, band: "sky", motif: "sun", mcol: "white", by: 0.36, bh: 0.38 }));
add("multi-cleaner", "household", (c) => bottle(c, { cx: X, base: B, w: 170, h: 350, body: "sky", cap: "charcoal", spray: true, neck: 0.38, band: "cream", motif: "star", mcol: "sky", by: 0.42, bh: 0.34 }));
add("trash-bags", "household", (c) => roll(c, X, B - 100, 240, 100, "charcoal", "wheat") + roll(c, X, B - 280, 200, 80, "charcoal", "wheat").replace(/^/, "") + rect(c, X - 110, B - 130, 220, 30, "leaf", 6));
add("scourer", "household", (c) => at(X, B - 90, -8, 1, rect(c, -150, -70, 300, 140, "saffron", 22) + rect(c, -150, 10, 300, 60, "leaf", 22) + rect(c, -150, 10, 300, 30, "leaf", 0) + [[-100, -30], [-40, -40], [30, -26], [95, -38], [-70, 30], [10, 40], [80, 22]].map(([x, y]) => circ(c, x!, y!, 7, "wheat", 'opacity=".7"')).join("") + gloss(-90, -48, 50, 8, 0, 0.4)));
add("tissues", "household", (c) => box(c, { cx: X, base: B, w: 270, h: 170, body: "teal", band: "cream", motif: "flower", mcol: "teal", by: 0.3, bh: 0.5 }) + path(c, `M${X - 60} ${B - 170}Q${X - 40} ${B - 290} ${X - 10} ${B - 250}Q${X + 20} ${B - 300} ${X + 40} ${B - 180}Z`, "white") + path(c, `M${X - 20} ${B - 170}Q${X + 30} ${B - 260} ${X + 70} ${B - 200}L${X + 60} ${B - 170}Z`, "cream"));
add("toilet-paper", "household", (c) => roll(c, X - 90, B - 60, 150, 62).replace(/^/, "") + roll(c, X + 90, B - 60, 150, 62) + roll(c, X, B - 170, 150, 62) + rect(c, X - 170, B - 66, 340, 0, "white", 0));
add("paper-towel", "household", (c) => tin(c, { cx: X, base: B, w: 190, h: 350, body: "white", band: "sky", motif: "wave", mcol: "white", lidCol: "cream", by: 0.4, bh: 0.34 }) + ell(c, X, B - 350 + 30, 28, 8, "wheat"));

// personal care
add("shampoo", "personal-care", (c) => bottle(c, { cx: X, base: B, w: 150, h: 350, body: "plum", cap: "cream", pump: true, neck: 0.34, band: "cream", motif: "flower", mcol: "plum", by: 0.4, bh: 0.36 }));
add("soap", "personal-care", (c) => at(X, B - 90, -8, 1, rect(c, -140, -60, 280, 120, "cream", 40) + rect(c, -110, -34, 220, 68, "white", 30, 'opacity=".55"') + gloss(-80, -38, 50, 9, 0, 0.5)) + motif(c, "bubbles", X + 120, B - 200, 44, "sky") + motif(c, "bubbles", X - 130, B - 230, 30, "white"));
add("toothpaste", "personal-care", (c) => tube(c, { cx: X, cy: B - 130, len: 380, th: 100, rot: -24, body: "white", band: "teal", cap: "sky", motif: "star" }));
add("toothbrush", "personal-care", (c) => at(X, B - 180, -30, 1, rect(c, -170, -14, 270, 28, "sky", 14) + rect(c, 60, -22, 130, 44, "white", 12, 'opacity="0"') + path(c, "M70 -18L180 -22Q196 0 180 22L70 18Z", "teal") + [0, 1, 2, 3, 4].map((i) => rect(c, 84 + i * 20, -52, 12, 36, "white", 5)).join("") + gloss(-110, -6, 70, 4, 0, 0.5)));
add("pads", "personal-care", (c) => packet(c, { cx: X, base: B, w: 240, h: 300, body: "plum", trim: "cream", band: "cream", motif: "drop", mcol: "plum", by: 0.32, bh: 0.4 }));
add("wet-wipes", "personal-care", (c) => packet(c, { cx: X, base: B, w: 250, h: 280, body: "sky", trim: "white", band: "white", motif: "flower", mcol: "sky", by: 0.3, bh: 0.42 }, 10) + rect(c, X - 60, B - 296, 120, 28, "white", 8));
add("razors", "personal-care", (c) => [-50, 50].map((dx, i) => at(X + dx, B - 190, i ? 12 : -12, 1, rect(c, -14, -50, 28, 250, i ? "leaf" : "sky", 14) + rect(c, -44, -110, 88, 70, "white", 12) + rect(c, -36, -100, 72, 14, "charcoal", 6) + gloss(-6, 70, 3, 60, 0, 0.45))).join(""));

// senior care
add("adult-diapers", "senior-care", (c) => packet(c, { cx: X, base: B, w: 280, h: 330, body: "teal", trim: "white", band: "white", motif: "heart", mcol: "teal", by: 0.32, bh: 0.4 }, 10));
add("underpads", "senior-care", (c) => at(X, B - 70, -4, 1, rect(c, -170, -40, 340, 90, "white", 18) + rect(c, -170, -40, 340, 36, "sky", 18) + rect(c, -170, -20, 340, 14, "sky", 0) + rect(c, -150, 30, 300, 14, "cream", 6) + gloss(-110, -30, 50, 7, 0, 0.5)) + packet(c, { cx: X, base: B - 120, w: 200, h: 120, body: "teal", trim: "white", band: "cream", motif: "cross", mcol: "teal", by: 0.2, bh: 0.6 }, 8));
add("adult-wipes", "senior-care", (c) => packet(c, { cx: X, base: B, w: 250, h: 280, body: "teal", trim: "white", band: "cream", motif: "heart", mcol: "teal", by: 0.3, bh: 0.42 }, 10) + rect(c, X - 60, B - 296, 120, 28, "white", 8));
add("moisturizer", "senior-care", (c) => jar(c, { cx: X - 40, base: B, w: 230, h: 200, fill: "white", lid: "teal", band: "cream", motif: "flower", mcol: "plum", by: 0.32, bh: 0.44 }) + tube(c, { cx: X + 160, cy: B - 70, len: 220, th: 62, rot: -50, body: "cream", band: "plum", cap: "teal" }));

export const ITEMS: Record<string, Item> = I;
