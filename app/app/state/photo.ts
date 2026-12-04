// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 사진 처리 도우미: 파일 읽기, 서버가 받는 크기로 줄이기, 가림 상자 덮기, 파일로 내려받기.
 * 상태를 갖지 않는다. 화면과 상태 모듈이 함께 쓴다.
 */
import { fitWithin, type Box } from "@/lib/mask";
import { MAX_PHOTO_CHARS } from "@/lib/photos";

export function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(new Error("파일을 읽지 못했습니다."));
    r.readAsDataURL(blob);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error("이미지를 열지 못했습니다. 다른 사진을 선택해 주세요."));
    img.src = src;
  });
}
/**
 * 사진이 서버가 받는 크기를 넘으면 넘지 않을 때까지 줄인다 (크기와 화질을 조금씩 낮춘다).
 * 무늬가 복잡한 사진은 1600px로 줄여도 한도를 넘는데, 그대로 두면 다른 기기와 후원자에게 전달되지 않는다.
 */
export async function fitPhoto(src: string): Promise<string> {
  if (src.length <= MAX_PHOTO_CHARS) return src;
  const img = await loadImage(src);
  let out = src;
  for (const [max, quality] of [[1600, 0.72], [1400, 0.66], [1200, 0.6], [1000, 0.55], [800, 0.5], [640, 0.45]] as const) {
    const { w, h } = fitWithin(img.naturalWidth, img.naturalHeight, max);
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d")!;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, w, h);
    g.drawImage(img, 0, 0, w, h);
    out = c.toDataURL("image/jpeg", quality);
    if (out.length <= MAX_PHOTO_CHARS) break;
  }
  return out;
}
/** 사진을 줄이고 가림 상자를 덮은 JPEG를 만든다. 상자가 없으면 줄이기만 한다(원본 보관용). 서버가 받는 크기를 넘지 않게 맞춘다. */
export const makeMaskedImage = async (src: string, boxes: Box[]) => fitPhoto(await drawMasked(src, boxes));
function drawMasked(src: string, boxes: Box[]): Promise<string> {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const { w, h } = fitWithin(img.naturalWidth, img.naturalHeight, 1600);
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const g = c.getContext("2d")!;
      g.fillStyle = "#fff";
      g.fillRect(0, 0, w, h);
      g.drawImage(img, 0, 0, w, h);
      g.fillStyle = "#000";
      for (const b of boxes) g.fillRect(Math.floor(b.x * w), Math.floor(b.y * h), Math.ceil(b.w * w), Math.ceil(b.h * h));
      res(c.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => rej(new Error("이미지를 열지 못했습니다. 다른 사진을 선택해 주세요."));
    img.src = src;
  });
}

export function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
