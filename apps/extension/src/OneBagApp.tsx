import React, { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  DEFAULT_SETTINGS,
  analyzeSkincareBag,
  convertMinor,
  detectActives,
  detectOverlaps,
  domainToDisplayName,
  fetchOpenBeautyFactsInci,
  formatMoney,
  getBestVerifiedSaving,
  pickMonogramColor,
  runPriceMatch,
  type AlternateOffer,
  type CaptureLogEntry,
  type CartItemRecord,
  type CategoryId,
  type CurrencyCode,
  type OneBagSettings,
  type StoreRecord,
} from '@onebag/core';
import {
  BrandMark,
  BudgetMeter,
  CartItemRow,
  CategoryBar,
  EmptyState,
  IconExpand,
  IconPlus,
  IconSearch,
  IconSettings,
  InsightsView,
  ItemInsightsDrawer,
  ManualAddModal,
  SegmentedControl,
  SettingsView,
  StoreGroupCard,
  StoreLogoTile,
  type ManualItemInput,
} from '@onebag/ui';
import {
  clearSampleBag,
  db,
  deleteAllData,
  exportBackupJson,
  getSettings,
  importBackupJson,
  loadSampleBag,
  notifySync,
  saveSettings,
  updateExtensionBadge,
  upsertCapturedProduct,
} from './db.ts';

type DashTab = 'bag' | 'saved' | 'insights' | 'stores' | 'settings';
type SortMode = 'store' | 'price-desc' | 'price-asc' | 'recent';

interface UndoToastState {
  message: string;
  restore: () => Promise<void>;
}

interface OneBagAppProps {
  mode: 'sidepanel' | 'dashboard';
}

export const OneBagApp: React.FC<OneBagAppProps> = ({ mode }) => {
  const [tab, setTab] = useState<DashTab>('bag');
  const [categoryFilter, setCategoryFilter] = useState<CategoryId | 'all'>('all');
  const [sortMode, setSortMode] = useState<SortMode>('store');
  const [search, setSearch] = useState('');
  const [inspectItemId, setInspectItemId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [previewWidth, setPreviewWidth] = useState<'full' | 'sidepanel'>('full');
  const [toast, setToast] = useState<UndoToastState | null>(null);
  const [localSettings, setLocalSettings] = useState<OneBagSettings>(DEFAULT_SETTINGS);
  const [manualBanner, setManualBanner] = useState<string | null>(null);

  const itemsQuery = useLiveQuery(async () => db.items.toArray(), []);
  const storesQuery = useLiveQuery(async () => db.stores.toArray(), []);
  const logsQuery = useLiveQuery(async () => db.logs.orderBy('timestamp').reverse().toArray(), []);

  useEffect(() => {
    void getSettings().then(setLocalSettings);
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel('onebag-sync');
    ch.onmessage = () => {
      void getSettings().then(setLocalSettings);
    };
    return () => ch.close();
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(t);
  }, [toast]);

  const allItems = useMemo(() => (itemsQuery ?? []).filter((i) => !i.deletedAt), [itemsQuery]);
  const inBagItems = useMemo(() => allItems.filter((i) => i.status === 'in_bag'), [allItems]);
  const savedItems = useMemo(() => allItems.filter((i) => i.status === 'saved'), [allItems]);
  const storesMap = useMemo(() => {
    const map = new Map<string, StoreRecord>();
    for (const s of storesQuery ?? []) map.set(s.origin, s);
    return map;
  }, [storesQuery]);
  const logs: CaptureLogEntry[] = logsQuery ?? [];
  const hasSampleItems = allItems.some((i) => i.isSample);

  const displayCurrency = localSettings.displayCurrency;
  const overlaps = useMemo(() => detectOverlaps(inBagItems, displayCurrency), [inBagItems, displayCurrency]);
  const conflicts = useMemo(() => analyzeSkincareBag(inBagItems), [inBagItems]);
  const conflictItemIds = useMemo(() => {
    const set = new Set<string>();
    for (const c of conflicts) {
      if (c.severity === 'high' || c.severity === 'caution') {
        for (const id of c.itemIds) set.add(id);
      }
    }
    return set;
  }, [conflicts]);

  const categoryCounts = useMemo(() => {
    const counts: Partial<Record<CategoryId, number>> = {};
    for (const i of inBagItems) counts[i.category] = (counts[i.category] ?? 0) + i.quantity;
    return counts;
  }, [inBagItems]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = inBagItems.filter((i) => {
      if (categoryFilter !== 'all' && i.category !== categoryFilter) return false;
      if (q && !`${i.title} ${i.brand ?? ''} ${i.variantLabel ?? ''} ${i.origin}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
    if (sortMode === 'price-desc') {
      list = [...list].sort(
        (a, b) =>
          convertMinor(b.priceMinor * b.quantity, b.currency, displayCurrency) -
          convertMinor(a.priceMinor * a.quantity, a.currency, displayCurrency),
      );
    } else if (sortMode === 'price-asc') {
      list = [...list].sort(
        (a, b) =>
          convertMinor(a.priceMinor * a.quantity, a.currency, displayCurrency) -
          convertMinor(b.priceMinor * b.quantity, b.currency, displayCurrency),
      );
    } else if (sortMode === 'recent') {
      list = [...list].sort((a, b) => b.createdAt - a.createdAt);
    }
    return list;
  }, [inBagItems, categoryFilter, search, sortMode, displayCurrency]);

  const groupedByStore = useMemo(() => {
    const map = new Map<string, CartItemRecord[]>();
    for (const item of filteredItems) {
      const list = map.get(item.origin) ?? [];
      list.push(item);
      map.set(item.origin, list);
    }
    return Array.from(map.entries());
  }, [filteredItems]);

  const totalMinor = useMemo(
    () =>
      inBagItems.reduce(
        (s, i) => s + convertMinor(i.priceMinor * i.quantity, i.currency, displayCurrency),
        0,
      ),
    [inBagItems, displayCurrency],
  );
  const totalUnits = useMemo(() => inBagItems.reduce((s, i) => s + i.quantity, 0), [inBagItems]);
  const storeCount = useMemo(() => new Set(inBagItems.map((i) => i.origin)).size, [inBagItems]);
  const verifiedSavingsMinor = useMemo(
    () =>
      inBagItems.reduce((s, i) => {
        const best = getBestVerifiedSaving(i);
        if (!best?.savingsMinor) return s;
        return s + convertMinor(best.savingsMinor * i.quantity, best.currency, displayCurrency);
      }, 0),
    [inBagItems, displayCurrency],
  );

  const inspectedItem = useMemo(
    () => allItems.find((i) => i.id === inspectItemId) ?? null,
    [allItems, inspectItemId],
  );

  // Mutations with honest Undo toast
  const handleQtyChange = async (id: string, nextQty: number) => {
    const target = await db.items.get(id);
    if (!target) return;
    if (nextQty <= 0) {
      await handleRemove(id);
      return;
    }
    await db.items.update(id, { quantity: nextQty, updatedAt: Date.now() });
    notifySync();
    await updateExtensionBadge();
  };

  const handleRemove = async (id: string) => {
    const snapshot = await db.items.get(id);
    if (!snapshot) return;
    await db.items.update(id, { deletedAt: Date.now(), updatedAt: Date.now() });
    notifySync();
    await updateExtensionBadge();
    setToast({
      message: `Removed ${snapshot.title.slice(0, 30)}${snapshot.title.length > 30 ? '…' : ''}`,
      restore: async () => {
        await db.items.update(id, { deletedAt: null, updatedAt: Date.now() });
        notifySync();
        await updateExtensionBadge();
      },
    });
  };

  const handleSaveToggle = async (id: string) => {
    const snapshot = await db.items.get(id);
    if (!snapshot) return;
    const nextStatus = snapshot.status === 'saved' ? 'in_bag' : 'saved';
    await db.items.update(id, { status: nextStatus, updatedAt: Date.now() });
    notifySync();
    await updateExtensionBadge();
    setToast({
      message: nextStatus === 'saved' ? 'Moved to Saved' : 'Moved back to Bag',
      restore: async () => {
        await db.items.update(id, { status: snapshot.status, updatedAt: Date.now() });
        notifySync();
        await updateExtensionBadge();
      },
    });
  };

  const handleMarkBought = async (id: string) => {
    const snapshot = await db.items.get(id);
    if (!snapshot) return;
    await db.items.update(id, { status: 'purchased', updatedAt: Date.now() });
    notifySync();
    await updateExtensionBadge();
    setToast({
      message: 'Marked as bought',
      restore: async () => {
        await db.items.update(id, { status: snapshot.status, updatedAt: Date.now() });
        notifySync();
        await updateExtensionBadge();
      },
    });
  };

  const handleMarkStoreBought = async (origin: string) => {
    const targets = inBagItems.filter((i) => i.origin === origin);
    if (targets.length === 0) return;
    const ids = targets.map((i) => i.id);
    const now = Date.now();
    await db.items.where('id').anyOf(ids).modify({ status: 'purchased', updatedAt: now });
    notifySync();
    await updateExtensionBadge();
    setToast({
      message: `Marked ${targets.length} item${targets.length === 1 ? '' : 's'} bought`,
      restore: async () => {
        await db.items.where('id').anyOf(ids).modify({ status: 'in_bag', updatedAt: Date.now() });
        notifySync();
        await updateExtensionBadge();
      },
    });
  };

  const handleClearStore = async (origin: string) => {
    const targets = inBagItems.filter((i) => i.origin === origin);
    if (targets.length === 0) return;
    const ids = targets.map((i) => i.id);
    const now = Date.now();
    await db.items.where('id').anyOf(ids).modify({ deletedAt: now, updatedAt: now });
    notifySync();
    await updateExtensionBadge();
    setToast({
      message: `Cleared ${targets.length} item${targets.length === 1 ? '' : 's'} from store`,
      restore: async () => {
        await db.items.where('id').anyOf(ids).modify({ deletedAt: null, updatedAt: Date.now() });
        notifySync();
        await updateExtensionBadge();
      },
    });
  };

  const handleIgnoreStore = async (origin: string) => {
    const store = storesMap.get(origin);
    await db.stores.put({
      origin,
      displayName: store?.displayName || domainToDisplayName(origin),
      logoDataUrl: store?.logoDataUrl ?? null,
      monogramColor: store?.monogramColor || pickMonogramColor(origin),
      platform: store?.platform || 'custom',
      syncMode: store?.syncMode || 'capture-only',
      cartUrl: store?.cartUrl || `${origin}/cart`,
      ignored: !store?.ignored,
      updatedAt: Date.now(),
    });
    notifySync();
  };

  const handleUpdateWears = async (id: string, wears: number) => {
    await db.items.update(id, { estimatedWears: wears, updatedAt: Date.now() });
    notifySync();
  };

  const handleUpdateSettings = async (patch: Partial<OneBagSettings>) => {
    const next = await saveSettings(patch);
    setLocalSettings(next);
  };

  const resolveLiveLogoForOrigin = async (origin: string, logoUrls?: string[]): Promise<string | null> => {
    if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
      try {
        const res = await new Promise<{ logoDataUrl?: string | null } | undefined>((resolve) => {
          chrome.runtime.sendMessage({ type: 'ONEBAG_FETCH_SITE_LOGO', origin, logoUrls }, (r) => {
            if (chrome.runtime.lastError) resolve(undefined);
            else resolve(r);
          });
        });
        if (res?.logoDataUrl) return res.logoDataUrl;
      } catch {
        // Fall through to direct store icon URL
      }
    }
    return logoUrls?.[0] ?? null;
  };

  const handleManualAdd = async (input: ManualItemInput) => {
    const logoDataUrl = await resolveLiveLogoForOrigin(input.origin);
    await upsertCapturedProduct({
      candidate: {
        origin: input.origin,
        productUrl: input.productUrl,
        title: input.title,
        brand: input.brand || null,
        imageUrl: input.imageUrl || null,
        variantLabel: input.variantLabel || null,
        priceMinor: input.priceMinor,
        currency: input.currency,
        quantity: 1,
        schemaCategory: input.category,
        specsText: input.specsText || null,
        ingredientsRaw: input.specsText || null,
        source: 'manual',
        confidence: 1,
      },
      storeName: input.displayName,
      logoDataUrl,
    });
  };

  const handleAddActiveTab = async () => {
    setManualBanner(null);
    if (typeof chrome === 'undefined' || !chrome.tabs?.query) {
      setAddOpen(true);
      return;
    }
    try {
      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!activeTab?.id) {
        setAddOpen(true);
        return;
      }
      chrome.tabs.sendMessage(activeTab.id, { type: 'ONEBAG_EXTRACT_CURRENT_PAGE' }, async (res) => {
        if (chrome.runtime.lastError || !res?.candidate?.title) {
          setManualBanner('Opened manual entry — this tab blocked auto-read.');
          setAddOpen(true);
          return;
        }
        const logoDataUrl = await resolveLiveLogoForOrigin(res.candidate.origin, res.logoUrls);
        await upsertCapturedProduct({
          candidate: res.candidate,
          storeName: res.storeName,
          logoDataUrl,
          platform: res.platform,
          cartUrl: res.cartUrl,
        });
        setToast({
          message: `Added ${res.candidate.title.slice(0, 28)}`,
          restore: async () => {},
        });
      });
    } catch {
      setAddOpen(true);
    }
  };

  const handleRunPriceCheck = async (item: CartItemRecord) => {
    const offers = await runPriceMatch(item, localSettings);
    await db.items.update(item.id, {
      alternateOffers: offers,
      offersCheckedAt: Date.now(),
      updatedAt: Date.now(),
    });
    notifySync();
  };

  const handleApplyOffer = async (itemId: string, offer: AlternateOffer) => {
    const snapshot = await db.items.get(itemId);
    if (!snapshot) return;
    let nextOrigin = snapshot.origin;
    try {
      nextOrigin = new URL(offer.url).origin;
    } catch {
      return;
    }
    const storeName = offer.merchant || domainToDisplayName(nextOrigin);
    const liveLogo = await resolveLiveLogoForOrigin(nextOrigin);
    await db.stores.put({
      origin: nextOrigin,
      displayName: storeName,
      logoDataUrl: liveLogo,
      monogramColor: pickMonogramColor(nextOrigin),
      platform: 'custom',
      syncMode: 'capture-only',
      cartUrl: nextOrigin,
      updatedAt: Date.now(),
    });
    await db.items.update(itemId, {
      origin: nextOrigin,
      productUrl: offer.url,
      priceMinor: offer.priceMinor,
      currency: offer.currency,
      alternateOffers: snapshot.alternateOffers.filter((o) => o.url !== offer.url),
      updatedAt: Date.now(),
    });
    notifySync();
    await updateExtensionBadge();
    setToast({
      message: `Switched to ${storeName} · saved ${formatMoney(offer.savingsMinor ?? 0, offer.currency)}`,
      restore: async () => {
        await db.items.put(snapshot);
        notifySync();
        await updateExtensionBadge();
      },
    });
  };

  const handleFetchInci = async (item: CartItemRecord) => {
    if (!item.gtin) return;
    const info = await fetchOpenBeautyFactsInci(item.gtin);
    if (!info?.ingredientsText) {
      throw new Error('No ingredient record found in Open Beauty Facts for this barcode.');
    }
    await db.items.update(item.id, {
      ingredientsRaw: info.ingredientsText,
      detectedActives: detectActives(`${item.title} ${info.ingredientsText}`),
      updatedAt: Date.now(),
    });
    notifySync();
  };

  const handleExportJson = async () => {
    const json = await exportBackupJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `onebag-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const openFullDashboard = () => {
    if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
      window.open(chrome.runtime.getURL('dashboard.html'), '_blank');
    } else {
      window.open('./dashboard.html', '_blank');
    }
  };

  const isCompact = mode === 'sidepanel' || previewWidth === 'sidepanel';

  // Sidepanel Mode (and compact preview)
  if (isCompact) {
    return (
      <div
        className="ob-sidepanel-shell"
        style={
          mode === 'dashboard'
            ? {
                maxWidth: 410,
                margin: '20px auto',
                minHeight: 'calc(100vh - 40px)',
                borderRadius: 18,
                overflow: 'hidden',
                border: '1px solid var(--ob-border-strong)',
                boxShadow: '0 20px 60px rgba(31,27,22,0.12)',
                position: 'relative',
              }
            : undefined
        }
      >
        <header className="ob-topbar" style={{ padding: '12px 14px' }}>
          <div className="ob-brand" style={{ fontSize: 18 }}>
            <BrandMark size={20} />
            <span>OneBag</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <button type="button" className="ob-icon-btn" aria-label="Add item" title="Add item" onClick={() => void handleAddActiveTab()}>
              <IconPlus size={15} />
            </button>
            {mode === 'dashboard' ? (
              <button type="button" className="ob-text-btn" style={{ marginLeft: 4 }} onClick={() => setPreviewWidth('full')}>
                Full view
              </button>
            ) : (
              <button type="button" className="ob-icon-btn" aria-label="Open full dashboard" title="Open full dashboard" onClick={openFullDashboard}>
                <IconExpand size={14} />
              </button>
            )}
            <button
              type="button"
              className="ob-icon-btn"
              aria-label="Open settings"
              title="Settings"
              onClick={() => setTab((t) => (t === 'settings' ? 'bag' : 'settings'))}
            >
              <IconSettings size={15} />
            </button>
          </div>
        </header>

        <div className="ob-sidepanel-scroll" style={mode === 'dashboard' ? { paddingBottom: 24 } : undefined}>
          {tab === 'settings' ? (
            <SettingsView
              settings={localSettings}
              logs={logs}
              hasSampleItems={hasSampleItems}
              onUpdateSettings={(p) => void handleUpdateSettings(p)}
              onExportJson={() => void handleExportJson()}
              onImportJson={importBackupJson}
              onLoadSample={() => void loadSampleBag()}
              onClearSample={() => void clearSampleBag()}
              onDeleteAll={() => void deleteAllData()}
            />
          ) : inBagItems.length === 0 ? (
            <EmptyState
              compact
              onAddManual={() => setAddOpen(true)}
              onLoadSample={() => void loadSampleBag()}
            />
          ) : (
            <>
              <CategoryBar
                counts={categoryCounts}
                totalCount={totalUnits}
                selected={categoryFilter}
                onSelect={setCategoryFilter}
              />

              <BudgetMeter
                totalMinor={totalMinor}
                budgetMinor={localSettings.monthlyBudgetMinor}
                currency={displayCurrency}
                onTrimClick={mode === 'sidepanel' ? openFullDashboard : () => { setPreviewWidth('full'); setTab('insights'); }}
              />

              {groupedByStore.map(([origin, storeItems], idx) => (
                <StoreGroupCard
                  key={origin}
                  origin={origin}
                  index={idx}
                  store={storesMap.get(origin)}
                  items={storeItems}
                  displayCurrency={displayCurrency}
                  compact
                  conflictItemIds={conflictItemIds}
                  onQtyChange={(id, qty) => void handleQtyChange(id, qty)}
                  onOpenInsights={(item) => setInspectItemId(item.id)}
                  onSaveToggle={(id) => void handleSaveToggle(id)}
                  onMarkStoreBought={(o) => void handleMarkStoreBought(o)}
                  onClearStore={(o) => void handleClearStore(o)}
                  onIgnoreStore={(o) => void handleIgnoreStore(o)}
                />
              ))}

              {conflicts.some((c) => c.severity === 'high') && (
                <div className="ob-note-strip">
                  <span>Routine note · {conflicts.find((c) => c.severity === 'high')?.title}</span>
                  <button
                    type="button"
                    className="ob-text-btn"
                    data-tone="accent"
                    onClick={mode === 'sidepanel' ? openFullDashboard : () => { setPreviewWidth('full'); setTab('insights'); }}
                  >
                    View
                  </button>
                </div>
              )}

              {overlaps.length > 0 && (
                <div className="ob-note-strip" data-tone="success" style={{ background: 'var(--ob-surface)', borderColor: 'var(--ob-border-strong)', color: 'var(--ob-ink-soft)' }}>
                  <span>{overlaps[0]!.itemIds.length} similar {overlaps[0]!.label.toLowerCase()} across stores</span>
                  <button
                    type="button"
                    className="ob-text-btn"
                    onClick={mode === 'sidepanel' ? openFullDashboard : () => { setPreviewWidth('full'); setTab('insights'); }}
                  >
                    Compare
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {tab !== 'settings' && inBagItems.length > 0 && (
          <footer className="ob-sidepanel-footer" style={mode === 'dashboard' ? { position: 'sticky' } : undefined}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <span style={{ fontSize: 12, color: 'var(--ob-muted)' }}>
                {totalUnits} {totalUnits === 1 ? 'item' : 'items'} · {storeCount} {storeCount === 1 ? 'store' : 'stores'}
              </span>
              <span key={`${totalMinor}-${displayCurrency}`} className="ob-tabular ob-price-tick" style={{ fontSize: 16, fontWeight: 600 }}>
                {formatMoney(totalMinor, displayCurrency)}
              </span>
            </div>
            <button
              type="button"
              className="ob-btn ob-btn-primary"
              style={{ width: '100%' }}
              onClick={mode === 'sidepanel' ? openFullDashboard : () => setPreviewWidth('full')}
            >
              Open Full Dashboard
              <span className="ob-arrow">→</span>
            </button>
          </footer>
        )}

        <ItemInsightsDrawer
          item={inspectedItem}
          storeName={inspectedItem ? storesMap.get(inspectedItem.origin)?.displayName || domainToDisplayName(inspectedItem.origin) : ''}
          displayCurrency={displayCurrency}
          settings={localSettings}
          conflicts={conflicts}
          onClose={() => setInspectItemId(null)}
          onUpdateWears={(id, wears) => void handleUpdateWears(id, wears)}
          onSaveToggle={(id) => void handleSaveToggle(id)}
          onMarkBought={(id) => void handleMarkBought(id)}
          onRemove={(id) => void handleRemove(id)}
          onRunPriceCheck={handleRunPriceCheck}
          onFetchInci={handleFetchInci}
        />

        <ManualAddModal
          open={addOpen}
          defaultCurrency={displayCurrency}
          onClose={() => setAddOpen(false)}
          onAdd={handleManualAdd}
        />

        {toast && (
          <div className="ob-toast" role="status">
            <span>{toast.message}</span>
            <button
              type="button"
              className="ob-toast-action"
              onClick={() => {
                void toast.restore();
                setToast(null);
              }}
            >
              Undo
            </button>
          </div>
        )}
      </div>
    );
  }

  // Full Editorial Dashboard View
  return (
    <div style={{ minHeight: '100vh', background: 'var(--ob-bg)' }}>
      <header className="ob-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap', minWidth: 0, maxWidth: '100%' }}>
          <a href="#bag" className="ob-brand" onClick={(e) => { e.preventDefault(); setTab('bag'); }}>
            <BrandMark size={22} />
            <span>OneBag</span>
          </a>
          <nav className="ob-nav" aria-label="Primary">
            {([
              ['bag', `Bag${inBagItems.length ? ` (${totalUnits})` : ''}`],
              ['saved', `Saved${savedItems.length ? ` (${savedItems.length})` : ''}`],
              ['insights', 'Insights'],
              ['stores', 'Stores'],
              ['settings', 'Settings'],
            ] as Array<[DashTab, string]>).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className="ob-nav-btn"
                data-active={tab === key ? 'true' : 'false'}
                onClick={() => setTab(key)}
              >
                {label}
              </button>
            ))}
          </nav>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="ob-text-btn"
            onClick={() => setPreviewWidth('sidepanel')}
            title="Preview how the Chrome side panel looks"
          >
            Side panel view
          </button>
          <button type="button" className="ob-btn ob-btn-secondary" onClick={() => setAddOpen(true)}>
            <IconPlus size={13} /> Add Item
          </button>
        </div>
      </header>

      <main className="ob-dash-shell">
        {manualBanner && (
          <div className="ob-note-strip" style={{ marginBottom: 14 }}>
            <span>{manualBanner}</span>
            <button type="button" className="ob-text-btn" onClick={() => setManualBanner(null)}>Dismiss</button>
          </div>
        )}

        {tab === 'bag' && (
          inBagItems.length === 0 ? (
            <EmptyState
              onAddManual={() => setAddOpen(true)}
              onLoadSample={() => void loadSampleBag()}
            />
          ) : (
            <div className="ob-dash-grid">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 14, flexWrap: 'wrap' }}>
                  <div>
                    <h1 className="ob-serif" style={{ margin: 0, fontSize: 'clamp(28px, 3.6vw, 38px)', fontWeight: 500, letterSpacing: '-0.025em', lineHeight: 1.12 }}>
                      Your bag
                    </h1>
                    <p style={{ margin: '5px 0 0', fontSize: 13.5, color: 'var(--ob-muted)' }}>
                      {totalUnits} {totalUnits === 1 ? 'item' : 'items'} across {storeCount} {storeCount === 1 ? 'store' : 'stores'}
                      {verifiedSavingsMinor > 0 ? ` · ${formatMoney(verifiedSavingsMinor, displayCurrency)} cheaper found elsewhere` : ''}
                    </p>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <SegmentedControl<CurrencyCode>
                      ariaLabel="Display currency"
                      value={displayCurrency}
                      options={[
                        { value: 'INR', label: '₹' },
                        { value: 'USD', label: '$' },
                        { value: 'EUR', label: '€' },
                        { value: 'GBP', label: '£' },
                      ]}
                      onChange={(c) => void handleUpdateSettings({ displayCurrency: c })}
                    />
                    <select
                      className="ob-select"
                      aria-label="Sort items"
                      style={{ width: 'auto', padding: '7px 10px', fontSize: 12.5, borderRadius: 999 }}
                      value={sortMode}
                      onChange={(e) => setSortMode(e.target.value as SortMode)}
                    >
                      <option value="store">Group by store</option>
                      <option value="price-desc">Highest price</option>
                      <option value="price-asc">Lowest price</option>
                      <option value="recent">Recently added</option>
                    </select>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                  <CategoryBar
                    counts={categoryCounts}
                    totalCount={totalUnits}
                    selected={categoryFilter}
                    onSelect={setCategoryFilter}
                  />
                  <div style={{ position: 'relative', minWidth: 200 }}>
                    <span style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--ob-faint)', display: 'flex' }}>
                      <IconSearch size={13} />
                    </span>
                    <input
                      className="ob-input"
                      style={{ paddingLeft: 32, paddingTop: 7, paddingBottom: 7, borderRadius: 999, fontSize: 12.5 }}
                      placeholder="Filter products…"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                  </div>
                </div>

                {filteredItems.length === 0 ? (
                  <div className="ob-panel" style={{ textAlign: 'center', padding: 28, color: 'var(--ob-muted)' }}>
                    No items match that filter.{' '}
                    <button
                      type="button"
                      className="ob-text-btn"
                      onClick={() => {
                        setCategoryFilter('all');
                        setSearch('');
                      }}
                    >
                      Reset filters
                    </button>
                  </div>
                ) : sortMode === 'store' ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                    {groupedByStore.map(([origin, storeItems], idx) => (
                      <StoreGroupCard
                        key={origin}
                        origin={origin}
                        index={idx}
                        store={storesMap.get(origin)}
                        items={storeItems}
                        displayCurrency={displayCurrency}
                        conflictItemIds={conflictItemIds}
                        onQtyChange={(id, qty) => void handleQtyChange(id, qty)}
                        onOpenInsights={(item) => setInspectItemId(item.id)}
                        onSaveToggle={(id) => void handleSaveToggle(id)}
                        onMarkStoreBought={(o) => void handleMarkStoreBought(o)}
                        onClearStore={(o) => void handleClearStore(o)}
                        onIgnoreStore={(o) => void handleIgnoreStore(o)}
                      />
                    ))}
                  </div>
                ) : (
                  <section className="ob-store-card">
                    {filteredItems.map((item) => (
                      <CartItemRow
                        key={item.id}
                        item={item}
                        displayCurrency={displayCurrency}
                        storeBadgeName={storesMap.get(item.origin)?.displayName || domainToDisplayName(item.origin)}
                        storeLogoDataUrl={storesMap.get(item.origin)?.logoDataUrl ?? null}
                        storeOrigin={item.origin}
                        hasConflict={conflictItemIds.has(item.id)}
                        onQtyChange={(id, qty) => void handleQtyChange(id, qty)}
                        onOpenInsights={(i) => setInspectItemId(i.id)}
                        onSaveToggle={(id) => void handleSaveToggle(id)}
                      />
                    ))}
                  </section>
                )}
              </div>

              {/* Sticky Editorial Summary Column */}
              <aside className="ob-sticky-col">
                <div className="ob-panel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <h2 className="ob-serif" style={{ margin: 0, fontSize: 20, fontWeight: 500 }}>
                    Summary
                  </h2>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 7, fontSize: 13 }}>
                    {groupedByStore.map(([origin, storeItems]) => {
                      const sub = storeItems.reduce(
                        (s, i) => s + convertMinor(i.priceMinor * i.quantity, i.currency, displayCurrency),
                        0,
                      );
                      return (
                        <button
                          key={origin}
                          type="button"
                          onClick={() => {
                            if (sortMode !== 'store') setSortMode('store');
                            window.setTimeout(() => {
                              const el = document.getElementById(`store-card-${encodeURIComponent(origin)}`);
                              el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                              el?.animate(
                                [{ transform: 'scale(1)' }, { transform: 'scale(1.015)' }, { transform: 'scale(1)' }],
                                { duration: 360, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
                              );
                            }, 40);
                          }}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            border: 0,
                            background: 'transparent',
                            padding: '4px 6px',
                            margin: '0 -6px',
                            borderRadius: 8,
                            color: 'var(--ob-ink-soft)',
                            cursor: 'pointer',
                            textAlign: 'left',
                            transition: 'background-color 140ms ease',
                          }}
                        >
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                            <StoreLogoTile
                              name={storesMap.get(origin)?.displayName || domainToDisplayName(origin)}
                              origin={origin}
                              logoDataUrl={storesMap.get(origin)?.logoDataUrl ?? null}
                              size={18}
                            />
                            <span>{storesMap.get(origin)?.displayName || domainToDisplayName(origin)}</span>
                          </span>
                          <span className="ob-tabular">{formatMoney(sub, displayCurrency)}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div style={{ borderTop: '1px solid var(--ob-border)', paddingTop: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                    <span style={{ fontSize: 13, fontWeight: 600 }}>Estimated subtotal</span>
                    <span key={`${totalMinor}-${displayCurrency}`} className="ob-tabular ob-price-tick" style={{ fontSize: 19, fontWeight: 600 }}>
                      {formatMoney(totalMinor, displayCurrency)}
                    </span>
                  </div>

                  {verifiedSavingsMinor > 0 && (
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        fontSize: 12.5,
                        padding: '8px 10px',
                        borderRadius: 10,
                        background: 'var(--ob-success-soft)',
                        border: '1px solid var(--ob-success-line)',
                        color: 'var(--ob-success)',
                      }}
                    >
                      <span>Verified cheaper matches</span>
                      <strong className="ob-tabular">−{formatMoney(verifiedSavingsMinor, displayCurrency)}</strong>
                    </div>
                  )}

                  <BudgetMeter
                    totalMinor={totalMinor}
                    budgetMinor={localSettings.monthlyBudgetMinor}
                    currency={displayCurrency}
                    onTrimClick={() => setTab('insights')}
                  />

                  <button type="button" className="ob-btn ob-btn-primary" style={{ width: '100%' }} onClick={() => setTab('insights')}>
                    Open Insights & Routine
                    <span className="ob-arrow">→</span>
                  </button>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <button type="button" className="ob-text-btn" onClick={() => void handleExportJson()}>
                      Export JSON
                    </button>
                    {!localSettings.monthlyBudgetMinor && (
                      <button type="button" className="ob-text-btn" onClick={() => setTab('settings')}>
                        Set budget
                      </button>
                    )}
                  </div>
                </div>

                {(overlaps.length > 0 || conflicts.some((c) => c.severity === 'high')) && (
                  <div className="ob-panel" style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 14 }}>
                    {conflicts.filter((c) => c.severity === 'high').map((c) => (
                      <div key={c.id} style={{ fontSize: 12.5, lineHeight: 1.45 }}>
                        <strong style={{ color: 'var(--ob-accent)' }}>{c.title}</strong>
                        <div style={{ color: 'var(--ob-muted)', fontSize: 11.5, marginTop: 2 }}>{c.detail}</div>
                      </div>
                    ))}
                    {overlaps.slice(0, 2).map((o) => (
                      <div key={o.key} style={{ fontSize: 12.5, lineHeight: 1.45 }}>
                        <strong>{o.itemIds.length}× {o.label}</strong>{' '}
                        <span className="ob-tabular" style={{ color: 'var(--ob-muted)' }}>
                          ({formatMoney(o.totalMinor, displayCurrency)})
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </aside>
            </div>
          )
        )}

        {tab === 'saved' && (
          <div style={{ maxWidth: 780 }}>
            <h1 className="ob-serif" style={{ margin: '0 0 14px', fontSize: 30, fontWeight: 500 }}>
              Saved for later
            </h1>
            {savedItems.length === 0 ? (
              <div className="ob-panel" style={{ padding: 28, color: 'var(--ob-muted)' }}>
                Items you pause from your bag land here so you can rethink purchases without losing links.
              </div>
            ) : (
              <section className="ob-store-card">
                {savedItems.map((item) => (
                  <CartItemRow
                    key={item.id}
                    item={item}
                    displayCurrency={displayCurrency}
                    storeBadgeName={storesMap.get(item.origin)?.displayName || domainToDisplayName(item.origin)}
                    storeLogoDataUrl={storesMap.get(item.origin)?.logoDataUrl ?? null}
                    storeOrigin={item.origin}
                    onQtyChange={(id, qty) => void handleQtyChange(id, qty)}
                    onOpenInsights={(i) => setInspectItemId(i.id)}
                    onSaveToggle={(id) => void handleSaveToggle(id)}
                    onRemove={(id) => void handleRemove(id)}
                  />
                ))}
              </section>
            )}
          </div>
        )}

        {tab === 'insights' && (
          <div>
            <h1 className="ob-serif" style={{ margin: '0 0 16px', fontSize: 30, fontWeight: 500 }}>
              Bag insights
            </h1>
            <InsightsView
              items={allItems}
              settings={localSettings}
              onOpenInsights={(item) => setInspectItemId(item.id)}
              onSaveForLater={(id) => void handleSaveToggle(id)}
              onSwitchCheaper={(itemId) => {
                const item = allItems.find((i) => i.id === itemId);
                const best = item ? getBestVerifiedSaving(item) : null;
                if (item && best) void handleApplyOffer(item.id, best);
              }}
              onOpenSettings={() => setTab('settings')}
            />
          </div>
        )}

        {tab === 'stores' && (
          <div style={{ maxWidth: 760 }}>
            <h1 className="ob-serif" style={{ margin: '0 0 14px', fontSize: 30, fontWeight: 500 }}>
              Tracked stores
            </h1>
            {(storesQuery ?? []).length === 0 ? (
              <div className="ob-panel" style={{ padding: 28, color: 'var(--ob-muted)' }}>
                Stores appear automatically as you add products or load the sample bag.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {(storesQuery ?? []).map((store) => {
                  const count = inBagItems.filter((i) => i.origin === store.origin).length;
                  return (
                    <div key={store.origin} className="ob-panel" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                        <StoreLogoTile
                          name={store.displayName}
                          origin={store.origin}
                          logoDataUrl={store.logoDataUrl}
                          monogramColor={store.monogramColor}
                          size={40}
                        />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: 14 }}>{store.displayName}</div>
                          <div style={{ fontSize: 12, color: 'var(--ob-muted)' }}>
                            {store.platform} · {store.syncMode === 'live-api' ? 'Cart API sync' : 'Capture + deep link'} · {count} in bag
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="ob-btn ob-btn-secondary"
                        onClick={() => void handleIgnoreStore(store.origin)}
                      >
                        {store.ignored ? 'Resume tracking' : 'Pause site'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {tab === 'settings' && (
          <div>
            <h1 className="ob-serif" style={{ margin: '0 0 16px', fontSize: 30, fontWeight: 500 }}>
              Settings
            </h1>
            <SettingsView
              settings={localSettings}
              logs={logs}
              hasSampleItems={hasSampleItems}
              onUpdateSettings={(p) => void handleUpdateSettings(p)}
              onExportJson={() => void handleExportJson()}
              onImportJson={importBackupJson}
              onLoadSample={() => void loadSampleBag()}
              onClearSample={() => void clearSampleBag()}
              onDeleteAll={() => void deleteAllData()}
            />
          </div>
        )}
      </main>

      <ItemInsightsDrawer
        item={inspectedItem}
        storeName={inspectedItem ? storesMap.get(inspectedItem.origin)?.displayName || domainToDisplayName(inspectedItem.origin) : ''}
        displayCurrency={displayCurrency}
        settings={localSettings}
        conflicts={conflicts}
        onClose={() => setInspectItemId(null)}
        onUpdateWears={(id, wears) => void handleUpdateWears(id, wears)}
        onSaveToggle={(id) => void handleSaveToggle(id)}
        onMarkBought={(id) => void handleMarkBought(id)}
        onRemove={(id) => void handleRemove(id)}
        onRunPriceCheck={handleRunPriceCheck}
        onFetchInci={handleFetchInci}
        onApplyOffer={(id, offer) => {
          void handleApplyOffer(id, offer);
          setInspectItemId(null);
        }}
      />

      <ManualAddModal
        open={addOpen}
        defaultCurrency={displayCurrency}
        onClose={() => setAddOpen(false)}
        onAdd={handleManualAdd}
      />

      {toast && (
        <div className="ob-toast" role="status">
          <span>{toast.message}</span>
          <button
            type="button"
            className="ob-toast-action"
            onClick={() => {
              void toast.restore();
              setToast(null);
            }}
          >
            Undo
          </button>
        </div>
      )}
    </div>
  );
};
