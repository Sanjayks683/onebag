# OneBag Privacy Policy

Last updated: 26 December 2026

**In short:** what OneBag remembers stays in your browser, on your device. There is no OneBag account and no OneBag server, so the people who make OneBag never receive your data. There are no ads and no tracking.

## What OneBag looks at

OneBag is off until you press "Agree and start" on its welcome page. Before that it reads nothing.

To notice when you add, change or remove something in a store's bag, OneBag runs on the web pages you open. It checks whether a page looks like a clothing, shoe, beauty or home store. If it does, it looks at:

- **The product on the page:** name, brand, size or colour, price, stock availability, photo, description, material or ingredients.
- **What you do with the store's bag:** clicks on buttons such as "Add to bag" or "Remove", and the store's own bag requests and answers. A store's answer can contain other details. OneBag picks out the products and does not save the rest.
- **Store details:** return window days or free-shipping thresholds when the store's page mentions them.
- **Order confirmation pages:** only to mark the items in your bag as bought. OneBag does not save your name, address or payment details.

On other pages OneBag does nothing further and does not record your visit. Private and incognito windows are left alone in both Chrome and Firefox (`incognito: "not_allowed"`).

## What OneBag saves in your browser

- Items in your bag, saved for later, bought or removed: the product details above, the link, quantity, price, local price history points (up to 24 per item), any target price you set, availability status (in stock or out of stock), dates, and any note you write.
- Matching prices seen at other stores in your bag or as you browse, saved locally on your device so you can compare across stores without any outside search service.
- The stores those items came from: name, logo, web address, which order page was last counted, any promo code or note you save for that store, and free-shipping thresholds.
- Reminders to return something, only when you set one, and how many days a store takes things back, when its pages say so.
- Your settings, such as appearance/theme (`Auto`, `Light`, `Dark`), language, currency, region, monthly budget, and cached exchange rates if you turn live rates on.

This is kept in your browser's own storage. OneBag does not add a password or encryption to live browser storage, so anyone who can use your browser profile can see it. (If you export a backup file, you can optionally encrypt that file with a passphrase.)

## How it is used

Only to show your bag, keep it up to date, and give you totals, price history, price-drop, target-price and back-in-stock notices, return reminders, the size you usually take, cross-store comparisons, and shopping tips. It is not used for anything else.

## When your browser contacts someone else

OneBag sends nothing to its makers. Your browser does contact others in these cases:

- **The store you are on.** OneBag may ask it for your current bag, the way the store's own pages do. Product photos and logos are loaded from the store or the image service it uses (in Firefox, only if you allow it in Firefox's data prompt).
- **Price checks, only if you turn them on or ask for one.** With "Tell me when something gets cheaper", OneBag opens the pages of products in your bag and saved list by itself, about once a day each, and compares the price and stock availability. Pressing **"Check price now"** on an item behaves the same way on demand. Both run without your store sign-in or cookies (and respect Firefox's data consent), so the store sees an ordinary visit from your internet address. Daily checks are off unless you say yes; you can turn them off in Settings.
- **Exchange rates, only if you turn them on.** If you enable **"Update exchange rates daily"** in Settings (or press **"Refresh rates"**), OneBag fetches public USD exchange rates (from `open.er-api.com`, falling back to `api.frankfurter.dev`) about once a day without cookies or any personal or bag data. Off by default; otherwise offline estimates are used.
- **Stores and search sites you choose.** If you press a compare link, that site opens with the product's name in the search.
- **Open Beauty Facts.** If you ask OneBag to look up a product's ingredients, the product's barcode is sent to this public database.

Each of these sites handles what it receives under its own privacy policy.

**Store reports.** If you press "This store isn't working?", OneBag shows a short report: the address of the product or bag page (on any other page only the store's), how much of the page it could read, how many items OneBag has from that store, your comment, and your OneBag and browser version. It doesn't list what is in your bag. OneBag doesn't send it. You decide whether to copy it or post it on GitHub, where it is public.

OneBag never sells your data, never uses or passes it on for advertising, and never uses it to judge credit or lending. Nobody working on OneBag can read it.

## How long it is kept, and how to delete it

- Everything stays until you delete it. Removed items leave the History screen after 30 days, but stay in your browser's storage until you delete all data.
- **Settings → Delete all local data** erases everything OneBag has saved and switches it off until you agree again.
- Removing OneBag from your browser also erases it.
- **Settings → Export Backup** saves a copy as a file on your device. You can optionally leave out cached photos (**Compact backup (no photos)**) or encrypt the file locally in your browser with a passphrase you choose (using AES-GCM, so it cannot be read without that passphrase). **Settings → Export CSV** saves a local spreadsheet on your device. You decide where exported files go.
- **Settings → Stores** lets you pause a store.

## Chrome Web Store user data policy

The use of information received from Google APIs will adhere to the Chrome Web Store User Data Policy, including the Limited Use requirements. The same applies to all other information described on this page.

## Changes

If OneBag starts handling data differently, this page will change first, and the date at the top with it. Important changes will also be shown inside OneBag.

## Questions

Ask at [github.com/Sanjayks683/onebag/issues](https://github.com/Sanjayks683/onebag/issues). Issues are public, so please leave out anything personal. To report a security problem privately, see [SECURITY.md](SECURITY.md).
