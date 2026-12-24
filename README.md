# OneBag — Open-Source Universal Lifestyle Cart

[![CI](https://github.com/Sanjayks683/onebag/actions/workflows/ci.yml/badge.svg)](https://github.com/Sanjayks683/onebag/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-1f1b16.svg)](LICENSE)

**One clean, private shopping bag across every clothing, footwear, skincare, makeup, haircare, fragrance, and accessories store you shop.** Zero accounts, zero tracking, zero affiliate hijacking.

OneBag runs locally in your browser (a **Manifest V3** extension for Chrome and Edge on computers, and a first version for Firefox on computers and Android phones), persists everything in IndexedDB across restarts, and helps you compare, de-duplicate, and plan before you hit checkout.

---

## Features

- **Universal Auto-Capture** — 4-tier detection across Shopify, WooCommerce, BigCommerce, Magento, SFCC, Next.js/React SPAs, and marketplaces (JSON-LD `Product`/`ProductGroup`, OpenGraph, `world: "MAIN"` `fetch`/`XHR` interception incl. `Request` bodies, Shadow-DOM-safe clicks, and Quick-Add card scoping).
- **Stays in Step With the Store** — Add, remove, or change a quantity on the store's own site and your OneBag follows, whether the store updates quietly, reloads the page, uses a slide-out bag, or asks for a size first. It uses the best source each store offers: the store's own cart requests, its current cart (Shopify, WooCommerce, Magento, BigCommerce), or the bag as shown on the page. Opening the store's bag also picks up anything OneBag missed. Every change has an **Undo**.
- **Never Loses Things by Accident** — Only items that were really in the store's cart are ever removed, never because of a stale page (browser Back, cached or expired cart), and what you take out of OneBag doesn't come back by itself.
- **Price-Drop Notices** — Reopen a product you've added and OneBag notices if it got cheaper. If you turn it on, it also looks about once a day by itself and tells you.
- **Return Reminders** — Press "Remind me to return it" on something you bought. Never set by itself.
- **Your Usual Size** — A small hint with the size you mostly take at that store.
- **English and Hindi** — Follows the browser, or choose in Settings.
- **Notes, Fixes & Sharing** — Add a note ("gift for Mum"), correct a category or price, and share your bag as a simple list with links.
- **History** — Bought items with what you spent, plus everything removed in the last 30 days, each one click away from going back in the bag.
- **Multi-Size & Variant Merging** — Adding two sizes or shades of the same product merges them cleanly onto a single card with per-size pricing and variant-aware Undo.
- **Real Brand Logos & Exact Product Photos** — Grabs the store's own logo and exact product image at capture time and caches them locally as data URLs (never invents fake logos or stock category art).
- **Clean Department Separation** — Strictly separates **Wardrobe** (`clothes`, `footwear`), **Beauty** (`skincare`, `makeup`, `haircare`), and **Accessories & More** (auto-hidden when empty), with an SVG spend donut and boutique department accents.
- **Buying Intelligence** — Skincare active-ingredient overlap checks + `AM` / `PM · Night A` / `PM · Night B` routine builder, fabric composition flags (with utility/rainwear exemptions), duplicate/color-type overlap detection, trim-to-budget simulator, and cost-per-wear estimates.
- **Cross-Store Compare** — Zero-key smart compare links (Google Shopping, Myntra, Ajio, Nykaa, Tira, Amazon, Sephora, Ulta, ASOS, Nordstrom).

---

## Quick Start

```bash
git clone https://github.com/Sanjayks683/onebag.git
cd onebag
npm install
node scripts/generate-icons.mjs
npm run typecheck
npm test
npm run build
npm run audit:bundle
```

### Load in Chrome / Edge
1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select `apps/extension/dist`.
4. Click the **OneBag** toolbar icon to open the Side Panel, or click **Load Sample Bag** to explore everything immediately.

### Build and Load in Firefox
Use Node 22. This builds the Chrome files first, then the Firefox version from them.
```bash
npm ci
npm run build:firefox
```
The result is in `apps/extension/dist-firefox` and needs Firefox 142 or newer, on a computer or an Android phone.

1. On a computer, open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on** and select `manifest.json` in `apps/extension/dist-firefox`. It stays until Firefox closes.
3. Click the **OneBag** toolbar button. Firefox shows OneBag in a popup instead of a side panel. On Android it opens from the menu, under **Extensions**.

Each browser keeps its own bag; nothing syncs. **Export Backup** and **Import Backup** in Settings move a bag. Publishing steps are in [store-listing/FIREFOX.md](store-listing/FIREFOX.md).

### Preview in Browser (No Install Needed)
```bash
npm run dev
```
Open `http://localhost:5173`.

---

## Architecture

| Package | Purpose |
| --- | --- |
| `packages/tokens` | Warm editorial design tokens (`Newsreader` + `Plus Jakarta Sans`) ready for Phase 2 React Native |
| `packages/core` | Pure TypeScript extractors, classifiers, bidirectional sync parsers, skincare/fabric intelligence, price matcher, and insights |
| `packages/ui` | Shared React components rendered in both the Side Panel (`400px`) and Full Dashboard (`1280px+`) |
| `apps/extension` | MV3 extension for Chrome, Edge and Firefox (`main-interceptor.ts`, `content-bridge.ts`, `background.ts`, Dexie `db.ts`) |
| `tests/unit` | Vitest unit, storage/cart-sync (in-memory IndexedDB), XSS security, and 1,000-item stress test suite |

---

## Privacy & Minimal Permissions

- **Permissions:** `sidePanel`, `favicon`, `alarms`, `notifications`, and access to all websites, because you could shop at any store. The Firefox version leaves out `sidePanel` and `favicon`.
- **Off until you agree:** a welcome page explains what OneBag reads. Nothing runs on any page before you press "Agree and start".
- **Storage:** 100% local in browser IndexedDB (`onebag_local_v1`) — persists after closing the browser.
- **Outside services:** only ingredient lookup, and only when you press its button.
- **Sanitized network relay:** cookies, headers, and PII are stripped before leaving the page context.
- **Only the store you're on:** to see what is in your cart, OneBag may ask that same store for it, exactly like the store's own pages do.
- **Full details:** see the [Privacy Policy](PRIVACY.md).

---

## Looking for Contributors

OneBag is in active **v0.1** development and we'd love help with:

- **Store compatibility** — test and improve extractors for your favorite local/indie D2C stores, WooCommerce, BigCommerce, Magento, and SFCC (see the [Store Compatibility issue template](.github/ISSUE_TEMPLATE/store_compatibility.yml)).
- **Live FX rates** — replace static default currency conversion rates with an optional cached open rate source.
- **Firefox on Android** — try the first phone version at your stores and report what breaks.
- **Safari** — a Web Extension build, which could also bring OneBag to iPhones.
- **Later: a phone app** — React Native Share-Sheet companion with optional E2EE sync, also for people who don't use Firefox.

Read [CONTRIBUTING.md](CONTRIBUTING.md) to get started, or browse issues.

---

## License

[MIT](LICENSE)
