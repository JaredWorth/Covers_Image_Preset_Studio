# Covers Image Preset Studio

An internal editor tool. Upload one to four photos, and the Covers Image Preset 2025 (the Lightroom/Camera Raw `.xmp`) is applied in the browser. Lay the photos out as 1, 2, 3 or 4 panels, or as a 4-image rounded mosaic, adjust each crop, compare before and after, and download a 1200 × 675 WebP.

Built with Vite, React and TypeScript from the Claude Design prototype "Preset Studio".

## Running it

```bash
npm install
npm run dev     # local dev server
npm run build   # static site in dist/
```

Every push to `main` builds the site and publishes it to GitHub Pages (`.github/workflows/pages.yml`). The site is public: anyone with the URL can open it. Photos never leave the browser.

## How it works

- **Preset:** `src/lib/coversPreset.ts` turns the `.xmp` settings into a pixel pipeline: exposure and tone sliders, the RGB and per-channel curves, the 8-band HSL mix, vibrance/saturation and capture sharpening. Camera-calibration primaries are approximated as hue/saturation nudges on neighbouring bands, so for hero art finish in Lightroom with the same `.xmp`.
- **Layouts:** `src/lib/layout.ts` holds the 1200 × 675 output frame, the equal-column layouts (5px white separators) and the five 4-up mosaic templates (12px gutters, 16px inner corners, the orange `mosaic-bg.png` behind them).
- **Crop:** each slot keeps a focal point and zoom (100–260%). Adjust Crop lets editors drag the photo inside its frame and scroll to zoom; the sidebar has a zoom slider, recentre, replace and remove per photo.
- **Brand presence:** an optional bottom fade with the Covers lockup centred at the base.
- **Export:** the graded canvas as WebP at quality 1. The **Save as** box under the download button sets the file name: whatever the editor types becomes an SEO slug (lowercase, hyphens, no accents or symbols) and the download is `<slug>.webp`. Left empty, it is `<first photo>[_Nup]_covers.webp`. Uploading, replacing or removing the first photo resets it.

## Fonts

Founders Grotesk Bold (licensed; the landing title and the "Applying preset…" label) and Inter are bundled from `src/fonts/`, the same files the promo builders use. IBM Plex Mono comes from npm (`@fontsource`). Icons are Phosphor (`@phosphor-icons/react`).
