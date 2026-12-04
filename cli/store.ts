// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * CLI의 기기 저장소. 브라우저의 localStorage와 IndexedDB 자리를 파일이 맡는다.
 *
 *   <home>/<space>/kv.json      글 저장소 (기록, 설정, 연결 정보, 서명 원장과 기기 열쇠)
 *   <home>/<space>/masked/      가린 사진
 *   <home>/<space>/originals/   원본 사진. 이 기기와 단체 구성원에게만 있다
 *   <home>/<space>/lock         같은 공간을 두 CLI가 동시에 쓰지 못하게 하는 잠금
 *
 * 열쇠가 들어 있으므로 폴더는 0700, 파일은 0600으로 만든다.
 * 글 저장소는 임시 파일에 쓴 뒤 이름을 바꿔, 쓰다가 끊겨도 앞의 내용이 남는다.
 * lib/storage.ts의 KV, lib/originals.ts의 ImageBag과 같은 모양이라 lib의 규칙이 그대로 쓴다.
 */
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { ImageBag } from "@/lib/originals";
import type { KV } from "@/lib/storage";

/** 잠금이나 권한 때문에 저장소를 열지 못했다 (종료 코드 4) */
export class StoreBusyError extends Error {}

export const defaultHome = () => process.env.OPEN_RECEIPT_HOME || path.join(homedir(), ".open-receipt");
/** 공간 이름으로 쓸 수 있는 글자. 폴더 이름이 되므로 좁게 받는다. */
export const SPACE_NAME = /^[A-Za-z0-9가-힣][A-Za-z0-9가-힣._-]{0,39}$/;

function writeAtomic(file: string, text: string) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, file);
}

/** 파일 하나에 든 글 저장소. 바꿀 때마다 파일에 쓴다. */
export class FileKV implements KV {
  private data: Record<string, string> = {};
  constructor(private file: string) {
    if (existsSync(file)) {
      try {
        const d = JSON.parse(readFileSync(file, "utf8"));
        if (d && typeof d === "object") this.data = d;
      } catch {
        throw new Error(`저장소 파일을 읽지 못했습니다: ${file}. 파일이 깨졌으면 백업에서 되살려 주세요.`);
      }
    }
  }
  getItem(k: string): string | null { return Object.prototype.hasOwnProperty.call(this.data, k) ? this.data[k] : null; }
  setItem(k: string, v: string): void { this.data[k] = v; this.flush(); }
  removeItem(k: string): void { if (k in this.data) { delete this.data[k]; this.flush(); } }
  keys(): string[] { return Object.keys(this.data); }
  private flush() { writeAtomic(this.file, JSON.stringify(this.data)); }
}

/** 사진 이름을 파일 이름으로. 기록 id와 자료 id만 오지만, 길을 벗어나는 글자는 바꿔 둔다. */
const fileOf = (dir: string, id: string) => path.join(dir, encodeURIComponent(id).replace(/\./g, "%2E"));

/** 폴더 하나에 사진을 파일로 두는 보관함. put은 돌아오기 전에 파일에 다 쓴다 (lib가 기다리지 않고 부르는 곳이 있다). */
export function fileBag(dir: string): ImageBag {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return {
    get: async (id) => { try { return readFileSync(fileOf(dir, id), "utf8"); } catch { return null; } },
    put: async (id, data) => { writeAtomic(fileOf(dir, id), data); },
    del: async (id) => { rmSync(fileOf(dir, id), { force: true }); },
  };
}

export interface Store {
  dir: string;
  kv: FileKV;
  masked: ImageBag;
  originals: ImageBag;
  /** 잠금을 푼다. 끝날 때 꼭 부른다 */
  release(): void;
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e: any) { return e?.code === "EPERM"; } };

/** 공간의 저장소를 연다. 다른 CLI가 쓰고 있으면 StoreBusyError. */
export function openStore(home: string, space: string): Store {
  if (!SPACE_NAME.test(space)) throw new Error(`공간 이름은 글자, 숫자, ".", "_", "-"로 40자까지 쓸 수 있습니다: ${space}`);
  const dir = path.join(home, space);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  } catch (e: any) {
    throw new StoreBusyError(`저장 폴더를 만들지 못했습니다: ${dir} (${e?.code ?? e?.message})`);
  }
  const lock = path.join(dir, "lock");
  for (let attempt = 0; ; attempt++) {
    try {
      const fd = openSync(lock, "wx", 0o600);
      writeSync(fd, String(process.pid));
      closeSync(fd);
      break;
    } catch (e: any) {
      if (e?.code !== "EEXIST") throw new StoreBusyError(`저장 폴더에 쓸 수 없습니다: ${dir} (${e?.code ?? e?.message})`);
      const pid = Number((() => { try { return readFileSync(lock, "utf8"); } catch { return ""; } })());
      // 잠근 프로세스가 이미 없으면 남은 잠금이다. 한 번 지우고 다시 잡는다.
      if (attempt === 0 && (!pid || !alive(pid))) { rmSync(lock, { force: true }); continue; }
      throw new StoreBusyError(`다른 open-receipt 명령이 "${space}" 공간을 쓰고 있습니다 (pid ${pid || "?"}). 끝난 뒤 다시 실행해 주세요.`);
    }
  }
  let released = false;
  const release = () => { if (!released) { released = true; rmSync(lock, { force: true }); } };
  try {
    return { dir, kv: new FileKV(path.join(dir, "kv.json")), masked: fileBag(path.join(dir, "masked")), originals: fileBag(path.join(dir, "originals")), release };
  } catch (e) {
    release();
    throw e;
  }
}
