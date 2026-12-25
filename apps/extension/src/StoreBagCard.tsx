import React, { useCallback, useEffect, useRef, useState } from 'react';
import { safeHttpUrl, t } from '@onebag/core';
import type { ExtractedProductCandidate, PlatformKind } from '@onebag/core';
import { countMissingFromBag, type SyncChangeResult } from './db.ts';
import { closePopup, hasHostAccess, isFirefox, requestHostAccess } from './sharing.ts';

interface BagStatus {
  origin: string;
  /** Null when the bag can't be read from the page that is open. */
  items: ExtractedProductCandidate[] | null;
  counter: number | null;
  onCartPage: boolean;
  storeName: string;
  logoUrls: string[];
  platform: PlatformKind;
  cartUrl: string | null;
  returnDays?: number | null;
  store?: { returnDays?: number | null };
}

type View =
  | { kind: 'missing'; tabId: number; status: BagStatus & { items: ExtractedProductCandidate[] }; units: number }
  | { kind: 'closed'; tabId: number; status: BagStatus }
  | { kind: 'reload'; tabId: number };

const RECHECK_MS = 4000;

async function askTab(tabId: number): Promise<BagStatus | { notAStore: true } | null> {
  try {
    return ((await chrome.tabs.sendMessage(tabId, { type: 'ONEBAG_BAG_STATUS' })) as BagStatus | undefined) ?? null;
  } catch {
    return null;
  }
}

export async function readActiveBag(): Promise<{ tabId: number; url: string; loading: boolean; status: BagStatus | { notAStore: true } | null } | null> {
  if (typeof chrome === 'undefined' || !chrome.tabs?.query) return null;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined || !/^https?:/.test(tab.url ?? '')) return null;
  return { tabId: tab.id, url: tab.url!, loading: tab.status !== 'complete', status: await askTab(tab.id) };
}

/** Puts a store's whole bag into OneBag, including things taken out of OneBag before: the shopper asked for all of it. */
export async function bringBagOver(status: BagStatus): Promise<SyncChangeResult | null> {
  const { origin, items, storeName, logoUrls, platform, cartUrl } = status;
  const returnDays = status.store?.returnDays ?? status.returnDays ?? null;
  const res = (await chrome.runtime.sendMessage({
    type: 'ONEBAG_SYNC_CART_SNAPSHOT',
    origin,
    items,
    partial: true,
    read: true,
    allowRemovals: false,
    addMissing: true,
    evenDismissed: true,
    storeName,
    logoUrls,
    platform,
    cartUrl,
    returnDays,
  })) as (SyncChangeResult & { ok?: boolean }) | undefined;
  return res?.ok ? res : null;
}

interface StoreBagCardProps {
  /** Units in OneBag for a store. */
  unitsOf: (origin: string) => number;
  /** Changes whenever OneBag's own bag does. */
  bagVersion: unknown;
  onBrought: (result: SyncChangeResult | null, storeName: string) => void;
}

/** In the side panel: what the store in front of the shopper has in its bag that OneBag hasn't. */
export const StoreBagCard: React.FC<StoreBagCardProps> = ({ unitsOf, bagVersion, onBrought }) => {
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState<string | null>(null);
  const [hostAccess, setHostAccess] = useState(true);
  const [hostNoticeHidden, setHostNoticeHidden] = useState(false);
  const silent = useRef(0);
  const activeTabIdRef = useRef<number | null>(null);
  const units = useRef(unitsOf);
  units.current = unitsOf;

  const check = useCallback(async () => {
    if (document.visibilityState === 'hidden') return;
    if (isFirefox()) {
      const allowed = await hasHostAccess();
      setHostAccess(allowed);
      if (!allowed) {
        setView(null);
        return;
      }
    }
    const tab = await readActiveBag().catch(() => null);
    if (!tab) {
      setView(null);
      return;
    }
    activeTabIdRef.current = tab.tabId;
    if (tab.loading) return setView(null);
    if (!tab.status) {
      // The page may just be starting: only a page that stays silent was open before OneBag
      silent.current += 1;
      return setView(silent.current >= 2 ? { kind: 'reload', tabId: tab.tabId } : null);
    }
    silent.current = 0;
    const { status } = tab;
    if ('notAStore' in status) return setView(null);
    const { tabId } = tab;
    if (status.items) {
      const missing = status.items.length > 0 ? await countMissingFromBag(status.origin, status.items, true) : 0;
      return setView(missing > 0 ? { kind: 'missing', tabId, status: { ...status, items: status.items }, units: missing } : null);
    }
    const safeCartUrl = safeHttpUrl(status.cartUrl);
    setView(
      !status.onCartPage && safeCartUrl && (status.counter ?? 0) > units.current(status.origin)
        ? { kind: 'closed', tabId, status: { ...status, cartUrl: safeCartUrl } }
        : null,
    );
  }, []);

  useEffect(() => {
    void check();
  }, [check, bagVersion]);

  useEffect(() => {
    if (typeof chrome === 'undefined' || !chrome.tabs?.onActivated) return;
    void chrome.tabs
      .query({ active: true, currentWindow: true })
      .then(([active]) => {
        activeTabIdRef.current = active?.id ?? null;
      })
      .catch(() => {});

    const onActivated = (info: { tabId: number }) => {
      activeTabIdRef.current = info.tabId;
      silent.current = 0;
      void check();
    };
    const onUpdated = (tabId: number, changeInfo: { status?: string; url?: string }) => {
      if (activeTabIdRef.current === null || tabId !== activeTabIdRef.current) return;
      if (changeInfo.status !== 'complete' && !changeInfo.url) return;
      silent.current = 0;
      void check();
    };
    const onPermissionsChanged = () => {
      if (!isFirefox()) return;
      void hasHostAccess().then((allowed) => {
        setHostAccess(allowed);
        if (allowed) {
          silent.current = 0;
          void check();
        }
      });
    };

    chrome.tabs.onActivated.addListener(onActivated);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.permissions?.onAdded?.addListener(onPermissionsChanged);
    chrome.permissions?.onRemoved?.addListener(onPermissionsChanged);
    const timer = window.setInterval(() => void check(), RECHECK_MS);
    return () => {
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.permissions?.onAdded?.removeListener(onPermissionsChanged);
      chrome.permissions?.onRemoved?.removeListener(onPermissionsChanged);
      window.clearInterval(timer);
    };
  }, [check]);

  if (isFirefox() && !hostAccess && !hostNoticeHidden) {
    return (
      <section className="ob-store-offer" aria-label={t('Allow OneBag on store sites')}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 13.5, fontWeight: 600 }}>{t('Allow OneBag on store sites')}</div>
          <div style={{ fontSize: 12.5, color: 'var(--ob-muted)', marginTop: 2, lineHeight: 1.4 }}>
            {t('Firefox needs permission to read store pages so OneBag can pick up your bags automatically.')}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 10 }}>
            <button
              type="button"
              className="ob-btn ob-btn-primary"
              style={{ padding: '8px 14px', fontSize: 12.5 }}
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void requestHostAccess()
                  .then((granted) => {
                    setHostAccess(granted);
                    if (granted) {
                      silent.current = 0;
                      void check();
                    }
                  })
                  .finally(() => setBusy(false));
              }}
            >
              {busy ? t('One moment…') : t('Allow OneBag on store sites')}
            </button>
            <button type="button" className="ob-text-btn" onClick={() => setHostNoticeHidden(true)}>
              {t('Not now')}
            </button>
          </div>
        </div>
      </section>
    );
  }

  if (!view) return null;
  const key = view.kind === 'reload' ? `reload-${view.tabId}` : `${view.kind}-${view.status.origin}-${view.kind === 'missing' ? view.units : view.status.counter}`;
  if (hidden === key) return null;

  const text =
    view.kind === 'missing'
      ? { head: t('{n} item in your {store} bag|{n} items in your {store} bag', { n: view.units, store: view.status.storeName }), copy: view.units === 1 ? t("It isn't in OneBag yet.") : t("They aren't in OneBag yet."), button: view.units === 1 ? t('Add it') : t('Add all {n}', { n: view.units }) }
      : view.kind === 'closed'
        ? { head: t('Your {store} bag has {n} item|Your {store} bag has {n} items', { store: view.status.storeName, n: view.status.counter ?? 0 }), copy: t('Open it once and OneBag picks everything up.'), button: t('Open the bag') }
        : { head: t('This page was open before OneBag started'), copy: t('If it is a store, reload it so OneBag can see your bag.'), button: t('Reload page') };

  const act = async () => {
    setBusy(true);
    try {
      if (view.kind === 'missing') {
        onBrought(await bringBagOver(view.status).catch(() => null), view.status.storeName);
      } else if (view.kind === 'closed') {
        const safeCartUrl = safeHttpUrl(view.status.cartUrl);
        if (!safeCartUrl) return;
        await chrome.tabs.update(view.tabId, { url: safeCartUrl });
      } else {
        await chrome.tabs.reload(view.tabId);
      }
      if (view.kind !== 'missing') closePopup();
      setView(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="ob-store-offer" aria-label={t("This store's bag")}>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ fontSize: 13.5, fontWeight: 600 }}>{text.head}</div>
        <div style={{ fontSize: 12.5, color: 'var(--ob-muted)', marginTop: 2, lineHeight: 1.4 }}>{text.copy}</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 10 }}>
          <button type="button" className="ob-btn ob-btn-primary" style={{ padding: '8px 14px', fontSize: 12.5 }} disabled={busy} onClick={() => void act()}>
            {busy ? t('One moment…') : text.button}
          </button>
          <button type="button" className="ob-text-btn" onClick={() => setHidden(key)}>
            {t('Not now')}
          </button>
        </div>
      </div>
    </section>
  );
};
