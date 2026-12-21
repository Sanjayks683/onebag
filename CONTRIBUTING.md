# Contributing to OneBag

Thank you for helping build an open-source, privacy-first universal shopping bag!

## What We Welcome Most

- **Store compatibility fixes** — extraction improvements for independent D2C sites, WooCommerce, BigCommerce, Magento, SFCC, or custom SPAs (never bypass anti-bot/CAPTCHAs).
- **Real-world extractor tests** — sanitized DOM/JSON-LD/network fixtures in `tests/unit/`.
- **Taxonomy & intelligence** — better clothing/footwear/beauty classification, skincare active-ingredient pairs, fabric checks, and unit-price normalization.
- **Cross-browser & Phase 2 prep** — Firefox/Safari support, live FX rates, opt-in price-drop checks, and mobile Share-Sheet app groundwork.
- **UI & accessibility polish** — crisp layouts, keyboard navigation, and zero visual clutter.

## Local Setup

```bash
git clone https://github.com/Sanjayks683/onebag.git
cd onebag
npm install
node scripts/generate-icons.mjs
npm run dev          # Preview in browser at http://localhost:5173
```

To test the real Manifest V3 extension:

```bash
npm run build
npm run audit:bundle
```

Then open `chrome://extensions` (or `edge://extensions`), turn on **Developer mode**, click **Load unpacked**, and select `apps/extension/dist`.

## Repository Layout

| Path | Purpose |
| --- | --- |
| `packages/core` | Pure TypeScript extractors, classifiers, bidirectional sync parsers, skincare/fabric intelligence, price matcher, and insights |
| `packages/tokens` | Design tokens (colors, typography, spacing) shared across web and future mobile |
| `packages/ui` | Shared React components used by both the Side Panel and Full Dashboard |
| `apps/extension` | Chrome/Edge MV3 extension (`main-interceptor.ts`, `content-bridge.ts`, `background.ts`, Dexie `db.ts`) |
| `tests/unit` | Vitest unit, security, and stress tests |
| `scripts` | MV3 build script, icon generator, and bundle audit |

## Pull Request Checklist

1. **Fork & branch** from `main` (e.g., `fix/myntra-price-parse`).
2. **Keep changes focused** — prefer small, atomic commits with conventional messages (`fix:`, `feat:`, `test:`, `docs:`).
3. **Respect privacy & design rules:**
   - Never add telemetry, tracking, affiliate hijacking, or mandatory accounts.
   - Never generate fake brand logos or substitute stock category images for missing product photos.
   - Never add anti-bot/CAPTCHA bypasses.
   - Sanitize external URLs with `safeHttpUrl()` and avoid `innerHTML` with untrusted content.
4. **Run all checks before opening a PR:**
   ```bash
   npm run typecheck
   npm test
   npm run build
   npm run audit:bundle
   ```
5. Open a PR using the repository template, noting the stores or flows you tested (and screenshots for UI changes).

## License

By contributing, you agree that your contributions will be licensed under the [MIT License](LICENSE).
