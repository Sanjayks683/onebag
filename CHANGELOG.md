# Changelog

All notable changes to OneBag are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and OneBag uses [Semantic Versioning](https://semver.org/).

## [0.2.0] - 2026-12-26

### Added

- **Warm Espresso dark theme** — `Auto`, `Light`, and `Dark` appearance switcher in Settings, following system preference by default.
- **Local price history & alerts** — On-device price history sparklines (up to 24 points per item), custom target-price alerts, back-in-stock notifications, and an on-demand **Check price now** button in the item drawer.
- **Zero-key local cross-store price matching** — Compares matching products across stores already in your bag and passively as you browse, without any external API keys or servers.
- **Visual Overlap Compare Sheet ("Which one stays?")** — Side-by-side comparison modal for duplicate or similar items in your bag so you can keep one and save the rest for later.
- **Guided Multi-Store Checkout Checklist** — Step-by-step checkout modal that walks through each store's bag, shows your saved promo code and free-shipping progress, and marks stores bought with optional return reminders.
- **Side Panel & Firefox Android quick tabs** — Built-in `Bag · Saved · Insights` tab switcher plus quick-save and Share actions without leaving the panel.
- **Paste Shared List import** — Paste a friend's shared shopping list directly in the Add dialog to import items locally.
- **Compact & encrypted backups + CSV export** — Export smaller **Compact backup (no photos)** files, optionally protect backups locally with a passphrase (WebCrypto `PBKDF2-SHA256` + `AES-256-GCM`), or export a formula-safe CSV spreadsheet.
- **Optional cached live exchange rates** — Opt-in **Update exchange rates daily** setting (off by default) fetching public USD rates from `open.er-api.com` (with `api.frankfurter.dev` ECB fallback) without cookies or bag data.
- **Store promo-code pill & free-shipping progress bar** — Save a store promo code for one-click copy and track automatic free-shipping thresholds per store.
- **Expanded buying insights** — Accessories & More insights, monthly spend pacing, and recent-purchase overlap notices.
- **Dashboard keyboard shortcuts** — `/` to filter, `N` to add an item, `⌘Z` / `Ctrl+Z` to undo, `1–5` to switch tabs, `Esc` to close or clear, and `?` for the shortcut reference dialog.
- **Broader store extraction** — Shadow-DOM-safe product extraction and 22 built-in store quirks covering major clothing, footwear, and beauty stores.
- **Spanish & French languages** — Full Spanish (`es`) and French (`fr`) interface translations alongside English (`en`) and Hindi (`hi`).
- **Deterministic release packager** — `npm run pack:release` builds reproducible Chrome, Firefox, and source zip archives into `release/` with `SHA256SUMS.txt`, alongside dual Chrome/Firefox verification in `npm run audit:bundle:firefox`.

### Fixed

- **3-decimal currencies & decimal price parsing** — Added proper minor-unit handling for `KWD`, `BHD`, `OMR`, `JOD`, and `TND`, and prevented 1000× price inflation on decimal prices.
- **Read-only store bag diffing** — Made `countMissingFromBag` strictly read-only, eliminating unintended IndexedDB writes and race conditions while browsing store bags.
- **Multi-variant price watch accuracy** — Stopped prices from one size or shade from overwriting another variant's price history during background checks.
- **Firefox consent gating on background media** — Background logo and product thumbnail fetches now respect Firefox's built-in data-collection consent choice.
- **Incognito & `activeTab` parity** — Enforced `incognito: "not_allowed"` on Chrome to match Firefox and declared `activeTab` explicitly for current-tab product capture, bag checks, and store reports.
- **Skincare ingredient analysis** — Separated benzoyl peroxide / retinoid pairing guidance, calibrated wash-off cleanser conflict severity, and eliminated false SPF flags from trace titanium dioxide.
- **Dropdown stacking context** — Fixed overflow menu layering so action menus no longer clip behind neighbouring cards.
- **Accessibility & contrast** — Brought light and dark palettes to WCAG AA contrast, made `useDialog` mark background content `inert` while modals are open, and added `aria-live` announcements to `QtyStepper`.
- **Content-script bundle size** — Split out a lightweight content-only translation dictionary, trimming `content-bridge.js` to ~129 KB.
- **Firefox Android CI stability** — Resolved test timeouts and lingering orphan `geckodriver` processes in CI.

## [0.1.0] - 2026-12-24

### Added

- Local-first Manifest V3 extension for Chrome and Edge (desktop) and Firefox (desktop and Android 142+), storing all data in browser IndexedDB with no account, server, ads, or tracking.
- 4-tier universal auto-capture and bidirectional cart sync with one-click Undo across Shopify, WooCommerce, BigCommerce, Magento, SFCC, SPAs, and custom stores.
- Multi-size and shade merging on a single card, real brand logo and product photo caching, and strict Wardrobe / Beauty / Accessories & More separation.
- Skincare active-ingredient overlap checks and `AM` / `PM · Night A` / `PM · Night B` routine builder, fabric composition flags, duplicate/color-type overlap detection, trim-to-budget simulator, and cost-per-wear estimates.
- Optional daily price-drop checks, opt-in return reminders, usual-size hints, item notes, plain-text list sharing, 30-day History, JSON backup/restore, and English & Hindi UI.
