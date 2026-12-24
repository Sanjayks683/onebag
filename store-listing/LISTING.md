# Chrome Web Store: what to paste where

The order follows the developer dashboard. Images are in [images](images).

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
• Open OneBag in the side panel while you shop, or as a full page
• Hear when something gets cheaper, if you turn that on
• Set a reminder before the last day to return something you bought
• See which size you usually take at a store
• Save items for later, add notes, and set a monthly budget
• Notice when two items are much alike, or skincare products are better not used together
• Share your list with a friend
• Look back at what you bought and what you paid
• Undo a change with one click
• Use it in English or Hindi

PRIVATE BY DESIGN
There is no account, and there are no ads. Your bag is saved in your own browser and is never sent to the makers of OneBag.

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
Wakes OneBag up now and then for two things the user turns on: checking whether a saved product got cheaper, and a reminder before the last day to return a purchase.
```

notifications

```text
Shows those two messages: a saved product got cheaper, or a purchase can only be returned for a few more days.
```

Host permission (all websites)

```text
Shoppers can use any online store, and there is no fixed list of them. OneBag needs to run on store pages to notice when a product is added to, changed in or removed from the store's bag, and to read that product's name, size, price and photo. It also loads product photos and store logos so they can be shown in the list, and, if the user turns price checks on, the pages of products they saved. Nothing is read until the user agrees on the welcome page that opens after installing. Pages that don't look like a store are left alone. Everything is saved in the user's browser and nothing is sent to the developer.
```

**Remote code:** No, I am not using remote code.

**Data usage.** The rules count data that never leaves the computer too, so tick:

- **Website content:** product details from store pages.
- **Web history:** links to the products in the bag, and when they were added.
- **User activity:** clicks on bag buttons, and the store's bag requests.
- **Financial and payment information:** OneBag never reads cards or payment details, but it notes which items were bought and their price, and this group includes transactions.

Leave the others empty. Then tick all three statements: data isn't sold or passed on outside the approved uses, isn't used for anything unrelated, and isn't used for credit or lending.

**Privacy policy URL:** https://github.com/Sanjayks683/onebag/blob/main/PRIVACY.md
