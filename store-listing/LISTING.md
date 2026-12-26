# Chrome Web Store: what to paste where

The order follows the developer dashboard. Images are in [images](images). For Firefox, including Android phones, see [FIREFOX.md](FIREFOX.md).

## Before you start

1. Consider a new email address just for this. The account's address can't be changed later, and the contact address you verify is shown on the store page.
2. Build and package deterministic Chrome, Firefox, and source zips (plus `release/SHA256SUMS.txt`) from a clean committed tree with Node 22:

   ```bash
   npm ci
   npm run build:firefox
   npm run audit:bundle:firefox
   npm run pack:release
   ```

   This writes `release/onebag-chrome-v0.2.0.zip`, `release/onebag-firefox-v0.2.0.zip`, `release/onebag-source-v0.2.0.zip`, and `release/SHA256SUMS.txt`.
3. Open the [developer dashboard](https://chrome.google.com/webstore/devconsole), accept the agreement and pay the one-time registration fee.
4. On the **Account** page, fill in the publisher name (shown as "Offered by") and verify the contact email.
5. Go to **Items**, add a new item (or upload a new package on an existing item) and upload `release/onebag-chrome-v0.2.0.zip`. Then fill in the tabs below.

## Store listing tab

**Title and summary** come from the uploaded file:

- Title: OneBag — Universal Lifestyle Cart
- Summary: See your clothing, shoe and beauty shopping bags together in one private place. No account, no ads, no tracking.

**Description**

```text
OneBag shows what you've put in the shopping bags of different clothing, shoe and beauty stores in one place, with one total.

Shop as you normally do. When you add something to a store's bag, it appears in OneBag. Change the quantity or remove it on the store, and OneBag follows.

WHAT YOU CAN DO
• See everything you're thinking of buying, across stores, with the full total
• Open OneBag in the side panel (Bag, Saved, Insights) while you shop, or as a full page with keyboard shortcuts
• Switch between light and Warm Espresso dark mode (Auto, Light, Dark)
• Track local price history, set a target price, check a price on demand, or hear when an item gets cheaper or comes back in stock
• Compare similar items side by side ("Which one stays?") and step through stores with a guided checkout checklist, saved promo codes, and free-shipping progress bars
• Spot better prices locally across stores in your bag or as you browse
• Set a reminder before the last day to return something you bought, and see which size you usually take at a store
• Save items for later, add notes, set a monthly budget, and notice skincare products better not used together
• Share your list with a friend, paste a friend's shared list, or export compact backups, passphrase-encrypted backups, and CSV spreadsheets
• Turn on optional daily exchange rates for multi-currency bags (off by default)
• Look back at what you bought and what you paid, and undo changes with one click
• Use it in English, Hindi, Spanish, or French

PRIVATE BY DESIGN
There is no account, and there are no ads. Your bag is saved in your own browser and is never sent to the makers of OneBag. Incognito windows are left alone.

GOOD TO KNOW
• OneBag works with many online stores, but not every one. If a store isn't picked up, add the product yourself from the side panel, or press "This store isn't working?" to report it.
• You still pay at each store. OneBag doesn't place orders and never asks for payment details.
• Skincare tips are general information, not medical advice.

WHY OneBag ASKS TO READ WEBSITES
You could shop at any store, so OneBag has to be able to notice "Add to bag" on any store's page. It asks for your OK first, then reads product and bag details on shopping pages and keeps them in your browser.
```

| Field | Choose or paste |
|---|---|
| Category | Shopping |
| Language | English |
| Store icon | `icon-128.png` |
| Screenshots, in this order | `screenshot-1` to `screenshot-5` |
| Small promo tile | `promo-small-440x280.png` |
| Marquee promo tile | `promo-large-1400x560.png` |
| Homepage URL | https://github.com/Sanjayks683/onebag |
| Support URL | https://github.com/Sanjayks683/onebag/issues |
| Mature content | No |

## Privacy tab

**Single purpose**

```text
OneBag keeps one combined list of the products a shopper has put in the bags of different online stores, and keeps that list up to date.
```

**Why each permission is needed**

activeTab

```text
Reads the address and title of the tab the shopper is currently looking at when they open OneBag to add the current product manually, check for missed items on a store's bag page, or create a store compatibility report.
```

sidePanel

```text
Shows the combined shopping bag in Chrome's side panel, so shoppers can see it next to the store they are on.
```

favicon

```text
Shows a store's icon next to its items when the store's own logo can't be loaded.
```

alarms

```text
Wakes OneBag up now and then for things the user turns on: checking whether a saved product got cheaper, hit a target price, or came back in stock; reminding before the last day to return a purchase; and refreshing public USD exchange rates once a day if live rates are enabled.
```

notifications

```text
Shows those opt-in alerts: a saved product got cheaper, reached a target price, or came back in stock, or a purchase can only be returned for a few more days.
```

Host permission (all websites)

```text
Shoppers can use any online store, and there is no fixed list of them. OneBag needs to run on store pages to notice when a product is added to, changed in or removed from the store's bag, and to read that product's name, size, price, availability and photo. It also loads product photos and store logos so they can be shown in the list, checks saved product pages without cookies when the user turns on daily price checks or presses "Check price now", and fetches public USD exchange rates without cookies only if the user turns on daily exchange rates in Settings. Nothing is read until the user agrees on the welcome page that opens after installing. Pages that don't look like a store are left alone, and incognito windows are never accessed (incognito: "not_allowed"). Everything is saved in the user's browser and nothing is sent to the developer.
```

**Remote code:** No, I am not using remote code.

**Data usage.** The rules count data that never leaves the computer too, so tick:

- **Website content:** product details from store pages.
- **Web history:** links to the products in the bag, and when they were added.
- **User activity:** clicks on bag buttons, and the store's bag requests.
- **Financial and payment information:** OneBag never reads cards or payment details, but it notes which items were bought and their price, and this group includes transactions.

Leave the others empty. Then tick all three statements: data isn't sold or passed on outside the approved uses, isn't used for anything unrelated, and isn't used for credit or lending.

**Privacy policy URL:** https://github.com/Sanjayks683/onebag/blob/main/PRIVACY.md

## Distribution tab

- **Visibility:** Unlisted. Only people with the link can find it. Change it to Public when you are ready.
- **Regions:** All regions.

Then submit it for review. Google says most reviews take a few days and some take a few weeks. New developers and add-ons that work on every website can take longer. If it is still waiting after three weeks, contact developer support.

## Message for the first testers

Put the store link in place of LINK. It also works in Microsoft Edge, which may first ask to allow add-ons from other stores.

```text
Hi! I made OneBag. It shows what you've put in the bags of different online stores in one place, with one total. Could you try it for a week?

1. On a computer, open this in Chrome or Edge and add it: LINK
2. Press "Agree and start", then shop as you normally do. You don't have to buy anything.
3. Click the OneBag icon next to the address bar to see your bag.

If a store doesn't work, stay on that page, scroll down in OneBag and press "This store isn't working?", then "Copy report", and paste it here. You can read the whole report before you send it.

Your bag stays in your own browser. I can't see it.
```
