import {
  attachCapturedMedia,
  countMissingFromBag,
  db,
  getSettings,
  markStorePurchasedOnThankYou,
  noteBagPrices,
  notePriceSeen,
  reconcileStoreCartSnapshot,
  removeFromStoreCart,
  restoreItemRecords,
  saveSettings,
  undoCapturedItem,
  updateExtensionBadge,
  updateStoreCartItemQty,
  upsertCapturedProduct,
  usualSize,
  type CaptureUndoInfo,
  type SyncChangeResult,
} from './db.ts';
import { startLookingAfter } from './priceWatch.ts';
import { mayShare } from './sharing.ts';
import { buildDirectStoreIconCandidates, categorizeProduct, setLanguage, thumbnailUrl, type CartItemRecord, type ExtractedProductCandidate, type PlatformKind } from '@onebag/core';

startLookingAfter();
void getSettings().then((s) => setLanguage(s.language));

chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});
  void updateExtensionBadge();
  // Writes the settings back without anything an older version kept
  void saveSettings({});
  // Nothing works before the shopper has agreed, so ask right away
  void getSettings().then((s) => {
    if (!s.agreedAt) void chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') });
  });
});

chrome.runtime.onStartup.addListener(() => {
  void updateExtensionBadge();
});

/** One unresponsive image host must not hold up the others (or keep the worker waiting forever). */
const FETCH_TIMEOUT_MS = 6000;

/**
 * Fetch the real brand logo directly from the brand's own website at capture time
 * and cache it as a local data URL (no generated logos, no third-party tracking CDNs).
 */
async function fetchLogoAsDataUrl(urls: string[], pageOrigin: string): Promise<string | null> {
  const candidates: string[] = [];
  for (const u of urls) {
    if (u.startsWith('data:image/')) return u;
    if (!candidates.includes(u)) candidates.push(u);
  }
  for (const fallback of buildDirectStoreIconCandidates(pageOrigin)) {
    if (!candidates.includes(fallback)) candidates.push(fallback);
  }
  // Chrome built-in favicon cache serves the visited site's exact real icon offline
  if (chrome.runtime.getManifest().permissions?.includes('favicon')) candidates.push(chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(pageOrigin)}&size=128`));

  for (const src of candidates) {
    try {
      const res = await fetch(src, { credentials: 'omit', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (!res.ok) continue;
      const blob = await res.blob();
      if (!blob.type.startsWith('image/') || blob.size < 80 || blob.size > 512 * 1024) continue;
      return await new Promise<string | null>((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(blob);
      });
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * Fetch the exact product image from the brand's CDN at capture time and cache it locally
 * so hotlink checks or expiring signed CDN URLs never break thumbnails inside OneBag.
 */
async function cacheProductImageAsDataUrl(imageUrl: string | null | undefined): Promise<string | null> {
  if (!imageUrl) return null;
  if (imageUrl.startsWith('data:image/')) return imageUrl;
  try {
    const res = await fetch(thumbnailUrl(imageUrl), { credentials: 'omit', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) return imageUrl;
    const blob = await res.blob();
    if (!blob.type.startsWith('image/') || blob.size < 200 || blob.size > 1500 * 1024) {
      return imageUrl;
    }
    return await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : imageUrl);
      reader.onerror = () => resolve(imageUrl);
      reader.readAsDataURL(blob);
    });
  } catch {
    return imageUrl;
  }
}

type Handler = (msg: Record<string, any>) => Promise<Record<string, unknown>>;

const handlers: Record<string, Handler> = {
  ONEBAG_CAPTURE_ITEM: async (msg) => {
    const payload = msg.payload as {
      candidate: ExtractedProductCandidate;
      storeName?: string | null;
      logoUrls?: string[];
      platform?: PlatformKind;
      cartUrl?: string | null;
      /** Part of a whole-cart response: only announce it if something actually changed. */
      quiet?: boolean;
      sentAt?: number;
      answeredAt?: number;
      returnDays?: number | null;
    };
    const { candidate } = payload;
    const settings = await getSettings();
    const { item, merged, changed, previousQty, undo } = await upsertCapturedProduct({
      candidate,
      storeName: payload.storeName,
      platform: payload.platform,
      cartUrl: payload.cartUrl,
      returnDays: payload.returnDays,
      inStoreCart: true,
      sentAt: payload.sentAt,
      answeredAt: payload.answeredAt,
    });
    if (!item) return { itemId: null };
    void cacheMediaInBackground(item, candidate, payload.logoUrls ?? [], settings.cacheThumbnails);
    return {
      itemId: item.id,
      merged,
      previousQty,
      undo,
      title: item.title,
      variantLabel: item.variantLabel,
      showToast: settings.showCaptureToast && (changed || !payload.quiet),
    };
  },

  ONEBAG_FETCH_SITE_LOGO: async (msg) => ({
    logoDataUrl: await fetchLogoAsDataUrl(Array.isArray(msg.logoUrls) ? msg.logoUrls : [], String(msg.origin)),
  }),

  ONEBAG_CACHE_IMAGE: async (msg) => {
    const settings = await getSettings();
    const imageUrl = String(msg.imageUrl);
    return { imageUrl: settings.cacheThumbnails ? await cacheProductImageAsDataUrl(imageUrl) : imageUrl };
  },

  ONEBAG_UNDO_ITEM: async (msg) => {
    await undoCapturedItem(
      String(msg.itemId),
      msg.undo as CaptureUndoInfo | undefined,
      Boolean(msg.merged),
      typeof msg.previousQty === 'number' ? msg.previousQty : undefined,
    );
    return {};
  },

  ONEBAG_SYNC_CART_SNAPSHOT: async (msg) => {
    const details = (msg.details ?? null) as ExtractedProductCandidate | null;
    const res = await reconcileStoreCartSnapshot(
      String(msg.origin),
      Array.isArray(msg.items) ? (msg.items as ExtractedProductCandidate[]) : [],
      typeof msg.totalCount === 'number' ? msg.totalCount : undefined,
      {
        allowRemovals: msg.allowRemovals === true,
        partial: msg.partial === true,
        addMissing: msg.addMissing === true,
        sentAt: typeof msg.sentAt === 'number' ? msg.sentAt : undefined,
        answeredAt: typeof msg.answeredAt === 'number' ? msg.answeredAt : undefined,
        read: msg.read === true,
        evenDismissed: msg.evenDismissed === true,
        details,
        storeName: msg.storeName as string | undefined,
        platform: msg.platform as PlatformKind | undefined,
        cartUrl: msg.cartUrl as string | undefined,
        returnDays: typeof msg.returnDays === 'number' ? msg.returnDays : null,
      },
    );
    const settings = await getSettings();
    for (const item of res.addedRecords ?? []) {
      void cacheMediaInBackground(item, { imageUrl: item.imageUrl }, Array.isArray(msg.logoUrls) ? msg.logoUrls : [], settings.cacheThumbnails);
    }
    return { ...res, addedRecords: undefined, showToast: settings.showCaptureToast };
  },

  ONEBAG_USUAL_SIZE: async (msg) => {
    const { category } = categorizeProduct({ title: String(msg.title), productUrl: String(msg.productUrl) });
    return { size: (await getSettings()).showCaptureToast ? await usualSize(String(msg.origin), category) : null };
  },

  ONEBAG_COUNT_MISSING: async (msg) => ({
    missing: await countMissingFromBag(String(msg.origin), Array.isArray(msg.items) ? (msg.items as ExtractedProductCandidate[]) : []),
  }),

  ONEBAG_REMOVE_FROM_CART: async (msg) => withToastSetting(removeFromStoreCart(String(msg.origin), msg.target ?? {})),

  ONEBAG_UPDATE_CART_QTY: async (msg) =>
    withToastSetting(updateStoreCartItemQty(String(msg.origin), msg.target ?? {}, Number(msg.quantity), msg.sentAt, msg.answeredAt)),

  ONEBAG_BAG_PRICES: async (msg) => {
    await noteBagPrices(String(msg.origin), Array.isArray(msg.rows) ? msg.rows : []);
    return { ok: true };
  },

  ONEBAG_MARK_PURCHASED: async (msg) =>
    withToastSetting(markStorePurchasedOnThankYou(String(msg.origin), typeof msg.orderKey === 'string' ? msg.orderKey : null)),

  ONEBAG_PRICE_SEEN: async (msg) => {
    const [drop, settings] = await Promise.all([
      notePriceSeen(String(msg.origin), msg.candidate as ExtractedProductCandidate),
      getSettings(),
    ]);
    return { drop: settings.showCaptureToast ? drop : null };
  },

  ONEBAG_RESTORE_ITEMS: async (msg) => {
    await restoreItemRecords(
      Array.isArray(msg.records) ? (msg.records as CartItemRecord[]) : [],
      Array.isArray(msg.createdIds) ? msg.createdIds.map(String) : [],
    );
    return {};
  },
};

async function withToastSetting(change: Promise<SyncChangeResult>): Promise<Record<string, unknown>> {
  const [res, settings] = await Promise.all([change, getSettings()]);
  return { ...res, showToast: settings.showCaptureToast };
}

/** Runs after the capture has been saved and confirmed, so slow image servers never delay or lose an item. */
async function cacheMediaInBackground(
  item: CartItemRecord,
  candidate: Pick<ExtractedProductCandidate, 'imageUrl'>,
  logoUrls: string[],
  cacheThumbnails: boolean,
): Promise<void> {
  try {
    const store = await db.stores.get(item.origin);
    const [logoDataUrl, imageDataUrl] = await Promise.all([
      store?.logoDataUrl?.startsWith('data:image/') ? null : fetchLogoAsDataUrl(logoUrls, item.origin),
      cacheThumbnails && !item.imageUrl?.startsWith('data:image/') ? cacheProductImageAsDataUrl(candidate.imageUrl) : null,
    ]);
    await attachCapturedMedia(item.id, { sourceImageUrl: candidate.imageUrl, imageDataUrl, origin: item.origin, logoDataUrl });
  } catch {
    // Cosmetic only: the item keeps its original image URL
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const handler = typeof msg?.type === 'string' && Object.hasOwn(handlers, msg.type) ? handlers[msg.type] : undefined;
  if (msg?.type === 'ONEBAG_MAY_START') {
    Promise.all([getSettings(), mayShare()]).then(
      ([s, askStore]) => {
        setLanguage(s.language);
        sendResponse({ allowed: Boolean(s.agreedAt), language: s.language, askStore });
      },
      () => sendResponse({ allowed: false }),
    );
    return true;
  }
  if (msg?.type === 'ONEBAG_AGREED') {
    void startOpenPages();
    return false;
  }
  if (!handler) return false;
  runIfAgreed(handler, msg).then(
    (res) => sendResponse({ ok: true, ...res }),
    (err: unknown) => sendResponse({ ok: false, error: err instanceof Error ? err.message : 'OneBag could not save that change.' }),
  );
  return true;
});

async function runIfAgreed(handler: Handler, msg: Record<string, unknown>): Promise<Record<string, unknown>> {
  const settings = await getSettings();
  setLanguage(settings.language);
  if (!settings.agreedAt) throw new Error('OneBag is off until you agree on its welcome page.');
  return handler(msg);
}

// Firefox: said yes, or changed their mind in its settings
chrome.permissions?.onAdded?.addListener(() => void startOpenPages());
chrome.permissions?.onRemoved?.addListener(() => void startOpenPages());

/** Pages opened before the shopper agreed have been waiting for this. */
async function startOpenPages(): Promise<void> {
  if (!(await getSettings()).agreedAt) return;
  const askStore = await mayShare();
  for (const tab of await chrome.tabs.query({})) {
    if (tab.id !== undefined) void chrome.tabs.sendMessage(tab.id, { type: 'ONEBAG_START', askStore }).catch(() => {});
  }
}
