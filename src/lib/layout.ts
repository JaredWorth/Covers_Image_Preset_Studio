export const OUT_W = 1200, OUT_H = 675;
/** White separator between straight panels. */
export const SEP = 5;
/** Mosaic gutter and corner radius. */
export const GAP = 12, RAD = 16;

/** 4-up bento templates as [x0, y0, x1, y1] fractions of the frame. */
export const MOSAICS: [number, number, number, number][][] = [
  [[0, 0, .5, .5], [.5, 0, 1, .5], [0, .5, .5, 1], [.5, .5, 1, 1]],
  [[0, 0, .58, .5], [.58, 0, 1, .5], [0, .5, .42, 1], [.42, .5, 1, 1]],
  [[0, 0, .42, .5], [.42, 0, 1, .5], [0, .5, .58, 1], [.58, .5, 1, 1]],
  [[0, 0, .5, .38], [.5, 0, 1, .62], [0, .38, .5, 1], [.5, .62, 1, 1]],
  [[0, 0, .5, .62], [.5, 0, 1, .38], [0, .62, .5, 1], [.5, .38, 1, 1]],
];

export interface Rect { x: number; y: number; w: number; h: number; radii?: number[] }
/** Focal point (0..1 of the source) and zoom for one slot. */
export interface View { fx: number; fy: number; z: number }
export const DEFAULT_VIEW: View = { fx: 0.5, fy: 0.5, z: 1 };

/** Slot rectangles in output px: n equal columns, or a mosaic (n = 4) with inner corners rounded. */
export function slotRects(n: number, mosaicIdx: number | null): Rect[] {
  if (n === 4 && mosaicIdx != null) {
    return MOSAICS[mosaicIdx].map(([a, b, c, d]) => {
      const x0 = Math.round(a * OUT_W) + (a > 0 ? GAP / 2 : 0), x1 = Math.round(c * OUT_W) - (c < 1 ? GAP / 2 : 0);
      const y0 = Math.round(b * OUT_H) + (b > 0 ? GAP / 2 : 0), y1 = Math.round(d * OUT_H) - (d < 1 ? GAP / 2 : 0);
      const L = a === 0, T = b === 0, R = c === 1, B = d === 1;
      return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, radii: [L || T ? 0 : RAD, R || T ? 0 : RAD, R || B ? 0 : RAD, L || B ? 0 : RAD] };
    });
  }
  const out: Rect[] = [];
  for (let i = 0; i < n; i++) out.push({ x: Math.round((i * OUT_W) / n), y: 0, w: Math.round(OUT_W / n), h: OUT_H });
  out[n - 1].w = OUT_W - out[n - 1].x;
  return out;
}

/** Source crop rect that covers `r`, honouring the slot's focal point and zoom. */
export function cropFor(img: HTMLImageElement, v: View, r: Rect) {
  const scale = Math.max(r.w / img.naturalWidth, r.h / img.naturalHeight) * v.z;
  const sw = Math.min(img.naturalWidth, r.w / scale);
  const sh = Math.min(img.naturalHeight, r.h / scale);
  const sx = Math.max(0, Math.min(img.naturalWidth - sw, v.fx * img.naturalWidth - sw / 2));
  const sy = Math.max(0, Math.min(img.naturalHeight - sh, v.fy * img.naturalHeight - sh / 2));
  return { sx, sy, sw, sh };
}
