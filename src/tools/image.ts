import { parseDimensions } from "../config/index.ts";

const IMAGE_EXT = /\.(jpe?g|png|gif|webp)$/i;
export function isImagePath(p: string): boolean {
  return IMAGE_EXT.test(p);
}

export interface ScaledImage {
  data: string; // base64
  mimeType: string;
  scaled: boolean;
}

/** Downscale an image to fit maxDims (e.g. "2000x2000"); returns base64. Requires sharp. */
export async function scaleImage(buf: Buffer, ext: string, maxDimsStr: string): Promise<ScaledImage> {
  const mimeType = ext.toLowerCase() === ".png" ? "image/png"
    : ext.toLowerCase() === ".gif" ? "image/gif"
    : ext.toLowerCase() === ".webp" ? "image/webp" : "image/jpeg";
  let max = { w: 2000, h: 2000 };
  try { max = parseDimensions(maxDimsStr); } catch { /* default */ }
  const sharp = (await import("sharp")).default;
  const img = sharp(buf);
  const meta = await img.metadata();
  const tooBig = (meta.width ?? 0) > max.w || (meta.height ?? 0) > max.h;
  if (!tooBig) return { data: buf.toString("base64"), mimeType, scaled: false };
  const out = await img.resize({ width: max.w, height: max.h, fit: "inside", withoutEnlargement: true }).toBuffer();
  return { data: out.toString("base64"), mimeType, scaled: true };
}
