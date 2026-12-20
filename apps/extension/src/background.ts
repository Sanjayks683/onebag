import { db, getSettings, updateExtensionBadge, updateItemVariantQty, upsertCapturedProduct } from './db.ts';
import { buildDirectStoreIconCandidates, type ExtractedProductCandidate, type PlatformKind } from '@onebag/core';

chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});
  void updateExtensionBadge();
});

chrome.runtime.onStartup.addListener(() => {
  void updateExtensionBadge();
});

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
  candidates.push(chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(pageOrigin)}&size=128`));

  for (const src of candidates) {
    try {
      const res = await fetch(src, { credentials: 'omit' });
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
    const res = await fetch(imageUrl, { credentials: 'omit' });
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

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'ONEBAG_CAPTURE_ITEM') {
    const payload = msg.payload as {
      candidate: ExtractedProductCandidate;
      storeName?: string | null;
      logoUrls?: string[];
      logoUrl?: string | null;
      platform?: PlatformKind;
      cartUrl?: string | null;
    };
    (async () => {
      try {
        const settings = await getSettings();
        const urlList = Array.isArray(payload.logoUrls)
          ? payload.logoUrls
          : payload.logoUrl
            ? [payload.logoUrl]
            : [];
        const [logoDataUrl, cachedImageUrl] = await Promise.all([
          fetchLogoAsDataUrl(urlList, payload.candidate.origin),
          settings.cacheThumbnails ? cacheProductImageAsDataUrl(payload.candidate.imageUrl) : Promise.resolve(payload.candidate.imageUrl ?? null),
        ]);
        const { item, merged, previousQty, undo } = await upsertCapturedProduct({
          candidate: { ...payload.candidate, imageUrl: cachedImageUrl },
          storeName: payload.storeName,
          logoDataUrl,
          platform: payload.platform,
          cartUrl: payload.cartUrl,
        });
        sendResponse({
          ok: true,
          itemId: item.id,
          merged,
          previousQty,
          undo,
          title: item.title,
          variantLabel: item.variantLabel,
          showToast: settings.showCaptureToast,
        });
      } catch (err) {
        sendResponse({ ok: false, error: err instanceof Error ? err.message : 'Capture failed' });
      }
    })();
    return true;
  }

  if (msg?.type === 'ONEBAG_FETCH_SITE_LOGO' && typeof msg.origin === 'string') {
    (async () => {
      const logoDataUrl = await fetchLogoAsDataUrl(
        Array.isArray(msg.logoUrls) ? (msg.logoUrls as string[]) : [],
        msg.origin,
      );
      sendResponse({ ok: true, logoDataUrl });
    })();
    return true;
  }

  if (msg?.type === 'ONEBAG_UNDO_ITEM' && typeof msg.itemId === 'string') {
    (async () => {
      const undo = msg.undo as { mode?: string; variantLabel?: string; previousQty?: number } | undefined;
      if (undo?.mode === 'remove-variant' && undo.variantLabel) {
        await updateItemVariantQty(msg.itemId, undo.variantLabel, 0);
      } else if (undo?.mode === 'decrement-variant' && undo.variantLabel && typeof undo.previousQty === 'number') {
        await updateItemVariantQty(msg.itemId, undo.variantLabel, undo.previousQty);
      } else if (msg.merged && typeof msg.previousQty === 'number' && msg.previousQty >= 1) {
        await db.items.update(msg.itemId, { quantity: msg.previousQty, updatedAt: Date.now() });
      } else {
        await db.items.delete(msg.itemId);
      }
      await updateExtensionBadge();
      sendResponse({ ok: true });
    })();
    return true;
  }

  return false;
});
