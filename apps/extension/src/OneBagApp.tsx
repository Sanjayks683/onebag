import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  DEFAULT_SETTINGS,
  DEPARTMENT_META,
  DEPARTMENT_ORDER,
  analyzeSkincareBag,
  buildOfferSwitchPatch,
  buildShareText,
  convertMinor,
  detectActives,
  detectOverlaps,
  domainToDisplayName,
  fetchOpenBeautyFactsInci,
  formatMoney,
  getBestVerifiedSaving,
  getDepartmentForCategory,
  getItemLineTotalMinor,
  isPlaceholderOrigin,
  pickMonogramColor,
  safeHttpUrl,
  type AlternateOffer,
  type CartItemRecord,
  type CategoryId,
  type DepartmentId,
  setLanguage,
  type OneBagSettings,
  type StoreRecord,
  t,
} from '@onebag/core';
import {
  BrandMark,
  BudgetMeter,
  CartItemRow,
  CategoryBar,
  EmptyState,
  HistoryView,
  IconClose,
  IconExpand,
  IconPlus,
  IconSearch,
  IconSettings,
  InsightsView,
  ItemInsightsDrawer,
  ManualAddModal,
  SettingsView,
  SlideList,
  StoreGroupCard,
  StoreLogoTile,
  UndoToast,
  Welcome,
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
  restoreItemRecords,
  saveSettings,
  setItemsStatus,
  setReturnBy,
  softDeleteItems,
  undoCapturedItem,
  updateExtensionBadge,
  updateItemDetails,
  updateItemQty,
  updateItemVariantQty,
  upsertCapturedProduct,
  type SyncChangeResult,
} from './db.ts';
import { PriceWatchOffer, ReturnsDue } from './CareCards.tsx';
import { askToShare, closePopup, isPopup } from './sharing.ts';
import { ReportStore } from './ReportStore.tsx';
import { StoreBagCard, bringBagOver, readActiveBag } from './StoreBagCard.tsx';

type DashTab = 'bag' | 'saved' | 'history' | 'insights' | 'settings';

const REMOVED_VISIBLE_MS = 30 * 24 * 60 * 60 * 1000;

const shorten = (text: string, max = 30): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const countLabel = (n: number): string => t('{n} item|{n} items', { n });
type SortMode = 'store' | 'price-desc' | 'price-asc' | 'recent';

interface UndoToastState {
  message: string;
  /** Missing for confirmations with nothing to undo. */
  restore?: () => Promise<void>;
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

/** Quiet placeholder while the bag is being read, instead of flashing the "your bag is empty" screen. */
const BagSkeleton: React.FC<{ rows: number }> = ({ rows }) => (
  <div className="ob-skeleton" role="status" aria-label={t('Loading your bag')}>
    {Array.from({ length: rows }, (_, i) => (
      <div key={i} className="ob-skeleton-card" />
    ))}
  </div>
);

const NO_CONFLICTS: Set<string> = new Set();

/** Reading the bag returns fresh objects every time; hand back the previous one for every item that didn't change. */
function useStableItems(items: CartItemRecord[] | undefined): CartItemRecord[] | undefined {
  const previous = useRef(new Map<string, CartItemRecord>());
  return useMemo(() => {
    if (!items) return undefined;
    const next = new Map<string, CartItemRecord>();
    for (const item of items) {
      const old = previous.current.get(item.id);
      const same =
        old &&
        old.updatedAt === item.updatedAt &&
        old.quantity === item.quantity &&
        old.priceMinor === item.priceMinor &&
        old.status === item.status &&
        old.deletedAt === item.deletedAt &&
        old.imageUrl === item.imageUrl &&
        old.estimatedWears === item.estimatedWears;
      next.set(item.id, same ? old : item);
    }
    previous.current = next;
    return Array.from(next.values());
  }, [items]);
}

/** Functions whose identity never changes but which always run the latest version, so memoized rows stay memoized. */
function useStableHandlers<T extends Record<string, (...args: any[]) => unknown>>(handlers: T): T {
  const latest = useRef(handlers);
  latest.current = handlers;
  return useMemo(
    () =>
      Object.fromEntries(
        Object.keys(handlers).map((name) => [name, (...args: unknown[]) => void latest.current[name]!(...args)]),
      ) as T,
    [],
  );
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
  const [tab, setTab] = useState<DashTab>(() => ({ '#history': 'history', '#settings': 'settings' } as Record<string, DashTab>)[window.location.hash] ?? 'bag');
  const [deptFilter, setDeptFilter] = useState<DepartmentId | 'all'>('all');
  const [categoryFilter, setCategoryFilter] = useState<CategoryId | 'all'>('all');
  const [sortMode, setSortMode] = useState<SortMode>('store');
  const [search, setSearch] = useState('');
  const [inspectItemId, setInspectItemId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [toast, setToast] = useState<UndoToastState | null>(null);
  const [localSettings, setLocalSettings] = useState<OneBagSettings>(DEFAULT_SETTINGS);
  // Before any text is put together. The language is also the key of each screen, so all of it is drawn anew
  const lang = setLanguage(localSettings.language);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [addNotice, setAddNotice] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const itemsQuery = useStableItems(useLiveQuery(async () => db.items.toArray(), []));
  const storesQuery = useLiveQuery(async () => db.stores.toArray(), []);

  useEffect(() => {
    void getSettings()
      .then(setLocalSettings)
      .finally(() => setSettingsLoaded(true));
    void consolidateExistingBagVariants();
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel('onebag-sync');
    ch.onmessage = () => {
      void getSettings().then(setLocalSettings);
    };
    return () => ch.close();
  }, []);

  const allItems = useMemo(() => (itemsQuery ?? []).filter((i) => !i.deletedAt), [itemsQuery]);
  const inBagItems = useMemo(() => allItems.filter((i) => i.status === 'in_bag'), [allItems]);
  const savedItems = useMemo(() => allItems.filter((i) => i.status === 'saved'), [allItems]);
  const boughtItems = useMemo(
    () => allItems.filter((i) => i.status === 'purchased').sort((a, b) => b.updatedAt - a.updatedAt),
    [allItems],
  );
  const removedItems = useMemo(
    () =>
      (itemsQuery ?? [])
        .filter((i) => i.deletedAt && Date.now() - i.deletedAt < REMOVED_VISIBLE_MS)
        .sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0)),
    [itemsQuery],
  );
  // Until the first read finishes there is nothing to show yet, which is not the same as an empty bag
  const loading = itemsQuery === undefined;
  const storesMap = useMemo(() => {
    const map = new Map<string, StoreRecord>();
    for (const s of storesQuery ?? []) map.set(s.origin, s);
    return map;
  }, [storesQuery]);
  const hasSampleItems = allItems.some((i) => i.isSample);
  const realStores = useMemo(() => (storesQuery ?? []).filter((s) => !allItems.some((i) => i.isSample && i.origin === s.origin)), [storesQuery, allItems]);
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
      if (q && !`${i.title} ${i.brand ?? ''} ${i.variantLabel ?? ''} ${i.note ?? ''} ${i.origin}`.toLowerCase().includes(q)) {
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
    if (nextQty <= 0) await handleRemove(id);
    else await updateItemQty(id, nextQty);
  };

  const handleVariantQtyChange = async (id: string, variantLabel: string, nextQty: number) => {
    const snapshot = await db.items.get(id);
    await updateItemVariantQty(id, variantLabel, nextQty);
    if (snapshot && nextQty <= 0) {
      setToast({
        message: t('Removed {size} of {title}', { size: variantLabel, title: shorten(snapshot.title, 24) }),
        restore: () => restoreItemRecords([snapshot]),
      });
    }
  };

  const handleRemove = async (id: string) => {
    const snapshot = await db.items.get(id);
    if (!snapshot) return;
    await softDeleteItems([id]);
    setToast({ message: t('Removed {title}', { title: shorten(snapshot.title) }), restore: () => restoreItemRecords([snapshot]) });
  };

  const handleSaveToggle = async (id: string) => {
    const snapshot = await db.items.get(id);
    if (!snapshot) return;
    const nextStatus = snapshot.status === 'in_bag' ? 'saved' : 'in_bag';
    await setItemsStatus([id], nextStatus);
    setToast({
      message: nextStatus === 'saved' ? t('Saved for later') : t('Moved to your bag'),
      restore: () => restoreItemRecords([snapshot]),
    });
  };

  const handleMarkBought = async (id: string) => {
    const snapshot = await db.items.get(id);
    if (!snapshot) return;
    await setItemsStatus([id], 'purchased');
    setToast({ message: t('Marked as bought'), restore: () => restoreItemRecords([snapshot]) });
  };

  const handleRestoreFromHistory = async (item: CartItemRecord) => {
    await setItemsStatus([item.id], item.deletedAt ? item.status : 'in_bag');
    setToast({
      message: t('Put back {title}', { title: shorten(item.title) }),
      // The record itself, untouched: it goes back to where it was in the history
      restore: async () => {
        await db.items.put(item);
        notifySync();
        await updateExtensionBadge();
      },
    });
  };

  const storeTargets = (origin: string, scopedDept?: DepartmentId) =>
    inBagItems.filter((i) => i.origin === origin && (!scopedDept || getDepartmentForCategory(i.category) === scopedDept));

  const handleMarkStoreBought = async (origin: string, scopedDept?: DepartmentId) => {
    const targets = storeTargets(origin, scopedDept);
    if (targets.length === 0) return;
    await setItemsStatus(targets.map((i) => i.id), 'purchased');
    setToast({ message: t('Marked {n} item as bought|Marked {n} items as bought', { n: targets.length }), restore: () => restoreItemRecords(targets) });
  };

  const handleClearBag = async () => {
    // Read fresh, and leave examples out: Undo should only bring back the shopper's own things
    const targets = (await db.items.where('status').equals('in_bag').toArray()).filter((i) => !i.deletedAt && !i.isSample);
    await clearSampleBag();
    if (targets.length === 0) return;
    await softDeleteItems(targets.map((i) => i.id));
    setInspectItemId(null);
    setToast({ message: t('Cleared your bag ({n} item)|Cleared your bag ({n} items)', { n: targets.length }), restore: () => restoreItemRecords(targets) });
  };

  const sampleNotice = hasSampleItems && (
    <section className="ob-store-offer" style={{ alignItems: 'center', gap: 12, justifyContent: 'space-between' }} aria-label={t('Example bag')}>
      <div style={{ fontSize: 13, lineHeight: 1.45 }}>
        <strong style={{ fontWeight: 600 }}>{t('This is an example bag.')}</strong>{' '}{t('It disappears when you add something of your own.')}
      </div>
      <button type="button" className="ob-btn ob-btn-secondary" style={{ padding: '7px 12px', fontSize: 12.5, flexShrink: 0 }} onClick={() => void clearSampleBag()}>
        {t('Remove example')}
      </button>
    </section>
  );

  const careCards = !loading && !hasSampleItems && (
    <>
      <ReturnsDue bought={boughtItems} stores={storesMap} onKeep={(id) => void setReturnBy(id, null)} />
      {localSettings.priceWatch === null && inBagItems.length + savedItems.length >= 2 && (
        <PriceWatchOffer onAnswer={(yes) => void handleUpdateSettings({ priceWatch: yes })} />
      )}
    </>
  );

  const handleClearStore = async (origin: string, scopedDept?: DepartmentId) => {
    const targets = storeTargets(origin, scopedDept);
    if (targets.length === 0) return;
    await softDeleteItems(targets.map((i) => i.id));
    setToast({ message: t('Removed {n} item|Removed {n} items', { n: targets.length }), restore: () => restoreItemRecords(targets) });
  };

  const handleIgnoreStore = async (origin: string) => {
    const store = storesMap.get(origin);
    const displayName = store?.displayName || domainToDisplayName(origin);
    const next: StoreRecord = {
      ...store,
      origin,
      displayName,
      logoDataUrl: store?.logoDataUrl ?? null,
      monogramColor: store?.monogramColor || pickMonogramColor(origin),
      platform: store?.platform || 'custom',
      syncMode: store?.syncMode || 'capture-only',
      cartUrl: safeHttpUrl(store?.cartUrl) ?? safeHttpUrl(`${origin}/cart`),
      ignored: !store?.ignored,
      updatedAt: Date.now(),
    };
    await db.stores.put(next);
    notifySync();
    setToast({
      message: next.ignored ? t("Paused {store}: new items there won't be added", { store: displayName }) : t('Resumed {store}', { store: displayName }),
      restore: async () => {
        await db.stores.put({ ...next, ignored: !next.ignored });
        notifySync();
      },
    });
  };

  /** Phones and tablets get the system share sheet; on a computer the list goes to the clipboard, ready to paste. */
  const handleShare = async () => {
    const text = buildShareText(deptItems, displayCurrency);
    if (window.matchMedia('(pointer: coarse)').matches && navigator.share) {
      try {
        await navigator.share({ title: t('My bag'), text });
      } catch {
        // Closed without sharing
      }
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setToast({ message: t('List copied. Paste it into a message to share it.') });
    } catch {
      setToast({ message: t("Your browser didn't allow copying the list.") });
    }
  };

  const handleUpdateWears = async (id: string, wears: number) => {
    await db.items.update(id, { estimatedWears: wears, updatedAt: Date.now() });
    notifySync();
  };

  const handleUpdateSettings = async (patch: Partial<OneBagSettings>) => {
    if (patch.priceWatch && !(await askToShare())) {
      setToast({ message: t('Price checks stay off, because Firefox was told not to allow them.') });
      patch = { ...patch, priceWatch: false };
    }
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
    const logoDataUrl = isPlaceholderOrigin(input.origin)
      ? null
      : // A slow store must not hold up adding: its logo is also looked up when the card is shown
        await Promise.race([resolveLiveLogoForOrigin(input.origin), new Promise<null>((done) => window.setTimeout(() => done(null), 700))]);
    const captured = await upsertCapturedProduct({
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
        category: input.category,
        specsText: input.specsText || null,
        ingredientsRaw: input.specsText || null,
        source: 'manual',
        confidence: 1,
      },
      storeName: input.displayName,
      logoDataUrl,
    });
    announceAdded(captured);
  };

  const announceAdded = (captured: Awaited<ReturnType<typeof upsertCapturedProduct>>) => {
    const { item, previousItemSnapshot } = captured;
    if (!item) return;
    setTab('bag');
    setToast({
      message: captured.merged ? t('Now {n} × {title}', { n: item.quantity, title: shorten(item.title, 26) }) : t('Added {title}', { title: shorten(item.title) }),
      restore: () =>
        previousItemSnapshot
          ? restoreItemRecords([previousItemSnapshot])
          : undoCapturedItem(item.id, captured.undo, captured.merged, captured.previousQty),
    });
  };

  const announceBrought = (res: SyncChangeResult | null, storeName: string) => {
    if (!res || res.changedCount === 0) {
      setToast({ message: t('Nothing new in your {store} bag', { store: storeName }) });
      return;
    }
    const n = res.addedUnits ?? 0;
    setTab('bag');
    setToast({
      message: n > 0 ? t('Added {n} item from {store}|Added {n} items from {store}', { n, store: shorten(storeName) }) : t('Updated your {store} items', { store: shorten(storeName) }),
      restore: () => restoreItemRecords(res.restoreRecords, res.createdIds),
    });
  };

  const openAddForm = (notice: string | null = null) => {
    setAddNotice(notice);
    setAddOpen(true);
  };

  const handleAddActiveTab = async () => {
    if (adding) return;
    if (typeof chrome === 'undefined' || !chrome.tabs?.query) {
      openAddForm();
      return;
    }
    setAdding(true);
    try {
      // "Add this page" on a bag page means the whole bag, not a product called "Your bag"
      const bag = await readActiveBag().catch(() => null);
      if (bag?.status && !('notAStore' in bag.status) && bag.status.onCartPage && bag.status.items?.length) {
        announceBrought(await bringBagOver(bag.status), bag.status.storeName);
        return;
      }
      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!activeTab?.id) {
        openAddForm();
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
        openAddForm(t("OneBag couldn't read a product on this page. You can fill it in here."));
        return;
      }
      if (storesMap.get(res.candidate.origin)?.ignored) {
        openAddForm(t('{store} is paused. Resume it in Settings, under Stores, to add from there.', { store: storesMap.get(res.candidate.origin)!.displayName }));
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
      announceAdded(captured);
    } catch {
      openAddForm(t("OneBag couldn't add this page. You can fill it in here."));
    } finally {
      setAdding(false);
    }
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
      message: t('Switched to {store} · saved {amount}', { store: storeName, amount: formatMoney(offer.savingsMinor ?? 0, offer.currency) }),
      restore: () => restoreItemRecords([snapshot]),
    });
  };

  const handleFetchInci = async (item: CartItemRecord) => {
    if (!item.gtin) return;
    if (!(await askToShare())) throw new Error(t('Firefox was told not to allow this.'));
    const info = await fetchOpenBeautyFactsInci(item.gtin);
    if (!info?.ingredientsText) {
      throw new Error(t('No ingredient record found in Open Beauty Facts for this barcode.'));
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
    // A slow phone may still be saving it
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const openFullDashboard = (at = '') => {
    if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
      // On phones this screen lies over the browser, and would hide the new tab
      void chrome.tabs.create({ url: chrome.runtime.getURL(`dashboard.html${at}`) }).then(closePopup);
    } else {
      window.open('./dashboard.html', '_blank');
    }
  };

  const on = useStableHandlers({
    qty: handleQtyChange,
    variantQty: handleVariantQtyChange,
    open: (item: CartItemRecord) => setInspectItemId(item.id),
    save: handleSaveToggle,
    remove: handleRemove,
    ignoreStore: handleIgnoreStore,
    // Scoped to the department the card is shown in: the same store can have a card in two of them
    boughtWardrobe: (o: string) => handleMarkStoreBought(o, 'wardrobe'),
    boughtBeauty: (o: string) => handleMarkStoreBought(o, 'beauty'),
    boughtAccessories: (o: string) => handleMarkStoreBought(o, 'accessories'),
    clearWardrobe: (o: string) => handleClearStore(o, 'wardrobe'),
    clearBeauty: (o: string) => handleClearStore(o, 'beauty'),
    clearAccessories: (o: string) => handleClearStore(o, 'accessories'),
  });
  const storeActions: Record<DepartmentId, { bought: (o: string) => void; clear: (o: string) => void }> = {
    wardrobe: { bought: on.boughtWardrobe, clear: on.clearWardrobe },
    beauty: { bought: on.boughtBeauty, clear: on.clearBeauty },
    accessories: { bought: on.boughtAccessories, clear: on.clearAccessories },
  };

  const renderDepartmentTabs = () => {
    if (populatedDepts.length <= 1) return null;
    return (
      <div className="ob-dept-tabs" role="tablist" aria-label={t('Department sections')}>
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
          {t('All')}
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
              {t(meta.shortLabel)}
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
      <SlideList
        as="section"
        key={deptId}
        id={`dept-section-${deptId}`}
        className="ob-dept-section"
        aria-label={t(meta.label)}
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
              <span className="ob-dept-divider-title">{t(meta.label)}</span>
              <span className="ob-dept-divider-meta">
                {countLabel(units)}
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
                {t('Open tab →')}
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
            conflictItemIds={deptId === 'beauty' ? conflictItemIds : NO_CONFLICTS}
            onQtyChange={on.qty}
            onVariantQtyChange={on.variantQty}
            onOpenInsights={on.open}
            onSaveToggle={on.save}
            onMarkStoreBought={storeActions[deptId].bought}
            onClearStore={storeActions[deptId].clear}
            onIgnoreStore={on.ignoreStore}
          />
        ))}
      </SlideList>
    );
  };

  const isCompact = mode === 'sidepanel';
  // With a single department there are no tabs, so "all" and that department are the same view
  const shownDept = effectiveDept === 'all' && populatedDepts.length === 1 ? populatedDepts[0]! : effectiveDept;

  if (!settingsLoaded) return null;
  if (!localSettings.agreedAt) {
    const agree = async () => {
      const answered = askToShare();
      setLocalSettings(await saveSettings({ agreedAt: Date.now() }));
      if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) void answered.then(() => chrome.runtime.sendMessage({ type: 'ONEBAG_AGREED' })).catch(() => {});
    };
    return <Welcome compact={isCompact} onAgree={() => void agree()} />;
  }

  // Sidepanel Mode (Chrome MV3 persistent panel)
  if (isCompact) {
    return (
      <div className="ob-sidepanel-shell" key={lang} lang={lang}>
        <header className="ob-topbar" style={{ padding: '12px 14px' }}>
          <div className="ob-brand" style={{ fontSize: 18 }}>
            <BrandMark size={20} />
            <span>{t('OneBag')}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <button
              type="button"
              className="ob-icon-btn"
              aria-label={t('Add this page')}
              title={t('Add this page')}
              aria-busy={adding}
              disabled={adding}
              onClick={() => void handleAddActiveTab()}
            >
              {adding ? <span className="ob-spinner" aria-hidden="true" /> : <IconPlus size={16} />}
            </button>
            <button type="button" className="ob-icon-btn" aria-label={t('Open full dashboard')} title={t('Open full dashboard')} onClick={() => openFullDashboard()}>
              <IconExpand size={14} />
            </button>
            <button
              type="button"
              className="ob-icon-btn"
              aria-label={tab === 'settings' ? t('Close settings') : t('Open settings')}
              title={tab === 'settings' ? t('Back to bag') : t('Settings')}
              data-active={tab === 'settings' ? 'true' : undefined}
              onClick={() => (isPopup() ? openFullDashboard('#settings') : setTab((t) => (t === 'settings' ? 'bag' : 'settings')))}
            >
              {tab === 'settings' ? <IconClose size={16} /> : <IconSettings size={16} />}
            </button>
          </div>
        </header>

        <div className="ob-sidepanel-scroll">
          {tab !== 'settings' && sampleNotice}
          {tab !== 'settings' && !loading && (
            <StoreBagCard
              unitsOf={(origin) => inBagItems.reduce((n, i) => (i.origin === origin ? n + i.quantity : n), 0)}
              bagVersion={inBagItems}
              onBrought={announceBrought}
            />
          )}
          {tab !== 'settings' && careCards}
          {tab === 'settings' ? (
            <SettingsView
              settings={localSettings}
              stores={realStores}
              hasSampleItems={hasSampleItems}
              onUpdateSettings={(p) => void handleUpdateSettings(p)}
              onToggleIgnoreStore={(o) => void handleIgnoreStore(o)}
              onExportJson={() => void handleExportJson()}
              onImportJson={importBackupJson}
              onLoadSample={() => void loadSampleBag()}
              onClearSample={() => void clearSampleBag()}
              onDeleteAll={() => void deleteAllData()}
            />
          ) : loading ? (
            <BagSkeleton rows={2} />
          ) : inBagItems.length === 0 ? (
            <EmptyState
              compact
              addLabel={t('Add This Page')}
              onAddManual={() => void handleAddActiveTab()}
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

              {shownDept === 'beauty' && beautyConflicts.some((c) => c.severity === 'high') && (
                <div className="ob-note-strip">
                  <span>{beautyConflicts.find((c) => c.severity === 'high')?.title}</span>
                  <button type="button" className="ob-text-btn" data-tone="accent" onClick={() => openFullDashboard()}>
                    {t('View')}
                  </button>
                </div>
              )}

              {shownDept === 'wardrobe' && wardrobeOverlaps.length > 0 && (
                <div className="ob-note-strip" style={{ background: DEPARTMENT_META.wardrobe.wash, borderColor: DEPARTMENT_META.wardrobe.border, color: DEPARTMENT_META.wardrobe.accentDeep }}>
                  <span>{t('{n} similar: {what}', { n: wardrobeOverlaps[0]!.itemIds.length, what: wardrobeOverlaps[0]!.label.toLowerCase() })}</span>
                  <button type="button" className="ob-text-btn" style={{ color: DEPARTMENT_META.wardrobe.accent }} onClick={() => openFullDashboard()}>
                    {t('Compare')}
                  </button>
                </div>
              )}
            </>
          )}
          {!loading && (
            <ReportStore
              unitsOf={(origin) => inBagItems.reduce((n, i) => (i.origin === origin ? n + i.quantity : n), 0)}
              onCopied={() => setToast({ message: t('Report copied. Paste it into a message to send it.') })}
            />
          )}
        </div>

        {tab !== 'settings' && inBagItems.length > 0 && (
          <footer className="ob-sidepanel-footer">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <span style={{ fontSize: 12, color: 'var(--ob-muted)' }}>
                {countLabel(deptTotalUnits)} · {t('{n} store|{n} stores', { n: deptStoreOrigins.length })}
              </span>
              <span key={`${deptTotalMinor}-${displayCurrency}`} className="ob-tabular ob-price-tick" style={{ fontSize: 16, fontWeight: 600 }}>
                {formatMoney(deptTotalMinor, displayCurrency)}
              </span>
            </div>
            <button type="button" className="ob-btn ob-btn-primary" style={{ width: '100%' }} onClick={() => openFullDashboard()}>
              {t('Open Full Dashboard')}
              <span className="ob-arrow">→</span>
            </button>
            {!hasSampleItems && (
              <button type="button" className="ob-text-btn" data-tone="danger" style={{ alignSelf: 'center' }} onClick={() => void handleClearBag()}>
                {t('Clear bag')}
              </button>
            )}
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
          onUpdateDetails={updateItemDetails}
          onFetchInci={handleFetchInci}
        />

        <ManualAddModal
          open={addOpen}
          notice={addNotice}
          defaultCurrency={displayCurrency}
          onClose={() => setAddOpen(false)}
          onAdd={handleManualAdd}
        />

        {toast && (
          <UndoToast
            message={toast.message}
            onUndo={
              toast.restore &&
              (() => {
                void toast.restore?.();
                setToast(null);
              })
            }
            onDismiss={() => setToast(null)}
          />
        )}
      </div>
    );
  }

  const heroTitle = effectiveDept === 'all' ? t('Your bag') : t(DEPARTMENT_META[effectiveDept].label);
  const heroSubtitle =
    effectiveDept === 'all'
      ? [countLabel(deptTotalUnits), t('{n} store|{n} stores', { n: deptStoreOrigins.length }), t('{n} department|{n} departments', { n: populatedDepts.length })].join(' · ')
      : [t(DEPARTMENT_META[effectiveDept].subtitle), countLabel(deptTotalUnits), t('{n} store|{n} stores', { n: deptStoreOrigins.length })].join(' · ');

  return (
    <div style={{ minHeight: '100vh' }} key={lang} lang={lang}>
      <header className="ob-topbar">
        <div className="ob-topbar-left">
          <a href="#bag" className="ob-brand" onClick={(e) => { e.preventDefault(); setTab('bag'); }}>
            <BrandMark size={22} />
            <span>{t('OneBag')}</span>
          </a>
          <nav className="ob-nav" aria-label={t('Primary')}>
            {([
              ['bag', `${t('Bag')}${inBagItems.length ? ` (${bagTotalUnits})` : ''}`],
              ['saved', `${t('Saved')}${savedItems.length ? ` (${savedItems.length})` : ''}`],
              ['history', t('History')],
              ['insights', t('Insights')],
              ['settings', t('Settings')],
            ] as Array<[DashTab, string]>).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className="ob-nav-btn"
                data-active={tab === key ? 'true' : 'false'}
                aria-current={tab === key ? 'page' : undefined}
                onClick={() => setTab(key)}
              >
                {label}
              </button>
            ))}
          </nav>
        </div>

        <button type="button" className="ob-btn ob-btn-secondary" onClick={() => openAddForm()}>
          <IconPlus size={13} />{' '}{t('Add Item')}
        </button>
      </header>

      <main className="ob-dash-shell">
        {tab !== 'settings' && sampleNotice}
        {tab === 'bag' && careCards}

        {tab === 'bag' && (
          loading ? (
            <BagSkeleton rows={3} />
          ) : inBagItems.length === 0 ? (
            <EmptyState
              onAddManual={() => openAddForm()}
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
                  <div className="ob-toolbar-end">
                    {deptItems.length > 2 && (
                      <div className="ob-search">
                        <span style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--ob-faint)', display: 'flex' }}>
                          <IconSearch size={13} />
                        </span>
                        <input
                          className="ob-input"
                          style={{ paddingLeft: 32, paddingTop: 7, paddingBottom: 7, borderRadius: 999, fontSize: 12.5 }}
                          type="search"
                          aria-label={t('Filter products')}
                          placeholder={t('Filter products…')}
                          value={search}
                          onChange={(e) => setSearch(e.target.value)}
                        />
                      </div>
                    )}
                    <select
                      className="ob-select"
                      aria-label={t('Sort items')}
                      style={{ width: 'auto', padding: '7px 12px', fontSize: 12.5, borderRadius: 999 }}
                      value={sortMode}
                      onChange={(e) => setSortMode(e.target.value as SortMode)}
                    >
                      <option value="store">{t('By store')}</option>
                      <option value="price-desc">{t('Highest price')}</option>
                      <option value="price-asc">{t('Lowest price')}</option>
                      <option value="recent">{t('Recently added')}</option>
                    </select>
                  </div>
                </div>

                {/* Item Sections — Strictly Separated by Department */}
                {filteredItems.length === 0 ? (
                  <div className="ob-panel" style={{ textAlign: 'center', padding: 28, color: 'var(--ob-muted)' }}>
                    {t('No items match that filter.')}{' '}
                    <button
                      type="button"
                      className="ob-text-btn"
                      onClick={() => {
                        setCategoryFilter('all');
                        setSearch('');
                      }}
                    >
                      {t('Reset filters')}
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
                        onQtyChange={on.qty}
                        onVariantQtyChange={on.variantQty}
                        onOpenInsights={on.open}
                        onSaveToggle={on.save}
                      />
                    ))}
                  </section>
                )}
              </div>

              {/* Calm Sticky Editorial Summary Column (no cluttered alert dump) */}
              <aside className="ob-sticky-col">
                <div className="ob-summary-card" style={getHeroTheme(effectiveDept)}>
                  <h2 className="ob-serif" style={{ margin: 0, fontSize: 21, fontWeight: 500 }}>
                    {effectiveDept === 'all' ? t('Summary') : t('Summary')}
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
                              className="ob-summary-row"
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
                                <span>{t(meta.label)}</span>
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
                              className="ob-summary-row"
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
                    <span style={{ fontSize: 13, fontWeight: 600 }}>{t('Estimated subtotal')}</span>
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
                      <span>{t('Verified cheaper matches')}</span>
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
                    {t('See Insights')}
                    <span className="ob-arrow">→</span>
                  </button>

                  <div style={{ display: 'flex', justifyContent: 'center', gap: 20, flexWrap: 'wrap' }}>
                    <button type="button" className="ob-text-btn" onClick={() => void handleShare()}>
                      {t('Share this list')}
                    </button>
                    {!localSettings.monthlyBudgetMinor && (
                      <button type="button" className="ob-text-btn" onClick={() => setTab('settings')}>
                        {t('Set a monthly budget')}
                      </button>
                    )}
                    {!hasSampleItems && (
                      <button type="button" className="ob-text-btn" data-tone="danger" onClick={() => void handleClearBag()}>
                        {t('Clear entire bag')}
                      </button>
                    )}
                  </div>
                </div>
              </aside>
            </div>
          )
        )}

        {tab === 'saved' && (
          <div style={{ maxWidth: 820, display: 'flex', flexDirection: 'column', gap: 18 }}>
            <h1 className="ob-serif" style={{ margin: 0, fontSize: 32, fontWeight: 500 }}>
              {t('Saved for later')}
            </h1>
            {savedItems.length === 0 ? (
              <div className="ob-panel" style={{ padding: 28, color: 'var(--ob-muted)' }}>
                {t('Items you pause from your bag land here so you can rethink purchases without losing links.')}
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
                        <span className="ob-dept-divider-title">{t(meta.label)}</span>
                        <span className="ob-dept-divider-meta">{countLabel(savedByDept[d].length)}</span>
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
                          onQtyChange={on.qty}
                          onVariantQtyChange={on.variantQty}
                          onOpenInsights={on.open}
                          onSaveToggle={on.save}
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

        {tab === 'history' && (
          <div style={{ maxWidth: 820 }}>
            <h1 className="ob-serif" style={{ margin: '0 0 16px', fontSize: 32, fontWeight: 500 }}>
              {t('History')}
            </h1>
            <HistoryView
              bought={boughtItems}
              removed={removedItems}
              stores={storesMap}
              displayCurrency={displayCurrency}
              onOpen={(item) => setInspectItemId(item.id)}
              onRestore={(item) => void handleRestoreFromHistory(item)}
              onSetReturnBy={(id, returnBy) => void setReturnBy(id, returnBy)}
            />
          </div>
        )}

        {tab === 'insights' && (
          <div>
            <h1 className="ob-serif" style={{ margin: '0 0 16px', fontSize: 32, fontWeight: 500 }}>
              {t('Bag insights')}
            </h1>
            <InsightsView
              items={allItems}
              settings={localSettings}
              initialDepartment={effectiveDept}
              onOpenInsights={on.open}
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
              {t('Settings')}
            </h1>
            <SettingsView
              settings={localSettings}
              stores={realStores}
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
        onUpdateDetails={updateItemDetails}
        onFetchInci={handleFetchInci}
        onApplyOffer={(id, offer) => {
          void handleApplyOffer(id, offer);
          setInspectItemId(null);
        }}
      />

      <ManualAddModal
        open={addOpen}
        notice={addNotice}
        defaultCurrency={displayCurrency}
        onClose={() => setAddOpen(false)}
        onAdd={handleManualAdd}
      />

      {toast && (
          <UndoToast
            message={toast.message}
            onUndo={
              toast.restore &&
              (() => {
                void toast.restore?.();
                setToast(null);
              })
            }
            onDismiss={() => setToast(null)}
          />
        )}
    </div>
  );
};
