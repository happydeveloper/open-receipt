#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 열린영수증 CLI를 실행한다. cli/와 lib/의 TypeScript를 esbuild로 한 파일로 묶어 두고 (dist-cli/),
 * 소스가 바뀌었으면 다시 묶는다. 쓰는 법은 docs/CLI.md.
 */
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "dist-cli", "open-receipt.mjs");

/** 폴더 아래 소스 가운데 가장 늦게 바뀐 시각 */
function newest(dir) {
  let t = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) t = Math.max(t, newest(p));
    else if (/\.(ts|tsx)$/.test(e.name)) t = Math.max(t, statSync(p).mtimeMs);
  }
  return t;
}
const stale = !existsSync(out) || statSync(out).mtimeMs < Math.max(newest(path.join(root, "cli")), newest(path.join(root, "lib")), newest(path.join(root, "app", "app", "state")));
if (stale) {
  const { build } = await import("esbuild");
  await build({
    entryPoints: [path.join(root, "cli", "main.ts")], outfile: out, bundle: true, platform: "node", format: "esm", target: "node22",
    packages: "external", alias: { "@": root }, logLevel: "error", legalComments: "none",
  });
}
process.env.OPEN_RECEIPT_CLI_RUN = "1";
await import(pathToFileURL(out).href);
