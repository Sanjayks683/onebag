import React, { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  DEFAULT_SETTINGS,
  DEPARTMENT_META,
  DEPARTMENT_ORDER,
  analyzeSkincareBag,
  buildOfferSwitchPatch,
  convertMinor,
  detectActives,
  detectOverlaps,
  domainToDisplayName,
  fetchOpenBeautyFactsInci,
  formatMoney,
  getBestVerifiedSaving,
  getDepartmentForCategory,
  getItemLineTotalMinor,
  pickMonogramColor,
  runPriceMatch,
  safeHttpUrl,
  type AlternateOffer,
  type CaptureLogEntry,
  type CartItemRecord,
  type CategoryId,
  type DepartmentId,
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
  SettingsView,
  StoreGroupCard,
  StoreLogoTile,
  type ManualItemInput,
} from '@onebag/ui';
import {
  clearSampleBag,
  consolidateExistingBagVariants,
  db,
  deleteAllData,
  exportBackupJson,
  getSettings,
  importBackupJson,
  loadSampleBag,
  notifySync,
  saveSettings,
  undoCapturedItem,
  updateExtensionBadge,
  updateItemVariantQty,
  upsertCapturedProduct,
} from './db.ts';

type DashTab = 'bag' | 'saved' | 'insights' | 'settings';
type SortMode = 'store' | 'price-desc' | 'price-asc' | 'recent';

interface UndoToastState {
  message: string;
  restore: () => Promise<void>;
}

interface OneBagAppProps {
  mode: 'sidepanel' | 'dashboard';
}

const ALL_HERO_THEME = {
  '--hero-accent': '#b4742c',
  '--hero-deep': '#1f1b16',
  '--hero-border': '#e3d5bf',
  '--hero-bg': 'linear-gradient(135deg, #fbf0e3 0%, #eef5f1 56%, #fffdf9 100%)',
} as React.CSSProperties;

function getHeroTheme(dept: DepartmentId | 'all'): React.CSSProperties {
  if (dept === 'all') return ALL_HERO_THEME;
  const meta = DEPARTMENT_META[dept];
  const gradMap: Record<DepartmentId, string> = {
    wardrobe: 'linear-gradient(135deg, #fcede5 0%, #f8e3d6 52%, #fffaf6 100%)',
    beauty: 'linear-gradient(135deg, #e5f6ee 0%, #edf6ee 52%, #fffdf8 100%)',
    accessories: 'linear-gradient(135deg, #fdf2dc 0%, #f8e9ca 52%, #fffdf7 100%)',
  };
  return {
    '--hero-accent': meta.accent,
    '--hero-deep': meta.accentDeep,
    '--hero-border': meta.border,
    '--hero-bg': gradMap[dept],
  } as React.CSSProperties;
}

function groupItemsByStore(items: CartItemRecord[]): Array<[string, CartItemRecord[]]> {
  const map = new Map<string, CartItemRecord[]>();
  for (const item of items) {
    const list = map.get(item.origin) ?? [];
    list.push(item);
    map.set(item.origin, list);
  }
  return Array.from(map.entries());
}

export const OneBagApp: React.FC<OneBagAppProps> = ({ mode }) => {
  const [tab, setTab] = useState<DashTab>('bag');
  const [deptFilter, setDeptFilter] = useState<DepartmentId | 'all'>('all');
  const [categoryFilter, setCategoryFilter] = useState<CategoryId | 'all'>('all');
  const [sortMode, setSortMode] = useState<SortMode>('store');
  const [search, setSearch] = useState('');
  const [inspectItemId, setInspectItemId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [toast, setToast] = useState<UndoToastState | null>(null);
  const [localSettings, setLocalSettings] = useState<OneBagSettings>(DEFAULT_SETTINGS);
  const [manualBanner, setManualBanner] = useState<string | null>(null);

  const itemsQuery = useLiveQuery(async () => db.items.toArray(), []);
  const storesQuery = useLiveQuery(async () => db.stores.toArray(), []);
  const logsQuery = useLiveQuery(async () => db.logs.orderBy('timestamp').reverse().toArray(), []);

  useEffect(() => {
    void getSettings().then(setLocalSettings);
    void consolidateExistingBagVariants();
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

  // Partition in-bag items strictly by department (never mix Skincare with Clothes)
  const inBagByDept = useMemo(() => {
    const map: Record<DepartmentId, CartItemRecord[]> = {
      wardrobe: [],
      beauty: [],
      accessories: [],
    };
    for (const i of inBagItems) map[getDepartmentForCategory(i.category)].push(i);
    return map;
  }, [inBagItems]);

  const savedByDept = useMemo(() => {
    const map: Record<DepartmentId, CartItemRecord[]> = {
      wardrobe: [],
      beauty: [],
      accessories: [],
    };
    for (const i of savedItems) map[getDepartmentForCategory(i.category)].push(i);
    return map;
  }, [savedItems]);

  const populatedDepts = useMemo(
    () => DEPARTMENT_ORDER.filter((d) => inBagByDept[d].length > 0),
    [inBagByDept],
  );

  const effectiveDept: DepartmentId | 'all' =
    deptFilter !== 'all' && inBagByDept[deptFilter].length === 0 ? 'all' : deptFilter;

  const deptItems = useMemo(
    () => (effectiveDept === 'all' ? inBagItems : inBagByDept[effectiveDept]),
    [effectiveDept, inBagItems, inBagByDept],
  );

  // Domain-scoped intelligence (Beauty alerts ONLY touch Beauty items; overlaps ONLY touch Wardrobe)
  const beautyConflicts = useMemo(() => analyzeSkincareBag(inBagByDept.beauty), [inBagByDept.beauty]);
  const conflictItemIds = useMemo(() => {
    const set = new Set<string>();
    for (const c of beautyConflicts) {
      if (c.severity === 'high' || c.severity === 'caution') {
        for (const id of c.itemIds) set.add(id);
      }
    }
    return set;
  }, [beautyConflicts]);
  const wardrobeOverlaps = useMemo(
    () => detectOverlaps(inBagByDept.wardrobe, displayCurrency),
    [inBagByDept.wardrobe, displayCurrency],
  );

  const deptCategoryCounts = useMemo(() => {
    const counts: Partial<Record<CategoryId, number>> = {};
    for (const i of deptItems) counts[i.category] = (counts[i.category] ?? 0) + i.quantity;
    return counts;
  }, [deptItems]);

  const sortItems = (list: CartItemRecord[]): CartItemRecord[] => {
    if (sortMode === 'price-desc') {
      return [...list].sort(
        (a, b) =>
          convertMinor(getItemLineTotalMinor(b), b.currency, displayCurrency) -
          convertMinor(getItemLineTotalMinor(a), a.currency, displayCurrency),
      );
    }
    if (sortMode === 'price-asc') {
      return [...list].sort(
        (a, b) =>
          convertMinor(getItemLineTotalMinor(a), a.currency, displayCurrency) -
          convertMinor(getItemLineTotalMinor(b), b.currency, displayCurrency),
      );
    }
    if (sortMode === 'recent') {
      return [...list].sort((a, b) => b.createdAt - a.createdAt);
    }
    return list;
  };

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = deptItems.filter((i) => {
      if (categoryFilter !== 'all' && i.category !== categoryFilter) return false;
      if (q && !`${i.title} ${i.brand ?? ''} ${i.variantLabel ?? ''} ${i.origin}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
    return sortItems(list);
  }, [deptItems, categoryFilter, search, sortMode, displayCurrency]);

  const filteredGroupedByStore = useMemo(() => groupItemsByStore(filteredItems), [filteredItems]);

  const bagTotalMinor = useMemo(
    () =>
      inBagItems.reduce(
        (s, i) => s + convertMinor(getItemLineTotalMinor(i), i.currency, displayCurrency),
        0,
      ),
    [inBagItems, displayCurrency],
  );
  const bagTotalUnits = useMemo(() => inBagItems.reduce((s, i) => s + i.quantity, 0), [inBagItems]);

  const deptTotalMinor = useMemo(
    () =>
      deptItems.reduce(
        (s, i) => s + convertMinor(getItemLineTotalMinor(i), i.currency, displayCurrency),
        0,
      ),
    [deptItems, displayCurrency],
  );
  const deptTotalUnits = useMemo(() => deptItems.reduce((s, i) => s + i.quantity, 0), [deptItems]);
  const deptStoreOrigins = useMemo(() => Array.from(new Set(deptItems.map((i) => i.origin))), [deptItems]);
  const deptSavingsMinor = useMemo(
    () =>
      deptItems.reduce((s, i) => {
        const best = getBestVerifiedSaving(i);
        if (!best?.savingsMinor) return s;
        return s + convertMinor(best.savingsMinor * i.quantity, best.currency, displayCurrency);
      }, 0),
    [deptItems, displayCurrency],
  );

  const inspectedItem = useMemo(
    () => allItems.find((i) => i.id === inspectItemId) ?? null,
    [allItems, inspectItemId],
  );

  const selectDepartment = (next: DepartmentId | 'all') => {
    setDeptFilter(next);
    setCategoryFilter('all');
  };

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

  const handleVariantQtyChange = async (id: string, variantLabel: string, nextQty: number) => {
    await updateItemVariantQty(id, variantLabel, nextQty);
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

  const handleMarkStoreBought = async (origin: string, scopedDept?: DepartmentId) => {
    const targets = inBagItems.filter(
      (i) => i.origin === origin && (!scopedDept || getDepartmentForCategory(i.category) === scopedDept),
    );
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

  const handleClearStore = async (origin: string, scopedDept?: DepartmentId) => {
    const targets = inBagItems.filter(
      (i) => i.origin === origin && (!scopedDept || getDepartmentForCategory(i.category) === scopedDept),
    );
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
      cartUrl: safeHttpUrl(store?.cartUrl) ?? safeHttpUrl(`${origin}/cart`),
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
    let effectivePatch = patch;
    if (
      patch.displayCurrency &&
      patch.displayCurrency !== localSettings.displayCurrency &&
      patch.monthlyBudgetMinor === undefined &&
      localSettings.monthlyBudgetMinor
    ) {
      effectivePatch = {
        ...patch,
        monthlyBudgetMinor: convertMinor(
          localSettings.monthlyBudgetMinor,
          localSettings.displayCurrency,
          patch.displayCurrency,
        ),
      };
    }
    const next = await saveSettings(effectivePatch);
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
      const readActiveTab = (): Promise<{ candidate?: { origin: string; title?: string }; logoUrls?: string[]; storeName?: string; platform?: 'shopify' | 'woocommerce' | 'bigcommerce' | 'magento' | 'sfcc' | 'custom'; cartUrl?: string } | null> =>
        new Promise((resolve) => {
          chrome.tabs.sendMessage(activeTab.id!, { type: 'ONEBAG_EXTRACT_CURRENT_PAGE' }, (r) => {
            if (chrome.runtime.lastError || !r) resolve(null);
            else resolve(r);
          });
        });

      let res = await readActiveTab();
      // Heavy D2C sites may still be finishing document_idle injection on first click; retry once cleanly
      if (!res) {
        await new Promise((r) => window.setTimeout(r, 600));
        res = await readActiveTab();
      }
      if (!res?.candidate?.title) {
        setManualBanner('Opened manual entry — this tab blocked auto-read.');
        setAddOpen(true);
        return;
      }
      const rawCandidate = res.candidate as Parameters<typeof upsertCapturedProduct>[0]['candidate'];
      let cachedImageUrl = rawCandidate.imageUrl ?? null;
      if (cachedImageUrl && typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
        try {
          const imgRes = await new Promise<{ imageUrl?: string | null } | undefined>((resolve) => {
            chrome.runtime.sendMessage({ type: 'ONEBAG_CACHE_IMAGE', imageUrl: cachedImageUrl }, (r) => {
              if (chrome.runtime.lastError) resolve(undefined);
              else resolve(r);
            });
          });
          if (imgRes?.imageUrl) cachedImageUrl = imgRes.imageUrl;
        } catch {
          // Keep original URL if caching fails
        }
      }
      const logoDataUrl = await resolveLiveLogoForOrigin(res.candidate.origin, res.logoUrls);
      const captured = await upsertCapturedProduct({
        candidate: { ...rawCandidate, imageUrl: cachedImageUrl },
        storeName: res.storeName,
        logoDataUrl,
        platform: res.platform,
        cartUrl: res.cartUrl,
      });
      setToast({
        message: `Added ${res.candidate.title.slice(0, 28)}`,
        restore: async () => {
          if (captured.previousItemSnapshot) {
            await db.items.put(captured.previousItemSnapshot);
            notifySync();
            await updateExtensionBadge();
          } else {
            await undoCapturedItem(captured.item.id, captured.undo, captured.merged, captured.previousQty);
          }
        },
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
    if (!Number.isFinite(offer.priceMinor) || offer.priceMinor <= 0) return;
    const snapshot = await db.items.get(itemId);
    if (!snapshot) return;
    const safeOfferUrl = safeHttpUrl(offer.url);
    if (!safeOfferUrl) return;
    let nextOrigin = snapshot.origin;
    try {
      nextOrigin = new URL(safeOfferUrl).origin;
    } catch {
      return;
    }
    const existingStore = await db.stores.get(nextOrigin);
    const storeName = offer.merchant || existingStore?.displayName || domainToDisplayName(nextOrigin);
    const liveLogo = existingStore?.logoDataUrl || (await resolveLiveLogoForOrigin(nextOrigin));
    await db.stores.put({
      origin: nextOrigin,
      displayName: storeName,
      logoDataUrl: liveLogo,
      monogramColor: existingStore?.monogramColor || pickMonogramColor(nextOrigin),
      platform: existingStore?.platform || 'custom',
      syncMode: existingStore?.syncMode || 'capture-only',
      cartUrl: existingStore?.cartUrl || safeHttpUrl(`${nextOrigin}/cart`) || nextOrigin,
      allowlisted: existingStore?.allowlisted,
      ignored: existingStore?.ignored,
      updatedAt: Date.now(),
    });
    const patch = buildOfferSwitchPatch(snapshot, offer, nextOrigin, safeOfferUrl);
    await db.items.update(itemId, patch);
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

  const renderDepartmentTabs = () => {
    if (populatedDepts.length <= 1) return null;
    return (
      <div className="ob-dept-tabs" role="tablist" aria-label="Department sections">
        <button
          type="button"
          role="tab"
          aria-selected={effectiveDept === 'all'}
          data-active={effectiveDept === 'all' ? 'true' : 'false'}
          className="ob-dept-tab"
          style={
            {
              '--dept-accent': '#1f1b16',
              '--dept-deep': '#1f1b16',
              '--dept-wash': '#f1ece2',
            } as React.CSSProperties
          }
          onClick={() => selectDepartment('all')}
        >
          All
          <span className="ob-dept-count">{bagTotalUnits}</span>
        </button>
        {populatedDepts.map((deptId) => {
          const meta = DEPARTMENT_META[deptId];
          const count = inBagByDept[deptId].reduce((s, i) => s + i.quantity, 0);
          return (
            <button
              key={deptId}
              type="button"
              role="tab"
              aria-selected={effectiveDept === deptId}
              data-active={effectiveDept === deptId ? 'true' : 'false'}
              className="ob-dept-tab"
              style={
                {
                  '--dept-accent': meta.accent,
                  '--dept-deep': meta.accentDeep,
                  '--dept-wash': meta.wash,
                } as React.CSSProperties
              }
              onClick={() => selectDepartment(deptId)}
            >
              <span className="ob-dept-dot" aria-hidden="true" />
              {meta.shortLabel}
              <span className="ob-dept-count">{count}</span>
            </button>
          );
        })}
      </div>
    );
  };

  const renderDepartmentSection = (deptId: DepartmentId, items: CartItemRecord[], compactView: boolean) => {
    const meta = DEPARTMENT_META[deptId];
    const groups = groupItemsByStore(items);
    const deptSub = items.reduce(
      (s, i) => s + convertMinor(getItemLineTotalMinor(i), i.currency, displayCurrency),
      0,
    );
    const units = items.reduce((s, i) => s + i.quantity, 0);
    return (
      <section
        key={deptId}
        id={`dept-section-${deptId}`}
        className="ob-dept-section"
        aria-label={`${meta.label} items`}
        style={
          {
            '--dept-accent': meta.accent,
            '--dept-deep': meta.accentDeep,
            '--dept-wash': meta.wash,
            '--dept-border': meta.border,
          } as React.CSSProperties
        }
      >
        {effectiveDept === 'all' && populatedDepts.length > 1 && (
          <div className="ob-dept-divider">
            <div className="ob-dept-divider-left">
              <span className="ob-dept-pill-dot" aria-hidden="true" />
              <span className="ob-dept-divider-title">{meta.label}</span>
              <span className="ob-dept-divider-meta">
                {units} {units === 1 ? 'item' : 'items'}
              </span>
            </div>
            <div className="ob-dept-divider-right">
              <span className="ob-tabular" style={{ fontSize: 13.5, fontWeight: 600, color: meta.accentDeep }}>
                {formatMoney(deptSub, displayCurrency)}
              </span>
              <button
                type="button"
                className="ob-text-btn"
                style={{ color: meta.accent }}
                onClick={() => selectDepartment(deptId)}
              >
                Open tab →
              </button>
            </div>
          </div>
        )}

        {groups.map(([origin, storeItems], idx) => (
          <StoreGroupCard
            key={`${deptId}-${origin}`}
            cardId={`store-card-${deptId}-${encodeURIComponent(origin)}`}
            origin={origin}
            index={idx}
            store={storesMap.get(origin)}
            items={storeItems}
            displayCurrency={displayCurrency}
            compact={compactView}
            conflictItemIds={deptId === 'beauty' ? conflictItemIds : new Set()}
            onQtyChange={(id, qty) => void handleQtyChange(id, qty)}
            onVariantQtyChange={(id, vl, qty) => void handleVariantQtyChange(id, vl, qty)}
            onOpenInsights={(item) => setInspectItemId(item.id)}
            onSaveToggle={(id) => void handleSaveToggle(id)}
            onMarkStoreBought={(o) => void handleMarkStoreBought(o, deptId)}
            onClearStore={(o) => void handleClearStore(o, deptId)}
            onIgnoreStore={(o) => void handleIgnoreStore(o)}
          />
        ))}
      </section>
    );
  };

  const isCompact = mode === 'sidepanel';

  // Sidepanel Mode (Chrome MV3 persistent panel)
  if (isCompact) {
    return (
      <div className="ob-sidepanel-shell">
        <header className="ob-topbar" style={{ padding: '12px 14px' }}>
          <div className="ob-brand" style={{ fontSize: 18 }}>
            <BrandMark size={20} />
            <span>OneBag</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <button type="button" className="ob-icon-btn" aria-label="Add item" title="Add item" onClick={() => void handleAddActiveTab()}>
              <IconPlus size={15} />
            </button>
            <button type="button" className="ob-icon-btn" aria-label="Open full dashboard" title="Open full dashboard" onClick={openFullDashboard}>
              <IconExpand size={14} />
            </button>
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

        <div className="ob-sidepanel-scroll">
          {tab === 'settings' ? (
            <SettingsView
              settings={localSettings}
              stores={storesQuery ?? []}
              logs={logs}
              hasSampleItems={hasSampleItems}
              onUpdateSettings={(p) => void handleUpdateSettings(p)}
              onToggleIgnoreStore={(o) => void handleIgnoreStore(o)}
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
              {renderDepartmentTabs()}

              <BudgetMeter
                totalMinor={bagTotalMinor}
                budgetMinor={localSettings.monthlyBudgetMinor}
                currency={displayCurrency}
                onTrimClick={openFullDashboard}
              />

              {effectiveDept === 'all'
                ? populatedDepts.map((d) => renderDepartmentSection(d, inBagByDept[d], true))
                : renderDepartmentSection(effectiveDept, filteredItems, true)}

              {effectiveDept === 'beauty' && beautyConflicts.some((c) => c.severity === 'high') && (
                <div className="ob-note-strip">
                  <span>{beautyConflicts.find((c) => c.severity === 'high')?.title}</span>
                  <button type="button" className="ob-text-btn" data-tone="accent" onClick={openFullDashboard}>
                    View
                  </button>
                </div>
              )}

              {effectiveDept === 'wardrobe' && wardrobeOverlaps.length > 0 && (
                <div className="ob-note-strip" style={{ background: DEPARTMENT_META.wardrobe.wash, borderColor: DEPARTMENT_META.wardrobe.border, color: DEPARTMENT_META.wardrobe.accentDeep }}>
                  <span>{wardrobeOverlaps[0]!.itemIds.length} similar {wardrobeOverlaps[0]!.label.toLowerCase()}</span>
                  <button type="button" className="ob-text-btn" style={{ color: DEPARTMENT_META.wardrobe.accent }} onClick={openFullDashboard}>
                    Compare
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {tab !== 'settings' && inBagItems.length > 0 && (
          <footer className="ob-sidepanel-footer">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <span style={{ fontSize: 12, color: 'var(--ob-muted)' }}>
                {deptTotalUnits} {deptTotalUnits === 1 ? 'item' : 'items'} · {deptStoreOrigins.length}{' '}
                {deptStoreOrigins.length === 1 ? 'store' : 'stores'}
              </span>
              <span key={`${deptTotalMinor}-${displayCurrency}`} className="ob-tabular ob-price-tick" style={{ fontSize: 16, fontWeight: 600 }}>
                {formatMoney(deptTotalMinor, displayCurrency)}
              </span>
            </div>
            <button type="button" className="ob-btn ob-btn-primary" style={{ width: '100%' }} onClick={openFullDashboard}>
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
          conflicts={inspectedItem && getDepartmentForCategory(inspectedItem.category) === 'beauty' ? beautyConflicts : []}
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

  // Full Editorial Boutique Dashboard View
  const heroTitle = effectiveDept === 'all' ? 'Your bag' : DEPARTMENT_META[effectiveDept].label;
  const heroSubtitle =
    effectiveDept === 'all'
      ? `${deptTotalUnits} ${deptTotalUnits === 1 ? 'item' : 'items'} · ${deptStoreOrigins.length} ${deptStoreOrigins.length === 1 ? 'store' : 'stores'} · ${populatedDepts.length} ${populatedDepts.length === 1 ? 'department' : 'departments'}`
      : `${DEPARTMENT_META[effectiveDept].subtitle} · ${deptTotalUnits} ${deptTotalUnits === 1 ? 'item' : 'items'} across ${deptStoreOrigins.length} ${deptStoreOrigins.length === 1 ? 'store' : 'stores'}`;

  return (
    <div style={{ minHeight: '100vh' }}>
      <header className="ob-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap', minWidth: 0, maxWidth: '100%' }}>
          <a href="#bag" className="ob-brand" onClick={(e) => { e.preventDefault(); setTab('bag'); }}>
            <BrandMark size={22} />
            <span>OneBag</span>
          </a>
          <nav className="ob-nav" aria-label="Primary">
            {([
              ['bag', `Bag${inBagItems.length ? ` (${bagTotalUnits})` : ''}`],
              ['saved', `Saved${savedItems.length ? ` (${savedItems.length})` : ''}`],
              ['insights', 'Insights'],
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

        <button type="button" className="ob-btn ob-btn-secondary" onClick={() => setAddOpen(true)}>
          <IconPlus size={13} /> Add Item
        </button>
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
              <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                {/* Prominent Department Tabs — Wardrobe, Beauty, Accessories strictly separated */}
                {renderDepartmentTabs()}

                {/* Editorial Department Hero Banner */}
                <div className="ob-dept-hero" style={getHeroTheme(effectiveDept)}>
                  <div className="ob-hero-left">
                    <h1 className="ob-hero-title">{heroTitle}</h1>
                    <p className="ob-hero-sub">{heroSubtitle}</p>
                  </div>
                  <div className="ob-hero-right">
                    <div key={`${effectiveDept}-${deptTotalMinor}-${displayCurrency}`} className="ob-hero-total ob-price-tick">
                      {formatMoney(deptTotalMinor, displayCurrency)}
                    </div>
                    {deptStoreOrigins.length > 0 && (
                      <div className="ob-favicon-stack" aria-hidden="true">
                        {deptStoreOrigins.slice(0, 5).map((origin) => {
                          const store = storesMap.get(origin);
                          return (
                            <StoreLogoTile
                              key={origin}
                              name={store?.displayName || domainToDisplayName(origin)}
                              origin={origin}
                              logoDataUrl={store?.logoDataUrl ?? null}
                              size={28}
                            />
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {/* Focused Toolbar */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                  <CategoryBar
                    counts={deptCategoryCounts}
                    totalCount={deptTotalUnits}
                    selected={categoryFilter}
                    onSelect={setCategoryFilter}
                    allowedCategories={effectiveDept === 'all' ? undefined : DEPARTMENT_META[effectiveDept].categories}
                    accentColor={effectiveDept === 'all' ? undefined : DEPARTMENT_META[effectiveDept].accent}
                  />
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginLeft: 'auto', flexWrap: 'wrap' }}>
                    {deptItems.length > 2 && (
                      <div style={{ position: 'relative', minWidth: 180 }}>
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
                    )}
                    <select
                      className="ob-select"
                      aria-label="Sort items"
                      style={{ width: 'auto', padding: '7px 12px', fontSize: 12.5, borderRadius: 999 }}
                      value={sortMode}
                      onChange={(e) => setSortMode(e.target.value as SortMode)}
                    >
                      <option value="store">By store</option>
                      <option value="price-desc">Highest price</option>
                      <option value="price-asc">Lowest price</option>
                      <option value="recent">Recently added</option>
                    </select>
                  </div>
                </div>

                {/* Item Sections — Strictly Separated by Department */}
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
                  effectiveDept === 'all' ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
                      {populatedDepts.map((deptId) => {
                        const deptFiltered = filteredItems.filter((i) => getDepartmentForCategory(i.category) === deptId);
                        if (deptFiltered.length === 0) return null;
                        return renderDepartmentSection(deptId, deptFiltered, false);
                      })}
                    </div>
                  ) : (
                    renderDepartmentSection(effectiveDept, filteredItems, false)
                  )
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
                        onVariantQtyChange={(id, vl, qty) => void handleVariantQtyChange(id, vl, qty)}
                        onOpenInsights={(i) => setInspectItemId(i.id)}
                        onSaveToggle={(id) => void handleSaveToggle(id)}
                      />
                    ))}
                  </section>
                )}
              </div>

              {/* Calm Sticky Editorial Summary Column (no cluttered alert dump) */}
              <aside className="ob-sticky-col">
                <div className="ob-summary-card" style={getHeroTheme(effectiveDept)}>
                  <h2 className="ob-serif" style={{ margin: 0, fontSize: 21, fontWeight: 500 }}>
                    {effectiveDept === 'all' ? 'Summary' : `${DEPARTMENT_META[effectiveDept].shortLabel} summary`}
                  </h2>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 7, fontSize: 13 }}>
                    {effectiveDept === 'all' && populatedDepts.length > 1
                      ? populatedDepts.map((deptId) => {
                          const meta = DEPARTMENT_META[deptId];
                          const sub = inBagByDept[deptId].reduce(
                            (s, i) => s + convertMinor(getItemLineTotalMinor(i), i.currency, displayCurrency),
                            0,
                          );
                          return (
                            <button
                              key={deptId}
                              type="button"
                              onClick={() => selectDepartment(deptId)}
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                border: 0,
                                background: 'transparent',
                                padding: '5px 6px',
                                margin: '0 -6px',
                                borderRadius: 8,
                                color: 'var(--ob-ink-soft)',
                                cursor: 'pointer',
                                textAlign: 'left',
                              }}
                            >
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 500 }}>
                                <span style={{ width: 8, height: 8, borderRadius: 999, background: meta.accent }} aria-hidden="true" />
                                <span>{meta.label}</span>
                              </span>
                              <span className="ob-tabular">{formatMoney(sub, displayCurrency)}</span>
                            </button>
                          );
                        })
                      : filteredGroupedByStore.map(([origin, storeItems]) => {
                          const sub = storeItems.reduce(
                            (s, i) => s + convertMinor(getItemLineTotalMinor(i), i.currency, displayCurrency),
                            0,
                          );
                          const targetDept = effectiveDept === 'all' ? getDepartmentForCategory(storeItems[0]!.category) : effectiveDept;
                          return (
                            <button
                              key={origin}
                              type="button"
                              onClick={() => {
                                if (sortMode !== 'store') setSortMode('store');
                                window.setTimeout(() => {
                                  const el = document.getElementById(`store-card-${targetDept}-${encodeURIComponent(origin)}`);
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
                    <span key={`${deptTotalMinor}-${displayCurrency}`} className="ob-tabular ob-price-tick" style={{ fontSize: 19, fontWeight: 600 }}>
                      {formatMoney(deptTotalMinor, displayCurrency)}
                    </span>
                  </div>

                  {deptSavingsMinor > 0 && (
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        fontSize: 12.5,
                        padding: '9px 11px',
                        borderRadius: 10,
                        background: 'var(--ob-success-soft)',
                        border: '1px solid var(--ob-success-line)',
                        color: 'var(--ob-success)',
                      }}
                    >
                      <span>Verified cheaper matches</span>
                      <strong className="ob-tabular">−{formatMoney(deptSavingsMinor, displayCurrency)}</strong>
                    </div>
                  )}

                  <BudgetMeter
                    totalMinor={bagTotalMinor}
                    budgetMinor={localSettings.monthlyBudgetMinor}
                    currency={displayCurrency}
                    onTrimClick={() => setTab('insights')}
                  />

                  <button type="button" className="ob-btn ob-btn-primary" style={{ width: '100%' }} onClick={() => setTab('insights')}>
                    See Insights
                    <span className="ob-arrow">→</span>
                  </button>

                  {!localSettings.monthlyBudgetMinor && (
                    <div style={{ display: 'flex', justifyContent: 'center' }}>
                      <button type="button" className="ob-text-btn" onClick={() => setTab('settings')}>
                        Set a monthly budget
                      </button>
                    </div>
                  )}
                </div>
              </aside>
            </div>
          )
        )}

        {tab === 'saved' && (
          <div style={{ maxWidth: 820, display: 'flex', flexDirection: 'column', gap: 18 }}>
            <h1 className="ob-serif" style={{ margin: 0, fontSize: 32, fontWeight: 500 }}>
              Saved for later
            </h1>
            {savedItems.length === 0 ? (
              <div className="ob-panel" style={{ padding: 28, color: 'var(--ob-muted)' }}>
                Items you pause from your bag land here so you can rethink purchases without losing links.
              </div>
            ) : (
              DEPARTMENT_ORDER.filter((d) => savedByDept[d].length > 0).map((d) => {
                const meta = DEPARTMENT_META[d];
                return (
                  <section
                    key={d}
                    className="ob-dept-section"
                    style={
                      {
                        '--dept-accent': meta.accent,
                        '--dept-deep': meta.accentDeep,
                        '--dept-wash': meta.wash,
                        '--dept-border': meta.border,
                      } as React.CSSProperties
                    }
                  >
                    <div className="ob-dept-divider">
                      <div className="ob-dept-divider-left">
                        <span className="ob-dept-pill-dot" aria-hidden="true" />
                        <span className="ob-dept-divider-title">{meta.label}</span>
                        <span className="ob-dept-divider-meta">{savedByDept[d].length} saved</span>
                      </div>
                    </div>
                    <div className="ob-store-card">
                      {savedByDept[d].map((item) => (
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
                    </div>
                  </section>
                );
              })
            )}
          </div>
        )}

        {tab === 'insights' && (
          <div>
            <h1 className="ob-serif" style={{ margin: '0 0 16px', fontSize: 32, fontWeight: 500 }}>
              Bag insights
            </h1>
            <InsightsView
              items={allItems}
              settings={localSettings}
              initialDepartment={effectiveDept}
              onOpenInsights={(item) => setInspectItemId(item.id)}
              onSaveForLater={(id) => void handleSaveToggle(id)}
              onSwitchCheaper={(itemId) => {
                const item = allItems.find((i) => i.id === itemId);
                const best = item ? getBestVerifiedSaving(item) : null;
                if (item && best) void handleApplyOffer(item.id, best);
              }}
            />
          </div>
        )}

        {tab === 'settings' && (
          <div>
            <h1 className="ob-serif" style={{ margin: '0 0 16px', fontSize: 32, fontWeight: 500 }}>
              Settings
            </h1>
            <SettingsView
              settings={localSettings}
              stores={storesQuery ?? []}
              logs={logs}
              hasSampleItems={hasSampleItems}
              onUpdateSettings={(p) => void handleUpdateSettings(p)}
              onToggleIgnoreStore={(o) => void handleIgnoreStore(o)}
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
        conflicts={inspectedItem && getDepartmentForCategory(inspectedItem.category) === 'beauty' ? beautyConflicts : []}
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
