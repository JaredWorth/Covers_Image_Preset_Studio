// Covers Image Preset 2025 — Lightroom/ACR preset translated to a pixel pipeline.
// Source: "Covers Image Preset 2025.xmp" (crs ProcessVersion 15.4)

type Band = 'red' | 'orange' | 'yellow' | 'green' | 'aqua' | 'blue' | 'purple' | 'magenta';
type Curve = [number, number][];

export const PRESET = {
  name: 'Covers Image Preset 2025',
  tone: { exposure: -0.09, contrast: 6, highlights: -2, shadows: 17, whites: 1, blacks: -13 },
  presence: { vibrance: 10, saturation: 1, sharpness: 40, sharpenRadius: 1.0, sharpenDetail: 25 },
  hue: { red: 25, orange: -3, yellow: 4, green: 7, aqua: 2, blue: -1, purple: 0, magenta: 0 } as Record<Band, number>,
  sat: { red: -17, orange: -7, yellow: -10, green: -23, aqua: -2, blue: -17, purple: 0, magenta: 0 } as Record<Band, number>,
  lum: { red: -7, orange: 12, yellow: 2, green: 0, aqua: 0, blue: -13, purple: 0, magenta: 0 } as Record<Band, number>,
  calibration: { redHue: 13, redSat: 13, greenHue: 27, greenSat: -25, blueHue: -15, blueSat: -7 },
  curves: {
    rgb: [[0, 28], [29, 40], [78, 84], [207, 202], [255, 247]] as Curve,
    red: [[0, 0], [43, 20], [113, 123], [178, 203], [255, 255]] as Curve,
    green: [[0, 0], [43, 22], [113, 123], [178, 203], [255, 255]] as Curve,
    blue: [[0, 0], [42, 23], [116, 122], [178, 203], [255, 255]] as Curve,
  },
};
type Preset = typeof PRESET;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const sToLin = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const linToS = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

// ---- monotone cubic spline through the XMP curve points -------------------
function curveLUT(points: Curve) {
  const xs = points.map(p => p[0] / 255);
  const ys = points.map(p => p[1] / 255);
  const n = xs.length;
  const dx: number[] = [], dy: number[] = [], m: number[] = [];
  for (let i = 0; i < n - 1; i++) { dx.push(xs[i + 1] - xs[i]); dy.push(ys[i + 1] - ys[i]); m.push(dy[i] / dx[i]); }
  const t = [m[0]];
  for (let i = 1; i < n - 1; i++) {
    if (m[i - 1] * m[i] <= 0) t.push(0);
    else t.push((m[i - 1] + m[i]) / 2);
  }
  t.push(m[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    const a = t[i] / m[i], b = t[i + 1] / m[i];
    const s = a * a + b * b;
    if (s > 9) { const f = 3 / Math.sqrt(s); t[i] = f * a * m[i]; t[i + 1] = f * b * m[i]; }
  }
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    let k = 0;
    while (k < n - 2 && x > xs[k + 1]) k++;
    const h = dx[k], u = (x - xs[k]) / h;
    const u2 = u * u, u3 = u2 * u;
    const v = (2 * u3 - 3 * u2 + 1) * ys[k] + (u3 - 2 * u2 + u) * h * t[k] +
      (-2 * u3 + 3 * u2) * ys[k + 1] + (u3 - u2) * h * t[k + 1];
    lut[i] = clamp01(v);
  }
  return lut;
}

// ---- basic tone panel as a single transfer curve -------------------------
function toneLUT(p: Preset) {
  const { exposure, contrast, highlights, shadows, whites, blacks } = p.tone;
  const gain = Math.pow(2, exposure);
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    let v = clamp01(linToS(sToLin(i / 255) * gain));
    // contrast: pivot at mid grey with soft shoulders
    const d = v - 0.5;
    v = clamp01(0.5 + d * (1 + contrast / 100) - (contrast / 100) * d * d * d * 1.6);
    // regional sliders, gaussian / ramp masks
    const mBlack = Math.pow(Math.max(0, 1 - v / 0.30), 2);
    const mShadow = Math.exp(-Math.pow((v - 0.24) / 0.22, 2));
    const mHigh = Math.exp(-Math.pow((v - 0.80) / 0.22, 2));
    const mWhite = Math.pow(Math.max(0, (v - 0.68) / 0.32), 2);
    v += (blacks / 100) * 0.30 * mBlack;
    v += (shadows / 100) * 0.26 * mShadow;
    v += (highlights / 100) * 0.26 * mHigh;
    v += (whites / 100) * 0.28 * mWhite;
    lut[i] = clamp01(v);
  }
  return lut;
}

// tone → per-channel curve → master curve, collapsed into one LUT per channel
function buildChannelLUTs(p: Preset) {
  const tone = toneLUT(p);
  const master = curveLUT(p.curves.rgb);
  const per = { r: curveLUT(p.curves.red), g: curveLUT(p.curves.green), b: curveLUT(p.curves.blue) };
  const out = {} as Record<'r' | 'g' | 'b', Float32Array>;
  for (const ch of ['r', 'g', 'b'] as const) {
    const lut = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const a = tone[i];
      const b = per[ch][Math.round(a * 255)];
      lut[i] = master[Math.round(b * 255)];
    }
    out[ch] = lut;
  }
  return out;
}

// ---- HSL colour mix (8 bands) + camera calibration folded in -------------
const BANDS: Band[] = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'];
const CENTERS = [0, 30, 60, 120, 195, 255, 290, 330];

function bandDeltas(p: Preset) {
  const hue = BANDS.map(b => p.hue[b]);
  const sat = BANDS.map(b => p.sat[b]);
  const lum = BANDS.map(b => p.lum[b]);
  const c = p.calibration;
  const add = (arr: number[], band: Band, v: number) => { arr[BANDS.indexOf(band)] += v; };
  // calibration primaries approximated as neighbouring-band hue/sat nudges
  add(hue, 'red', c.redHue * 0.30); add(hue, 'orange', c.redHue * 0.15);
  add(hue, 'green', c.greenHue * 0.30); add(hue, 'aqua', c.greenHue * 0.15);
  add(hue, 'blue', c.blueHue * 0.30); add(hue, 'aqua', c.blueHue * 0.15);
  add(sat, 'red', c.redSat * 0.40); add(sat, 'magenta', c.redSat * 0.20);
  add(sat, 'green', c.greenSat * 0.40); add(sat, 'yellow', c.greenSat * 0.20); add(sat, 'aqua', c.greenSat * 0.20);
  add(sat, 'blue', c.blueSat * 0.40); add(sat, 'purple', c.blueSat * 0.20);
  return {
    hue: hue.map(v => v * 0.26), // slider units → degrees
    sat: sat.map(v => v / 100),
    lum: lum.map(v => v / 100),
  };
}

function bandWeights(h: number, w: Float32Array) {
  for (let i = 0; i < 8; i++) w[i] = 0;
  for (let i = 0; i < 8; i++) {
    const c0 = CENTERS[i];
    const next = (i + 1) % 8;
    const c1 = i === 7 ? 360 : CENTERS[next];
    if (h >= c0 && h <= c1) {
      const t = (h - c0) / (c1 - c0);
      w[i] += 1 - t; w[next] += t;
      return;
    }
  }
  w[7] += 1;
}

function rgbToHsl(r: number, g: number, b: number, o: number[]) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0, s = 0;
  const d = max - min;
  if (d > 1e-6) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  o[0] = h; o[1] = s; o[2] = l;
}

function hue2rgb(p: number, q: number, t: number) {
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}

function hslToRgb(h: number, s: number, l: number, o: number[]) {
  h = ((h % 360) + 360) % 360 / 360;
  if (s <= 1e-6) { o[0] = o[1] = o[2] = l; return; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  o[0] = hue2rgb(p, q, h + 1 / 3); o[1] = hue2rgb(p, q, h); o[2] = hue2rgb(p, q, h - 1 / 3);
}

// ---- unsharp mask (3×3 gaussian, radius ≈ 1px) ---------------------------
function unsharp(data: Uint8ClampedArray, w: number, h: number, amount: number, threshold: number) {
  const n = w * h;
  const tmp = new Float32Array(n * 3);
  const blur = new Float32Array(n * 3);
  // horizontal [1,2,1]/4
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const x0 = x > 0 ? x - 1 : 0, x1 = x < w - 1 ? x + 1 : w - 1;
      const o = (row + x) * 3, a = (row + x0) * 4, b = (row + x) * 4, c = (row + x1) * 4;
      tmp[o] = (data[a] + 2 * data[b] + data[c]) * 0.25;
      tmp[o + 1] = (data[a + 1] + 2 * data[b + 1] + data[c + 1]) * 0.25;
      tmp[o + 2] = (data[a + 2] + 2 * data[b + 2] + data[c + 2]) * 0.25;
    }
  }
  // vertical [1,2,1]/4
  for (let y = 0; y < h; y++) {
    const y0 = y > 0 ? y - 1 : 0, y1 = y < h - 1 ? y + 1 : h - 1;
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 3, a = (y0 * w + x) * 3, b = o, c = (y1 * w + x) * 3;
      blur[o] = (tmp[a] + 2 * tmp[b] + tmp[c]) * 0.25;
      blur[o + 1] = (tmp[a + 1] + 2 * tmp[b + 1] + tmp[c + 1]) * 0.25;
      blur[o + 2] = (tmp[a + 2] + 2 * tmp[b + 2] + tmp[c + 2]) * 0.25;
    }
  }
  for (let p = 0; p < n; p++) {
    const i = p * 4, o = p * 3;
    for (let c = 0; c < 3; c++) {
      const v = data[i + c], diff = v - blur[o + c];
      if (diff > threshold || diff < -threshold) data[i + c] = v + diff * amount;
    }
  }
  return data;
}

export interface PresetOptions {
  /** 0..1 blend with the original. */
  intensity?: number;
  /** Multiplier on the preset's capture sharpening. */
  sharpen?: number;
  onProgress?: ((p: number) => void) | null;
}

/** Apply the Covers preset to an ImageData in place. */
export async function applyCoversPreset(imageData: ImageData, opts: PresetOptions = {}) {
  const intensity = opts.intensity == null ? 1 : opts.intensity;
  const onProgress = opts.onProgress;
  const { width: w, height: h, data } = imageData;
  if (intensity <= 0) return imageData;

  const luts = buildChannelLUTs(PRESET);
  const d = bandDeltas(PRESET);
  const vib = PRESET.presence.vibrance / 100;
  const sat = PRESET.presence.saturation / 100;
  const orig = new Uint8ClampedArray(data);

  const hsl = [0, 0, 0], rgb = [0, 0, 0], w8 = new Float32Array(8);
  const rows = Math.max(1, Math.floor(180000 / w));
  for (let y0 = 0; y0 < h; y0 += rows) {
    const yEnd = Math.min(h, y0 + rows);
    for (let y = y0; y < yEnd; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const r = luts.r[data[i]], g = luts.g[data[i + 1]], b = luts.b[data[i + 2]];
        rgbToHsl(r, g, b, hsl);
        let hh = hsl[0], ss = hsl[1], ll = hsl[2];
        if (ss > 0.01) {
          bandWeights(hh, w8);
          let dh = 0, ds = 0, dl = 0;
          for (let k = 0; k < 8; k++) {
            const wk = w8[k];
            if (wk) { dh += wk * d.hue[k]; ds += wk * d.sat[k]; dl += wk * d.lum[k]; }
          }
          hh += dh * ss;
          ss = clamp01(ss * (1 + ds));
          ll = clamp01(ll + dl * 0.5 * (1 - Math.abs(2 * ll - 1)));
        }
        ss = clamp01(ss * (1 + vib * (1 - ss)) * (1 + sat));
        hslToRgb(hh, ss, ll, rgb);
        data[i] = rgb[0] * 255; data[i + 1] = rgb[1] * 255; data[i + 2] = rgb[2] * 255;
      }
    }
    if (onProgress) onProgress(Math.min(0.9, yEnd / h * 0.9));
    await new Promise(res => setTimeout(res, 0));
  }

  // capture sharpening
  const amt = (PRESET.presence.sharpness / 100) * 2.2 * (opts.sharpen == null ? 1 : opts.sharpen);
  const thr = (100 - PRESET.presence.sharpenDetail) / 100 * 2;
  unsharp(data, w, h, amt, thr);

  if (intensity < 1) {
    for (let i = 0; i < data.length; i += 4) {
      data[i] = orig[i] + (data[i] - orig[i]) * intensity;
      data[i + 1] = orig[i + 1] + (data[i + 1] - orig[i + 1]) * intensity;
      data[i + 2] = orig[i + 2] + (data[i + 2] - orig[i + 2]) * intensity;
    }
  }
  if (onProgress) onProgress(1);
  return imageData;
}
