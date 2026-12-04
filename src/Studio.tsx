import { Component, createRef, type ChangeEvent, type CSSProperties, type DragEvent, type PointerEvent as ReactPointerEvent } from 'react';
import {
  ArrowsClockwise, ArrowsHorizontal, Columns, Crop, Crosshair, DownloadSimple, MagnifyingGlassPlus,
  PlusCircle, Rows, Shuffle, Square, SquaresFour, UploadSimple, X,
} from '@phosphor-icons/react';
import { applyCoversPreset } from './lib/coversPreset';
import { cropFor, DEFAULT_VIEW, MOSAICS, OUT_H, OUT_W, SEP, slotRects, type Rect, type View } from './lib/layout';
import coversIcon from './assets/covers-icon.svg';
import coversWordmark from './assets/covers-wordmark.svg';
import lockupUrl from './assets/covers-logo-lockup.svg';
import landingBg from './assets/landing-bg.webp';
import mosaicBgUrl from './assets/mosaic-bg.png';

// Preset strength and sharpening multiplier, fixed at the design's defaults (no UI for them).
const STRENGTH = 100, SHARPEN = 140;

type Mode = 'before' | 'split' | 'after';
type Slot = HTMLImageElement | 'pending' | null;

interface State {
  mode: Mode; layout: number; split: number; dragging: boolean; cropMode: boolean;
  drag: { slot: number; x: number; y: number } | null;
  busy: boolean; progress: number; names: (string | undefined)[]; views: View[];
  /** Editor-typed download name (raw while typing, slug once the field is left); undefined = the default name. */
  slug: string | undefined;
  count: number; ms: number; brandOn: boolean; mosaic: boolean; mosaicIdx: number;
}

const loaded = (s: Slot): s is HTMLImageElement => s instanceof HTMLImageElement && s.naturalWidth > 0;
const stripExt = (name: string) => name.replace(/\.[^.]+$/, '');
/** SEO-friendly slug: lowercase words joined by hyphens (accents dropped, other characters removed). */
const slugify = (v: string) => v.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/\.webp$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

export class Studio extends Component<object, State> {
  state: State = {
    mode: 'split', layout: 1, split: 50, dragging: false, cropMode: false, drag: null,
    busy: false, progress: 0, names: [], slug: undefined, views: [0, 1, 2, 3].map(() => ({ ...DEFAULT_VIEW })),
    count: 0, ms: 0, brandOn: true, mosaic: false, mosaicIdx: 0,
  };

  imgs: Slot[] = [null, null, null, null];
  urls: (string | null)[] = [null, null, null, null];
  beforeRef = createRef<HTMLCanvasElement>();
  afterRef = createRef<HTMLCanvasElement>();
  stageRef = createRef<HTMLDivElement>();
  mark = new Image();
  markReady = new Promise<void>(res => { this.mark.onload = () => res(); this.mark.onerror = () => res(); });
  mosaicBg = new Image();
  graded: ImageData | null = null;
  rendering = false; renderStart = 0; again = false; queued = false; quiet: boolean | null = null;

  componentDidMount() {
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    // Wheel zoom must cancel page scroll, which React's passive wheel listener can't do.
    this.stageRef.current?.addEventListener('wheel', this.onWheel, { passive: false });
    this.mark.src = lockupUrl;
    this.mosaicBg.onload = () => { if (this.state.mosaic) this.schedule(true); };
    this.mosaicBg.src = mosaicBgUrl;
  }

  componentWillUnmount() {
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    this.stageRef.current?.removeEventListener('wheel', this.onWheel);
  }

  // ---- image loading -----------------------------------------------------
  loadFile(file: File | undefined, slot: number) {
    if (!file || !/^image\//.test(file.type)) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      // A new photo in the slot that names the file starts a new graphic, so drop the typed name.
      const ns = this.nameSlot(), resetSlug = ns < 0 || ns === slot;
      if (this.urls[slot]) URL.revokeObjectURL(this.urls[slot]!);
      this.urls[slot] = url;
      this.imgs[slot] = img;
      // Functional update: several files can finish loading in the same tick.
      this.setState(st => {
        const names = st.names.slice(); names[slot] = file.name;
        const views = st.views.slice(); views[slot] = { ...DEFAULT_VIEW };
        return { names, views, count: this.imgs.filter(Boolean).length, slug: resetSlug ? undefined : st.slug };
      }, () => this.schedule(false));
    };
    img.onerror = () => { if (this.imgs[slot] === 'pending') this.imgs[slot] = null; URL.revokeObjectURL(url); };
    img.src = url;
  }

  pickSlot = (slot: number) => (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    this.loadFile(f, slot);
  };

  /** Fill empty slots of the current layout in order; extra files are ignored. */
  fillFiles(files: File[]) {
    files.slice(0, this.state.layout).forEach(f => {
      let slot = this.imgs.findIndex((im, i) => i < this.state.layout && !im);
      if (slot < 0) slot = 0;
      this.imgs[slot] = 'pending';
      this.loadFile(f, slot);
    });
  }

  onPickAny = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    this.fillFiles(files);
  };

  removeSlot = (slot: number) => () => {
    const resetSlug = this.nameSlot() === slot;
    this.imgs[slot] = null;
    if (this.urls[slot]) { URL.revokeObjectURL(this.urls[slot]!); this.urls[slot] = null; }
    this.setState(st => {
      const names = st.names.slice(); names[slot] = undefined;
      return { names, count: this.imgs.filter(Boolean).length, slug: resetSlug ? undefined : st.slug };
    }, () => this.schedule(false));
  };

  onDragOver = (e: DragEvent) => { e.preventDefault(); };
  onDrop = (e: DragEvent) => {
    e.preventDefault();
    this.fillFiles(Array.from(e.dataTransfer?.files || []));
  };

  // ---- rendering ---------------------------------------------------------
  rects(n = this.state.layout): Rect[] {
    return slotRects(n, n === 4 && this.state.mosaic ? this.state.mosaicIdx : null);
  }

  composite(ctx: CanvasRenderingContext2D, n: number) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, OUT_W, OUT_H);
    this.rects(n).forEach((r, i) => {
      const img = this.imgs[i];
      if (loaded(img)) {
        const c = cropFor(img, this.state.views[i] || DEFAULT_VIEW, r);
        ctx.drawImage(img, c.sx, c.sy, c.sw, c.sh, r.x, r.y, r.w, r.h);
      } else {
        ctx.fillStyle = '#0E1720';
        ctx.fillRect(r.x, r.y, r.w, r.h);
      }
    });
  }

  /** White bars between columns, or for the mosaic an orange/patterned field around rounded tiles. */
  drawSeparators(ctx: CanvasRenderingContext2D, n: number) {
    if (n < 2) return;
    ctx.fillStyle = '#FFFFFF';
    if (n === 4 && this.state.mosaic) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, OUT_W, OUT_H);
      this.rects(4).forEach(r => ctx.roundRect(r.x, r.y, r.w, r.h, r.radii));
      ctx.clip('evenodd');
      ctx.fillStyle = '#FD5000';
      ctx.fillRect(0, 0, OUT_W, OUT_H);
      if (this.mosaicBg.naturalWidth) ctx.drawImage(this.mosaicBg, 0, 0, OUT_W, OUT_H);
      ctx.restore();
      return;
    }
    for (let i = 1; i < n; i++) ctx.fillRect(Math.round((i * OUT_W) / n - SEP / 2), 0, SEP, OUT_H);
  }

  /** Bottom fade with the Covers lockup centred at the base. */
  drawBrand(ctx: CanvasRenderingContext2D) {
    const top = Math.round(OUT_H * 0.48);
    const g = ctx.createLinearGradient(0, top, 0, OUT_H);
    g.addColorStop(0, 'rgba(14,23,32,0)');
    g.addColorStop(0.55, 'rgba(14,23,32,0.55)');
    g.addColorStop(1, 'rgba(14,23,32,0.92)');
    ctx.fillStyle = g;
    ctx.fillRect(0, top, OUT_W, OUT_H - top);
    if (this.mark.naturalWidth) {
      const w = 241, h = w * (this.mark.naturalHeight / this.mark.naturalWidth);
      ctx.drawImage(this.mark, Math.round((OUT_W - w) / 2), Math.round(OUT_H - h - 19), w, h);
    }
  }

  paint() {
    const after = this.afterRef.current;
    if (!after || !this.graded) return;
    const ctx = after.getContext('2d')!;
    ctx.putImageData(this.graded, 0, 0);
    this.drawSeparators(ctx, this.state.layout);
    if (this.state.brandOn) this.drawBrand(ctx);
  }

  /** Coalesced re-grade; quiet = no progress overlay (interactive dragging). */
  schedule(quiet: boolean) {
    if (this.rendering && Date.now() - this.renderStart > 4000) this.rendering = false;
    this.quiet = this.quiet === false ? false : quiet;
    if (this.queued) return;
    this.queued = true;
    setTimeout(() => {
      this.queued = false;
      const q = !!this.quiet;
      this.quiet = true;
      this.grade(q);
    }, 16);
  }

  async grade(quiet: boolean) {
    if (this.rendering) { this.again = true; return; }
    const before = this.beforeRef.current, after = this.afterRef.current;
    if (!before || !after) return;
    this.rendering = true;
    this.renderStart = Date.now();
    const t0 = performance.now();
    try {
      const n = this.state.layout;
      const bctx = before.getContext('2d')!;
      this.composite(bctx, n);
      this.drawSeparators(bctx, n);
      const actx = after.getContext('2d', { willReadFrequently: true })!;
      this.composite(actx, n);
      if (!quiet) this.setState({ busy: true, progress: 0 });
      const data = actx.getImageData(0, 0, OUT_W, OUT_H);
      await applyCoversPreset(data, {
        intensity: STRENGTH / 100,
        sharpen: SHARPEN / 100,
        onProgress: quiet ? null : p => this.setState({ progress: p }),
      });
      this.graded = data;
      await this.markReady;
      this.setState({ busy: false, ms: Math.round(performance.now() - t0) }, () => this.paint());
    } catch (err) {
      console.error('grade failed', err);
      this.setState({ busy: false });
    } finally {
      this.rendering = false;
      if (this.again) { this.again = false; this.schedule(true); }
    }
  }

  // ---- controls ----------------------------------------------------------
  setMode = (mode: Mode) => () => this.setState({ mode });
  setLayout = (layout: number) => () => {
    if (layout === this.state.layout) return;
    this.setState({ layout, count: this.imgs.filter(Boolean).length }, () => this.schedule(false));
  };
  toggleMosaic = () => this.setState({ mosaic: !this.state.mosaic }, () => this.schedule(false));
  shuffleMosaic = () => {
    let i = this.state.mosaicIdx;
    while (i === this.state.mosaicIdx) i = Math.floor(Math.random() * MOSAICS.length);
    this.setState({ mosaicIdx: i }, () => this.schedule(false));
  };
  toggleCrop = () => this.setState({ cropMode: !this.state.cropMode });
  onToggleBrand = (e: ChangeEvent<HTMLInputElement>) => this.setState({ brandOn: e.target.checked }, () => this.paint());

  setView(i: number, patch: Partial<View>, quiet: boolean) {
    this.setState(st => {
      const views = st.views.slice();
      views[i] = { ...views[i], ...patch };
      return { views };
    }, () => this.schedule(quiet));
  }

  onZoom = (i: number) => (e: ChangeEvent<HTMLInputElement>) => this.setView(i, { z: Number(e.target.value) / 100 }, true);
  onRecenter = (i: number) => () => this.setView(i, { ...DEFAULT_VIEW }, false);

  // ---- stage pointer -----------------------------------------------------
  slotAt(clientX: number, clientY: number) {
    const el = this.stageRef.current;
    if (!el) return -1;
    const b = el.getBoundingClientRect();
    const px = ((clientX - b.left) / b.width) * OUT_W, py = ((clientY - b.top) / b.height) * OUT_H;
    const rs = this.rects();
    const i = rs.findIndex(r => px >= r.x && px < r.x + r.w && py >= r.y && py < r.y + r.h);
    return i < 0 ? Math.max(0, Math.min(rs.length - 1, Math.floor((px / OUT_W) * rs.length))) : i;
  }

  onStageDown = (e: ReactPointerEvent) => {
    if (this.state.cropMode) {
      const i = this.slotAt(e.clientX, e.clientY);
      if (!loaded(this.imgs[i])) return;
      this.setState({ drag: { slot: i, x: e.clientX, y: e.clientY } });
      return;
    }
    if (this.state.mode !== 'split') return;
    this.setState({ dragging: true });
    this.trackPointer(e.clientX);
  };

  onMove = (e: PointerEvent) => {
    const d = this.state.drag;
    if (d) {
      const el = this.stageRef.current, img = this.imgs[d.slot];
      if (!el || !loaded(img)) return;
      const box = el.getBoundingClientRect();
      const r = this.rects()[d.slot];
      const v = this.state.views[d.slot];
      const c = cropFor(img, v, r);
      const canvasPerClient = OUT_W / box.width;
      const dxSrc = (e.clientX - d.x) * canvasPerClient * (c.sw / r.w);
      const dySrc = (e.clientY - d.y) * canvasPerClient * (c.sh / r.h);
      const fx = Math.max(0, Math.min(1, v.fx - dxSrc / img.naturalWidth));
      const fy = Math.max(0, Math.min(1, v.fy - dySrc / img.naturalHeight));
      this.setState({ drag: { slot: d.slot, x: e.clientX, y: e.clientY } });
      this.setView(d.slot, { fx, fy }, true);
      return;
    }
    if (this.state.dragging) this.trackPointer(e.clientX);
  };

  onUp = () => {
    if (this.state.drag) this.setState({ drag: null });
    if (this.state.dragging) this.setState({ dragging: false });
  };

  onWheel = (e: WheelEvent) => {
    if (!this.state.cropMode) return;
    const i = this.slotAt(e.clientX, e.clientY);
    if (!loaded(this.imgs[i])) return;
    e.preventDefault();
    const v = this.state.views[i];
    const z = Math.max(1, Math.min(2.6, v.z * (e.deltaY > 0 ? 0.94 : 1.06)));
    this.setView(i, { z }, true);
  };

  trackPointer(clientX: number) {
    const el = this.stageRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    this.setState({ split: Math.max(0, Math.min(100, ((clientX - r.left) / r.width) * 100)) });
  }

  // ---- export ------------------------------------------------------------
  /** The photo whose name the download takes: the first filled slot of the layout. */
  nameSlot() {
    for (let i = 0; i < this.state.layout; i++) if (loaded(this.imgs[i])) return i;
    return -1;
  }

  /** Default name without extension: `<photo name>[_Nup]_covers`. */
  defaultStem() {
    const s = this.state, i = this.nameSlot();
    const first = (i >= 0 && s.names[i]) || 'image';
    return stripExt(first) + (s.layout > 1 ? '_' + s.layout + 'up' : '') + '_covers';
  }

  /** The editor's slug if set, else the default name. */
  exportName() {
    return (slugify(this.state.slug ?? '') || this.defaultStem()) + '.webp';
  }

  onSlugInput = (e: ChangeEvent<HTMLInputElement>) => this.setState({ slug: e.target.value });
  /** Tidy to a slug when the field is left; an empty field goes back to the default name. */
  onSlugBlur = (e: ChangeEvent<HTMLInputElement>) => this.setState({ slug: slugify(e.target.value) || undefined });

  onDownload = () => {
    const after = this.afterRef.current;
    if (!after || !this.graded || this.state.busy) return;
    const name = this.exportName();
    after.toBlob(blob => {
      if (!blob) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }, 'image/webp', 1);
  };

  render() {
    const s = this.state;
    const seg = (on: boolean) => (on ? { background: '#15202B', color: '#FFFFFF' } : { background: 'transparent', color: '#4E5D6C' });
    const splitPct = s.cropMode || s.mode === 'after' ? 100 : s.mode === 'before' ? 0 : s.split;
    const rects = this.rects();
    const pct = (v: number, of: number) => ((v / of) * 100).toFixed(3) + '%';

    const empty: { i: number; box: CSSProperties; label: string }[] = [];
    const panels: { i: number; tag: string; name: string; zoom: number }[] = [];
    const nameSlot = this.nameSlot();
    const marks: { i: number; box: CSSProperties; cx: string; cy: string; zoom: number }[] = [];
    for (let i = 0; i < s.layout; i++) {
      const rr = rects[i], img = this.imgs[i];
      const box = { left: pct(rr.x, OUT_W), width: pct(rr.w, OUT_W), top: pct(rr.y, OUT_H), height: pct(rr.h, OUT_H) };
      const v = s.views[i] || DEFAULT_VIEW;
      if (!loaded(img)) {
        empty.push({ i, box, label: s.layout === 1 ? 'Drop an image to grade' : 'Add image ' + (i + 1) });
        continue;
      }
      panels.push({ i, tag: s.layout > 1 ? String(i + 1) : 'IMG', name: s.names[i] || 'image', zoom: Math.round(v.z * 100) });
      if (s.cropMode) {
        const c = cropFor(img, v, rr);
        marks.push({
          i, box, zoom: Math.round(v.z * 100),
          cx: (((v.fx * img.naturalWidth - c.sx) / c.sw) * 100).toFixed(2) + '%',
          cy: (((v.fy * img.naturalHeight - c.sy) / c.sh) * 100).toFixed(2) + '%',
        });
      }
    }

    const meta = [
      s.count ? s.count + (s.count > 1 ? ' images' : ' image') : '',
      '1200 × 675',
      s.ms ? 'graded in ' + s.ms + ' ms' : '',
    ].filter(Boolean).join('  ·  ');
    const fourUp = s.layout === 4, mosaicOn = fourUp && s.mosaic;
    const LAYOUTS = [
      { n: 1, title: 'Single image', icon: <Square weight="bold" size={15} /> },
      { n: 2, title: 'Two images, 50/50', icon: <Columns weight="bold" size={15} /> },
      { n: 3, title: 'Three images, equal thirds', icon: <Rows weight="bold" size={15} style={{ transform: 'rotate(90deg)' }} /> },
      { n: 4, title: 'Four images, equal quarters', icon: <Columns weight="bold" size={15} /> },
    ];

    return (
      <>
        <header className="topbar">
          <div className="topbar__inner">
            <img src={coversIcon} alt="" style={{ height: 26 }} />
            <img src={coversWordmark} alt="Covers" style={{ height: 17 }} />
            <span className="topbar__rule" />
            <span className="topbar__title">Image Preset Studio</span>
            <span style={{ flex: 1 }} />
            <span className="tag tag--yellow">PRESET</span>
          </div>
        </header>

        <main className="main">
          <section className="workspace">
            <div className="card">
              <div className="toolbar">
                <span className="toolbar__label">Layout</span>
                <div className="seg">
                  {LAYOUTS.map(l => (
                    <button key={l.n} className="seg__btn seg__btn--icon" title={l.title} onClick={this.setLayout(l.n)} style={seg(s.layout === l.n)}>
                      {l.icon}{l.n}
                    </button>
                  ))}
                </div>
                {fourUp && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button className="tool-btn" title="Rounded mosaic layouts (4 images)" onClick={this.toggleMosaic}
                      style={s.mosaic ? { background: '#15202B', color: '#FFFFFF', borderColor: '#15202B' } : undefined}>
                      <SquaresFour weight="bold" size={15} />Mosaic
                    </button>
                    {mosaicOn && (
                      <button className="tool-btn tool-btn--plain" title="Scramble into another mosaic" onClick={this.shuffleMosaic}>
                        <Shuffle weight="bold" size={15} />Scramble
                        <span className="mono-sm">{s.mosaicIdx + 1}/{MOSAICS.length}</span>
                      </button>
                    )}
                  </div>
                )}
                <span className="toolbar__rule" />
                <button className="tool-btn" title="Drag the image inside its frame" onClick={this.toggleCrop}
                  style={s.cropMode ? { background: '#FD5000', color: '#FFFFFF', borderColor: '#FD5000' } : undefined}>
                  <Crop weight="bold" size={15} />Adjust Crop
                </button>
                <span style={{ flex: 1 }} />
                <div className="seg">
                  {(['before', 'split', 'after'] as Mode[]).map(m => (
                    <button key={m} className="seg__btn" onClick={this.setMode(m)} style={seg(s.mode === m)}>
                      {m[0].toUpperCase() + m.slice(1)}
                    </button>
                  ))}
                </div>
              </div>

              <div ref={this.stageRef} className="stage" onPointerDown={this.onStageDown} onDragOver={this.onDragOver} onDrop={this.onDrop}
                style={{ cursor: s.cropMode ? 'grab' : s.mode === 'split' ? 'ew-resize' : 'default' }}>
                <div className="stage__frame">
                  <canvas ref={this.beforeRef} width={OUT_W} height={OUT_H} className="stage__before" />
                  <canvas ref={this.afterRef} width={OUT_W} height={OUT_H} className="stage__after" style={{ clipPath: `inset(0 ${(100 - splitPct).toFixed(2)}% 0 0)` }} />

                  <div className="split-line" style={{ left: splitPct.toFixed(2) + '%', opacity: s.mode === 'split' && !s.cropMode ? 1 : 0 }} />
                  <div className="split-knob" style={{ left: splitPct.toFixed(2) + '%', opacity: s.mode === 'split' && !s.cropMode ? 1 : 0 }}>
                    <ArrowsHorizontal weight="bold" size={16} />
                  </div>

                  {marks.map(m => (
                    <div key={m.i} className="focal" style={m.box}>
                      <div className="focal__dot" style={{ left: m.cx, top: m.cy }} />
                      <div className="focal__zoom">{m.zoom}%</div>
                    </div>
                  ))}

                  <span className="tag tag--dark stage__tag-left">{s.cropMode || s.mode === 'after' ? 'COVERS PRESET' : 'ORIGINAL'}</span>
                  <span className="tag tag--yellow stage__tag-right" style={{ opacity: splitPct > 72 ? 0 : 1 }}>COVERS PRESET</span>

                  <span className="crop-hint" style={{ opacity: s.cropMode && panels.length ? 1 : 0 }}>Drag to reposition · scroll to zoom</span>

                  {empty.map(e => (
                    <label key={e.i} className="empty-slot" style={e.box}>
                      <PlusCircle size={32} color="#FD5000" />
                      <span>{e.label}</span>
                      <input type="file" accept="image/*" onChange={this.pickSlot(e.i)} hidden />
                    </label>
                  ))}

                  {s.busy && (
                    <div className="busy">
                      <span className="busy__title">Applying preset…</span>
                      <div className="busy__track"><div className="busy__bar" style={{ width: Math.round(s.progress * 100) + '%' }} /></div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>

          <aside className="sidebar">
            <div className="sidebar__actions">
              <label className="btn btn--primary">
                <UploadSimple weight="bold" size={16} />Upload Image
                <input type="file" accept="image/*" multiple onChange={this.onPickAny} hidden />
              </label>
              <button className="btn btn--outline" onClick={this.onDownload}>
                <DownloadSimple weight="bold" size={16} />Download WebP
              </button>
              {nameSlot >= 0 && (
                <label className="save-as" title="File name for the download. Typed names become a web-friendly slug (lowercase, hyphens).">
                  <span className="save-as__label">Save as</span>
                  <span className="save-as__field">
                    <input type="text" spellCheck={false} aria-label="Download file name"
                      value={s.slug ?? this.defaultStem()} onChange={this.onSlugInput} onBlur={this.onSlugBlur}
                      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
                    <span className="save-as__ext">.webp</span>
                  </span>
                </label>
              )}
            </div>
            {panels.length > 0 && (
              <div className="photos">
                <span className="photos__title">Photos</span>
                {panels.map(p => (
                  <div key={p.i} className="photo">
                    <span className="photo__tag">{p.tag}</span>
                    <span className="photo__name">{p.name}</span>
                    <span style={{ flex: 1, minWidth: 12 }} />
                    <MagnifyingGlassPlus size={15} color="#4E5D6C" />
                    <input type="range" min={100} max={260} step={5} value={p.zoom} onChange={this.onZoom(p.i)} className="photo__zoom" />
                    <span className="photo__zoom-label">{p.zoom}%</span>
                    <button className="icon-btn icon-btn--bordered" title="Recentre and reset zoom" onClick={this.onRecenter(p.i)}>
                      <Crosshair weight="bold" size={13} />
                    </button>
                    <label className="replace-btn" title="Replace photo">
                      <ArrowsClockwise weight="bold" size={13} />Replace
                      <input type="file" accept="image/*" onChange={this.pickSlot(p.i)} hidden />
                    </label>
                    <button className="icon-btn icon-btn--remove" title="Remove photo" onClick={this.removeSlot(p.i)}>
                      <X weight="bold" size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="option">
              <input id="brandOverlay" type="checkbox" checked={s.brandOn} onChange={this.onToggleBrand} />
              <label htmlFor="brandOverlay" className="option__label">Brand presence</label>
              <span className="option__hint">Bottom fade with the Covers logo centred at the base.</span>
            </div>
            <span className="meta">{meta}</span>
            <p className="note">Browser rendering of the Camera Raw preset: tone, curves, colour mix and sharpening are matched; camera-calibration primaries are approximated. For hero art, finish in Lightroom with the same .xmp.</p>
          </aside>
        </main>

        {s.count === 0 && (
          <div className="landing" onDragOver={this.onDragOver} onDrop={this.onDrop}>
            <img src={landingBg} alt="" className="landing__bg" />
            <div className="landing__content">
              <img src={lockupUrl} alt="Covers" className="landing__logo" />
              <h1 className="landing__title">Image<br />Preset Studio</h1>
              <div className="landing__tagline">
                <span>Filter</span><span className="dot">•</span><span>Layout</span><span className="dot">•</span><span style={{ marginRight: '-0.42em' }}>Crop</span>
              </div>
              <label className="landing__upload">
                Upload Image
                <input type="file" accept="image/*" multiple onChange={this.onPickAny} hidden />
              </label>
              <span className="landing__or">or Drag &amp; Drop</span>
            </div>
          </div>
        )}
      </>
    );
  }
}
