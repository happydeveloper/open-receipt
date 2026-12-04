// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 명령이 함께 쓰는 것: 명령의 모양, 기록 고르기, 사업 고르기, 바꾼 뒤의 자동 동기화.
 */
import { NoSpaceError, SyncError, type SyncResult } from "@/lib/sync-client";
import type { Expense } from "@/lib/types";
import { UsageError, type Parsed, type Spec } from "./args";
import type { Device } from "./device";
import { EXIT, type ExitCode, type Out } from "./output";

export interface Ctx {
  dev: Device;
  out: Out;
  args: Parsed;
}
export interface Command {
  spec: Spec;
  /** 한 줄 설명 */
  about: string;
  /** --help에 보일 쓰는 법과 예시 */
  help: string;
  /** 시작(init)하지 않은 기기에서도 되는 명령인지 */
  beforeInit?: boolean;
  run(ctx: Ctx): Promise<ExitCode>;
}

/** 꼭 있어야 하는 옵션 */
export function need(args: Parsed, name: string): string {
  const v = (args.value[name] ?? "").trim();
  if (!v) throw new UsageError(`--${name}이(가) 필요합니다.`);
  return v;
}

/** 어느 사업인지: --project, 없으면 설정의 첫 사업. 사업이 하나도 없으면 사용법 오류. */
export function pickProject(ctx: Ctx, required = true): string {
  const p = (ctx.args.value.project ?? "").trim() || ctx.dev.defaultProject;
  if (!p && required) throw new UsageError("어느 사업인지 알 수 없습니다. --project로 적어 주세요.");
  return p;
}

/** id로 기록 한 건을 찾는다. 앞이나 뒤 몇 글자만 적어도 하나로 정해지면 찾는다. */
export function findRecord(dev: Device, text: string): Expense {
  const t = text.trim();
  const exact = dev.list.find((e) => e.id === t);
  if (exact) return exact;
  const hits = t.length >= 4 ? dev.list.filter((e) => e.id.startsWith(t) || e.id.endsWith(t)) : [];
  if (hits.length === 1) return hits[0];
  throw new UsageError(hits.length > 1 ? `"${t}"에 맞는 기록이 ${hits.length}건입니다. id를 더 길게 적어 주세요.` : `그 기록이 이 기기에 없습니다: ${t}`);
}

export interface SyncSummary {
  synced: boolean;
  version?: number;
  news?: SyncResult["news"];
  failedUploads?: number;
  missingImages?: number;
  docUsage?: number;
  error?: string;
}
/** 동기화 결과를 사람이 읽는 줄로 */
export function syncLines(s: SyncResult): string[] {
  const lines: string[] = [];
  const n = s.news;
  if (n.added) lines.push(`${n.addedBy.length ? `${n.addedBy.slice(0, 3).join(", ")} 님이 올린 ` : ""}지출 ${n.added}건이 들어왔습니다.`);
  if (n.approved) lines.push(`${n.approvedBy.length ? `${n.approvedBy.slice(0, 3).join(", ")} 님이 ` : ""}${n.approved}건을 승인했습니다.`);
  if (n.returned) lines.push(`${n.returnedBy.length ? `${n.returnedBy.slice(0, 3).join(", ")} 님이 ` : ""}${n.returned}건을 되돌렸습니다. 사유를 확인해 주세요.`);
  if (s.failedUploads) lines.push(`사진 ${s.failedUploads}장을 올리지 못했습니다. 다른 기기와 후원자에게는 이 사진이 보이지 않습니다. 잠시 뒤 다시 동기화해 주세요.`);
  else if (s.docUsage > 0.8) lines.push(`단체 공간이 ${Math.round(s.docUsage * 100)}% 찼습니다. 끝난 사업의 기록은 백업한 뒤 지워 주세요.`);
  else if (s.missingImages) lines.push(`영수증 사진 ${s.missingImages}장은 아직 올라오지 않았습니다.`);
  return lines;
}
export const summaryOf = (s: SyncResult): SyncSummary => ({ synced: true, version: s.version, news: s.news, failedUploads: s.failedUploads, missingImages: s.missingImages, docUsage: s.docUsage });

/**
 * 기록이나 설정을 바꾼 뒤 부른다. 단체 공간에 이어져 있고 --no-sync가 아니면 바로 맞춘다.
 * 맞추지 못해도 바꾼 것은 이 기기에 남아 있으므로, 오류로 끝내지 않고 알리기만 한다 (종료 코드는 3).
 */
export async function autoSync(ctx: Ctx, opts: { mustExist?: boolean } = {}): Promise<{ sync: SyncSummary | null; code: ExitCode }> {
  const { dev, out, args } = ctx;
  if (!dev.meta.ws || args.bool["no-sync"]) return { sync: null, code: EXIT.ok };
  try {
    const s = (await dev.sync(opts))!;
    for (const l of syncLines(s)) out.note(l);
    return { sync: summaryOf(s), code: s.failedUploads ? EXIT.partial : EXIT.ok };
  } catch (e: any) {
    if (e instanceof NoSpaceError) throw e;
    const error = e instanceof SyncError ? e.message : `동기화하지 못했습니다: ${e?.message ?? e}`;
    out.warn(`${error} 바꾼 내용은 이 기기에 저장되어 있습니다. 나중에 open-receipt sync로 맞춰 주세요.`);
    return { sync: { synced: false, error }, code: EXIT.network };
  }
}
