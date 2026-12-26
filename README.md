# OneBag — Open-Source Universal Lifestyle Cart

[![CI](https://github.com/Sanjayks683/onebag/actions/workflows/ci.yml/badge.svg)](https://github.com/Sanjayks683/onebag/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-1f1b16.svg)](LICENSE)

**One clean, private shopping bag across every clothing, footwear, skincare, makeup, haircare, fragrance, and accessories store you shop.** Zero accounts, zero tracking, zero affiliate hijacking.

OneBag runs locally in your browser (a **Manifest V3** extension for Chrome and Edge on computers, and a first version for Firefox on computers and Android phones), persists everything in IndexedDB across restarts, and helps you compare, de-duplicate, and plan before you hit checkout.

---

## Features

- **Universal Auto-Capture** — 4-tier detection across Shopify, WooCommerce, BigCommerce, Magento, SFCC, Next.js/React SPAs, and marketplaces (JSON-LD `Product`/`ProductGroup`, OpenGraph, `world: "MAIN"` `fetch`/`XHR` interception incl. `Request` bodies, Shadow-DOM extraction, Quick-Add card scoping, and 22 built-in store quirks).
- **Stays in Step With the Store** — Add, remove, or change a quantity on the store's own site and your OneBag follows, whether the store updates quietly, reloads the page, uses a slide-out bag, or asks for a size first. It uses the best source each store offers: the store's own cart requests, its current cart (Shopify, WooCommerce, Magento, BigCommerce), or the bag as shown on the page. Opening the store's bag also picks up anything OneBag missed. Every change has an **Undo**.
- **Never Loses Things by Accident** — Only items that were really in the store's cart are ever removed, never because of a stale page (browser Back, cached or expired cart), and what you take out of OneBag doesn't come back by itself.
- **Warm Espresso Dark Theme** — Switch between `Auto`, `Light`, and `Dark` in Settings, tuned to WCAG AA contrast in both modes.
- **Price History, Target-Price & Back-in-Stock Alerts** — Tracks local price history sparklines on your device, lets you set a target price per item, notices when out-of-stock products return, and offers an on-demand **Check price now** button alongside optional daily background checks.
- **Zero-Key Local Cross-Store Price Matching** — Compares matching products across stores already in your bag and passively as you browse, plus one-click smart compare links (Google Shopping, Myntra, Ajio, Nykaa, Tira, Amazon, Sephora, Ulta, ASOS, Nordstrom).
- **Visual Compare Sheet & Checkout Checklist** — Compare overlapping or duplicate items side by side (**"Which one stays?"**) and step through stores with a guided **Checkout checklist**, one-click store promo codes, and automatic free-shipping progress bars.
- **Side Panel & Phone Quick Tabs, Shortcuts & List Import** — Jump between `Bag · Saved · Insights` in the Side Panel or Firefox Android popup, use keyboard shortcuts (`/` filter, `N` add, `⌘Z` undo, `1–5` switch tabs, `?` help) on the full page, share your bag as plain text with links, or **Paste shared list** to import one from a friend.
- **Return Reminders & Your Usual Size** — Press "Remind me to return it" on something you bought (never set by itself), and see a quiet hint for the size you mostly take at a store.
- **Four Languages** — English, Hindi, Spanish, and French. Follows the browser, or choose in Settings.
- **Compact & Encrypted Backups + CSV Export** — Export smaller photo-free backups (**Compact backup**), optionally encrypt backups locally with a passphrase (WebCrypto `PBKDF2` + `AES-GCM`), or export a formula-safe CSV spreadsheet.
- **Optional Live Exchange Rates** — Uses offline estimates by default; turn on **Update exchange rates daily** in Settings for cached public USD rates (no cookies, no bag data sent).
- **Notes, Fixes & History** — Add a note ("gift for Mum"), correct a category or price, and look back at bought items and everything removed in the last 30 days, each one click away from going back in the bag.
- **Multi-Size & Variant Merging** — Adding two sizes or shades of the same product merges them cleanly onto a single card with per-size pricing and variant-aware Undo.
- **Real Brand Logos & Exact Product Photos** — Grabs the store's own logo and exact product image at capture time and caches them locally as data URLs (never invents fake logos or stock category art).
- **Clean Department Separation & Buying Intelligence** — Strictly separates **Wardrobe** (`clothes`, `footwear`), **Beauty** (`skincare`, `makeup`, `haircare`), and **Accessories & More** (auto-hidden when empty), with an SVG spend donut, skincare active-ingredient checks + `AM` / `PM · Night A` / `PM · Night B` routine builder, fabric composition flags (with utility/rainwear exemptions), Accessories & More insights, monthly spend pacing, recent-purchase overlap notices, trim-to-budget simulator, and cost-per-wear estimates.

See [CHANGELOG.md](CHANGELOG.md) for full release notes.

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
4. Click the **OneBag** toolbar icon to open the Side Panel, or click **See Example Bag** to explore everything immediately.

### Build and Load in Firefox
Use Node 22. This builds the Chrome files first, then the Firefox version from them and verifies both targets.
```bash
npm ci
npm run build:firefox
npm run audit:bundle:firefox
```
The result is in `apps/extension/dist-firefox` and needs Firefox 142 or newer, on a computer or an Android phone.

1. On a computer, open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on** and select `manifest.json` in `apps/extension/dist-firefox`. It stays until Firefox closes.
3. Click the **OneBag** toolbar button. Firefox shows OneBag in a popup instead of a side panel. On Android it opens from the menu, under **Extensions**.

Each browser keeps its own bag; nothing syncs. **Export Backup** (plain, compact, or passphrase-encrypted) and **Import Backup** in Settings move a bag.

### Package a Release
After building both targets (`npm run build:firefox`), create deterministic store archives and checksums in `release/`:
```bash
npm run audit:bundle:firefox
npm run pack:release
```
This writes `onebag-chrome-v0.2.0.zip`, `onebag-firefox-v0.2.0.zip`, `onebag-source-v0.2.0.zip`, and `SHA256SUMS.txt`. Store publishing steps are in [store-listing/LISTING.md](store-listing/LISTING.md) and [store-listing/FIREFOX.md](store-listing/FIREFOX.md).

### Preview in Browser (No Install Needed)
```bash
npm run dev
```
Open `http://localhost:5173`.

---

## Architecture

| Package | Purpose |
| --- | --- |
| `packages/tokens` | Warm editorial light & Warm Espresso dark design tokens (`Newsreader` + `Plus Jakarta Sans`) ready for Phase 2 React Native |
| `packages/core` | Pure TypeScript extractors, classifiers, bidirectional sync parsers, skincare/fabric intelligence, local price matcher, encrypted backups, and insights |
| `packages/ui` | Shared React components rendered in both the Side Panel (`400px`) and Full Dashboard (`1280px+`) |
| `apps/extension` | MV3 extension for Chrome, Edge and Firefox (`main-interceptor.ts`, `content-bridge.ts`, `background.ts`, Dexie `db.ts`) |
| `tests/unit` | Vitest unit, storage/cart-sync (in-memory IndexedDB), XSS security, and 1,000-item stress test suite |

---

## Privacy & Minimal Permissions

- **Permissions:** `activeTab`, `sidePanel`, `favicon`, `alarms`, `notifications`, and access to all websites, because you could shop at any store. The Firefox version leaves out `sidePanel` and `favicon`.
- **Private windows stay private:** `incognito: "not_allowed"` is set on both Chrome and Firefox, so incognito and private browsing windows are never touched.
- **Off until you agree:** a welcome page explains what OneBag reads. Nothing runs on any page before you press "Agree and start".
- **Storage:** 100% local in browser IndexedDB (`onebag_local_v1`) — persists after closing the browser.
- **Outside services:** only when you ask or opt in — ingredient lookup (only when pressed), optional daily or on-demand price checks (without cookies), and optional daily exchange rates (off by default, without cookies or bag data).
- **Sanitized network relay:** cookies, headers, and PII are stripped before leaving the page context.
- **Only the store you're on:** to see what is in your cart, OneBag may ask that same store for it, exactly like the store's own pages do.
- **Full details:** see the [Privacy Policy](PRIVACY.md).

---

## Looking for Contributors

OneBag is in active **v0.2** development and we'd love help with:

- **Store compatibility** — test and improve extractors for your favorite local/indie D2C stores, WooCommerce, BigCommerce, Magento, and SFCC (see the [Store Compatibility issue template](.github/ISSUE_TEMPLATE/store_compatibility.yml)).
- **Firefox on Android** — try the phone version at your stores and report what breaks.
- **Safari** — a Web Extension build, which could also bring OneBag to iPhones.
- **Later: a phone app** — React Native Share-Sheet companion with optional E2EE sync, also for people who don't use Firefox.

Read [CONTRIBUTING.md](CONTRIBUTING.md) to get started, or browse issues.

---

## License

[MIT](LICENSE)
