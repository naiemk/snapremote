import { type Col, type Ctx, at, circ, dim, ell, gloss, leafPath, lite, line, n, path, rect, rng } from "./kit.js";

const leaf = (c: Ctx, x: number, y: number, rot: number, s: number, col: Col = "leaf"): string => at(x, y, rot, s, path(c, leafPath(100, 38), col) + line("M0 0L0 -90", col, 2, 0.35));

export function apple(c: Ctx, cx: number, cy: number, r: number, col: Col = "tomato", lf = true): string {
  const d = `M${n(cx)} ${n(cy - r * 0.72)}C${n(cx + r * 0.3)} ${n(cy - r * 1.02)} ${n(cx + r * 1.1)} ${n(cy - r * 0.8)} ${n(cx + r * 1.0)} ${n(cy + r * 0.1)}C${n(cx + r * 0.95)} ${n(cy + r * 0.75)} ${n(cx + r * 0.4)} ${n(cy + r * 1.05)} ${n(cx)} ${n(cy + r * 0.9)}C${n(cx - r * 0.4)} ${n(cy + r * 1.05)} ${n(cx - r * 0.95)} ${n(cy + r * 0.75)} ${n(cx - r * 1.0)} ${n(cy + r * 0.1)}C${n(cx - r * 1.1)} ${n(cy - r * 0.8)} ${n(cx - r * 0.3)} ${n(cy - r * 1.02)} ${n(cx)} ${n(cy - r * 0.72)}Z`;
  return path(c, d, col) + line(`M${n(cx)} ${n(cy - r * 0.7)}Q${n(cx + r * 0.05)} ${n(cy - r * 1.0)} ${n(cx + r * 0.14)} ${n(cy - r * 1.2)}`, "brown", r * 0.07) + (lf ? leaf(c, cx + r * 0.1, cy - r * 0.85, 60, r / 150) : "") + gloss(cx - r * 0.5, cy - r * 0.2, r * 0.17, r * 0.3, 25, 0.4);
}
export function round(c: Ctx, cx: number, cy: number, r: number, col: Col, o: { dots?: boolean; lf?: boolean; ry?: number } = {}): string {
  let s = ell(c, cx, cy, r, o.ry ?? r * 0.94, col);
  if (o.dots) {
    const rr = rng(`${cx}${cy}`);
    for (let i = 0; i < 14; i++) s += circ(c, cx + (rr() - 0.5) * r * 1.4, cy + (rr() - 0.5) * r * 1.3, r * 0.02, "brown", 'opacity=".22"');
  }
  s += circ(c, cx, cy - r * 0.9, r * 0.07, "olive");
  if (o.lf) s += leaf(c, cx + r * 0.05, cy - r * 0.88, 50, r / 160);
  return s + gloss(cx - r * 0.4, cy - r * 0.35, r * 0.17, r * 0.3, 30, 0.38);
}
export function pear(c: Ctx, cx: number, cy: number, r: number, col: Col = "olive"): string {
  const d = `M${n(cx)} ${n(cy - r * 1.2)}C${n(cx + r * 0.35)} ${n(cy - r * 1.2)} ${n(cx + r * 0.4)} ${n(cy - r * 0.5)} ${n(cx + r * 0.6)} ${n(cy - r * 0.1)}C${n(cx + r * 1.1)} ${n(cy + r * 0.5)} ${n(cx + r * 0.7)} ${n(cy + r * 1.1)} ${n(cx)} ${n(cy + r * 1.1)}C${n(cx - r * 0.7)} ${n(cy + r * 1.1)} ${n(cx - r * 1.1)} ${n(cy + r * 0.5)} ${n(cx - r * 0.6)} ${n(cy - r * 0.1)}C${n(cx - r * 0.4)} ${n(cy - r * 0.5)} ${n(cx - r * 0.35)} ${n(cy - r * 1.2)} ${n(cx)} ${n(cy - r * 1.2)}Z`;
  return path(c, d, col) + line(`M${n(cx)} ${n(cy - r * 1.15)}Q${n(cx + r * 0.05)} ${n(cy - r * 1.4)} ${n(cx + r * 0.2)} ${n(cy - r * 1.5)}`, "brown", r * 0.07) + leaf(c, cx + r * 0.05, cy - r * 1.3, 55, r / 170) + gloss(cx - r * 0.42, cy + r * 0.2, r * 0.15, r * 0.36, 15, 0.38);
}
export function banana(c: Ctx, cx: number, cy: number, r: number, rot = 0): string {
  const one = (dx: number, dy: number, rr: number) =>
    path(c, `M${n(dx - r)} ${n(dy - r * 0.1 + rr)}C${n(dx - r * 0.6)} ${n(dy + r * 0.9 + rr)} ${n(dx + r * 0.6)} ${n(dy + r * 0.9 + rr)} ${n(dx + r)} ${n(dy - r * 0.6)}L${n(dx + r * 0.85)} ${n(dy - r * 0.78)}C${n(dx + r * 0.45)} ${n(dy + r * 0.35 + rr)} ${n(dx - r * 0.5)} ${n(dy + r * 0.35 + rr)} ${n(dx - r * 0.95)} ${n(dy - r * 0.3 + rr)}Z`, "saffron") +
    circ(c, dx + r * 0.95, dy - r * 0.72, r * 0.08, "brown") + circ(c, dx - r * 0.98, dy - r * 0.15 + rr, r * 0.07, "brown");
  return at(cx, cy, rot, 1, one(0, r * 0.35, 0) + one(0, r * 0.05, 0) + one(0, -r * 0.25, 0)) + gloss(cx - r * 0.2, cy + r * 0.0, r * 0.4, r * 0.04, 15, 0.45);
}
export function grapes(c: Ctx, cx: number, cy: number, r: number, col: Col = "plum"): string {
  let s = "";
  const rows = [4, 4, 3, 2, 1];
  rows.forEach((cnt, ri) => {
    for (let i = 0; i < cnt; i++) {
      const x = cx + (i - (cnt - 1) / 2) * r * 2 * 0.95, y = cy + ri * r * 1.6;
      s += circ(c, x, y, r, col) + circ(c, x - r * 0.3, y - r * 0.3, r * 0.2, "white", 'opacity=".5"');
    }
  });
  return line(`M${n(cx)} ${n(cy - r)}L${n(cx)} ${n(cy - r * 2.2)}`, "brown", r * 0.25) + s + leaf(c, cx + r * 0.2, cy - r * 1.7, 55, r / 28) + leaf(c, cx - r * 0.2, cy - r * 1.7, -60, r / 34);
}
export function melon(c: Ctx, cx: number, base: number, R: number): string {
  const semi = (rr: number) => `M${n(cx - rr)} ${n(base - R)}A${n(rr)} ${n(rr)} 0 0 0 ${n(cx + rr)} ${n(base - R)}Z`;
  const seeds = [[-0.5, 0.25], [-0.2, 0.5], [0.2, 0.45], [0.5, 0.2], [0.0, 0.2]].map(([dx, dy]) => ell(c, cx + dx! * R, base - R + dy! * R, R * 0.045, R * 0.08, "charcoal", `transform="rotate(${dx! * 40} ${n(cx + dx! * R)} ${n(base - R + dy! * R)})"`)).join("");
  return path(c, semi(R), "leaf") + path(c, semi(R - 14), "cream") + path(c, semi(R - 28), "tomato") + seeds + gloss(cx - R * 0.45, base - R + R * 0.28, R * 0.18, R * 0.05, 30, 0.35);
}
export function pomegranate(c: Ctx, cx: number, cy: number, r: number): string {
  const crown = path(c, `M${n(cx - r * 0.25)} ${n(cy - r * 0.85)}L${n(cx - r * 0.3)} ${n(cy - r * 1.15)}L${n(cx - r * 0.1)} ${n(cy - r * 0.98)}L${n(cx)} ${n(cy - r * 1.22)}L${n(cx + r * 0.1)} ${n(cy - r * 0.98)}L${n(cx + r * 0.3)} ${n(cy - r * 1.15)}L${n(cx + r * 0.25)} ${n(cy - r * 0.85)}Z`, "tomato");
  return circ(c, cx, cy, r, "tomato") + crown + gloss(cx - r * 0.45, cy - r * 0.3, r * 0.15, r * 0.3, 30, 0.38);
}
export function pomegranateHalf(c: Ctx, cx: number, cy: number, r: number): string {
  const rr = rng("pom");
  let s = circ(c, cx, cy, r, "tomato") + circ(c, cx, cy, r * 0.88, "cream");
  for (let i = 0; i < 26; i++) {
    const a = rr() * 6.28, d = Math.sqrt(rr()) * r * 0.74;
    s += circ(c, cx + Math.cos(a) * d, cy + Math.sin(a) * d, r * 0.11, "tomato") + circ(c, cx + Math.cos(a) * d - r * 0.03, cy + Math.sin(a) * d - r * 0.03, r * 0.03, "white", 'opacity=".6"');
  }
  return s;
}
export function orangeHalf(c: Ctx, cx: number, cy: number, r: number, col: Col = "saffron"): string {
  let s = circ(c, cx, cy, r, col) + circ(c, cx, cy, r * 0.88, "cream") + circ(c, cx, cy, r * 0.8, col);
  for (let i = 0; i < 8; i++) s += line(`M${n(cx)} ${n(cy)}L${n(cx + Math.cos((i * Math.PI) / 4) * r * 0.8)} ${n(cy + Math.sin((i * Math.PI) / 4) * r * 0.8)}`, "cream", r * 0.05);
  return s + circ(c, cx, cy, r * 0.08, "cream");
}
export function kiwiHalf(c: Ctx, cx: number, cy: number, r: number): string {
  let s = ell(c, cx, cy, r, r * 0.88, "brown") + ell(c, cx, cy, r * 0.88, r * 0.76, "leaf") + ell(c, cx, cy, r * 0.28, r * 0.24, "cream");
  for (let i = 0; i < 16; i++) s += circ(c, cx + Math.cos(i * 0.3927) * r * 0.5, cy + Math.sin(i * 0.3927) * r * 0.43, r * 0.04, "charcoal");
  return s + gloss(cx - r * 0.4, cy - r * 0.35, r * 0.15, r * 0.07, 30, 0.35);
}
export function greens(c: Ctx, cx: number, base: number, s: number, cols: Col[] = ["leaf", "olive", "leaf", "olive", "leaf"], band: Col = "brown"): string {
  const angs = [-48, -24, 0, 24, 48];
  let o = "";
  [0, 4, 1, 3, 2].forEach((i) => {
    o += at(cx, base - 70 * s, angs[i]! * 0.9, s, path(c, leafPath(250, 62), cols[i % cols.length]!) + line("M0 0L0 -220", cols[i % cols.length]!, 3, 0.35));
  });
  return o + rect(c, cx - 26 * s, base - 78 * s, 52 * s, 20 * s, band, 6) + path(c, `M${n(cx - 20 * s)} ${n(base - 60 * s)}L${n(cx + 20 * s)} ${n(base - 60 * s)}L${n(cx + 12 * s)} ${n(base - 6)}L${n(cx - 12 * s)} ${n(base - 6)}Z`, "white", 'opacity=".9"');
}
export function lettuce(c: Ctx, cx: number, cy: number, r: number): string {
  let s = "";
  const ring = (rad: number, col: Col, k: number) => {
    for (let i = 0; i < k; i++) {
      const a = (i / k) * 6.283;
      s += circ(c, cx + Math.cos(a) * rad, cy + Math.sin(a) * rad * 0.9, r * 0.42, col);
    }
  };
  ring(r * 0.62, "leaf", 8);
  ring(r * 0.38, "olive", 6);
  s += circ(c, cx, cy, r * 0.42, "leaf");
  s += [0, 1, 2, 3, 4].map((i) => line(`M${n(cx)} ${n(cy + r * 0.3)}L${n(cx + Math.cos(i * 1.26 - 2.2) * r * 0.5)} ${n(cy + Math.sin(i * 1.26 - 2.2) * r * 0.45)}`, "olive", 3, 0.5)).join("");
  return s + gloss(cx - r * 0.4, cy - r * 0.4, r * 0.16, r * 0.08, 30, 0.3);
}
export function carrot(c: Ctx, cx: number, cy: number, len: number, rot: number, col: Col = "saffron"): string {
  const t = len * 0.17;
  return at(cx, cy, rot, 1, leaf(c, 0, -len / 2 + 6, -12, len / 190, "leaf") + leaf(c, 0, -len / 2 + 6, 14, len / 170, "olive") + path(c, `M${n(-t)} ${n(-len / 2)}Q0 ${n(-len / 2 - 12)} ${n(t)} ${n(-len / 2)}L${n(t * 0.2)} ${n(len / 2)}L${n(-t * 0.2)} ${n(len / 2)}Z`, col) + [0.12, 0.3, 0.5].map((f, i) => line(`M${n(-t * (0.8 - f * 0.6))} ${n(-len / 2 + len * f)}l${n(t * 0.8)} 3`, "brown", 2, 0.4 - i * 0.05)).join(""));
}
export function eggplant(c: Ctx, cx: number, cy: number, s: number, rot = 0): string {
  return at(cx, cy, rot, s, path(c, "M-20 -130C-48 -90 -70 -20 -62 40C-54 100 -10 130 18 120C60 106 66 40 40 -30C28 -66 22 -100 20 -130Z", "plum") + path(c, "M-34 -128L-10 -118L0 -150L12 -118L38 -128L26 -100L-24 -100Z", "leaf") + gloss(-30, 20, 8, 46, 10, 0.42));
}
export function garlic(c: Ctx, cx: number, cy: number, r: number): string {
  return path(c, `M${n(cx)} ${n(cy - r * 1.4)}C${n(cx + r * 0.2)} ${n(cy - r * 0.9)} ${n(cx + r * 1.1)} ${n(cy - r * 0.6)} ${n(cx + r * 1.0)} ${n(cy + r * 0.3)}C${n(cx + r * 0.9)} ${n(cy + r * 0.9)} ${n(cx + r * 0.3)} ${n(cy + r)} ${n(cx)} ${n(cy + r)}C${n(cx - r * 0.3)} ${n(cy + r)} ${n(cx - r * 0.9)} ${n(cy + r * 0.9)} ${n(cx - r * 1.0)} ${n(cy + r * 0.3)}C${n(cx - r * 1.1)} ${n(cy - r * 0.6)} ${n(cx - r * 0.2)} ${n(cy - r * 0.9)} ${n(cx)} ${n(cy - r * 1.4)}Z`, "white") + [-0.55, -0.2, 0.2, 0.55].map((f) => line(`M${n(cx + f * r * 0.3)} ${n(cy - r * 0.6)}Q${n(cx + f * r * 1.15)} ${n(cy + r * 0.1)} ${n(cx + f * r * 0.6)} ${n(cy + r * 0.95)}`, "wheat", 2.5, 0.7)).join("") + rect(c, cx - r * 0.2, cy + r * 0.92, r * 0.4, r * 0.1, "brown", 2);
}
export function onion(c: Ctx, cx: number, cy: number, r: number, col: Col = "saffron"): string {
  return path(c, `M${n(cx)} ${n(cy - r * 1.3)}C${n(cx + r * 0.15)} ${n(cy - r * 0.85)} ${n(cx + r * 1.1)} ${n(cy - r * 0.7)} ${n(cx + r * 1.0)} ${n(cy + r * 0.2)}C${n(cx + r * 0.9)} ${n(cy + r * 0.85)} ${n(cx + r * 0.3)} ${n(cy + r * 0.95)} ${n(cx)} ${n(cy + r * 0.95)}C${n(cx - r * 0.3)} ${n(cy + r * 0.95)} ${n(cx - r * 0.9)} ${n(cy + r * 0.85)} ${n(cx - r * 1.0)} ${n(cy + r * 0.2)}C${n(cx - r * 1.1)} ${n(cy - r * 0.7)} ${n(cx - r * 0.15)} ${n(cy - r * 0.85)} ${n(cx)} ${n(cy - r * 1.3)}Z`, col) + [-0.5, -0.2, 0.2, 0.5].map((f) => line(`M${n(cx + f * r * 0.2)} ${n(cy - r * 0.75)}Q${n(cx + f * r * 1.3)} ${n(cy + r * 0.1)} ${n(cx + f * r * 0.5)} ${n(cy + r * 0.9)}`, "brown", 2, 0.3)).join("") + line(`M${n(cx - r * 0.1)} ${n(cy + r * 0.95)}l${n(-r * 0.1)} ${n(r * 0.15)}M${n(cx + r * 0.1)} ${n(cy + r * 0.95)}l${n(r * 0.08)} ${n(r * 0.15)}`, "brown", 2.5) + gloss(cx - r * 0.5, cy - r * 0.1, r * 0.13, r * 0.28, 15, 0.36);
}
export function potato(c: Ctx, cx: number, cy: number, r: number, rot = 0): string {
  const rr = rng(`p${cx}`);
  let s = ell(c, 0, 0, r * 1.2, r * 0.85, "wheat") + ell(c, 0, 0, r * 1.2, r * 0.85, "brown", 'opacity=".28"');
  for (let i = 0; i < 6; i++) s += circ(c, (rr() - 0.5) * r * 1.6, (rr() - 0.5) * r * 1.0, r * 0.05, "brown", 'opacity=".6"');
  return at(cx, cy, rot, 1, s + gloss(-r * 0.5, -r * 0.3, r * 0.3, r * 0.12, -10, 0.3));
}
export function tomato(c: Ctx, cx: number, cy: number, r: number): string {
  return ell(c, cx, cy, r, r * 0.88, "tomato") + at(cx, cy - r * 0.8, 0, r / 60, path(c, "M0 6L-34 -4L-14 -8L-24 -28L-4 -14L0 -36L6 -14L28 -26L14 -6L36 -2Z", "leaf")) + gloss(cx - r * 0.45, cy - r * 0.25, r * 0.16, r * 0.3, 30, 0.4);
}
export function cucumber(c: Ctx, cx: number, cy: number, len: number, rot: number, col: Col = "leaf"): string {
  const rr = rng("cuc");
  let s = rect(c, -len / 2, -len * 0.13, len, len * 0.26, col, len * 0.13);
  for (let i = 0; i < 14; i++) s += circ(c, (rr() - 0.5) * len * 0.9, (rr() - 0.5) * len * 0.16, 2.6, "olive", 'opacity=".55"');
  return at(cx, cy, rot, 1, s + gloss(-len * 0.1, -len * 0.07, len * 0.3, len * 0.03, 0, 0.4));
}
export function lime(c: Ctx, cx: number, cy: number, r: number, col: Col = "leaf"): string {
  return at(cx, cy, -20, 1, path(c, `M${n(-r * 1.2)} 0Q${n(-r * 1.0)} ${n(-r * 0.15)} ${n(-r * 0.8)} ${n(-r * 0.3)}C${n(-r * 0.3)} ${n(-r * 0.95)} ${n(r * 0.3)} ${n(-r * 0.95)} ${n(r * 0.8)} ${n(-r * 0.3)}Q${n(r * 1.0)} ${n(-r * 0.15)} ${n(r * 1.2)} 0Q${n(r * 1.0)} ${n(r * 0.15)} ${n(r * 0.8)} ${n(r * 0.3)}C${n(r * 0.3)} ${n(r * 0.95)} ${n(-r * 0.3)} ${n(r * 0.95)} ${n(-r * 0.8)} ${n(r * 0.3)}Q${n(-r * 1.0)} ${n(r * 0.15)} ${n(-r * 1.2)} 0Z`, col) + gloss(-r * 0.3, -r * 0.4, r * 0.3, r * 0.08, 0, 0.4));
}

// ---------------------------------------------------------------- bakery
export function sangak(c: Ctx, cx: number, cy: number, w: number, h: number, rot = 0): string {
  const rr = rng("sangak");
  let s = path(c, `M${n(-w / 2)} ${n(-h * 0.35)}Q${n(-w * 0.2)} ${n(-h / 2)} ${n(w * 0.1)} ${n(-h * 0.48)}Q${n(w / 2)} ${n(-h * 0.5)} ${n(w / 2)} 0Q${n(w / 2)} ${n(h * 0.48)} ${n(w * 0.1)} ${n(h * 0.5)}Q${n(-w * 0.3)} ${n(h * 0.52)} ${n(-w / 2)} ${n(h * 0.3)}Q${n(-w * 0.55)} 0 ${n(-w / 2)} ${n(-h * 0.35)}Z`, "wheat");
  for (let i = 0; i < 46; i++) s += ell(c, (rr() - 0.5) * w * 0.86, (rr() - 0.5) * h * 0.8, 6 + rr() * 5, 4 + rr() * 3, "brown", 'opacity=".38"');
  for (let i = 0; i < 16; i++) s += circ(c, (rr() - 0.5) * w * 0.9, (rr() - 0.5) * h * 0.8, 2.2, "charcoal", 'opacity=".5"');
  return at(cx, cy, rot, 1, s + gloss(-w * 0.28, -h * 0.3, w * 0.16, h * 0.05, -6, 0.4));
}
export function barbari(c: Ctx, cx: number, cy: number, w: number, h: number, rot = 0): string {
  let s = ell(c, 0, 0, w / 2, h / 2, "wheat") + ell(c, 0, 0, w / 2 - 8, h / 2 - 8, "saffron", 'opacity=".5"');
  for (let i = -3; i <= 3; i++) s += line(`M${n(i * w * 0.115)} ${n(-h * 0.36 * Math.sqrt(1 - (i / 3.6) ** 2))}Q${n(i * w * 0.14)} 0 ${n(i * w * 0.115)} ${n(h * 0.36 * Math.sqrt(1 - (i / 3.6) ** 2))}`, "brown", 4, 0.42);
  const rr = rng("barb");
  for (let i = 0; i < 40; i++) s += ell(c, (rr() - 0.5) * w * 0.8, (rr() - 0.5) * h * 0.55, 2.6, 1.4, "cream", `transform="rotate(${Math.round(rr() * 180)})"`);
  return at(cx, cy, rot, 1, s + gloss(-w * 0.25, -h * 0.28, w * 0.14, h * 0.05, -8, 0.4));
}
export function lavash(c: Ctx, cx: number, cy: number, w: number, h: number, rot = 0): string {
  const rr = rng("lav");
  let s = rect(c, -w / 2, -h / 2, w, h, "cream", h * 0.18) + line(`M${n(-w / 2 + 12)} ${n(-h / 2 + 8)}Q0 ${n(-h / 2 + 3)} ${n(w / 2 - 12)} ${n(-h / 2 + 8)}`, "white", 3, 0.6);
  for (let i = 0; i < 18; i++) s += ell(c, (rr() - 0.5) * w * 0.85, (rr() - 0.5) * h * 0.75, 7 + rr() * 8, 3 + rr() * 3, "wheat", `opacity=".7" transform="rotate(${Math.round(rr() * 60 - 30)})"`);
  for (let i = 0; i < 6; i++) s += ell(c, (rr() - 0.5) * w * 0.8, (rr() - 0.5) * h * 0.7, 5, 3, "brown", 'opacity=".4"');
  return at(cx, cy, rot, 1, s);
}
export function lavashRoll(c: Ctx, cx: number, cy: number, len: number, r: number): string {
  return rect(c, cx - len / 2, cy - r, len, r * 2, "cream", r * 0.3) + ell(c, cx + len / 2, cy, r * 0.45, r, "cream") + ell(c, cx + len / 2, cy, r * 0.18, r * 0.55, "wheat") + line(`M${n(cx - len / 2 + 14)} ${n(cy - r * 0.5)}l${n(len - 40)} 0`, "wheat", 3, 0.6) + gloss(cx - len * 0.1, cy - r * 0.6, len * 0.3, r * 0.1, 0, 0.5);
}

// ---------------------------------------------------------------- eggs & meat
export function egg(c: Ctx, cx: number, cy: number, r: number, col: Col = "cream"): string {
  return ell(c, cx, cy, r * 0.78, r, col) + gloss(cx - r * 0.25, cy - r * 0.3, r * 0.14, r * 0.3, 20, 0.5);
}
export function eggCarton(c: Ctx, cx: number, base: number, w: number): string {
  const cell = w / 3;
  let s = path(c, `M${n(cx - w / 2)} ${n(base - 70)}L${n(cx + w / 2)} ${n(base - 70)}L${n(cx + w / 2 - 12)} ${n(base - 10)}L${n(cx - w / 2 + 12)} ${n(base - 10)}Z`, "wheat");
  for (let i = 0; i < 3; i++) s += egg(c, cx - w / 2 + cell * (i + 0.5), base - 96, 34, i === 1 ? "white" : "cream");
  for (let i = 0; i < 3; i++) s += egg(c, cx - w / 2 + cell * (i + 0.5) + 2, base - 78, 36, i === 0 ? "white" : "cream");
  s += path(c, `M${n(cx - w / 2 + 2)} ${n(base - 66)}L${n(cx + w / 2 - 2)} ${n(base - 66)}L${n(cx + w / 2 - 12)} ${n(base - 10)}L${n(cx - w / 2 + 12)} ${n(base - 10)}Z`, "wheat");
  for (let i = 1; i < 3; i++) s += line(`M${n(cx - w / 2 + cell * i)} ${n(base - 62)}l${n(i === 1 ? -3 : 3)} 44`, "brown", 3, 0.35);
  return s + rect(c, cx - w / 2 + 6, base - 72, w - 12, 8, "wheat", 3);
}
const fleck = (c: Ctx, x: number, y: number, s: number, rot: number): string => ell(c, x, y, s * 1.4, s * 0.45, "white", `opacity=".5" transform="rotate(${rot} ${n(x)} ${n(y)})"`);
export function cube(c: Ctx, x: number, y: number, s: number, col: Col = "tomato"): string {
  const top = `M${n(x)} ${n(y - s)}L${n(x + s)} ${n(y - s * 0.5)}L${n(x)} ${n(y)}L${n(x - s)} ${n(y - s * 0.5)}Z`;
  const l = `M${n(x - s)} ${n(y - s * 0.5)}L${n(x)} ${n(y)}L${n(x)} ${n(y + s)}L${n(x - s)} ${n(y + s * 0.5)}Z`;
  const r = `M${n(x)} ${n(y)}L${n(x + s)} ${n(y - s * 0.5)}L${n(x + s)} ${n(y + s * 0.5)}L${n(x)} ${n(y + s)}Z`;
  return path(c, l, col) + path(c, r, col) + dim(r, 0.22) + path(c, top, col) + lite(top, 0.22) + fleck(c, x - s * 0.5, y + s * 0.4, s * 0.12, 60) + fleck(c, x + s * 0.5, y + s * 0.2, s * 0.1, -60);
}
export function meatMound(c: Ctx, cx: number, cy: number, w: number, h: number): string {
  const rr = rng("grd");
  let s = path(c, `M${n(cx - w / 2)} ${n(cy)}C${n(cx - w * 0.5)} ${n(cy - h * 1.1)} ${n(cx + w * 0.5)} ${n(cy - h * 1.1)} ${n(cx + w / 2)} ${n(cy)}Z`, "tomato");
  for (let i = 0; i < 40; i++) {
    const u = rr() * 2 - 1, v = rr();
    if (v > Math.sqrt(Math.max(0, 1 - u * u)) * 0.85) continue;
    s += line(`M${n(cx + (u * w) / 2)} ${n(cy - v * h)}q${n(6)} ${n(-5)} ${n(12)} ${n(2)}`, rr() > 0.5 ? "plum" : "white", 3.5, 0.4);
  }
  return s + gloss(cx - w * 0.2, cy - h * 0.6, w * 0.12, h * 0.07, -20, 0.3);
}
export function drumstick(c: Ctx, cx: number, cy: number, s: number, rot: number, col: Col = "saffron"): string {
  return at(cx, cy, rot, s, rect(c, -8, 20, 16, 80, "white", 6) + circ(c, -10, 104, 13, "white") + circ(c, 10, 104, 13, "white") + path(c, "M-16 40C-70 -10 -70 -80 -10 -90C50 -96 80 -40 40 10C26 28 18 40 16 44Z", col) + path(c, "M-30 -70C-44 -40 -30 -10 0 0", "brown", 'opacity=".0"') + line("M-34 -60C-26 -78 -4 -86 14 -78", "brown", 4, 0.3) + gloss(-30, -45, 12, 28, 20, 0.4));
}
export function chickenWhole(c: Ctx, cx: number, cy: number, s: number): string {
  return at(cx, cy, 0, s, drumstick(c, -70, 80, 0.8, 40, "wheat") + drumstick(c, 70, 80, 0.8, -40, "wheat") + ell(c, 0, 0, 120, 92, "saffron") + path(c, "M-90 -30C-140 -40 -150 20 -100 30Z", "saffron") + path(c, "M90 -30C140 -40 150 20 100 30Z", "saffron") + ell(c, 0, -2, 82, 60, "wheat", 'opacity=".55"') + line("M-30 -40Q0 -10 30 -40", "brown", 5, 0.35) + gloss(-50, -45, 40, 16, -25, 0.45));
}
export function breast(c: Ctx, cx: number, cy: number, s: number, rot: number, col: Col = "wheat"): string {
  return at(cx, cy, rot, s, path(c, "M-90 10C-100 -60 -30 -88 30 -70C100 -48 110 20 60 50C20 74 -80 70 -90 10Z", col) + path(c, "M-50 -10C-20 -40 30 -30 50 0", "white", 'opacity=".0"') + line("M-60 0C-30 -40 30 -45 60 -5", "brown", 4, 0.28) + gloss(-35, -38, 36, 10, -18, 0.42));
}
export function strip(c: Ctx, cx: number, cy: number, len: number, rot: number): string {
  return at(cx, cy, rot, 1, path(c, `M${n(-len / 2)} 0C${n(-len / 2)} ${n(-22)} ${n(len * 0.3)} ${n(-26)} ${n(len / 2)} ${n(-8)}C${n(len / 2 + 8)} 4 ${n(len * 0.3)} 24 ${n(-len * 0.1)} 24C${n(-len / 2 + 10)} 24 ${n(-len / 2)} 14 ${n(-len / 2)} 0Z`, "wheat") + line(`M${n(-len * 0.3)} -6l${n(len * 0.5)} 2`, "brown", 3, 0.25) + gloss(-len * 0.2, -12, len * 0.18, 5, 0, 0.45));
}
export function fish(c: Ctx, cx: number, cy: number, s: number, rot = 0): string {
  const rr = rng("trout");
  let sp = "";
  for (let i = 0; i < 16; i++) sp += circ(c, -100 + rr() * 190, -30 + rr() * 40, 3 + rr() * 2.5, "charcoal", 'opacity=".55"');
  return at(cx, cy, rot, s, path(c, "M150 0C170 -40 200 -50 210 -50C200 -20 200 20 210 50C200 50 170 40 150 0Z", "olive") + path(c, "M-150 0C-110 -75 40 -85 160 0C40 85 -110 75 -150 0Z", "olive") + path(c, "M-140 12C-90 45 40 52 150 6C60 70 -90 68 -140 12Z", "cream") + line("M-120 8C-20 28 70 26 140 2", "tomato", 7, 0.7) + sp + circ(c, -112, -8, 11, "white") + circ(c, -110, -8, 6, "charcoal") + line("M-85 -35C-68 -8 -72 22 -88 44", "brown", 4, 0.4) + gloss(-30, -42, 70, 8, -4, 0.35));
}
export function lambLeg(c: Ctx, cx: number, cy: number, s: number, rot = 0): string {
  return at(cx, cy, rot, s, rect(c, 70, -14, 90, 28, "white", 12) + circ(c, 160, -14, 16, "white") + circ(c, 160, 14, 16, "white") + path(c, "M80 -16C60 -60 -20 -100 -90 -60C-150 -22 -140 50 -90 74C-30 100 40 70 80 16Z", "tomato") + path(c, "M-60 -30C-30 -50 20 -40 40 -10", "white", 'opacity=".0"') + line("M-90 -20C-60 -55 -10 -55 30 -25", "white", 7, 0.5) + line("M-96 20C-60 50 0 50 40 20", "white", 6, 0.35) + gloss(-65, -38, 24, 10, -25, 0.4));
}
export function steak(c: Ctx, cx: number, cy: number, s: number, rot = 0): string {
  return at(cx, cy, rot, s, path(c, "M-90 0C-96 -56 -20 -80 40 -66C100 -50 110 10 70 44C30 76 -84 60 -90 0Z", "tomato") + line("M-60 -10C-20 -40 30 -36 62 -6", "white", 7, 0.55) + line("M-40 20C0 40 40 34 62 14", "white", 6, 0.4) + gloss(-48, -42, 28, 8, -20, 0.4));
}

// ---------------------------------------------------------------- drinks & bits
export function teaGlass(c: Ctx, cx: number, base: number, s: number): string {
  return at(cx, base, 0, s, ell(c, 0, -2, 78, 14, "white") + ell(c, 0, -6, 62, 9, "cream") + path(c, "M-40 -170C-48 -140 -42 -112 -26 -92C-18 -80 -20 -30 -16 -14L16 -14C20 -30 18 -80 26 -92C42 -112 48 -140 40 -170Z", "white", 'opacity=".6"') + path(c, "M-37 -150C-44 -125 -38 -108 -24 -92C-17 -82 -18 -50 -15 -16L15 -16C18 -50 17 -82 24 -92C38 -108 44 -125 37 -150Z", "tomato") + path(c, "M-37 -150L37 -150C40 -140 41 -132 40 -125L-40 -125C-41 -132 -40 -140 -37 -150Z", "saffron") + ell(c, 0, -172, 40, 7, "white", 'opacity=".7"') + gloss(-24, -120, 5, 30, 4, 0.5) + rect(c, 54, -40, 24, 10, "white", 4));
}
