/**
 * Quantity take-off from an ASCII DXF (architectural / interior drawings).
 *
 * Measures what an estimator would: room areas and perimeters (closed
 * polylines, named by the room label inside them), totals of closed areas
 * and line lengths per layer, and how many times each block (door, window,
 * WC, light…) is placed. Works in drawing units and converts to metres from
 * the $INSUNITS header (or a unit the caller states).
 */

export interface Room { name: string; layer: string; area_m2: number; perimeter_m: number }
export interface Takeoff {
  unit: string; toMetre: number; unitSource: "header" | "given" | "guessed";
  rooms: Room[];
  layerAreas: Record<string, { count: number; area_m2: number; perimeter_m: number }>;
  layerLengths: Record<string, number>;
  blocks: Record<string, { count: number; layers: string[] }>;
  texts: string[];
}

const UNIT: Record<string, [string, number]> = {
  "1": ["inch", 0.0254], "2": ["foot", 0.3048], "4": ["mm", 0.001], "5": ["cm", 0.01], "6": ["m", 1],
};

type Pt = [number, number];
const shoelace = (p: Pt[]) => Math.abs(p.reduce((s, [x, y], i) => { const [x2, y2] = p[(i + 1) % p.length]; return s + x * y2 - x2 * y; }, 0)) / 2;
const perimeter = (p: Pt[], closed: boolean) => p.reduce((s, [x, y], i) => {
  if (!closed && i === p.length - 1) return s;
  const [x2, y2] = p[(i + 1) % p.length]; return s + Math.hypot(x2 - x, y2 - y);
}, 0);
const inside = ([x, y]: Pt, poly: Pt[]) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
const clean = (s: string) => s.replace(/\\P/gi, " ").replace(/\\[A-Za-z][^;\\{}]*;?/g, "").replace(/[{}]/g, "").replace(/\s+/g, " ").trim();

export function takeoffFromDxf(content: string, givenUnit?: string): Takeoff {
  const lines = content.split(/\r?\n/);
  let insunits: string | null = null;
  const polys: { layer: string; pts: Pt[]; closed: boolean }[] = [];
  const segs: { layer: string; len: number }[] = [];
  const texts: { text: string; at: Pt; layer: string }[] = [];
  const blocks: Record<string, { count: number; layers: Set<string> }> = {};

  let section = ""; let ent = ""; let layer = "0";
  let cur: Record<string, string[]> = {};
  const flush = () => {
    if (section !== "ENTITIES" || !ent) return;
    const g = (c: string) => cur[c] ?? [];
    const n = (c: string, i = 0) => Number(g(c)[i]);
    if (ent === "LWPOLYLINE") {
      const xs = g("10").map(Number), ys = g("20").map(Number);
      const pts: Pt[] = xs.map((x, i) => [x, ys[i]] as Pt).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
      const closed = (n("70") & 1) === 1 || (pts.length > 2 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-6);
      if (pts.length >= 2) polys.push({ layer, pts, closed });
    } else if (ent === "LINE") {
      const len = Math.hypot(n("11") - n("10"), n("21") - n("20"));
      if (Number.isFinite(len)) segs.push({ layer, len });
    } else if (ent === "TEXT" || ent === "MTEXT") {
      const t = clean([...g("3"), ...g("1")].join(""));
      if (t) texts.push({ text: t, at: [n("10"), n("20")], layer });
    } else if (ent === "INSERT") {
      const name = (g("2")[0] ?? "").trim();
      if (name && !name.startsWith("*")) {
        blocks[name] ??= { count: 0, layers: new Set() };
        blocks[name].count++; blocks[name].layers.add(layer);
      }
    }
  };

  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = lines[i].trim(); const value = (lines[i + 1] ?? "").trim();
    if (code === "9" && value === "$INSUNITS") { insunits = (lines[i + 3] ?? "").trim(); continue; }
    if (code === "0") {
      flush();
      ent = value; layer = "0"; cur = {};
      if (value === "ENDSEC") section = "";
      continue;
    }
    if (code === "2" && ent === "SECTION") { section = value; continue; }
    if (code === "8") layer = value;
    (cur[code] ??= []).push(value);
  }
  flush();

  // Units: header → caller → guess from size of the drawing
  let unit = "mm"; let toMetre = 0.001; let unitSource: Takeoff["unitSource"] = "guessed";
  if (givenUnit && Object.values(UNIT).some(([u]) => u === givenUnit)) {
    [unit, toMetre] = Object.values(UNIT).find(([u]) => u === givenUnit)!; unitSource = "given";
  } else if (insunits && UNIT[insunits]) {
    [unit, toMetre] = UNIT[insunits]; unitSource = "header";
  } else {
    const maxDim = Math.max(0, ...polys.flatMap((p) => p.pts.flatMap(([x, y]) => [Math.abs(x), Math.abs(y)])));
    if (maxDim > 0 && maxDim < 500) { unit = "m"; toMetre = 1; }      // a building plan under 500 units across is in metres
  }
  const a2 = toMetre * toMetre;

  const isRoomLayer = (l: string) => /room|area|space|zone|carpet|floor|a-area|rm/i.test(l);
  const closed = polys.filter((p) => p.closed && p.pts.length >= 3);
  const roomPolys = closed.filter((p) => isRoomLayer(p.layer));
  const candidates = roomPolys.length ? roomPolys : [];
  const rooms: Room[] = [];
  candidates.forEach((p, idx) => {
    const label = texts.find((t) => inside(t.at, p.pts) && !/^\d+(\.\d+)?\s*(m2|m²|sq|sqm|sft|mm)?$/i.test(t.text));
    rooms.push({ name: label?.text ?? `Room ${idx + 1}`, layer: p.layer, area_m2: +(shoelace(p.pts) * a2).toFixed(2), perimeter_m: +(perimeter(p.pts, true) * toMetre).toFixed(2) });
  });

  const layerAreas: Takeoff["layerAreas"] = {};
  for (const p of closed) {
    const e = (layerAreas[p.layer] ??= { count: 0, area_m2: 0, perimeter_m: 0 });
    e.count++; e.area_m2 += shoelace(p.pts) * a2; e.perimeter_m += perimeter(p.pts, true) * toMetre;
  }
  Object.values(layerAreas).forEach((e) => { e.area_m2 = +e.area_m2.toFixed(2); e.perimeter_m = +e.perimeter_m.toFixed(2); });

  const layerLengths: Record<string, number> = {};
  for (const s of segs) layerLengths[s.layer] = (layerLengths[s.layer] ?? 0) + s.len * toMetre;
  for (const p of polys.filter((x) => !x.closed)) layerLengths[p.layer] = (layerLengths[p.layer] ?? 0) + perimeter(p.pts, false) * toMetre;
  Object.keys(layerLengths).forEach((k) => { layerLengths[k] = +layerLengths[k].toFixed(2); });

  return {
    unit, toMetre, unitSource, rooms, layerAreas, layerLengths,
    blocks: Object.fromEntries(Object.entries(blocks).map(([k, v]) => [k, { count: v.count, layers: [...v.layers] }])),
    texts: [...new Set(texts.map((t) => t.text))],
  };
}

/** Plain-text report the AI turns into BOQ lines. */
export function takeoffToText(t: Takeoff, maxChars = 14000): string {
  const out: string[] = [];
  out.push(`DRAWING UNITS: ${t.unit} (${t.unitSource === "header" ? "from the file header" : t.unitSource === "given" ? "stated by the user" : "guessed — quantities need checking"})`);
  out.push("\nROOMS (measured from closed outlines; name, area m², perimeter m)");
  out.push(t.rooms.length ? t.rooms.map((r) => `${r.name} | ${r.area_m2} m² | ${r.perimeter_m} m | layer ${r.layer}`).join("\n") : "(no room outlines found)");
  if (t.rooms.length) out.push(`TOTAL ROOM AREA: ${t.rooms.reduce((s, r) => s + r.area_m2, 0).toFixed(2)} m²`);
  out.push("\nCLOSED AREAS BY LAYER (count, area m², perimeter m)");
  out.push(Object.entries(t.layerAreas).map(([l, e]) => `${l}: ${e.count} | ${e.area_m2} m² | ${e.perimeter_m} m`).join("\n") || "(none)");
  out.push("\nLINE LENGTHS BY LAYER (m)");
  out.push(Object.entries(t.layerLengths).sort((a, b) => b[1] - a[1]).map(([l, m]) => `${l}: ${m} m`).join("\n") || "(none)");
  out.push("\nBLOCKS PLACED (name: count, layers)");
  out.push(Object.entries(t.blocks).sort((a, b) => b[1].count - a[1].count).map(([b, v]) => `${b}: ${v.count} (${v.layers.join(", ")})`).join("\n") || "(none)");
  out.push("\nTEXT ON THE DRAWING (schedules, notes, labels)");
  out.push(t.texts.join("\n"));
  return out.join("\n").slice(0, maxChars);
}
