/** 구조도(lib/system-map.ts)를 그릴 자리와 선의 모양을 계산한다. 화면과 테스트가 함께 쓴다. */
import { edgeLabel, type DEdge, type Diagram } from "./system-map";

export const NW = 160;
export const NH = 40;
export const PX = 236;
export const PY = 92;
export const PAD = 28;
/** 맨 윗줄 위로 휘는 선과 제자리 전이가 지나갈 자리 */
export const TOP = 54;
export const BOTTOM = 46;
export const LANE_H = 34;

export interface Box { id: string; x: number; y: number; w: number; h: number; cx: number; cy: number }
export interface Geo {
  id: string;
  /** SVG path */
  d: string;
  /** 선이 지나는 점들 (겹침 검사용) */
  pts: [number, number][];
  label: { x: number; y: number; w: number; text: string } | null;
  edge: DEdge;
}
export interface Layout {
  width: number;
  height: number;
  boxes: Record<string, Box>;
  edges: Geo[];
  lanes: { x: number; w: number; label: string }[];
}

/** 글자 너비 어림: 한글은 글자 크기만큼, 영문·숫자는 그 0.58배. */
export function textWidth(s: string, size: number): number {
  let w = 0;
  for (const ch of s) w += ch === " " ? 0.32 : ch.charCodeAt(0) > 0x2000 ? 1 : 0.58;
  return w * size;
}
export const LABEL_SIZE = 10.5;

const cubic = (p0: [number, number], p1: [number, number], p2: [number, number], p3: [number, number], t: number): [number, number] => {
  const u = 1 - t;
  return [u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0], u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]];
};
const sample = (p0: [number, number], p1: [number, number], p2: [number, number], p3: [number, number]) => Array.from({ length: 13 }, (_, i) => cubic(p0, p1, p2, p3, i / 12));

export function layout(d: Diagram): Layout {
  const top = TOP + (d.lanes ? LANE_H : 0);
  const cols = Math.max(...d.nodes.map((x) => x.col), (d.lanes?.length ?? 1) - 1) + 1;
  const rowsN = Math.max(...d.nodes.map((x) => x.row)) + 1;
  const boxes: Record<string, Box> = {};
  for (const x of d.nodes) {
    const bx = PAD + x.col * PX, by = top + x.row * PY;
    boxes[x.id] = { id: x.id, x: bx, y: by, w: NW, h: NH, cx: bx + NW / 2, cy: by + NH / 2 };
  }
  const at = (col: number, row: number) => d.nodes.some((x) => x.col === col && x.row === row);
  const pos = new Map(d.nodes.map((x) => [x.id, x]));

  const edges: Geo[] = d.edges.map((e) => {
    const A = boxes[e.from], B = boxes[e.to];
    const a = pos.get(e.from)!, b = pos.get(e.to)!;
    const dc = b.col - a.col, dr = b.row - a.row;
    const sx = Math.sign(dc) || 1, sy = Math.sign(dr) || 1;
    const text = edgeLabel(e);
    const lw = text ? textWidth(text, LABEL_SIZE) + 12 : 0;
    const lab = (x: number, y: number) => (text ? { x, y, w: lw, text } : null);
    const rev = d.edges.some((x) => x.id !== e.id && x.from === e.to && x.to === e.from);

    if (e.from === e.to) {
      const p0: [number, number] = [A.cx - 18, A.y], p3: [number, number] = [A.cx + 18, A.y];
      const p1: [number, number] = [A.cx - 46, A.y - 42], p2: [number, number] = [A.cx + 46, A.y - 42];
      return { id: e.id, edge: e, d: `M${p0} C${p1} ${p2} ${p3}`, pts: sample(p0, p1, p2, p3), label: lab(A.cx, A.y - 38) };
    }
    let route: string = e.route ?? "auto";
    if (route === "auto") {
      if (dr === 0) {
        let blocked = false;
        for (let c = Math.min(a.col, b.col) + 1; c < Math.max(a.col, b.col); c++) blocked ||= at(c, a.row);
        route = blocked ? "arc" : "h";
      } else if (dc === 0) {
        let blocked = false;
        for (let r = Math.min(a.row, b.row) + 1; r < Math.max(a.row, b.row); r++) blocked ||= at(a.col, r);
        route = blocked ? "side" : "v";
      } else route = Math.abs(dr) === 1 ? "slant" : "vh";
    }
    if (route === "arc" && dr !== 0) route = dc === 0 ? "side" : "slant";

    if (route === "h") {
      const y = A.cy + (rev ? (dc > 0 ? -9 : 9) : 0);
      const p: [number, number][] = [[dc > 0 ? A.x + A.w : A.x, y], [dc > 0 ? B.x : B.x + B.w, y]];
      // 이름표가 칸 사이보다 길면 노드 줄 위(되돌아오는 선은 아래)로 올린다.
      const fits = lw <= Math.abs(p[1][0] - p[0][0]) - 4;
      const ly = fits ? y : !rev || dc > 0 ? A.y - 11 : A.y + A.h + 11;
      return { id: e.id, edge: e, d: `M${p[0]} L${p[1]}`, pts: p, label: lab((p[0][0] + p[1][0]) / 2, ly) };
    }
    if (route === "v") {
      const x = A.cx + (rev ? (dr > 0 ? -16 : 16) : 0);
      const p: [number, number][] = [[x, dr > 0 ? A.y + A.h : A.y], [x, dr > 0 ? B.y : B.y + B.h]];
      return { id: e.id, edge: e, d: `M${p[0]} L${p[1]}`, pts: p, label: lab(x, (p[0][1] + p[1][1]) / 2 + (rev ? (dr > 0 ? -10 : 10) : 0)) };
    }
    if (route === "slant") {
      const off = rev ? (dr > 0 ? -12 : 12) : 0;
      const p: [number, number][] = [[A.cx + sx * A.w * 0.28 + off, dr > 0 ? A.y + A.h : A.y], [B.cx - sx * B.w * 0.28 + off, dr > 0 ? B.y : B.y + B.h]];
      const t = e.labelAt ?? (rev ? (dr > 0 ? 0.36 : 0.64) : 0.5);
      return { id: e.id, edge: e, d: `M${p[0]} L${p[1]}`, pts: p, label: lab(p[0][0] + (p[1][0] - p[0][0]) * t, p[0][1] + (p[1][1] - p[0][1]) * t) };
    }
    if (route === "arc" || route === "arc-down") {
      const up = route === "arc";
      const y = up ? A.y : A.y + A.h, k = up ? -46 : 46;
      const p0: [number, number] = [A.cx + sx * A.w * 0.25, y], p3: [number, number] = [B.cx - sx * B.w * 0.25, y];
      const p1: [number, number] = [p0[0] + sx * 24, y + k], p2: [number, number] = [p3[0] - sx * 24, y + k];
      return { id: e.id, edge: e, d: `M${p0} C${p1} ${p2} ${p3}`, pts: sample(p0, p1, p2, p3), label: lab((p0[0] + p3[0]) / 2, y + k * 0.75) };
    }
    if (route === "side") {
      const p0: [number, number] = [A.x + A.w, A.cy], p3: [number, number] = [B.x + B.w, B.cy];
      const p1: [number, number] = [p0[0] + 52, p0[1]], p2: [number, number] = [p3[0] + 52, p3[1]];
      return { id: e.id, edge: e, d: `M${p0} C${p1} ${p2} ${p3}`, pts: sample(p0, p1, p2, p3), label: lab(p0[0] + 39, (p0[1] + p3[1]) / 2) };
    }
    const r = 10;
    if (route === "hv") {
      const p0: [number, number] = [dc > 0 ? A.x + A.w : A.x, A.cy], p2: [number, number] = [B.cx, dr > 0 ? B.y : B.y + B.h];
      const c: [number, number] = [p2[0], p0[1]];
      const path = `M${p0} L${c[0] - r * sx},${c[1]} Q${c} ${c[0]},${c[1] + r * sy} L${p2}`;
      const horizontal = Math.abs(c[0] - p0[0]) >= Math.abs(p2[1] - c[1]);
      return { id: e.id, edge: e, d: path, pts: [p0, c, p2], label: horizontal ? lab((p0[0] + c[0]) / 2, c[1]) : lab(c[0], (c[1] + p2[1]) / 2) };
    }
    // vh: 위아래로 나가서 옆으로 들어간다.
    const p0: [number, number] = [A.cx, dr > 0 ? A.y + A.h : A.y], p2: [number, number] = [dc > 0 ? B.x : B.x + B.w, B.cy];
    const c: [number, number] = [p0[0], p2[1]];
    const path = `M${p0} L${c[0]},${c[1] - r * sy} Q${c} ${c[0] + r * sx},${c[1]} L${p2}`;
    const horizontal = Math.abs(p2[0] - c[0]) >= Math.abs(c[1] - p0[1]);
    return { id: e.id, edge: e, d: path, pts: [p0, c, p2], label: horizontal ? lab((c[0] + p2[0]) / 2, c[1]) : lab(c[0], (p0[1] + c[1]) / 2) };
  });

  return {
    width: PAD * 2 + (cols - 1) * PX + NW,
    height: top + (rowsN - 1) * PY + NH + BOTTOM,
    boxes,
    edges,
    lanes: (d.lanes ?? []).map((label, i) => ({ x: PAD + i * PX - (PX - NW) / 2, w: PX, label })),
  };
}

/** 그림의 잘못: 선이 남의 노드를 지나가거나, 선 이름표끼리 또는 이름표와 노드가 겹친다. */
export function layoutProblems(d: Diagram): string[] {
  const L = layout(d);
  const out: string[] = [];
  const inside = (b: Box, x: number, y: number, m = 3) => x > b.x + m && x < b.x + b.w - m && y > b.y + m && y < b.y + b.h - m;
  for (const g of L.edges) {
    // 꺾이는 선도 촘촘히 찍어 본다.
    const dense: [number, number][] = [];
    g.pts.forEach((p, i) => {
      const q = g.pts[i + 1];
      if (!q) return void dense.push(p);
      for (let t = 0; t < 1; t += 0.1) dense.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    });
    for (const b of Object.values(L.boxes)) {
      if (dense.some(([x, y]) => inside(b, x, y))) out.push(`${d.id}: 선 ${g.id}가 노드 ${b.id}를 지나갑니다`);
    }
    for (const [x, y] of dense) if (x < 0 || y < 0 || x > L.width || y > L.height) { out.push(`${d.id}: 선 ${g.id}가 그림 밖으로 나갑니다`); break; }
  }
  const labels = L.edges.filter((g) => g.label).map((g) => ({ id: g.id, x: g.label!.x - g.label!.w / 2, y: g.label!.y - 8, w: g.label!.w, h: 16 }));
  const hit = (p: { x: number; y: number; w: number; h: number }, q: { x: number; y: number; w: number; h: number }, m = 0) => p.x < q.x + q.w - m && q.x < p.x + p.w - m && p.y < q.y + q.h - m && q.y < p.y + p.h - m;
  labels.forEach((p, i) => {
    for (const q of labels.slice(i + 1)) if (hit(p, q)) out.push(`${d.id}: 이름표 ${p.id}와 ${q.id}가 겹칩니다`);
    for (const b of Object.values(L.boxes)) if (hit(p, b, 6)) out.push(`${d.id}: 이름표 ${p.id}가 노드 ${b.id}를 가립니다`);
    if (p.x < 0 || p.x + p.w > L.width) out.push(`${d.id}: 이름표 ${p.id}가 그림 밖으로 나갑니다`);
  });
  return out;
}
