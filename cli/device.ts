// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 화면 없는 기기. 웹 앱의 상태 모듈(app/app/state/use-records, use-ledger, use-workspace)이 하는 일을
 * 같은 순서와 같은 lib 규칙으로 한다. 그래서 CLI가 올린 기록은 브라우저의 기기가 올린 것과 구별되지 않는다.
 *
 *   persist(next)   기록을 바꾸는 단 하나의 길: 마감 잠금 → 변경 이력 → 시각 → 서명 → 기기 저장
 *   keep(settings)  설정을 바꾸는 길. 함께 쓰는 설정이 바뀌면 바꾼 시각을 적어 둔다
 *   sync()          단체 공간과 맞춘다: 받아서 합치고, 합친 것을 올린다 (후원자용 자료도 이때 올라간다)
 *   bury(ids)       지운 기록이 다른 기기에서 되살아나지 않게 삭제 기록을 남긴다
 *
 * 화면 문구는 여기 없다. 명령(cli/commands)이 결과 값을 받아 말을 정한다.
 */
import { normalizeCategories } from "@/lib/categories";
import { guardClosed, isClosed, normalizeClosings } from "@/lib/closing";
import { logEdits } from "@/lib/history";
import { appendEntry, auditRecord, createIdentity, diffEntries, loadLedger, mergeLedgers, saveLedger, type Audit, type Ledger, type LedgerState, type Problem } from "@/lib/ledger";
import type { ImageBag } from "@/lib/originals";
import { mapPhotos, MAX_PHOTO_CHARS, slotsOf } from "@/lib/photos";
import { EMPTY_SETTINGS, loadSettings, normalizeBudgets, saveSettings, type Settings } from "@/lib/settings";
import type { Actor, ApprovalPolicy } from "@/lib/status";
import { hydrateImages, loadExpenses, saveExpenses } from "@/lib/storage";
import { EMPTY_META, httpApi, loadMeta, saveMeta, SYNC_KEY, syncNow, type SyncApi, type SyncMeta, type SyncResult } from "@/lib/sync-client";
import { inviteCode, viewCode, viewerWorkspace, type Workspace } from "@/lib/sync-crypto";
import { touchChanged } from "@/lib/sync-merge";
import type { Expense } from "@/lib/types";
import { fitPhoto } from "./image";
import type { Store } from "./store";

/** 이름을 적지 않은 기기가 기록에 남기는 이름 (웹 앱과 같다) */
export const NO_NAME = "담당자";
export const lockedMsg = (p: string) => `${p} 사업은 마감되어 기록을 올리거나 고칠 수 없습니다. 고치려면 마감을 풀어 주세요 (open-receipt reopen --project "${p}").`;

/** 기준 주소를 붙인 fetch. lib의 httpApi는 "/api/…"로 부른다. */
export const serverFetch = (server: string): typeof fetch => (input: any, init?: any) => fetch(typeof input === "string" && input.startsWith("/") ? new URL(input, server) : input, init);

export interface PersistResult {
  /** 마감 잠금에 걸려 되돌린 변경 수 */
  blocked: number;
  projects: string[];
  /** 기기에 저장했는지 */
  saved: boolean;
}

export class Device {
  list: Expense[] = [];
  settings: Settings = EMPTY_SETTINGS;
  meta: SyncMeta = EMPTY_META;
  led: LedgerState = { me: null, ledger: {} };
  /** 마지막 동기화에서 받은 원장의 문제 */
  ledgerProblems: Problem[] = [];
  readonly server: string;
  readonly api: SyncApi;
  private fitted: ImageBag;

  constructor(readonly store: Store, server: string, api?: SyncApi) {
    this.server = server.replace(/\/+$/, "");
    this.api = api ?? httpApi(serverFetch(this.server));
    // 원본 보관함을 감싼 것: 서버로 올리려고 꺼낼 때, 너무 큰 원본은 줄여서 건넨다 (줄인 것으로 보관함도 바꾼다).
    const originals = store.originals;
    this.fitted = {
      ...originals,
      async get(id) {
        const have = await originals.get(id);
        if (!have || have.length <= MAX_PHOTO_CHARS) return have;
        try { const small = await fitPhoto(have); await originals.put(id, small); return small; } catch { return have; }
      },
    };
  }

  /** 기기 저장소에서 설정, 기록, 연결, 원장을 읽는다. 원장이 생기기 전부터 있던 기록은 지금 내용 그대로 서명해 둔다. */
  async load(): Promise<this> {
    const kv = this.store.kv;
    this.settings = loadSettings(kv);
    this.list = await hydrateImages(loadExpenses(kv) ?? [], this.store.masked);
    this.meta = loadMeta(kv);
    this.led = loadLedger(kv);
    if (!this.led.me && this.list.length) await this.sign([], this.list);
    return this;
  }

  /* ---------- 누구로서 하는가 (app/app/screens/actions.ts와 같은 규칙) ---------- */
  get SUBMITTER() { return this.settings.submitter || NO_NAME; }
  get APPROVER() { return (this.meta.ws || this.settings.role === "approver" ? this.settings.submitter : this.settings.approver) || this.settings.submitter || "승인자"; }
  get POLICY(): ApprovalPolicy { return { submitterApproves: this.settings.submitterApproves }; }
  get ME(): Actor { return { name: this.settings.submitter, role: this.settings.role === "approver" ? "approver" : "submitter", shared: !!this.meta.ws }; }
  lockOf(project: string | undefined) { return project && isClosed(this.settings.closed, project) ? lockedMsg(project) : ""; }
  /** 사업을 적지 않았을 때 쓰는 사업: 설정의 첫 사업 */
  get defaultProject() { return this.settings.projects[0] ?? ""; }
  get projects() { return [...new Set([...this.settings.projects, ...this.list.map((e) => e.project)].filter(Boolean))]; }

  /**
   * 기록에 찍을 지금 시각. 단체 공간을 쓰면 서버 시계에 맞춰 보정한다.
   * 기기마다 시계가 조금씩 달라서, 그대로 찍으면 시계가 빠른 기기의 수정이 늘 이긴다.
   */
  stampNow() { return new Date(Date.now() + (this.meta.ws ? this.meta.clockOffset ?? 0 : 0)).toISOString(); }
  private keepMeta(m: SyncMeta) { this.meta = m; saveMeta(this.store.kv, m); }

  /** 설정을 바꾼다. 함께 쓰는 설정이 바뀌었으면 바꾼 시각을 적어 둔다 (동기화가 더 새로운 쪽을 고른다). */
  keep(next: Settings): boolean {
    const prev = this.settings;
    const sharedChanged = prev.org !== next.org || prev.funder !== next.funder || prev.approver !== next.approver || prev.projects.join("|") !== next.projects.join("|") || prev.sponsorView !== next.sponsorView || prev.sponsorNames !== next.sponsorNames || prev.submitterApproves !== next.submitterApproves || JSON.stringify(prev.budgets) !== JSON.stringify(next.budgets) || JSON.stringify(prev.closed) !== JSON.stringify(next.closed) || prev.categories.join("|") !== next.categories.join("|");
    this.settings = next;
    const saved = saveSettings(this.store.kv, next);
    if (sharedChanged && this.meta.ws) this.keepMeta({ ...this.meta, sharedAt: this.stampNow() });
    return saved;
  }

  /** 기록이 바뀐 만큼 이 기기의 원장에 서명해 덧붙인다. 열쇠가 없으면 이때 만든다. */
  private async sign(prev: Expense[], next: Expense[]) {
    const inputs = await diffEntries(prev, next);
    if (!inputs.length) return;
    const me = this.led.me ?? await createIdentity();
    const who = { name: this.settings.submitter.trim(), role: this.settings.role === "approver" ? "approver" as const : "submitter" as const };
    let ledger = this.led.ledger;
    for (const input of inputs) ledger = await appendEntry(ledger, me, who, input);
    this.led = { me, ledger };
    saveLedger(this.store.kv, this.led);
  }

  /**
   * 기록을 바꾼다. system은 사진 크기를 다시 맞추는 것처럼 내용을 바꾸지 않는 내부 저장이고 마감 잠금을 따지지 않는다.
   * 마감된 사업을 건드리는 변경은 여기서 걸러 되돌리고, 몇 건이 막혔는지 돌려준다.
   */
  async persist(input: Expense[], system = false): Promise<PersistResult> {
    const prev = this.list;
    const guarded = system ? { list: input, blocked: 0, projects: [] as string[] } : guardClosed(prev, input, this.settings.closed);
    // 확정된 기록을 고쳤으면 무엇을 고쳤는지 이력에 남긴 뒤, 바뀐 기록에 시각을 찍는다.
    const at = this.stampNow();
    const next = touchChanged(prev, logEdits(prev, guarded.list, this.settings.submitter || NO_NAME, at), at);
    this.list = next;
    await this.sign(prev, next);
    const saved = saveExpenses(this.store.kv, next, this.store.masked);
    return { blocked: guarded.blocked, projects: guarded.projects, saved };
  }

  /** 지운 기록이 다른 기기에서 되살아나지 않도록 삭제 기록을 남긴다. 단체 공간을 쓰지 않으면 아무것도 하지 않는다. */
  bury(ids: string[]) {
    if (!this.meta.ws) return;
    const at = this.stampNow();
    this.keepMeta({ ...this.meta, tombstones: { ...this.meta.tombstones, ...Object.fromEntries(ids.map((id) => [id, at])) } });
  }

  /** 이 기기를 그 단체 공간에 잇는다. 앞의 연결 정보는 버린다. created면 공유 설정을 지금 정한 것으로 적는다. */
  link(ws: Workspace, created = false) { this.keepMeta({ ...EMPTY_META, ws, sharedAt: created ? new Date().toISOString() : "" }); }
  /** 이 기기의 연결을 끊는다. 기록은 이 기기에 남는다. */
  leave() { this.store.kv.removeItem(SYNC_KEY); this.meta = EMPTY_META; }

  /**
   * 단체 공간과 맞춘다. 받아서 합치고, 합친 것을 올린다.
   * mustExist: 서버에 공간이 없으면 만들지 않고 NoSpaceError (초대 링크로 참여한 뒤의 첫 동기화).
   */
  async sync(opts: { mustExist?: boolean } = {}): Promise<SyncResult | null> {
    const ws = this.meta.ws;
    if (!ws) return null;
    // 예전에 저장된 사진 가운데 서버가 받지 못할 만큼 큰 것은 올리기 전에 줄인다.
    const oversized = this.list.flatMap(slotsOf).filter((s) => (s.image?.length ?? 0) > MAX_PHOTO_CHARS);
    if (oversized.length) {
      const fitted = new Map<string, string>();
      for (const s of oversized) { try { fitted.set(s.key, await fitPhoto(s.image!)); } catch { /* 줄이지 못한 사진은 아래에서 실패로 센다 */ } }
      await this.persist(this.list.map((e) => mapPhotos(e, (img, key) => fitted.get(key) ?? img)), true);
    }
    const cur = this.list;
    const st = this.settings;
    const m = this.meta;
    const out = await syncNow(ws, {
      expenses: cur, tombstones: m.tombstones, uploaded: m.uploaded, sharedAt: m.sharedAt, ledger: this.led.ledger, version: m.version,
      shared: { org: st.org, projects: st.projects, funder: st.funder, approver: st.approver, sponsorView: st.sponsorView, sponsorNames: st.sponsorNames, submitterApproves: st.submitterApproves, budgets: st.budgets, closed: st.closed, categories: st.categories },
    }, this.api, undefined, this.fitted, opts.mustExist ? { mustExist: true } : {});
    if (out.changed) {
      // 두 기기의 수정이 섞인 기록은 어느 기기도 서명한 적 없는 내용이다. 합친 이 기기가 서명해 둔다.
      if (out.mergedIds.length) {
        const mixed = new Map(out.expenses.filter((e) => out.mergedIds.includes(e.id)).map((e) => [e.id, e]));
        await this.sign(cur, cur.map((e) => mixed.get(e.id) ?? e));
      }
      // 다른 기기에서 이미 거친 변경이라 마감 잠금과 이력을 다시 거치지 않는다.
      const nextSt: Settings = { ...st, ...out.shared, sponsorView: out.shared.sponsorView === true, sponsorNames: out.shared.sponsorNames === true, submitterApproves: out.shared.submitterApproves === true, budgets: normalizeBudgets(out.shared.budgets), closed: normalizeClosings(out.shared.closed), categories: out.shared.categories ? normalizeCategories(out.shared.categories) : st.categories, onboarded: true };
      this.list = out.expenses;
      saveExpenses(this.store.kv, out.expenses, this.store.masked);
      this.settings = nextSt;
      saveSettings(this.store.kv, nextSt);
    }
    // 이 기기가 방금 쓴 줄이 있을 수 있으니, 받은 원장을 지금 사본과 다시 합친다.
    this.led = { me: this.led.me, ledger: (await mergeLedgers(this.led.ledger, out.ledger)).ledger };
    saveLedger(this.store.kv, this.led);
    this.ledgerProblems = out.ledgerProblems;
    this.keepMeta({ ws, version: out.version, uploaded: out.uploaded, tombstones: out.tombstones, sharedAt: out.sharedAt, syncedAt: out.syncedAt, clockOffset: out.clockOffset });
    return out;
  }

  /* ---------- 링크 ---------- */
  get inviteLink() { return this.meta.ws ? `${this.server}/app#${inviteCode(this.meta.ws)}` : ""; }
  /** 후원자용 보기 링크: 구성원 열쇠에서 한 방향으로 만든 열쇠를 담는다. */
  async viewerLink() { return this.meta.ws ? `${this.server}/v#${viewCode(await viewerWorkspace(this.meta.ws))}` : ""; }

  /** 기록을 원장과 견준 결과 */
  audit(e: Expense): Promise<Audit> { return auditRecord(e, this.led.ledger, { submitterApproves: this.settings.submitterApproves }); }
  get ledger(): Ledger { return this.led.ledger; }
}
