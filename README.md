# OneBag — Universal Lifestyle Cart (Prototype 1)

Local-first, open-source universal shopping cart across clothing, footwear, skincare, makeup, haircare, fragrance, and accessories. Zero accounts, zero tracking, zero affiliate hijacking.

## What's Inside

- **`packages/tokens`** — Editorial warm-linen design system (`#F6F3EC` / `#FFFDF9`, `Newsreader` + `Plus Jakarta Sans` + `IBM Plex Mono`) with typed JS tokens ready for Phase 2 React Native.
- **`packages/core`** — Pure TypeScript engine:
  - 4-tier universal lifestyle-store & add-to-cart detection (Shopify, WooCommerce, BigCommerce, Magento, SFCC, JSON-LD `ProductGroup`/`gtin13`, OpenGraph, Shadow-DOM-safe clicks + Quick-Add card scoping).
  - High-res store logo resolver + deterministic monogram fallback.
  - Cross-store cheaper-price matcher (zero-key smart compare links + optional BYO SerpApi / Serper / SearXNG) with exact-size/unit/counterfeit verification.
  - Skincare active-ingredient conflict checker & AM/PM alternating routine builder (+ optional Open Beauty Facts barcode lookup).
  - Fabric composition checks (with utility/rainwear exemptions), unit-price normalization, cost-per-wear slider, duplicate overlap detector, and trim-to-budget simulator.
- **`packages/ui`** — Uniform React components shared identically by the Chrome Side Panel (`400px`) and Full Dashboard (`1280px+`).
- **`apps/extension`** — Unpacked Chrome/Edge **Manifest V3** extension with `world: "MAIN"` native `fetch`/`XHR` interception, `ISOLATED` content bridge, Shadow-DOM undo toast, Dexie IndexedDB + `BroadcastChannel` live sync, and locally bundled fonts (zero CDN requests).

## Quick Start

```bash
npm install
node scripts/generate-icons.mjs
npm test
npm run build
npm run audit:bundle
```

### Load in Chrome / Edge
1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select `apps/extension/dist`.
4. Click the **OneBag** toolbar icon to open the persistent Side Panel, or **Load Sample Bag** to explore every feature immediately.

### Preview in Browser (No Install Needed)
```bash
npm run dev
```
Open `http://localhost:5173` — click **Load Sample Bag** and use **Side panel view / Full view** in the header to test both layouts.

## Privacy Notes
- All data stays inside browser IndexedDB (`onebag_local_v1`).
- Optional external hosts (`world.openbeautyfacts.org`, `serpapi.com`, `google.serper.dev`, local LM Studio `127.0.0.1:1234`) live in `optional_host_permissions` and are never contacted unless you opt in via Settings.
- Exported JSON backups automatically strip any saved API keys.
