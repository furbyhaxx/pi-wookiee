export interface ModelRef {
  provider: string;
  modelId: string;
}

export function parseModelRef(ref: string): ModelRef {
  const i = ref.indexOf("/");
  if (i <= 0 || i === ref.length - 1) {
    throw new Error(`invalid model ref: "${ref}" (expected "provider/model-id")`);
  }
  return { provider: ref.slice(0, i), modelId: ref.slice(i + 1) };
}

const DURATION_UNITS: Record<string, number> = { ms: 1, s: 1000, m: 60000, h: 3600000 };

export function parseDuration(value: string): number {
  const m = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h)$/.exec(value.trim());
  if (!m) throw new Error(`invalid duration: "${value}" (expected e.g. "2m", "500ms", "1.5h")`);
  return Math.round(parseFloat(m[1]) * DURATION_UNITS[m[2]]);
}

const SIZE_UNITS: Record<string, number> = {
  b: 1,
  kb: 1024,
  mb: 1024 * 1024,
  gb: 1024 * 1024 * 1024,
};

export function parseSize(value: string): number {
  const m = /^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)$/i.exec(value.trim());
  if (!m) throw new Error(`invalid size: "${value}" (expected e.g. "50KB", "2MB")`);
  return Math.round(parseFloat(m[1]) * SIZE_UNITS[m[2].toLowerCase()]);
}

export interface Dimensions {
  w: number;
  h: number;
}

export function parseDimensions(value: string): Dimensions {
  const m = /^(\d+)\s*x\s*(\d+)$/i.exec(value.trim());
  if (!m) throw new Error(`invalid dimensions: "${value}" (expected e.g. "2000x2000")`);
  return { w: parseInt(m[1], 10), h: parseInt(m[2], 10) };
}
