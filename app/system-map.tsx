"use client";

import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Selector } from "@astryxdesign/core/Selector";
import { Tab, TabList } from "@astryxdesign/core/TabList";
import { Table } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { useId, useState } from "react";
import { JOB_FLOW, KIND_LABEL, NAVIGATION, STATE_DIAGRAMS, nodeLabel, transitionsOf, type Diagram, type DiagramType, type NodeKind } from "@/lib/system-map";
import { LABEL_SIZE, NH, NW, layout, type Box } from "@/lib/system-map-layout";

type Hue = "green" | "blue" | "orange" | "purple" | "yellow" | "gray";
/** 도형의 색과 모양. 색은 모두 테마 토큰이다. */
const LOOK: Record<string, { hue: Hue; pill?: boolean }> = {
  "jobflow:event": { hue: "green", pill: true },
  "jobflow:method": { hue: "blue" },
  "jobflow:return": { hue: "orange" },
  "jobflow:message": { hue: "purple" },
  "navigation:screen": { hue: "green" },
  "navigation:api": { hue: "blue" },
  "navigation:process": { hue: "orange" },
  "navigation:data": { hue: "yellow" },
  "state:start": { hue: "gray", pill: true },
  "state:state": { hue: "green", pill: true },
  "state:process": { hue: "blue" },
  "state:event": { hue: "orange" },
  "state:end": { hue: "gray", pill: true },
};
const fill = (hue: Hue) => `var(--color-background-${hue})`;
const ink = (hue: Hue) => `var(--color-icon-${hue})`;
const LINE = "var(--color-text-secondary)";

/** 도형 왼쪽의 작은 표식. (x, y)는 표식의 가운데다. */
function Glyph({ type, kind, x, y }: { type: DiagramType; kind: NodeKind; x: number; y: number }) {
  const hue = LOOK[`${type}:${kind}`].hue;
  const s = { fill: "none", stroke: ink(hue), strokeWidth: 1.6 } as const;
  if (type === "state") {
    if (kind === "start") return <circle cx={x} cy={y} r={5} style={s} />;
    if (kind === "end") return <circle cx={x} cy={y} r={5.5} style={{ fill: ink(hue) }} />;
    if (kind === "event") return <polygon points={`${x - 6},${y} ${x - 3},${y - 5.5} ${x + 3},${y - 5.5} ${x + 6},${y} ${x + 3},${y + 5.5} ${x - 3},${y + 5.5}`} style={s} />;
    if (kind === "process") return <rect x={x - 6} y={y - 4.5} width={12} height={9} style={s} />;
    return <rect x={x - 7} y={y - 4.5} width={14} height={9} rx={4.5} style={s} />;
  }
  if (type === "navigation") {
    if (kind === "api") return <path d={`M${x - 3},${y - 4} L${x - 7},${y} L${x - 3},${y + 4} M${x + 3},${y - 4} L${x + 7},${y} L${x + 3},${y + 4}`} style={s} />;
    if (kind === "process") return <polygon points={`${x},${y - 6} ${x + 6},${y} ${x},${y + 6} ${x - 6},${y}`} style={s} />;
    if (kind === "data") return <path d={`M${x - 5},${y - 3} a5,2.4 0 1 0 10,0 a5,2.4 0 1 0 -10,0 v6 a5,2.4 0 0 0 10,0 v-6`} style={s} />;
    return <path d={`M${x - 6},${y - 5} h12 v10 h-12 z M${x - 6},${y - 1.5} h12`} style={s} />;
  }
  if (kind === "message") return <path d={`M${x - 7},${y - 5} h14 v10 h-14 z M${x - 7},${y - 5} l7,5.5 l7,-5.5`} style={s} />;
  return null;
}

function Shape({ type, kind, box, label }: { type: DiagramType; kind: NodeKind; box: Box; label: string }) {
  const look = LOOK[`${type}:${kind}`];
  const hasGlyph = type !== "jobflow" || kind === "message";
  return (
    <>
      <rect x={box.x} y={box.y} width={box.w} height={box.h} rx={look.pill ? box.h / 2 : 6} style={{ fill: fill(look.hue), stroke: ink(look.hue), strokeOpacity: 0.55, strokeWidth: 1.4 }} />
      {/* Return은 양쪽에 세로줄을 둔다 */}
      {kind === "return" ? <path d={`M${box.x + 8},${box.y} v${box.h} M${box.x + box.w - 8},${box.y} v${box.h}`} style={{ stroke: ink(look.hue), strokeOpacity: 0.55, strokeWidth: 1.4 }} /> : null}
      {hasGlyph ? <Glyph type={type} kind={kind} x={box.x + 20} y={box.cy} /> : null}
      <text x={hasGlyph ? box.x + 36 : box.cx} y={box.cy} textAnchor={hasGlyph ? "start" : "middle"} dominantBaseline="central" fontSize={12.5} fontWeight={600} style={{ fill: "var(--color-text-primary)" }}>{label}</text>
    </>
  );
}

/** 구조도 한 장을 SVG로 그린다. */
export function DiagramView({ d }: { d: Diagram }) {
  const uid = useId().replace(/[^A-Za-z0-9]/g, "");
  const L = layout(d);
  const tone = (t?: "ok" | "error") => (t === "ok" ? { bg: fill("green"), fg: "var(--color-text-green)" } : t === "error" ? { bg: fill("red" as Hue), fg: "var(--color-text-red)" } : { bg: "var(--color-background-surface)", fg: "var(--color-text-secondary)" });
  return (
    <VStack className="scroll-x diagram-canvas" data-testid="diagram" data-diagram={d.id}>
      <svg width={L.width} height={L.height} viewBox={`0 0 ${L.width} ${L.height}`} role="img" aria-label={`${d.title}. ${d.summary}`}>
        <defs>
          <pattern id={`dots-${uid}`} width={20} height={20} patternUnits="userSpaceOnUse"><circle cx={2} cy={2} r={1} style={{ fill: "var(--color-border-emphasized)" }} /></pattern>
          <marker id={`arrow-${uid}`} viewBox="0 0 10 10" refX={9} refY={5} markerWidth={7} markerHeight={7} orient="auto-start-reverse"><path d="M0,1 L9,5 L0,9 z" style={{ fill: LINE }} /></marker>
        </defs>
        <rect width={L.width} height={L.height} style={{ fill: "var(--color-background-body)" }} />
        <rect width={L.width} height={L.height} fill={`url(#dots-${uid})`} />
        {L.lanes.map((lane, i) => (
          <g key={lane.label}>
            {i > 0 ? <path d={`M${lane.x},0 V${L.height}`} style={{ stroke: "var(--color-border)" }} /> : null}
            <text x={lane.x + 14} y={22} fontSize={10.5} style={{ fill: "var(--color-text-secondary)" }}>{String(i + 1).padStart(2, "0")}</text>
            <text x={lane.x + 34} y={22} fontSize={12.5} fontWeight={600} style={{ fill: "var(--color-text-primary)" }}>{lane.label}</text>
          </g>
        ))}
        {L.lanes.length ? <path d={`M0,36 H${L.width}`} style={{ stroke: "var(--color-border)" }} /> : null}
        {L.edges.map((g) => (
          <path key={g.id} data-edge={g.id} d={g.d} strokeDasharray={g.edge.dashed ? "5 4" : undefined} markerEnd={`url(#arrow-${uid})`} markerStart={g.edge.back ? `url(#arrow-${uid})` : undefined} style={{ fill: "none", stroke: LINE, strokeWidth: 1.3 }} />
        ))}
        {d.nodes.map((x) => <g key={x.id} data-node={x.id}><Shape type={d.type} kind={x.kind} box={L.boxes[x.id]} label={x.label} /></g>)}
        {L.edges.map((g) => {
          if (!g.label) return null;
          const c = tone(g.edge.tone);
          return (
            <g key={g.id}>
              <rect x={g.label.x - g.label.w / 2} y={g.label.y - 8} width={g.label.w} height={16} rx={4} style={{ fill: c.bg }} />
              <text x={g.label.x} y={g.label.y} textAnchor="middle" dominantBaseline="central" fontSize={LABEL_SIZE} style={{ fill: c.fg }}>{g.label.text}</text>
            </g>
          );
        })}
      </svg>
    </VStack>
  );
}

/** 도형 종류와 개수. */
function Legend({ d }: { d: Diagram }) {
  return (
    <HStack gap={4} wrap="wrap" align="center" data-testid="diagram-legend">
      {KIND_LABEL[d.type].map(([kind, name, desc]) => {
        const count = d.nodes.filter((x) => x.kind === kind).length;
        const box: Box = { id: kind, x: 1, y: 1, w: 30, h: 18, cx: 16, cy: 10 };
        const look = LOOK[`${d.type}:${kind}`];
        return (
          <HStack key={kind} gap={1.5} align="center">
            <svg width={32} height={20} viewBox="0 0 32 20" aria-hidden="true">
              <rect x={box.x} y={box.y} width={box.w} height={box.h} rx={look.pill ? 9 : 4} style={{ fill: fill(look.hue), stroke: ink(look.hue), strokeOpacity: 0.55, strokeWidth: 1.2 }} />
              <Glyph type={d.type} kind={kind} x={16} y={10} />
            </svg>
            <Text type="supporting"><Text type="supporting" weight="semibold">{name}</Text> {count} · <Text type="supporting" color="secondary">{desc}</Text></Text>
          </HStack>
        );
      })}
    </HStack>
  );
}

/** 그림과 같은 내용을 표로. 화면 낭독기와 좁은 화면에서 그림 대신 읽는다. */
function Rows({ d }: { d: Diagram }) {
  if (d.type === "state") {
    const data = transitionsOf(d).map((t) => ({ id: t.id, from: nodeLabel(d, t.from), event: t.label, to: nodeLabel(d, t.to) }));
    return <Table idKey="id" data={data} density="compact" columns={[{ key: "from", header: "지금 상태" }, { key: "event", header: "이벤트" }, { key: "to", header: "다음 상태" }]} />;
  }
  if (d.type === "navigation") {
    const data = d.edges.flatMap((e) => [
      { id: e.id, from: nodeLabel(d, e.from), action: e.action ?? e.label ?? "", to: nodeLabel(d, e.to) },
      ...(e.back ? [{ id: `${e.id}:back`, from: nodeLabel(d, e.to), action: e.back, to: nodeLabel(d, e.from) }] : []),
    ]);
    return <Table idKey="id" data={data} density="compact" columns={[{ key: "from", header: "어디서" }, { key: "action", header: "버튼 또는 조건" }, { key: "to", header: "어디로" }]} />;
  }
  const order = [...d.nodes].sort((a, b) => a.row - b.row || a.col - b.col);
  const kinds = Object.fromEntries(KIND_LABEL.jobflow.map(([k, name]) => [k, name]));
  const data = order.map((x, i) => ({ id: x.id, no: String(i + 1), who: d.lanes?.[x.col] ?? "", what: x.label, kind: kinds[x.kind] ?? "", note: x.note ?? "" }));
  return <Table idKey="id" data={data} density="compact" verticalAlign="top" columns={[{ key: "no", header: "순서" }, { key: "who", header: "누가" }, { key: "what", header: "무엇을" }, { key: "kind", header: "종류" }, { key: "note", header: "설명" }]} />;
}

function Panel({ d }: { d: Diagram }) {
  return (
    <VStack gap={3} data-testid="diagram-panel">
      <VStack gap={1}>
        <Heading level={3}>{d.title}</Heading>
        <Text display="block">{d.summary}</Text>
        <Text type="supporting" color="secondary" display="block">{`도형 ${d.nodes.length}개 · 연결 ${d.edges.length}개${d.source ? ` · ${d.source}` : ""}`}</Text>
      </VStack>
      <DiagramView d={d} />
      <Legend d={d} />
      <VStack className="scroll-x wide-table"><Rows d={d} /></VStack>
    </VStack>
  );
}

/** 잡플로우, 화면 이동, 객체별 상태도를 탭으로 보여 준다. */
export function SystemMap({ initial = "jobflow" }: { initial?: DiagramType }) {
  const [tab, setTab] = useState<string>(initial);
  const [object, setObject] = useState(STATE_DIAGRAMS[0].id);
  const current = STATE_DIAGRAMS.find((x) => x.id === object) ?? STATE_DIAGRAMS[0];
  return (
    <Card>
      <VStack gap={4} data-testid="system-map">
        <TabList value={tab} onChange={setTab} hasDivider>
          <Tab value="jobflow" label="Job Flow" />
          <Tab value="navigation" label="Navigation" />
          <Tab value="state" label="State" />
        </TabList>
        {tab === "jobflow" ? <Panel d={JOB_FLOW} /> : null}
        {tab === "navigation" ? <Panel d={NAVIGATION} /> : null}
        {tab === "state" ? (
          <>
            <Selector id="state-object" label="객체" options={STATE_DIAGRAMS.map((x) => ({ value: x.id, label: x.title }))} value={object} onChange={(v) => { if (v) setObject(v); }} />
            <Panel d={current} />
          </>
        ) : null}
      </VStack>
    </Card>
  );
}
