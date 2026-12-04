// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 명령줄 인자 해석. 명령마다 받는 옵션을 적어 두고, 모르는 옵션은 받지 않는다 (오타가 조용히 무시되지 않게).
 *
 *   --이름 값, --이름=값   값 옵션. multi에 적은 것은 여러 번 쓸 수 있다
 *   --이름                 켜고 끄는 옵션
 *   --                     이 뒤는 모두 자리 인자 (파일 이름이 "-"로 시작할 때)
 */
/** 사용법이 틀렸다 (종료 코드 2) */
export class UsageError extends Error {}

export interface Spec {
  /** 켜고 끄는 옵션 */
  bool?: string[];
  /** 값을 받는 옵션 */
  value?: string[];
  /** 여러 번 쓸 수 있는 값 옵션 */
  multi?: string[];
}
export interface Parsed {
  _: string[];
  bool: Record<string, boolean>;
  value: Record<string, string>;
  multi: Record<string, string[]>;
}

/** 모든 명령이 함께 받는 옵션 */
export const GLOBAL: Required<Spec> = { bool: ["json", "no-sync", "help", "quiet"], value: ["home", "space", "server"], multi: [] };

export function parseArgs(argv: string[], spec: Spec = {}): Parsed {
  const bool = new Set([...GLOBAL.bool, ...(spec.bool ?? [])]);
  const value = new Set([...GLOBAL.value, ...(spec.value ?? [])]);
  const multi = new Set(spec.multi ?? []);
  const out: Parsed = { _: [], bool: {}, value: {}, multi: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") { out._.push(...argv.slice(i + 1)); break; }
    if (a === "-h") { out.bool.help = true; continue; }
    if (!a.startsWith("--") || a === "-") { out._.push(a); continue; }
    const eq = a.indexOf("=");
    const name = a.slice(2, eq < 0 ? undefined : eq);
    if (bool.has(name)) {
      if (eq >= 0) throw new UsageError(`--${name}은(는) 값을 받지 않습니다.`);
      out.bool[name] = true;
      continue;
    }
    if (!value.has(name) && !multi.has(name)) throw new UsageError(`모르는 옵션입니다: --${name}`);
    const v = eq >= 0 ? a.slice(eq + 1) : argv[++i];
    if (v === undefined) throw new UsageError(`--${name}에 값이 필요합니다.`);
    if (multi.has(name)) (out.multi[name] ??= []).push(v);
    else out.value[name] = v;
  }
  return out;
}
