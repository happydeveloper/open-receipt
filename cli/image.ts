// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 사진 줄이기와 가리기. 브라우저의 캔버스가 하던 일(app/app/state/photo.ts)을 sharp로 한다.
 * 결과는 같은 규칙을 따른다: 긴 변 1600px 이하, 흰 바탕, 가림 상자는 검게, JPEG.
 * 서버가 받는 크기(MAX_PHOTO_CHARS)를 넘으면 넘지 않을 때까지 크기와 화질을 낮춘다.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fitWithin, type Box } from "@/lib/mask";
import { MAX_PHOTO_CHARS } from "@/lib/photos";

/** 올릴 수 있는 사진의 확장자 */
export const PHOTO_EXT = new Set([".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".avif", ".gif", ".tif", ".tiff"]);
export const isPhotoFile = (file: string) => PHOTO_EXT.has(path.extname(file).toLowerCase());
export const isPdfFile = (file: string) => path.extname(file).toLowerCase() === ".pdf";

/** "x,y,w,h" (0~1 비율)를 가림 상자로. 쓸 수 없으면 null. */
export function parseBox(text: string): Box | null {
  const n = text.split(",").map((v) => Number(v.trim()));
  if (n.length !== 4 || n.some((v) => !Number.isFinite(v))) return null;
  const [x, y, w, h] = n;
  if (x < 0 || y < 0 || w <= 0 || h <= 0 || x >= 1 || y >= 1 || x + w > 1.0001 || y + h > 1.0001) return null;
  return { x, y, w: Math.min(w, 1 - x), h: Math.min(h, 1 - y) };
}

/** 파일 옆의 `<파일>.mask.json`을 읽는다. [{x,y,w,h}, …] 또는 [[x,y,w,h], …]. 없으면 빈 목록, 형식이 틀리면 오류. */
export function sidecarBoxes(file: string): Box[] {
  let raw: string;
  try { raw = readFileSync(`${file}.mask.json`, "utf8"); } catch { return []; }
  let list: unknown;
  try { list = JSON.parse(raw); } catch { throw new Error(`${path.basename(file)}.mask.json을 읽지 못했습니다 (JSON 형식이 아님).`); }
  if (!Array.isArray(list)) throw new Error(`${path.basename(file)}.mask.json은 가림 상자의 목록이어야 합니다.`);
  return list.map((b: any) => {
    const box = parseBox(Array.isArray(b) ? b.join(",") : `${b?.x},${b?.y},${b?.w},${b?.h}`);
    if (!box) throw new Error(`${path.basename(file)}.mask.json에 쓸 수 없는 가림 상자가 있습니다. x,y,w,h는 0~1 사이 비율입니다.`);
    return box;
  });
}

/** 가림 상자를 픽셀 사각형으로. 브라우저와 같은 올림·내림이고, 사진 밖으로 나가지 않게 자른다. */
export function boxRects(boxes: Box[], w: number, h: number): { left: number; top: number; width: number; height: number }[] {
  const out: { left: number; top: number; width: number; height: number }[] = [];
  for (const b of boxes) {
    const left = Math.min(w - 1, Math.max(0, Math.floor(b.x * w)));
    const top = Math.min(h - 1, Math.max(0, Math.floor(b.y * h)));
    const width = Math.min(w - left, Math.ceil(b.w * w));
    const height = Math.min(h - top, Math.ceil(b.h * h));
    if (width > 0 && height > 0) out.push({ left, top, width, height });
  }
  return out;
}

async function loadSharp() {
  try {
    return (await import("sharp")).default;
  } catch {
    throw new Error("사진을 다루는 sharp 모듈을 불러오지 못했습니다. 저장소에서 npm install을 다시 실행해 주세요.");
  }
}
const dataUrl = (jpeg: Buffer) => `data:image/jpeg;base64,${jpeg.toString("base64")}`;
function bufferOf(src: string | Buffer): Buffer {
  if (Buffer.isBuffer(src)) return src;
  const m = src.match(/^data:[^;]+;base64,(.+)$/s);
  if (!m) throw new Error("이미지를 열지 못했습니다. 다른 사진을 선택해 주세요.");
  return Buffer.from(m[1], "base64");
}

/** 긴 변 max 이하로 줄이고 가림 상자를 덮어 JPEG로 만든다. */
async function draw(src: Buffer, boxes: Box[], max: number, quality: number): Promise<string> {
  const sharp = await loadSharp();
  try {
    // 사진기의 회전 정보를 먼저 적용한다. 가림 상자는 사람이 보는 방향 기준이다.
    const upright = await sharp(src, { failOn: "none" }).rotate().toBuffer({ resolveWithObject: true });
    const { w, h } = fitWithin(upright.info.width, upright.info.height, max);
    const rects = boxRects(boxes, w, h);
    const jpeg = await sharp(upright.data)
      .resize(w, h, { fit: "fill" })
      .flatten({ background: "#ffffff" })
      .composite(rects.map((r) => ({ input: { create: { width: r.width, height: r.height, channels: 3 as const, background: "#000000" } }, left: r.left, top: r.top })))
      .jpeg({ quality })
      .toBuffer();
    return dataUrl(jpeg);
  } catch (e: any) {
    if (String(e?.message).includes("sharp 모듈")) throw e;
    throw new Error("이미지를 열지 못했습니다. 다른 사진을 선택해 주세요.");
  }
}

/** 서버가 받는 크기를 넘는 사진을 넘지 않을 때까지 줄인다 (브라우저의 fitPhoto와 같은 단계). */
export async function fitPhoto(src: string): Promise<string> {
  if (src.length <= MAX_PHOTO_CHARS) return src;
  const buf = bufferOf(src);
  let out = src;
  for (const [max, quality] of [[1600, 72], [1400, 66], [1200, 60], [1000, 55], [800, 50], [640, 45]] as const) {
    out = await draw(buf, [], max, quality);
    if (out.length <= MAX_PHOTO_CHARS) break;
  }
  return out;
}

/** 사진을 줄이고 가림 상자를 덮은 JPEG(data URL)를 만든다. 상자가 없으면 줄이기만 한다 (원본 보관용). */
export async function makeMaskedImage(src: string | Buffer, boxes: Box[]): Promise<string> {
  return fitPhoto(await draw(bufferOf(src), boxes, 1600, 85));
}
