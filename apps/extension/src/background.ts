import { db, getSettings, updateExtensionBadge, upsertCapturedProduct } from './db.ts';
import type { ExtractedProductCandidate, PlatformKind } from '@onebag/core';

chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});
  void updateExtensionBadge();
});

chrome.runtime.onStartup.addListener(() => {
  void updateExtensionBadge();
});

async function fetchIconAsDataUrl(url: string | null, pageOrigin: string): Promise<string | null> {
  const candidates: string[] = [];
  if (url) candidates.push(url);
  // Chrome built-in favicon endpoint avoids leaking browsing history externally
  candidates.push(chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(pageOrigin)}&size=64`));

  for (const src of candidates) {
    try {
      const res = await fetch(src);
      if (!res.ok) continue;
      const blob = await res.blob();
      if (blob.size < 100 || blob.size > 512 * 1024) continue;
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

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'ONEBAG_CAPTURE_ITEM') {
    const payload = msg.payload as {
      candidate: ExtractedProductCandidate;
      storeName?: string | null;
      logoUrl?: string | null;
      platform?: PlatformKind;
      cartUrl?: string | null;
    };
    (async () => {
      try {
        const logoDataUrl = await fetchIconAsDataUrl(payload.logoUrl ?? null, payload.candidate.origin);
        const [{ item }, settings] = await Promise.all([
          upsertCapturedProduct({
            candidate: payload.candidate,
            storeName: payload.storeName,
            logoDataUrl,
            platform: payload.platform,
            cartUrl: payload.cartUrl,
          }),
          getSettings(),
        ]);
        sendResponse({ ok: true, itemId: item.id, title: item.title, showToast: settings.showCaptureToast });
      } catch (err) {
        sendResponse({ ok: false, error: err instanceof Error ? err.message : 'Capture failed' });
      }
    })();
    return true;
  }

  if (msg?.type === 'ONEBAG_UNDO_ITEM' && typeof msg.itemId === 'string') {
    (async () => {
      await db.items.delete(msg.itemId);
      await updateExtensionBadge();
      sendResponse({ ok: true });
    })();
    return true;
  }

  return false;
});
