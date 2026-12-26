# Firefox (Android phones and computers): what to paste where

This is for [addons.mozilla.org](https://addons.mozilla.org/developers/), Mozilla's store for Firefox add-ons. One upload serves both phones and computers. The Chrome steps are in [LISTING.md](LISTING.md).

Mozilla is [moving to a new Developer Hub](https://blog.mozilla.org/addons/2026/11/20/unveiling-the-all-new-firefox-add-on-developer-hub/) this month, so some buttons may have other names or places than described here. Rules checked on 26 December 2026.

## To settle before uploading

1. **Try it on a real Android phone**: install, agree, add something at a store, open OneBag, and move a backup. Mozilla [asks for this](https://extensionworkshop.com/documentation/develop/developing-extensions-for-firefox-for-android/) and may turn down add-ons that are hard to use on a phone.
2. **Phone screenshots.** The ones in [images](images) show a computer.

## 1. Create the account

1. Consider a new email address just for this, as for Chrome. Mozilla [refuses throwaway addresses](https://extensionworkshop.com/documentation/publish/developer-accounts/).
2. On addons.mozilla.org, choose **Register** (or **Log in** if you have a Mozilla account) and confirm the email.
3. Turn on two-step sign-in with an authenticator app. It is [required for extension developers](https://blog.mozilla.org/addons/2021/03/11/two-factor-authentication-required-for-extension-developers/). Keep the recovery codes somewhere safe: without them you can lose the account.
4. Set a **display name** in your profile there. It is public.

Mozilla's submission guide mentions no fee, unlike Chrome's.

## 2. Make the two files

Commit the release first so the source archive matches the exact code you are building. Use Node 22:

```bash
npm ci
npm run build:firefox
npm run audit:bundle:firefox
npm run pack:release
```

`npm run pack:release` verifies version parity across manifests and writes deterministic archives plus `release/SHA256SUMS.txt`:

- **The add-on:** `release/onebag-firefox-v0.2.0.zip` — packaged straight from `apps/extension/dist-firefox` with `manifest.json` at the top of the zip.
- **The source code:** `release/onebag-source-v0.2.0.zip` — exported from committed `HEAD` via `git archive` (no `node_modules` or built folders). Mozilla requires source code because Vite and esbuild shorten and combine the code.
- **Chrome archive:** `release/onebag-chrome-v0.2.0.zip` — created alongside it for Chrome Web Store uploads.

A reviewer builds it again and compares: ["There must be no differences."](https://extensionworkshop.com/documentation/publish/source-code-submission/) Every new version needs its source again. Only a small group of Mozilla reviewers can see this file, though OneBag's code is public anyway.

## 3. Upload

1. In the [Developer Hub](https://addons.mozilla.org/developers/), choose **Submit a New Add-on** (or upload a new version on the existing add-on).
2. Choose **On this site** (see [Listed or unlisted](#listed-or-unlisted)).
3. Select `release/onebag-firefox-v0.2.0.zip`. Errors have to be fixed first. Warnings don't stop you, but read them.
4. Under compatible platforms, tick **Firefox** and **Firefox for Android**. OneBag's file already names Android, so it may be filled in for you. The oldest version is 142 for both.
5. When asked whether you need to provide source code, answer **Yes** and add `release/onebag-source-v0.2.0.zip`.

## 4. Describe the add-on

| Field | Choose or paste |
|---|---|
| Name | OneBag — Universal Lifestyle Cart |
| Add-on URL | `onebag`, if it is free |
| Categories | Shopping, for Firefox and, if asked separately, for Firefox for Android |
| Experimental | Tick it only while testing. It makes OneBag harder to find in the store. |
| Requires payment | No |
| Support email | Shown publicly. Leave it empty or use the separate address. |
| Support website | https://github.com/Sanjayks683/onebag/issues |
| Homepage | https://github.com/Sanjayks683/onebag |
| License | MIT |
| Icon | `icon-128.png` |
| Screenshots | Phone pictures first, then the ones in [images](images) (1280 × 800, the size Mozilla recommends) |

**Summary** (at most 250 characters, no links)

```text
See your clothing, shoe and beauty shopping bags from different stores in one private list, with one total. For Android phones and computers. No account, no ads, no tracking.
```

**Description**

```text
OneBag shows what you've put in the shopping bags of different clothing, shoe and beauty stores in one place, with one total.

Shop in Firefox as you normally do. When you add something to a store's bag, it appears in OneBag. Change the quantity or remove it on the store, and OneBag follows.

**On your phone:** open Firefox's menu, tap Extensions, then OneBag.
**On a computer:** click the OneBag button in the toolbar. If you don't see it, look under the puzzle piece.

**What you can do**

- See everything you're thinking of buying, across stores, with the full total
- Switch between Bag, Saved, and Insights right in the popup, and choose light or Warm Espresso dark mode (Auto, Light, Dark)
- Track local price history, set a target price, check a price on demand, or hear when an item gets cheaper or comes back in stock
- Compare similar items side by side ("Which one stays?") and step through stores with a guided checkout checklist, saved promo codes, and free-shipping progress bars
- Spot better prices locally across stores in your bag or as you browse
- Set a reminder before the last day to return something you bought, and see which size you usually take at a store
- Save items for later, add notes, set a monthly budget, and notice skincare products better not used together
- Share your list with a friend, paste a friend's shared list, or export compact backups, passphrase-encrypted backups, and CSV spreadsheets
- Turn on optional daily exchange rates for multi-currency bags (off by default)
- Look back at what you bought and what you paid
- Use it in English, Hindi, Spanish, or French

**What stays with you, and what is sent**

There is no account, and there are no ads. Your bag is saved in this browser, on this device, and is never sent to the makers of OneBag. Private browsing windows are left alone. To do its work (only if you allow it in Firefox's data prompt), OneBag may contact others:

- The store you are on: OneBag may ask it what is in your bag, and it loads product photos and logos from the store or its image service.
- Stores you saved something from, only if you turn price checks on or press "Check price now": OneBag opens those product pages about once a day (or on demand), without your sign-in or cookies.
- Public exchange-rate feeds, only if you turn on "Update exchange rates daily" in Settings: fetches public USD rates about once a day without cookies or any personal or bag data.
- Open Beauty Facts, a public database, only if you press "Find ingredients": it receives the product's barcode.

**Good to know**

- Your phone and your computer each keep their own bag. They don't sync. To move a bag, use Export Backup (plain, compact, or passphrase-encrypted) on one and Import Backup on the other, in Settings.
- OneBag only sees shopping you do in this browser, not in a store's own app.
- Price checks and reminders only come while Firefox is running.
- OneBag works with many online stores, but not every one. If a store isn't picked up, add the product yourself, or press "This store isn't working?" to report it.
- You still pay at each store. OneBag doesn't place orders and never asks for payment details.
- Skincare tips are general information, not medical advice.

**Why OneBag asks for all websites**

You could shop at any store, so OneBag has to be able to notice "Add to bag" on any store's page. It asks for your OK first, then reads product and bag details on shopping pages and keeps them in your browser.

[Privacy policy](https://github.com/Sanjayks683/onebag/blob/main/PRIVACY.md)
```

**Privacy policy.** Mozilla [no longer needs the text on its own site](https://extensionworkshop.com/documentation/publish/add-on-policies-faq/) and recommends a link in the listing, which the description has. If the form asks for the text anyway, tick the box and paste [PRIVACY.md](../PRIVACY.md).

**Notes for reviewers**

```text
WHAT IT DOES
OneBag keeps one list of the products a shopper has put in the bags of different online stores. No account or test login is needed. Private windows are excluded (incognito: "not_allowed").

TO TEST
1. Install. A welcome page opens. OneBag reads nothing until "Agree and start" is pressed.
2. Open any Shopify store and add a product to its bag.
3. Android: Firefox menu > Extensions > OneBag. Computer: the toolbar button. The product is in the list.
Without shopping: Settings > See Example Bag.

WHY ALL WEBSITES AND activeTab
Shoppers can use any online store and there is no fixed list of them. Content scripts look for store pages and notice products being added to, changed in or removed from the store's bag. Pages that don't look like a store are left alone. activeTab is used when the shopper opens OneBag to manually add the current tab's product, check for missed items on an open store bag page, or draft a store compatibility report. The background script loads product photos and logos from stores' image hosts, checks saved product pages when enabled or requested, and fetches public USD exchange rates only when opted in.

WHAT LEAVES THE DEVICE
There is no OneBag server and no analytics. Nothing is sent to the developer. All background network requests below are gated on Firefox's built-in data consent (mayShare() in apps/extension/src/sharing.ts).
- Current store: OneBag may request the shopper's current bag from the site they are on (same origin, as the store's own pages do). See apps/extension/src/content/store-cart.ts.
- Photos and logos: loaded from the store or its image host, without cookies. See apps/extension/src/background.ts.
- Price checks: daily checks are off by default; "Check price now" runs on demand. Both request saved product pages without cookies to check price and stock availability. See apps/extension/src/priceWatch.ts.
- Live exchange rates: off by default. If enabled ("Update exchange rates daily" or "Refresh rates"), fetches public USD rates from open.er-api.com (fallback api.frankfurter.dev) without cookies or user data. See packages/core/src/insights/fxRates.ts and apps/extension/src/priceWatch.ts.
- Open Beauty Facts: a product's barcode, only when "Find ingredients" is pressed. See packages/core/src/beauty/skincare.ts.
- Compare links open a search with the product's name in a new tab, only when pressed.

BUILD
The code is bundled and minified by Vite and esbuild, both open source. Nothing is obfuscated and no remote code is loaded.
Built on Linux / Windows with Node 22 (replace with the exact OS you built on). Node is at https://nodejs.org. All packages come from npm, at the versions in package-lock.json.
In the top folder of the source package:
  npm ci
  npm run build:firefox
  npm run audit:bundle:firefox
Result: apps/extension/dist-firefox (packaged deterministically via npm run pack:release).
```

Replace "Linux / Windows" or "Node 22" with the exact OS and Node version you really built on. Mozilla's own test computer may have another Node version, so don't leave this out.

## Listed or unlisted

| | **On this site** (listed) | **On your own** (unlisted) |
|---|---|---|
| Who can find it | Anyone | Only people you give the file to |
| Installing on Android | From the add-on's page in Firefox | [By hand from a file](https://extensionworkshop.com/documentation/publish/install-self-distributed/), after tapping the Firefox logo five times to unlock that option |
| Updates | By itself | You arrange them |
| Mozilla's rules and review | Apply | [Apply too](https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/) |

**Choose listed**, and tick "experimental" while friends are testing. Unlike Chrome's "Unlisted", Mozilla has no listed page that only people with the link can find. If that is too public for now, use unlisted, but expect friends to need help with it.

## How long it takes

Mozilla says it [can take up to 24 hours](https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/) to be signed and published, "or longer if your submission is selected for manual review". It gives no time for that. A person may also check it any time after it is published, and can still reject it then. Watch the account's email.

## What OneBag tells people about data

Every new Firefox add-on must say in its file what data it sends, and Firefox shows this when someone installs it. OneBag says `none` is required, and asks before it sends anything.

**The rule.** Sending data means ["any data that is collected, used, transferred, shared, or handled outside of the add-on or the local browser"](https://extensionworkshop.com/documentation/publish/add-on-policies/). It doesn't matter that the makers of OneBag receive nothing. On 9 December 2026 Mozilla's add-ons team [answered another developer](https://discourse.mozilla.org/t/clarification-on-firefox-data-collection-permissions-for-requests-to-the-current-website/150403) that there is "no exception for the site the user is on", and that "none" was only right together with optional entries.

| What OneBag does | Fits Mozilla's group |
|---|---|
| Price checks (daily or on-demand): product addresses, asked for in the background | `browsingActivity` |
| Barcode to Open Beauty Facts | `websiteContent` |
| Asking the store for the current bag, with the shopper's cookies | `websiteContent`, likely `browsingActivity` |
| Loading photos and logos in the background | Not settled by the sources. Read strictly, `websiteContent` |
| Optional live exchange rates (`open.er-api.com` / `api.frankfurter.dev`, no user data) | Off by default and still gated behind consent |

The groups are our reading. Mozilla's answer was about a different add-on.

Mozilla lets some data go without asking when one clear press sends it. That can't cover price checks, photos or the bag request, which happen in the background. "Find ingredients" doesn't name Open Beauty Facts next to the button, so it doesn't clearly qualify either.

**What OneBag does.** Its file lists "none" as required and both groups as optional. Firefox asks its own question when "Agree and start" is pressed, and again for price checks, live exchange rates, or "Find ingredients" if the answer was no. After a no, OneBag doesn't ask stores for the bag, fetch photos or logos in the background, run price checks, fetch exchange rates, or look up ingredients; it still reads the page in front of you.

- Mozilla's [guide](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/) shows exactly this mix of "none" and optional groups.

For doubts, such as the photos, ask in [Mozilla's forum](https://discourse.mozilla.org/c/add-ons/35) before uploading.

## Which phones can use it

- **Android phones:** yes, in Firefox 142 or newer. Recent Firefox versions [need Android 8 or newer](https://www.firefox.com/en-US/firefox/android/144.0/system-requirements/).
- **iPhone:** not yet. [Firefox for iPhone has no add-ons](https://extensionworkshop.com/documentation/publish/version-compatibility/).
- **Chrome on Android:** not yet. OneBag's Chrome version is for computers. On the same phone it does work in Firefox.
- **Firefox Focus:** no. It has no add-ons either.

## Message for friends with an Android phone

Put the store link in place of LINK. This is for the listed version.

```text
Hi! I made OneBag. It shows what you've put in the bags of different online stores in one place, with one total. Could you try it on your phone for a week? It works on Android phones, not on iPhones yet.

1. Install Firefox from the Play Store, or update it if you have it.
2. Open this link in Firefox, not in Chrome: LINK
3. Tap "Add to Firefox". Firefox shows what OneBag is allowed to do. Tap "Add".
4. OneBag opens a welcome page. Press "Agree and start".
5. Shop in Firefox as you normally do, not in a store's app. Add something to the store's bag. You don't have to buy anything.
6. To see your bag, tap Firefox's menu (the three dots), tap "Extensions", then tap "OneBag".

It only knows about shopping you do in Firefox on this phone. It doesn't sync with a computer. To move your bag, open Settings in OneBag, press "Export Backup" and send yourself the file. On the other device, press "Import Backup" and choose it.

If a store doesn't work, stay on that page, open OneBag, scroll down and press "This store isn't working?", then "Copy report", and paste it here. You can read the whole report before you send it.

Your bag stays in Firefox on your phone. I can't see it.
```

If you went for unlisted, replace steps 2 and 3 with these:

```text
2. Save the OneBag file I sent you on your phone.
3. In Firefox, open Settings, then "About Firefox", and tap the Firefox logo five times quickly. Go back to Settings, tap "Install extension from file", choose the file and tap "Add".
```
