// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 열린영수증 CLI의 진입점. 명령을 고르고, 이 기기의 저장소를 열고, 명령을 돌린 뒤 종료 코드를 정한다.
 *
 * CLI는 화면 없는 기기 하나다 (cli/device.ts). 웹 앱과 같은 lib 규칙을 쓰므로 같은 단체 공간에서 섞어 쓸 수 있다.
 * 쓰는 법과 출력 형식은 docs/CLI.md에 있다.
 */
import { SyncError } from "@/lib/sync-client";
import { GLOBAL, parseArgs, UsageError } from "./args";
import { backup, close, reopen, report } from "./commands/close";
import { add, approve, confirm, del, list, ret, show } from "./commands/records";
import { group, init, sync } from "./commands/setup";
import { share, sponsor } from "./commands/share";
import { upload } from "./commands/upload";
import type { Command } from "./context";
import { Device } from "./device";
import { EXIT, Out, type ExitCode } from "./output";
import { defaultHome, openStore, StoreBusyError } from "./store";

export const DEFAULT_SERVER = "https://open-receipt.org";
export const COMMANDS: Record<string, Command> = {
  init, group, sync, upload, add, list, show, confirm, approve, return: ret, delete: del, share, sponsor, close, reopen, report, backup,
};

const ORDER = ["init", "group", "sync", "upload", "add", "list", "show", "confirm", "approve", "return", "delete", "share", "sponsor", "close", "reopen", "report", "backup"];
export const mainHelp = () => `열린영수증 CLI — 화면 없는 기기 하나로, 웹 앱과 같은 단체 공간을 함께 씁니다.

쓰는 법
  open-receipt <명령> [옵션]

명령
${ORDER.map((n) => `  ${n.padEnd(9)}${COMMANDS[n].about}`).join("\n")}

모든 명령에 쓰는 옵션
  --space <이름>    이 기기 안의 공간 (기본 default). 공간마다 기록, 설정, 단체 공간 연결이 따로입니다.
  --home <폴더>     저장 위치 (기본 ~/.open-receipt, 환경 변수 OPEN_RECEIPT_HOME)
  --server <주소>   서버 (기본 ${DEFAULT_SERVER}, 환경 변수 OPEN_RECEIPT_SERVER)
  --json            표준 출력에 JSON만 냅니다. 여러 건이면 한 줄에 하나씩, 마지막 줄은 요약입니다. 안내와 경고는 표준 오류로 갑니다.
  --no-sync         기록을 바꾼 뒤 단체 공간과 바로 맞추지 않습니다 (나중에 sync)
  --quiet           진행 안내를 줄입니다
  --help            명령의 쓰는 법과 예시

종료 코드
  0 성공 · 1 일부 실패 · 2 사용법 오류 · 3 서버·네트워크 · 4 잠금·권한으로 막힘

처음 쓰기
  open-receipt init --org "다온 나눔모임" --name "김총무" --project "자원봉사자 워크숍"
  open-receipt group create
  open-receipt upload ./영수증 --memo "11월 워크숍"
  open-receipt confirm --all-drafts
  open-receipt close check && open-receipt close
  open-receipt sponsor on

자세한 설명: docs/CLI.md`;

/** 옵션과 그 값을 건너뛰고 첫 자리 인자(명령 이름)를 찾는다. */
function commandName(argv: string[]): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") return argv[i + 1];
    if (!a.startsWith("-")) return a;
    if (!a.includes("=") && GLOBAL.value.includes(a.slice(2))) i++;
  }
  return undefined;
}

export async function main(argv: string[]): Promise<ExitCode> {
  const name = commandName(argv);
  const wantsJson = argv.includes("--json");
  const fail = new Out(wantsJson);
  if (argv.includes("--version")) { process.stdout.write("open-receipt 0.1.0\n"); return EXIT.ok; }
  if (!name || name === "help") {
    const about = name === "help" ? COMMANDS[argv[argv.indexOf("help") + 1] ?? ""] : undefined;
    process.stdout.write(`${about ? about.help : mainHelp()}\n`);
    return name || argv.includes("--help") || argv.includes("-h") ? EXIT.ok : EXIT.usage;
  }
  const cmd = COMMANDS[name];
  if (!cmd) { fail.error(`모르는 명령입니다: ${name}. open-receipt --help로 명령 목록을 볼 수 있습니다.`); return EXIT.usage; }
  let store: ReturnType<typeof openStore> | null = null;
  try {
    const args = parseArgs(argv, cmd.spec);
    if (args.bool.help) { process.stdout.write(`${cmd.help}\n`); return EXIT.ok; }
    const out = new Out(!!args.bool.json, !!args.bool.quiet);
    const server = (args.value.server ?? process.env.OPEN_RECEIPT_SERVER ?? DEFAULT_SERVER).trim();
    if (!/^https?:\/\/[^\s/]+/.test(server)) throw new UsageError(`서버 주소를 읽지 못했습니다: ${server} (예: https://open-receipt.org)`);
    store = openStore(args.value.home ?? defaultHome(), args.value.space ?? "default");
    const dev = await new Device(store, server).load();
    if (!cmd.beforeInit && !dev.settings.onboarded) throw new UsageError(`"${args.value.space ?? "default"}" 공간을 아직 시작하지 않았습니다. open-receipt init --org … --name … --project … 로 시작하거나, group join으로 초대 링크에 참여하세요.`);
    return await cmd.run({ dev, out, args });
  } catch (e: any) {
    if (e instanceof UsageError) { fail.error(`${e.message}\n      쓰는 법: open-receipt ${name} --help`); return EXIT.usage; }
    if (e instanceof StoreBusyError) { fail.error(e.message); return EXIT.blocked; }
    if (e instanceof SyncError) { fail.error(e.message); return EXIT.network; }
    fail.error(String(e?.message ?? e));
    return EXIT.partial;
  } finally {
    store?.release();
  }
}

// 직접 실행했을 때만 돈다 (테스트는 main을 불러 쓴다).
if (process.env.OPEN_RECEIPT_CLI_RUN === "1") {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { process.stderr.write(`오류: ${e?.stack ?? e}\n`); process.exitCode = 1; });
}
