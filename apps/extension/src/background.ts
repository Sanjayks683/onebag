import {
  attachCapturedMedia,
  attachObservedOffers,
  clearRuntimeCartCache,
  countMissingFromBag,
  db,
  flushExtensionBadge,
  getSettings,
  markStorePurchasedOnThankYou,
  noteBagPrices,
  notePriceSeen,
  reconcileStoreCartSnapshot,
  removeFromStoreCart,
  restoreItemRecords,
  saveSettings,
  setStoreMeta,
  undoCapturedItem,
  updateExtensionBadge,
  updateStoreCartItemQty,
  upsertCapturedProduct,
  usualSize,
  type CaptureUndoInfo,
  type SyncChangeResult,
} from './db.ts';
import { checkSingleItemPrice, refreshLiveFxRates, startLookingAfter } from './priceWatch.ts';
import { mayShare } from './sharing.ts';
import {
  buildDirectStoreIconCandidates,
  categorizeProduct,
  isListingLikeUrl,
  isSafeImageUrl,
  matchObservedProductToBag,
  parseUnitSize,
  safeHttpUrl,
  setLanguage,
  thumbnailUrl,
  type CartItemRecord,
  type ExtractedProductCandidate,
  type ItemAvailability,
  type LanguageSetting,
  type PlatformKind,
  type UnitSize,
} from '@onebag/core';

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
const MAX_REMOTE_IMAGE_BYTES = 3 * 1024 * 1024;
const MAX_CACHED_IMAGE_BLOB_BYTES = 380 * 1024;
const DOWNSCALE_THRESHOLD_BYTES = 40 * 1024;
const DOWNSCALE_TRIGGER_WIDTH = 360;
const DOWNSCALE_TARGET_WIDTH = 320;

const inFlightLogos = new Map<string, Promise<string | null>>();

function blobToDataUrl(blob: Blob): Promise<string | null> {
  return new Promise<string | null>((resolve) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}

/**
 * Fetch the real brand logo directly from the brand's own website at capture time
 * and cache it as a local data URL (no generated logos, no third-party tracking CDNs).
 * Deduplicated per origin so syncing multiple items from one store fires only 1 fetch.
 */
async function fetchLogoAsDataUrl(urls: string[], pageOrigin: string): Promise<string | null> {
  for (const u of urls) {
    if (typeof u === 'string' && u.startsWith('data:image/')) return u;
  }
  const existing = inFlightLogos.get(pageOrigin);
  if (existing) return existing;

  const task = doFetchLogoAsDataUrl(urls, pageOrigin).finally(() => {
    inFlightLogos.delete(pageOrigin);
  });
  inFlightLogos.set(pageOrigin, task);
  return task;
}

async function doFetchLogoAsDataUrl(urls: string[], pageOrigin: string): Promise<string | null> {
  const candidates: string[] = [];
  for (const u of urls) {
    if (typeof u === 'string' && u && !candidates.includes(u)) candidates.push(u);
  }
  for (const fallback of buildDirectStoreIconCandidates(pageOrigin)) {
    if (!candidates.includes(fallback)) candidates.push(fallback);
  }
  // Chrome built-in favicon cache serves the visited site's exact real icon offline
  if (chrome.runtime.getManifest().permissions?.includes('favicon')) {
    candidates.push(chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(pageOrigin)}&size=128`));
  }

  for (const src of candidates) {
    try {
      const res = await fetch(src, { credentials: 'omit', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (!res.ok) continue;
      const contentLength = Number(res.headers.get('content-length') ?? 0);
      if (Number.isFinite(contentLength) && contentLength > 512 * 1024) continue;
      const blob = await res.blob();
      if (!blob.type.startsWith('image/') || blob.size < 80 || blob.size > 512 * 1024) continue;
      const dataUrl = await blobToDataUrl(blob);
      if (dataUrl) return dataUrl;
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * Fetch the exact product image from the brand's CDN at capture time and cache it locally
 * so hotlink checks or expiring signed CDN URLs never break thumbnails inside OneBag.
 * Downscales large non-Shopify images via OffscreenCanvas so IndexedDB and backups stay lean.
 */
async function cacheProductImageAsDataUrl(imageUrl: string | null | undefined): Promise<string | null> {
  if (!imageUrl) return null;
  if (imageUrl.startsWith('data:image/')) return isSafeImageUrl(imageUrl) ? imageUrl : null;
  try {
    const res = await fetch(thumbnailUrl(imageUrl), { credentials: 'omit', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) return imageUrl;
    const contentLength = Number(res.headers.get('content-length') ?? 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_REMOTE_IMAGE_BYTES) {
      return imageUrl;
    }
    const blob = await res.blob();
    if (!/^image\/(?:png|jpe?g|webp|gif|avif)\b/i.test(blob.type) || blob.size < 200 || blob.size > MAX_REMOTE_IMAGE_BYTES) {
      return imageUrl;
    }

    let finalBlob: Blob = blob;
    if (typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap !== 'undefined') {
      let bitmap: ImageBitmap | null = null;
      try {
        bitmap = await createImageBitmap(blob);
        if (blob.size > DOWNSCALE_THRESHOLD_BYTES || bitmap.width > DOWNSCALE_TRIGGER_WIDTH) {
          const scale = bitmap.width > DOWNSCALE_TARGET_WIDTH ? DOWNSCALE_TARGET_WIDTH / bitmap.width : 1;
          const targetW = Math.max(1, Math.round(bitmap.width * scale));
          const targetH = Math.max(1, Math.round(bitmap.height * scale));
          const canvas = new OffscreenCanvas(targetW, targetH);
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(bitmap, 0, 0, targetW, targetH);
            const encoded =
              (await canvas.convertToBlob({ type: 'image/webp', quality: 0.8 }).catch(() => null)) ??
              (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 }).catch(() => null));
            if (encoded && encoded.size > 0 && (encoded.size < blob.size || bitmap.width > DOWNSCALE_TRIGGER_WIDTH)) {
              finalBlob = encoded;
            }
          }
        }
      } catch {
        // Keep original blob if decoding or OffscreenCanvas encoding fails
      } finally {
        bitmap?.close();
      }
    }

    if (finalBlob.size > MAX_CACHED_IMAGE_BLOB_BYTES) {
      return imageUrl;
    }
    const dataUrl = await blobToDataUrl(finalBlob);
    return dataUrl && isSafeImageUrl(dataUrl) ? dataUrl : imageUrl;
  } catch {
    return imageUrl;
  }
}

type Handler = (msg: Record<string, any>) => Promise<Record<string, unknown>>;

const MUTATING_TYPES = new Set([
  'ONEBAG_CAPTURE_ITEM',
  'ONEBAG_UNDO_ITEM',
  'ONEBAG_SYNC_CART_SNAPSHOT',
  'ONEBAG_REMOVE_FROM_CART',
  'ONEBAG_UPDATE_CART_QTY',
  'ONEBAG_MARK_PURCHASED',
  'ONEBAG_RESTORE_ITEMS',
]);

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

  ONEBAG_FETCH_SITE_LOGO: async (msg) => {
    const urls = Array.isArray(msg.logoUrls) ? msg.logoUrls : [];
    const inline = urls.find((u): u is string => typeof u === 'string' && u.startsWith('data:image/')) ?? null;
    if (!(await mayShare())) return { logoDataUrl: inline };
    return { logoDataUrl: await fetchLogoAsDataUrl(urls, String(msg.origin)) };
  },

  ONEBAG_CACHE_IMAGE: async (msg) => {
    const settings = await getSettings();
    const imageUrl = String(msg.imageUrl);
    if (!settings.cacheThumbnails || !(await mayShare())) return { imageUrl };
    return { imageUrl: await cacheProductImageAsDataUrl(imageUrl) };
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
    const origin = String(msg.storeOrigin || msg.origin || '');
    const rawCandidate = (msg.candidate ?? {}) as Partial<ExtractedProductCandidate>;
    const availability = (msg.availability ?? rawCandidate.availability) as ItemAvailability | undefined;
    const candidate: ExtractedProductCandidate = {
      origin: rawCandidate.origin || origin,
      productUrl: String(rawCandidate.productUrl || msg.productUrl || origin),
      title: rawCandidate.title ?? (typeof msg.title === 'string' ? msg.title : null),
      brand: rawCandidate.brand ?? (typeof msg.brand === 'string' ? msg.brand : null),
      variantLabel: rawCandidate.variantLabel ?? null,
      priceMinor: rawCandidate.priceMinor ?? (typeof msg.priceMinor === 'number' ? msg.priceMinor : null),
      priceVaries: rawCandidate.priceVaries,
      currency: rawCandidate.currency ?? (typeof msg.currency === 'string' ? msg.currency : null),
      gtin: rawCandidate.gtin ?? (typeof msg.gtin === 'string' ? msg.gtin : null),
      availability,
      source: rawCandidate.source ?? 'json-ld',
      confidence: typeof rawCandidate.confidence === 'number' ? rawCandidate.confidence : 0.85,
    };

    const [drop, settings] = await Promise.all([
      notePriceSeen(origin, candidate, availability ? { availability } : undefined),
      getSettings(),
    ]);

    // Zero-key 100% local cross-store price matching against items sitting in other stores
    if (
      candidate.title &&
      candidate.priceMinor &&
      candidate.priceMinor > 0 &&
      candidate.currency &&
      !candidate.priceVaries &&
      !isListingLikeUrl(candidate.productUrl)
    ) {
      try {
        const otherStoreItems = (await db.items.where('status').anyOf('in_bag', 'saved').toArray()).filter(
          (i) => !i.deletedAt && !i.isSample && i.origin !== origin && i.priceMinor > 0,
        );
        if (otherStoreItems.length > 0) {
          const unitSize =
            (msg.unitSize as UnitSize | null | undefined) ??
            parseUnitSize(`${candidate.title} ${candidate.variantLabel ?? ''}`);
          const matches = matchObservedProductToBag(
            {
              origin,
              productUrl: candidate.productUrl,
              title: candidate.title,
              brand: candidate.brand ?? null,
              priceMinor: candidate.priceMinor,
              currency: candidate.currency,
              gtin: candidate.gtin ?? null,
              unitSize,
              merchant: typeof msg.storeName === 'string' && msg.storeName.trim() ? msg.storeName.trim() : undefined,
              fetchedAt: Date.now(),
            },
            otherStoreItems,
          );
          if (matches.length > 0) {
            await attachObservedOffers(matches);
          }
        }
      } catch {
        // Non-fatal: local offer enrichment must never block price-drop toasts
      }
    }

    return { drop: settings.showCaptureToast ? drop : null };
  },

  ONEBAG_CHECK_PRICE_NOW: async (msg) => {
    const res = await checkSingleItemPrice(String(msg.itemId ?? ''));
    return res;
  },

  ONEBAG_REFRESH_FX_RATES: async () => refreshLiveFxRates(true),

  ONEBAG_STORE_SHIPPING_HINT: async (msg) => {
    const safeOriginUrl = safeHttpUrl(typeof msg.origin === 'string' ? msg.origin : '');
    const origin = safeOriginUrl ? new URL(safeOriginUrl).origin : '';
    const rawThreshold = typeof msg.thresholdMinor === 'number' && Number.isFinite(msg.thresholdMinor) ? Math.round(msg.thresholdMinor) : 0;
    const thresholdMinor = Number.isSafeInteger(rawThreshold) && rawThreshold > 0 ? rawThreshold : null;
    const rawCurrency = typeof msg.currency === 'string' ? msg.currency.trim().toUpperCase() : '';
    const currency = /^[A-Z]{3}$/.test(rawCurrency) ? rawCurrency : null;
    if (!origin || !thresholdMinor) return { updated: false };
    const existing = await db.stores.get(origin);
    if (existing?.ignored) return { updated: false };
    if (existing?.freeShippingThresholdMinor && existing.freeShippingThresholdMinor > 0) {
      return { updated: false };
    }
    await setStoreMeta(origin, {
      freeShippingThresholdMinor: thresholdMinor,
      ...(currency ? { freeShippingCurrency: currency } : {}),
    });
    return { updated: true };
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
  if (!(await mayShare())) return;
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

async function stopOpenPages(): Promise<void> {
  clearRuntimeCartCache();
  await flushExtensionBadge();
  for (const tab of await chrome.tabs.query({})) {
    if (tab.id !== undefined) void chrome.tabs.sendMessage(tab.id, { type: 'ONEBAG_STOP' }).catch(() => {});
  }
}

async function broadcastLanguageToTabs(language: LanguageSetting | undefined): Promise<void> {
  setLanguage(language);
  for (const tab of await chrome.tabs.query({})) {
    if (tab.id !== undefined) void chrome.tabs.sendMessage(tab.id, { type: 'ONEBAG_SET_LANG', language }).catch(() => {});
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const type = typeof msg?.type === 'string' ? msg.type : '';
  if (type === 'ONEBAG_MAY_START') {
    Promise.all([getSettings(), mayShare()]).then(
      ([s, askStore]) => {
        setLanguage(s.language);
        sendResponse({ allowed: Boolean(s.agreedAt), language: s.language, askStore });
      },
      () => sendResponse({ allowed: false }),
    );
    return true;
  }
  if (type === 'ONEBAG_AGREED') {
    void startOpenPages();
    return false;
  }
  if (type === 'ONEBAG_STOP_ALL') {
    void stopOpenPages().then(
      () => sendResponse({ ok: true }),
      () => sendResponse({ ok: false }),
    );
    return true;
  }
  if (type === 'ONEBAG_BROADCAST_LANG') {
    void broadcastLanguageToTabs(msg.language as LanguageSetting | undefined).then(
      () => sendResponse({ ok: true }),
      () => sendResponse({ ok: false }),
    );
    return true;
  }
  const handler = Object.hasOwn(handlers, type) ? handlers[type] : undefined;
  if (!handler) return false;
  runIfAgreed(handler, msg, MUTATING_TYPES.has(type)).then(
    (res) => sendResponse({ ok: true, ...res }),
    (err: unknown) => sendResponse({ ok: false, error: err instanceof Error ? err.message : 'OneBag could not save that change.' }),
  );
  return true;
});

async function runIfAgreed(
  handler: Handler,
  msg: Record<string, unknown>,
  flushBadge = false,
): Promise<Record<string, unknown>> {
  const settings = await getSettings();
  setLanguage(settings.language);
  if (!settings.agreedAt) throw new Error('OneBag is off until you agree on its welcome page.');
  const res = await handler(msg);
  if (flushBadge) await flushExtensionBadge();
  return res;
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
