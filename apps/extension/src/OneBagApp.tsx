import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  DEFAULT_SETTINGS,
  DEPARTMENT_META,
  DEPARTMENT_ORDER,
  analyzeSkincareBag,
  buildCsvExport,
  buildOfferSwitchPatch,
  buildShareText,
  convertMinor,
  detectActives,
  detectOverlaps,
  detectRecentPurchaseOverlaps,
  domainToDisplayName,
  fetchOpenBeautyFactsInci,
  fetchOpenFxRates,
  findCrossStoreMatches,
  formatMoney,
  getBestVerifiedSaving,
  getDepartmentForCategory,
  getItemLineTotalMinor,
  getPriceChangeMinor,
  isPlaceholderOrigin,
  pickMonogramColor,
  safeHttpUrl,
  setLanguage,
  setRuntimeFxRates,
  t,
  type AlternateOffer,
  type CartItemRecord,
  type CategoryId,
  type DepartmentId,
  type ExtractedProductCandidate,
  type OneBagSettings,
  type OverlapGroup,
  type ParsedShareItem,
  type RoutineConflict,
  type StoreRecord,
} from '@onebag/core';
import {
  BrandMark,
  BudgetMeter,
  CartItemRow,
  CategoryBar,
  CheckoutModal,
  CompareModal,
  EmptyState,
  HistoryView,
  IconChecklist,
  IconClose,
  IconCompare,
  IconExpand,
  IconKeyboard,
  IconPlus,
  IconSearch,
  IconSettings,
  IconShare,
  InsightsView,
  ItemInsightsDrawer,
  ManualAddModal,
  SegmentedControl,
  SettingsView,
  ShortcutHelpModal,
  SlideList,
  StoreGroupCard,
  StoreLogoTile,
  UndoToast,
  Welcome,
  type BackupExportOptions,
  type BackupImportResult,
  type CheckoutStoreGroup,
  type FxRefreshResult,
  type ManualItemInput,
  type StoreMetaPatch,
} from '@onebag/ui';
import {
  bulkAddItems,
  clearSampleBag,
  consolidateExistingBagVariants,
  db,
  deleteAllData,
  exportBackupJson,
  getSettings,
  importBackupJson,
  loadSampleBag,
  markStorePurchased,
  moveAllSavedToBag,
  notifySync,
  restoreItemRecords,
  saveSettings,
  setItemsStatus,
  setReturnBy,
  setStoreMeta,
  setTargetPrice,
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
import { ReportDialog, ReportStore } from './ReportStore.tsx';
import { StoreBagCard, bringBagOver, readActiveBag } from './StoreBagCard.tsx';

type DashTab = 'bag' | 'saved' | 'history' | 'insights' | 'settings';
type SideTab = 'bag' | 'saved' | 'insights';

const HASH_TO_TAB: Record<string, DashTab> = {
  '#bag': 'bag',
  '#saved': 'saved',
  '#history': 'history',
  '#insights': 'insights',
  '#settings': 'settings',
};

const DASH_TABS: DashTab[] = ['bag', 'saved', 'history', 'insights', 'settings'];
const REMOVED_VISIBLE_MS = 30 * 24 * 60 * 60 * 1000;
const FX_REFRESH_STALE_MS = 24 * 60 * 60 * 1000;

const shorten = (text: string, max = 30): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const countLabel = (n: number): string => t('{n} item|{n} items', { n });
type SortMode = 'store' | 'price-desc' | 'price-asc' | 'recent';

function formatRelativeAge(ts: number): string {
  const diffMs = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${Math.max(1, mins)}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  return `${days}d`;
}

function downloadTextFile(content: string, filename: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  // A slow phone may still be saving it
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

interface UndoToastState {
  message: string;
  /** Missing for confirmations with nothing to undo. */
  restore?: () => Promise<void>;
}

interface OneBagAppProps {
  mode: 'sidepanel' | 'dashboard';
}

function sendRuntimeMessage<T = unknown>(msg: Record<string, unknown>): Promise<T | undefined> {
  if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(msg, (res) => {
        if (chrome.runtime.lastError) resolve(undefined);
        else resolve(res as T);
      });
    } catch {
      resolve(undefined);
    }
  });
}

function offerOriginKey(offer: AlternateOffer): string {
  try {
    return new URL(offer.url).origin.toLowerCase();
  } catch {
    return offer.merchant.trim().toLowerCase();
  }
}

function translateConflict(conflict: RoutineConflict, field: 'title' | 'detail' = 'title'): string {
  const key = field === 'title' ? conflict.titleKey : conflict.detailKey;
  if (key) {
    const params = conflict.conflictParams
      ? {
          ...conflict.conflictParams,
          ...(typeof conflict.conflictParams.active === 'string'
            ? { active: t(conflict.conflictParams.active) }
            : {}),
        }
      : undefined;
    return t(key, params);
  }
  return t(conflict[field]);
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
        old.estimatedWears === item.estimatedWears &&
        old.returnBy === item.returnBy &&
        old.returnReminded === item.returnReminded &&
        old.targetPriceMinor === item.targetPriceMinor &&
        old.availability === item.availability &&
        old.priceCheckedAt === item.priceCheckedAt &&
        (old.priceHistory?.length ?? 0) === (item.priceHistory?.length ?? 0) &&
        old.alternateOffers.length === item.alternateOffers.length &&
        old.offersCheckedAt === item.offersCheckedAt;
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
  const [tab, setTab] = useState<DashTab>(() => HASH_TO_TAB[window.location.hash] ?? 'bag');
  const [deptFilter, setDeptFilter] = useState<DepartmentId | 'all'>('all');
  const [categoryFilter, setCategoryFilter] = useState<CategoryId | 'all'>('all');
  const [sortMode, setSortMode] = useState<SortMode>('store');
  const [search, setSearch] = useState('');
  const [savedSearch, setSavedSearch] = useState('');
  const [savedDroppedOnly, setSavedDroppedOnly] = useState(false);
  const [inspectItemId, setInspectItemId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [manualPrefill, setManualPrefill] = useState<{ url: string; title: string }>({ url: '', title: '' });
  const [compareGroup, setCompareGroup] = useState<OverlapGroup | null>(null);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [toast, setToast] = useState<UndoToastState | null>(null);
  const [localSettings, setLocalSettings] = useState<OneBagSettings>(DEFAULT_SETTINGS);
  // Before any text is put together. The language is also the key of each screen, so all of it is drawn anew
  const lang = setLanguage(localSettings.language);
  const liveFxRates = Boolean(localSettings.liveFxRates);
  const fxUpdatedAt = localSettings.fxCache?.updatedAt ?? null;
  const activeFxRates = liveFxRates && localSettings.fxCache?.rates ? localSettings.fxCache.rates : null;
  // Keep runtime FX table in sync before any subtotal or currency memo runs during this render
  useMemo(() => {
    setRuntimeFxRates(activeFxRates);
  }, [activeFxRates, liveFxRates, fxUpdatedAt]);
  const theme = localSettings.theme ?? 'auto';
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [addNotice, setAddNotice] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const deptTabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const bagSearchInputRef = useRef<HTMLInputElement | null>(null);
  const savedSearchInputRef = useRef<HTMLInputElement | null>(null);

  const itemsQuery = useStableItems(useLiveQuery(async () => db.items.toArray(), []));
  const storesQuery = useLiveQuery(async () => db.stores.toArray(), []);

  // Always keep document theme and language synced (including on Welcome screen)
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.lang = lang;
    try {
      localStorage.setItem('onebag-theme', theme);
    } catch {
      // Ignore storage failures in restricted contexts
    }
  }, [theme, lang]);

  // Support hash routing on mount and hashchange (#bag, #saved, #history, #insights, #settings)
  useEffect(() => {
    const onHashChange = () => {
      const next = HASH_TO_TAB[window.location.hash];
      if (next) setTab(next);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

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

  const rawAllItems = useMemo(() => (itemsQuery ?? []).filter((i) => !i.deletedAt), [itemsQuery]);
  const activeNonPurchasedItems = useMemo(
    () => rawAllItems.filter((i) => i.status === 'in_bag' || i.status === 'saved'),
    [rawAllItems],
  );

  // Zero-key 100% local cross-store price matching merged with each item's stored alternateOffers
  const inBagCrossMatches = useMemo(
    () => findCrossStoreMatches(activeNonPurchasedItems),
    [activeNonPurchasedItems, liveFxRates, fxUpdatedAt],
  );

  const allItems = useMemo(() => {
    if (Object.keys(inBagCrossMatches).length === 0) return rawAllItems;
    return rawAllItems.map((item) => {
      const localOffers = inBagCrossMatches[item.id];
      if (!localOffers || localOffers.length === 0) return item;
      const byOrigin = new Map<string, AlternateOffer>();
      for (const existing of item.alternateOffers) {
        byOrigin.set(offerOriginKey(existing), existing);
      }
      let changed = false;
      for (const offer of localOffers) {
        const key = offerOriginKey(offer);
        const prev = byOrigin.get(key);
        if (
          !prev ||
          (prev.source === 'in_bag' &&
            convertMinor(offer.savingsMinor ?? 0, offer.currency, item.currency) >
              convertMinor(prev.savingsMinor ?? 0, prev.currency, item.currency))
        ) {
          byOrigin.set(key, offer);
          changed = true;
        }
      }
      if (!changed) return item;
      const mergedOffers = Array.from(byOrigin.values()).sort(
        (a, b) =>
          convertMinor(b.savingsMinor ?? 0, b.currency, item.currency) -
          convertMinor(a.savingsMinor ?? 0, a.currency, item.currency),
      );
      return { ...item, alternateOffers: mergedOffers };
    });
  }, [rawAllItems, inBagCrossMatches, liveFxRates, fxUpdatedAt]);

  const inBagItems = useMemo(() => allItems.filter((i) => i.status === 'in_bag'), [allItems]);
  const savedItems = useMemo(() => allItems.filter((i) => i.status === 'saved'), [allItems]);
  const boughtItems = useMemo(
    () => allItems.filter((i) => i.status === 'purchased').sort((a, b) => (b.boughtAt ?? b.updatedAt) - (a.boughtAt ?? a.updatedAt)),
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
  const storesByOrigin = useMemo(() => Object.fromEntries(storesMap), [storesMap]);

  const hasSampleItems = allItems.some((i) => i.isSample);
  const realStores = useMemo(
    () => (storesQuery ?? []).filter((s) => !allItems.some((i) => i.isSample && i.origin === s.origin)),
    [storesQuery, allItems],
  );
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

  // Domain-scoped intelligence (Beauty alerts ONLY touch Beauty items; overlaps stay scoped per department)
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
    [inBagByDept.wardrobe, displayCurrency, liveFxRates, fxUpdatedAt],
  );
  const accessoriesOverlaps = useMemo(
    () => detectOverlaps(inBagByDept.accessories, displayCurrency),
    [inBagByDept.accessories, displayCurrency, liveFxRates, fxUpdatedAt],
  );
  const allOverlaps = useMemo(
    () => [...wardrobeOverlaps, ...accessoriesOverlaps],
    [wardrobeOverlaps, accessoriesOverlaps],
  );
  const recentOverlaps = useMemo(
    () => detectRecentPurchaseOverlaps(inBagItems, boughtItems),
    [inBagItems, boughtItems],
  );
  const dealItems = useMemo(
    () => inBagItems.filter((i) => Boolean(getBestVerifiedSaving(i)?.savingsMinor)),
    [inBagItems],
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
  }, [deptItems, categoryFilter, search, sortMode, displayCurrency, liveFxRates, fxUpdatedAt]);

  const filteredGroupedByStore = useMemo(() => groupItemsByStore(filteredItems), [filteredItems]);

  const bagTotalMinor = useMemo(
    () =>
      inBagItems.reduce(
        (s, i) => s + convertMinor(getItemLineTotalMinor(i), i.currency, displayCurrency),
        0,
      ),
    [inBagItems, displayCurrency, liveFxRates, fxUpdatedAt],
  );
  const bagTotalUnits = useMemo(() => inBagItems.reduce((s, i) => s + i.quantity, 0), [inBagItems]);

  const savedTotalMinor = useMemo(
    () =>
      savedItems.reduce(
        (s, i) => s + convertMinor(getItemLineTotalMinor(i), i.currency, displayCurrency),
        0,
      ),
    [savedItems, displayCurrency, liveFxRates, fxUpdatedAt],
  );
  const savedTotalUnits = useMemo(() => savedItems.reduce((s, i) => s + i.quantity, 0), [savedItems]);
  const savedDroppedCount = useMemo(
    () => savedItems.filter((i) => (getPriceChangeMinor(i) ?? 0) < 0).length,
    [savedItems],
  );
  const filteredSavedItems = useMemo(() => {
    const q = savedSearch.trim().toLowerCase();
    return savedItems.filter((i) => {
      if (savedDroppedOnly && !((getPriceChangeMinor(i) ?? 0) < 0)) return false;
      if (q) {
        const storeName = storesMap.get(i.origin)?.displayName || domainToDisplayName(i.origin);
        const hay = `${i.title} ${i.brand ?? ''} ${i.variantLabel ?? ''} ${i.note ?? ''} ${i.origin} ${storeName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [savedItems, savedSearch, savedDroppedOnly, storesMap]);

  const filteredSavedByDept = useMemo(() => {
    const map: Record<DepartmentId, CartItemRecord[]> = {
      wardrobe: [],
      beauty: [],
      accessories: [],
    };
    for (const i of filteredSavedItems) map[getDepartmentForCategory(i.category)].push(i);
    return map;
  }, [filteredSavedItems]);

  const spentThisMonthMinor = useMemo(() => {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth();
    return boughtItems.reduce((sum, item) => {
      const ts = item.boughtAt ?? item.updatedAt;
      if (!ts) return sum;
      const d = new Date(ts);
      if (d.getFullYear() !== year || d.getMonth() !== month) return sum;
      return sum + convertMinor(getItemLineTotalMinor(item), item.currency, displayCurrency);
    }, 0);
  }, [boughtItems, displayCurrency, liveFxRates, fxUpdatedAt]);

  const deptTotalMinor = useMemo(
    () =>
      deptItems.reduce(
        (s, i) => s + convertMinor(getItemLineTotalMinor(i), i.currency, displayCurrency),
        0,
      ),
    [deptItems, displayCurrency, liveFxRates, fxUpdatedAt],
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
    [deptItems, displayCurrency, liveFxRates, fxUpdatedAt],
  );

  const usesOfflineFx = useMemo(() => {
    const currencies = new Set(deptItems.map((i) => i.currency.toUpperCase()));
    return currencies.size > 1 || (currencies.size === 1 && !currencies.has(displayCurrency.toUpperCase()));
  }, [deptItems, displayCurrency]);

  const fxNote =
    liveFxRates && fxUpdatedAt
      ? t('Rates updated {time} ago', { time: formatRelativeAge(fxUpdatedAt) })
      : t('Converted using offline estimates');

  const inspectedItem = useMemo(
    () => allItems.find((i) => i.id === inspectItemId) ?? null,
    [allItems, inspectItemId],
  );

  const compareItems = useMemo(
    () =>
      compareGroup
        ? compareGroup.itemIds
            .map((id) => inBagItems.find((i) => i.id === id))
            .filter((x): x is CartItemRecord => Boolean(x))
        : [],
    [compareGroup, inBagItems],
  );

  const checkoutGroups: CheckoutStoreGroup[] = useMemo(
    () =>
      groupItemsByStore(inBagItems).map(([origin, items]) => {
        const existingStore = storesMap.get(origin);
        const store: StoreRecord = existingStore ?? {
          origin,
          displayName: domainToDisplayName(origin),
          logoDataUrl: null,
          monogramColor: pickMonogramColor(origin),
          platform: 'custom',
          syncMode: 'capture-only',
          cartUrl: safeHttpUrl(`${origin}/cart`),
          updatedAt: Date.now(),
        };
        const subtotalMinor = items.reduce(
          (s, i) => s + convertMinor(getItemLineTotalMinor(i), i.currency, displayCurrency),
          0,
        );
        return { origin, store, items, subtotalMinor, currency: displayCurrency };
      }),
    [inBagItems, storesMap, displayCurrency, liveFxRates, fxUpdatedAt],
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

  const handleMoveAllSavedToBag = async () => {
    const previous = await moveAllSavedToBag();
    if (previous.length === 0) return;
    setSavedSearch('');
    setSavedDroppedOnly(false);
    setTab('bag');
    setToast({
      message: `${t('Moved to your bag')} (${countLabel(previous.reduce((s, i) => s + i.quantity, 0))})`,
      restore: () => restoreItemRecords(previous),
    });
  };

  const handleKeepOneFromCompare = async (_keepId: string, saveOthersIds: string[]) => {
    if (saveOthersIds.length === 0) return;
    const snapshots = (await db.items.bulkGet(saveOthersIds)).filter((i): i is CartItemRecord => Boolean(i));
    if (snapshots.length === 0) return;
    await setItemsStatus(
      snapshots.map((i) => i.id),
      'saved',
    );
    setToast({
      message:
        snapshots.length === 1
          ? t('Saved for later')
          : `${t('Saved for later')} (${countLabel(snapshots.length)})`,
      restore: () => restoreItemRecords(snapshots),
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

  const handlePermanentDeleteFromHistory = async (item: CartItemRecord) => {
    await db.items.delete(item.id);
    notifySync();
    await updateExtensionBadge();
    setToast({
      message: t('Removed {title}', { title: shorten(item.title) }),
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
    setToast({
      message: t('Marked {n} item as bought|Marked {n} items as bought', { n: targets.length }),
      restore: () => restoreItemRecords(targets),
    });
  };

  const handleCheckoutOpenStoreBag = (origin: string, cartUrl?: string) => {
    const safeUrl =
      safeHttpUrl(cartUrl) ??
      safeHttpUrl(storesMap.get(origin)?.cartUrl) ??
      safeHttpUrl(`${origin}/cart`);
    if (!safeUrl) return;
    if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
      void chrome.tabs.create({ url: safeUrl });
    } else {
      window.open(safeUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const handleCheckoutMarkStoreBought = async (origin: string, returnDays?: number) => {
    const previous = await markStorePurchased(origin, returnDays ? { returnDays } : undefined);
    if (previous.length === 0) return;
    setToast({
      message: t('Marked {n} {store} item as bought|Marked {n} {store} items as bought', {
        n: previous.length,
        store: storesMap.get(origin)?.displayName || domainToDisplayName(origin),
      }),
      restore: () => restoreItemRecords(previous),
    });
  };

  const handleClearBag = async () => {
    // Read fresh, and leave examples out: Undo should only bring back the shopper's own things
    const targets = (await db.items.where('status').equals('in_bag').toArray()).filter((i) => !i.deletedAt && !i.isSample);
    await clearSampleBag();
    if (targets.length === 0) return;
    await softDeleteItems(targets.map((i) => i.id));
    setInspectItemId(null);
    setToast({
      message: t('Cleared your bag ({n} item)|Cleared your bag ({n} items)', { n: targets.length }),
      restore: () => restoreItemRecords(targets),
    });
  };

  const handleDeleteAll = async () => {
    await deleteAllData();
    setInspectItemId(null);
    setCompareGroup(null);
    setCheckoutOpen(false);
    setReportOpen(false);
    void sendRuntimeMessage({ type: 'ONEBAG_STOP_ALL' });
    setLocalSettings(await getSettings());
  };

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

  const handleUpdateStoreMeta = useCallback(async (origin: string, patch: StoreMetaPatch) => {
    await setStoreMeta(origin, patch);
  }, []);

  /** Phones and tablets get the system share sheet; on a computer the list goes to the clipboard, ready to paste. */
  const handleShare = async () => {
    const itemsToShare = filteredItems.length > 0 ? filteredItems : deptItems;
    if (itemsToShare.length === 0) return;
    const text = buildShareText(itemsToShare, displayCurrency, { translate: t });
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

  const runFxRatesRefresh = async (skipPrompt: boolean): Promise<FxRefreshResult> => {
    if (typeof chrome !== 'undefined' && typeof chrome.runtime?.sendMessage === 'function') {
      if (!skipPrompt && !(await askToShare())) {
        return { ok: false, error: 'consent' };
      }
      const res = await sendRuntimeMessage<FxRefreshResult>({ type: 'ONEBAG_REFRESH_FX_RATES' });
      setLocalSettings(await getSettings());
      return res && typeof res.ok === 'boolean' ? res : { ok: false, error: 'network' };
    }
    const fxCache = await fetchOpenFxRates();
    if (!fxCache) {
      return { ok: false, error: 'network' };
    }
    setLocalSettings(await saveSettings({ fxCache }));
    return { ok: true, updatedAt: fxCache.updatedAt, source: fxCache.source };
  };

  const handleRefreshFxRates = (): Promise<FxRefreshResult> => runFxRatesRefresh(false);

  const handleUpdateSettings = async (patch: Partial<OneBagSettings>) => {
    const prevLanguage = localSettings.language;
    if (patch.priceWatch && !(await askToShare())) {
      setToast({ message: t('Price checks stay off, because Firefox was told not to allow them.') });
      patch = { ...patch, priceWatch: false };
    }
    if (patch.liveFxRates && !(await askToShare())) {
      setToast({ message: t('Firefox was told not to allow this.') });
      patch = { ...patch, liveFxRates: false };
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
    const existingCache = next.fxCache ?? localSettings.fxCache;
    if (
      effectivePatch.liveFxRates === true &&
      (!existingCache || Date.now() - existingCache.updatedAt > FX_REFRESH_STALE_MS)
    ) {
      void runFxRatesRefresh(true);
    }
    if (patch.language !== undefined && patch.language !== prevLanguage) {
      void sendRuntimeMessage({ type: 'ONEBAG_BROADCAST_LANG', language: next.language });
    }
  };

  const resolveLiveLogoForOrigin = async (origin: string, logoUrls?: string[]): Promise<string | null> => {
    const res = await sendRuntimeMessage<{ logoDataUrl?: string | null }>({
      type: 'ONEBAG_FETCH_SITE_LOGO',
      origin,
      logoUrls,
    });
    if (res?.logoDataUrl) return res.logoDataUrl;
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

  const handleImportSharedList = async (parsed: ParsedShareItem[]) => {
    const candidates: ExtractedProductCandidate[] = parsed.map((item) => ({
      origin: item.storeOrigin,
      productUrl: item.productUrl ?? `${item.storeOrigin}/item`,
      title: item.title,
      variantLabel: item.variantLabel,
      priceMinor: item.priceMinor > 0 ? item.priceMinor : null,
      currency: item.currency,
      quantity: item.quantity,
      source: 'manual',
      confidence: 0.9,
    }));
    const created = await bulkAddItems(candidates, 'in_bag');
    if (created.length === 0) return;
    const totalUnits = created.reduce((s, i) => s + i.quantity, 0);
    setTab('bag');
    setToast({
      message:
        created.length === 1
          ? t('Added {title}', { title: shorten(created[0]!.title) })
          : t('Added {title}', { title: countLabel(totalUnits) }),
      restore: () =>
        restoreItemRecords(
          [],
          created.map((i) => i.id),
        ),
    });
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

  const openAddForm = (notice: string | null = null, prefill?: { url?: string; title?: string }) => {
    setAddNotice(notice);
    setManualPrefill({
      url: safeHttpUrl(prefill?.url) ?? '',
      title: prefill?.title?.trim() ?? '',
    });
    setAddOpen(true);
  };

  const handleAddActiveTab = async () => {
    if (adding) return;
    if (typeof chrome === 'undefined' || !chrome.tabs?.query) {
      openAddForm();
      return;
    }
    setAdding(true);
    let activeTab: chrome.tabs.Tab | undefined;
    try {
      // "Add this page" on a bag page means the whole bag, not a product called "Your bag"
      const bag = await readActiveBag().catch(() => null);
      if (bag?.status && !('notAStore' in bag.status) && bag.status.onCartPage && bag.status.items?.length) {
        announceBrought(await bringBagOver(bag.status), bag.status.storeName);
        return;
      }
      [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!activeTab?.id) {
        openAddForm();
        return;
      }
      const readActiveTab = (): Promise<{
        candidate?: { origin: string; title?: string };
        logoUrls?: string[];
        storeName?: string;
        platform?: 'shopify' | 'woocommerce' | 'bigcommerce' | 'magento' | 'sfcc' | 'custom';
        cartUrl?: string;
        returnDays?: number | null;
      } | null> =>
        new Promise((resolve) => {
          chrome.tabs.sendMessage(activeTab!.id!, { type: 'ONEBAG_EXTRACT_CURRENT_PAGE' }, (r) => {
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
        openAddForm(t("OneBag couldn't read a product on this page. You can fill it in here."), {
          url: activeTab.url,
          title: activeTab.title,
        });
        return;
      }
      if (storesMap.get(res.candidate.origin)?.ignored) {
        openAddForm(
          t('{store} is paused. Resume it in Settings, under Stores, to add from there.', {
            store: storesMap.get(res.candidate.origin)!.displayName,
          }),
          { url: activeTab.url, title: res.candidate.title || activeTab.title },
        );
        return;
      }
      const rawCandidate = res.candidate as Parameters<typeof upsertCapturedProduct>[0]['candidate'];
      let cachedImageUrl = rawCandidate.imageUrl ?? null;
      if (cachedImageUrl) {
        const imgRes = await sendRuntimeMessage<{ imageUrl?: string | null }>({
          type: 'ONEBAG_CACHE_IMAGE',
          imageUrl: cachedImageUrl,
        });
        if (imgRes?.imageUrl) cachedImageUrl = imgRes.imageUrl;
      }
      const logoDataUrl = await resolveLiveLogoForOrigin(res.candidate.origin, res.logoUrls);
      const captured = await upsertCapturedProduct({
        candidate: { ...rawCandidate, imageUrl: cachedImageUrl },
        storeName: res.storeName,
        logoDataUrl,
        platform: res.platform,
        cartUrl: res.cartUrl,
        returnDays: res.returnDays ?? null,
      });
      announceAdded(captured);
    } catch {
      openAddForm(t("OneBag couldn't add this page. You can fill it in here."), {
        url: activeTab?.url,
        title: activeTab?.title,
      });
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

  const handleCheckPriceNow = async (item: CartItemRecord) => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
      setToast({ message: t('Live price checks run inside the OneBag extension.') });
      return;
    }
    if (!(await askToShare())) {
      throw new Error(t('Firefox was told not to allow this.'));
    }
    const res = await sendRuntimeMessage<{
      ok?: boolean;
      changed?: boolean;
      error?: string;
    }>({ type: 'ONEBAG_CHECK_PRICE_NOW', itemId: item.id });
    if (!res) {
      throw new Error(t("That couldn't be saved. Try again."));
    }
    if (!res.ok) {
      throw new Error(res.error || t("That couldn't be saved. Try again."));
    }
    const storeName = storesMap.get(item.origin)?.displayName || domainToDisplayName(item.origin);
    setToast({
      message: res.changed
        ? t('Updated your {store} items', { store: storeName })
        : t('Checked {time} ago', { time: '1m' }),
    });
  };

  const handleSetTargetPrice = async (item: CartItemRecord, targetMinor: number | undefined) => {
    await setTargetPrice(item.id, targetMinor);
    setToast({
      message: targetMinor
        ? `${t('Alert below')}: ${formatMoney(targetMinor, item.currency)}`
        : t('Remove reminder'),
    });
  };

  const handleExportJson = async (opts?: BackupExportOptions) => {
    const json = await exportBackupJson(opts);
    const date = new Date().toISOString().slice(0, 10);
    downloadTextFile(
      json,
      opts?.passphrase ? `onebag-backup-${date}.onebag.json` : `onebag-backup-${date}.json`,
      'application/json',
    );
  };

  const handleExportCsv = () => {
    const dateStamp = new Date().toISOString().slice(0, 10);
    const csv = buildCsvExport(allItems, storesByOrigin, {
      scope: 'all',
      displayCurrency: localSettings.displayCurrency,
    });
    downloadTextFile(csv, `onebag-${dateStamp}.csv`, 'text/csv;charset=utf-8');
  };

  const handleExportBoughtCsv = () => {
    const dateStamp = new Date().toISOString().slice(0, 10);
    const csv = buildCsvExport(boughtItems, storesByOrigin, {
      scope: 'purchased',
      displayCurrency: localSettings.displayCurrency,
    });
    downloadTextFile(csv, `onebag-bought-${dateStamp}.csv`, 'text/csv;charset=utf-8');
  };

  const handleImportJson = async (raw: string, passphrase?: string): Promise<BackupImportResult> => {
    try {
      const result = await importBackupJson(raw, passphrase);
      setLocalSettings(await getSettings());
      return result;
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      const msg = err instanceof Error ? err.message : '';
      if (code === 'PASSPHRASE_REQUIRED' || msg.includes('ENCRYPTED_BACKUP_NEEDS_PASSPHRASE')) {
        return { imported: 0, skipped: 0, needsPassphrase: true };
      }
      throw err;
    }
  };

  const openFullDashboard = (at = '') => {
    const hash = typeof at === 'string' ? at : '';
    if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
      // On phones this screen lies over the browser, and would hide the new tab
      void chrome.tabs.create({ url: chrome.runtime.getURL(`dashboard.html${hash}`) }).then(closePopup);
    } else {
      window.open(`./dashboard.html${hash}`, '_blank');
    }
  };

  const handleSelectCategoryFromInsights = (cat: CategoryId) => {
    const targetDept = getDepartmentForCategory(cat);
    setDeptFilter(populatedDepts.length > 1 ? targetDept : 'all');
    setCategoryFilter(cat);
    setTab('bag');
  };

  // Calm global keyboard shortcuts in Dashboard mode
  const shortcutStateRef = useRef({
    tab,
    search,
    savedSearch,
    toast,
    anyOverlay: false,
    shortcutsOpen,
    openAddForm,
  });
  shortcutStateRef.current = {
    tab,
    search,
    savedSearch,
    toast,
    anyOverlay: Boolean(inspectItemId || addOpen || compareGroup || checkoutOpen || reportOpen || shortcutsOpen),
    shortcutsOpen,
    openAddForm,
  };

  useEffect(() => {
    if (mode !== 'dashboard' || !localSettings.agreedAt) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditing =
        Boolean(target) &&
        (target!.tagName === 'INPUT' ||
          target!.tagName === 'TEXTAREA' ||
          target!.tagName === 'SELECT' ||
          target!.isContentEditable);
      if (isEditing) return;

      const s = shortcutStateRef.current;

      // Cmd/Ctrl+Z triggers Undo whenever an Undo toast is active
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z') {
        if (s.toast?.restore) {
          e.preventDefault();
          void s.toast.restore();
          setToast(null);
        }
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === '?') {
        if (s.shortcutsOpen) {
          e.preventDefault();
          setShortcutsOpen(false);
        } else if (!s.anyOverlay) {
          e.preventDefault();
          setShortcutsOpen(true);
        }
        return;
      }

      if (e.key === 'Escape' && !s.anyOverlay) {
        if (s.search) setSearch('');
        else if (s.savedSearch) setSavedSearch('');
        return;
      }

      if (s.anyOverlay) return;

      if (e.key === '/') {
        e.preventDefault();
        if (s.tab === 'saved' && savedSearchInputRef.current) {
          savedSearchInputRef.current.focus();
        } else {
          setTab('bag');
          window.setTimeout(() => bagSearchInputRef.current?.focus(), 0);
        }
        return;
      }

      if (e.key.toLowerCase() === 'n') {
        e.preventDefault();
        s.openAddForm();
        return;
      }

      if (e.key >= '1' && e.key <= '5') {
        const nextTab = DASH_TABS[Number(e.key) - 1];
        if (nextTab) {
          e.preventDefault();
          setTab(nextTab);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode, localSettings.agreedAt]);

  const on = useStableHandlers({
    qty: handleQtyChange,
    variantQty: handleVariantQtyChange,
    open: (item: CartItemRecord) => setInspectItemId(item.id),
    save: handleSaveToggle,
    quickSave: (item: CartItemRecord) => handleSaveToggle(item.id),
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

  const deptTabValues: Array<DepartmentId | 'all'> = ['all', ...populatedDepts];
  const handleDeptTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % deptTabValues.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + deptTabValues.length) % deptTabValues.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = deptTabValues.length - 1;
    if (nextIdx === null) return;
    e.preventDefault();
    const target = deptTabValues[nextIdx];
    if (!target) return;
    selectDepartment(target);
    deptTabRefs.current[nextIdx]?.focus();
  };

  const renderDepartmentTabs = () => {
    if (populatedDepts.length <= 1) return null;
    return (
      <div className="ob-dept-tabs" role="tablist" aria-label={t('Department sections')}>
        <button
          ref={(el) => {
            deptTabRefs.current[0] = el;
          }}
          type="button"
          role="tab"
          aria-selected={effectiveDept === 'all'}
          tabIndex={effectiveDept === 'all' ? 0 : -1}
          data-active={effectiveDept === 'all' ? 'true' : 'false'}
          data-dept="all"
          className="ob-dept-tab"
          onClick={() => selectDepartment('all')}
          onKeyDown={(e) => handleDeptTabKeyDown(e, 0)}
        >
          {t('All')}
          <span className="ob-dept-count">{bagTotalUnits}</span>
        </button>
        {populatedDepts.map((deptId, idx) => {
          const meta = DEPARTMENT_META[deptId];
          const count = inBagByDept[deptId].reduce((s, i) => s + i.quantity, 0);
          const tabIdx = idx + 1;
          return (
            <button
              key={deptId}
              ref={(el) => {
                deptTabRefs.current[tabIdx] = el;
              }}
              type="button"
              role="tab"
              aria-selected={effectiveDept === deptId}
              tabIndex={effectiveDept === deptId ? 0 : -1}
              data-active={effectiveDept === deptId ? 'true' : 'false'}
              data-dept={deptId}
              className="ob-dept-tab"
              onClick={() => selectDepartment(deptId)}
              onKeyDown={(e) => handleDeptTabKeyDown(e, tabIdx)}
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
        data-dept={deptId}
        aria-label={t(meta.label)}
      >
        {effectiveDept === 'all' && populatedDepts.length > 1 && (
          <div className="ob-dept-divider">
            <div className="ob-dept-divider-left">
              <span className="ob-dept-pill-dot" aria-hidden="true" />
              <span className="ob-dept-divider-title">{t(meta.label)}</span>
              <span className="ob-dept-divider-meta">{countLabel(units)}</span>
            </div>
            <div className="ob-dept-divider-right">
              <span className="ob-tabular" style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--dept-deep)' }}>
                {formatMoney(deptSub, displayCurrency)}
              </span>
              <button
                type="button"
                className="ob-text-btn"
                style={{ color: 'var(--dept-accent)' }}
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
            onQuickSave={compactView ? on.quickSave : undefined}
            onMarkStoreBought={storeActions[deptId].bought}
            onClearStore={storeActions[deptId].clear}
            onIgnoreStore={on.ignoreStore}
            onUpdateStoreMeta={handleUpdateStoreMeta}
          />
        ))}
      </SlideList>
    );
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

  const unitsOfOrigin = (origin: string) =>
    inBagItems.reduce((n, i) => (i.origin === origin ? n + i.quantity : n), 0);

  const sharedOverlays = (
    <>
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
        onCheckPriceNow={handleCheckPriceNow}
        onSetTargetPrice={(item, targetMinor) => void handleSetTargetPrice(item, targetMinor)}
        onApplyOffer={(id, offer) => {
          void handleApplyOffer(id, offer);
          setInspectItemId(null);
        }}
      />

      <ManualAddModal
        open={addOpen}
        notice={addNotice}
        initialUrl={manualPrefill.url}
        initialTitle={manualPrefill.title}
        defaultCurrency={displayCurrency}
        onClose={() => setAddOpen(false)}
        onAdd={handleManualAdd}
        onImportList={handleImportSharedList}
      />

      <CompareModal
        open={Boolean(compareGroup && compareItems.length > 0)}
        title={compareGroup?.label ?? ''}
        items={compareItems}
        storesByOrigin={storesByOrigin}
        displayCurrency={displayCurrency}
        onKeepOne={(keepId, saveOthersIds) => void handleKeepOneFromCompare(keepId, saveOthersIds)}
        onOpenItem={(item) => {
          setCompareGroup(null);
          setInspectItemId(item.id);
        }}
        onClose={() => setCompareGroup(null)}
      />

      {reportOpen && (
        <ReportDialog
          stores={realStores}
          unitsOf={unitsOfOrigin}
          onClose={() => setReportOpen(false)}
          onCopied={() => setToast({ message: t('Report copied. Paste it into a message to send it.') })}
        />
      )}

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
    </>
  );

  const isCompact = mode === 'sidepanel';
  // With a single department there are no tabs, so "all" and that department are the same view
  const shownDept = effectiveDept === 'all' && populatedDepts.length === 1 ? populatedDepts[0]! : effectiveDept;

  if (!settingsLoaded) return null;
  if (!localSettings.agreedAt) {
    const agree = async () => {
      const answered = askToShare();
      setLocalSettings(await saveSettings({ agreedAt: Date.now() }));
      if (typeof chrome !== 'undefined' && typeof chrome.runtime?.sendMessage === 'function') {
        void answered.then(() => sendRuntimeMessage({ type: 'ONEBAG_AGREED' })).catch(() => {});
      }
    };
    return (
      <div key={lang} lang={lang}>
        <Welcome compact={isCompact} onAgree={() => void agree()} />
      </div>
    );
  }

  // Sidepanel Mode (Chrome MV3 persistent panel & Firefox popup / Android)
  if (isCompact) {
    const sideTab: SideTab = tab === 'saved' || tab === 'insights' ? tab : 'bag';
    const highBeautyConflict = beautyConflicts.find((c) => c.severity === 'high');

    return (
      <div className="ob-sidepanel-shell" key={lang} lang={lang}>
        <header className="ob-topbar" style={{ padding: '12px 14px' }}>
          <div className="ob-brand" style={{ fontSize: 18 }}>
            <BrandMark size={20} />
            <span>{t('OneBag')}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            {tab !== 'settings' && inBagItems.length > 0 && (
              <button
                type="button"
                className="ob-icon-btn"
                aria-label={t('Share list')}
                title={t('Share list')}
                onClick={() => void handleShare()}
              >
                <IconShare size={15} />
              </button>
            )}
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
            <button
              type="button"
              className="ob-icon-btn"
              aria-label={t('Open full dashboard')}
              title={t('Open full dashboard')}
              onClick={() => openFullDashboard(sideTab === 'bag' ? '' : `#${sideTab}`)}
            >
              <IconExpand size={14} />
            </button>
            <button
              type="button"
              className="ob-icon-btn"
              aria-label={tab === 'settings' ? t('Close settings') : t('Open settings')}
              title={tab === 'settings' ? t('Back to bag') : t('Settings')}
              data-active={tab === 'settings' ? 'true' : undefined}
              onClick={() => (isPopup() ? openFullDashboard('#settings') : setTab((cur) => (cur === 'settings' ? 'bag' : 'settings')))}
            >
              {tab === 'settings' ? <IconClose size={16} /> : <IconSettings size={16} />}
            </button>
          </div>
        </header>

        <div className="ob-sidepanel-scroll">
          {tab !== 'settings' && (
            <div className="ob-sidepanel-tabs">
              <SegmentedControl<SideTab>
                compact
                ariaLabel={t('Primary')}
                value={sideTab}
                onChange={(next) => setTab(next)}
                options={[
                  { value: 'bag', label: `${t('Bag')}${bagTotalUnits ? ` (${bagTotalUnits})` : ''}` },
                  { value: 'saved', label: `${t('Saved')}${savedTotalUnits ? ` (${savedTotalUnits})` : ''}` },
                  { value: 'insights', label: t('Insights') },
                ]}
              />
            </div>
          )}

          {tab === 'settings' ? (
            <SettingsView
              settings={localSettings}
              stores={realStores}
              hasSampleItems={hasSampleItems}
              onUpdateSettings={(p) => void handleUpdateSettings(p)}
              onToggleIgnoreStore={(o) => void handleIgnoreStore(o)}
              onRefreshFxRates={handleRefreshFxRates}
              onExportCsv={handleExportCsv}
              onExportJson={(opts) => handleExportJson(opts)}
              onImportJson={handleImportJson}
              onLoadSample={() => void loadSampleBag()}
              onClearSample={() => void clearSampleBag()}
              onDeleteAll={() => void handleDeleteAll()}
              onReportStore={() => setReportOpen(true)}
            />
          ) : sideTab === 'saved' ? (
            loading ? (
              <BagSkeleton rows={2} />
            ) : savedItems.length === 0 ? (
              <div className="ob-panel" style={{ padding: 20, fontSize: 13, color: 'var(--ob-muted)', lineHeight: 1.5 }}>
                {t('Items you pause from your bag land here so you can rethink purchases without losing links.')}
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                  <span className="ob-tabular" style={{ fontSize: 12.5, color: 'var(--ob-muted)' }}>
                    {countLabel(savedTotalUnits)} · <strong style={{ color: 'var(--ob-ink)' }}>{formatMoney(savedTotalMinor, displayCurrency)}</strong>
                  </span>
                  <button
                    type="button"
                    className="ob-btn ob-btn-secondary ob-btn-small"
                    onClick={() => void handleMoveAllSavedToBag()}
                  >
                    {t('Move all to bag')}
                  </button>
                </div>
                <div className="ob-store-card">
                  {savedItems.map((item) => (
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
                      onRemove={on.remove}
                    />
                  ))}
                </div>
              </>
            )
          ) : sideTab === 'insights' ? (
            loading ? (
              <BagSkeleton rows={2} />
            ) : inBagItems.length === 0 ? (
              <div className="ob-panel" style={{ padding: 20, fontSize: 13, color: 'var(--ob-muted)', lineHeight: 1.5 }}>
                {t('Add items to your bag to unlock department spend charts, wardrobe overlap checks, and skincare routine planning.')}
              </div>
            ) : (
              <>
                {beautyConflicts.length > 0 && (
                  <section className="ob-sidepanel-section" aria-label={t('Beauty insights')}>
                    <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ob-ink)' }}>{t('Skincare alerts')}</div>
                    {beautyConflicts.map((c) => (
                      <div
                        key={c.id}
                        className="ob-note-strip"
                        data-tone={c.severity === 'compatible' ? 'success' : 'accent'}
                        style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 3 }}
                      >
                        <strong style={{ fontSize: 12 }}>{translateConflict(c, 'title')}</strong>
                        <span style={{ fontWeight: 400, opacity: 0.92 }}>{translateConflict(c, 'detail')}</span>
                      </div>
                    ))}
                  </section>
                )}

                {allOverlaps.length > 0 && (
                  <section className="ob-sidepanel-section" aria-label={t('Wardrobe overlaps')}>
                    <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ob-ink)' }}>{t('Wardrobe overlaps')}</div>
                    {allOverlaps.map((group) => (
                      <div
                        key={group.key}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          padding: '9px 11px',
                          borderRadius: 10,
                          background: 'var(--ob-bg)',
                          border: '1px solid var(--ob-border)',
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ob-ink)' }}>
                            {group.itemIds.length}× {group.label}
                          </div>
                          <div className="ob-tabular" style={{ fontSize: 11.5, color: 'var(--ob-muted)', marginTop: 2 }}>
                            {t('{amount} together', { amount: formatMoney(group.totalMinor, displayCurrency) })}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="ob-btn ob-btn-secondary ob-btn-small"
                          onClick={() => setCompareGroup(group)}
                        >
                          <IconCompare size={12.5} />
                          {t('Compare')}
                        </button>
                      </div>
                    ))}
                  </section>
                )}

                {dealItems.length > 0 && (
                  <section className="ob-sidepanel-section" aria-label={t('Verified deals')}>
                    <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ob-ink)' }}>{t('Verified deals')}</div>
                    {dealItems.map((item) => {
                      const best = getBestVerifiedSaving(item)!;
                      const saved = convertMinor((best.savingsMinor ?? 0) * item.quantity, best.currency, displayCurrency);
                      return (
                        <div
                          key={item.id}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                            padding: '9px 11px',
                            borderRadius: 10,
                            background: 'var(--ob-success-soft)',
                            border: '1px solid var(--ob-success-line)',
                          }}
                        >
                          <div style={{ minWidth: 0 }}>
                            <button
                              type="button"
                              className="ob-item-title"
                              style={{ fontSize: 12.5 }}
                              onClick={() => setInspectItemId(item.id)}
                            >
                              {item.title}
                            </button>
                            <div style={{ fontSize: 11.5, color: 'var(--ob-success)', marginTop: 2 }}>
                              {t('Save {amount} at {store}', { amount: formatMoney(saved, displayCurrency), store: best.merchant })}
                            </div>
                          </div>
                          <button
                            type="button"
                            className="ob-btn ob-btn-secondary ob-btn-small"
                            style={{ borderColor: 'var(--ob-success-line)', color: 'var(--ob-success)', flexShrink: 0 }}
                            onClick={() => void handleApplyOffer(item.id, best)}
                          >
                            {t('Switch')}
                          </button>
                        </div>
                      );
                    })}
                  </section>
                )}

                {recentOverlaps.length > 0 && (
                  <section className="ob-sidepanel-section">
                    {recentOverlaps.slice(0, 3).map((overlap) => {
                      const bagItem = inBagItems.find((i) => i.id === overlap.bagItemId);
                      if (!bagItem) return null;
                      return (
                        <div key={`${overlap.bagItemId}-${overlap.purchasedItemId}`} className="ob-note-strip" style={{ flexWrap: 'wrap' }}>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 600, color: 'var(--ob-ink)' }}>{bagItem.title}</div>
                            <div style={{ fontSize: 11.5, marginTop: 2 }}>
                              {overlap.daysAgo === 0
                                ? t(overlap.message)
                                : `${overlap.label} · ${t('Bought similar {n}d ago', { n: overlap.daysAgo })}`}
                            </div>
                          </div>
                          <button type="button" className="ob-text-btn" data-tone="accent" onClick={() => void handleSaveToggle(bagItem.id)}>
                            {t('Save instead')}
                          </button>
                        </div>
                      );
                    })}
                  </section>
                )}

                {beautyConflicts.length === 0 && allOverlaps.length === 0 && dealItems.length === 0 && recentOverlaps.length === 0 && (
                  <div className="ob-panel" style={{ padding: 18, fontSize: 13, color: 'var(--ob-muted)', lineHeight: 1.5 }}>
                    {t('No duplicate silhouettes or fabric flags found in your wardrobe items.')}
                  </div>
                )}

                <button
                  type="button"
                  className="ob-btn ob-btn-primary"
                  style={{ width: '100%' }}
                  onClick={() => openFullDashboard('#insights')}
                >
                  {t('See Insights')}
                  <span className="ob-arrow">→</span>
                </button>
              </>
            )
          ) : (
            <>
              {sampleNotice}
              {!loading && (
                <StoreBagCard
                  unitsOf={unitsOfOrigin}
                  bagVersion={inBagItems}
                  onBrought={announceBrought}
                />
              )}
              {careCards}
              {loading ? (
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
                    spentThisMonthMinor={spentThisMonthMinor}
                    onTrimClick={() => openFullDashboard('#insights')}
                  />

                  {effectiveDept === 'all'
                    ? populatedDepts.map((d) => renderDepartmentSection(d, inBagByDept[d], true))
                    : renderDepartmentSection(effectiveDept, filteredItems, true)}

                  {shownDept === 'beauty' && highBeautyConflict && (
                    <div className="ob-note-strip">
                      <span>{translateConflict(highBeautyConflict, 'title')}</span>
                      <button type="button" className="ob-text-btn" data-tone="accent" onClick={() => setTab('insights')}>
                        {t('View')}
                      </button>
                    </div>
                  )}

                  {shownDept === 'wardrobe' && wardrobeOverlaps.length > 0 && (
                    <div
                      className="ob-note-strip"
                      data-dept="wardrobe"
                      style={{
                        background: 'var(--dept-wash)',
                        borderColor: 'var(--dept-border)',
                        color: 'var(--dept-deep)',
                      }}
                    >
                      <span>{t('{n} similar: {what}', { n: wardrobeOverlaps[0]!.itemIds.length, what: wardrobeOverlaps[0]!.label.toLowerCase() })}</span>
                      <button
                        type="button"
                        className="ob-text-btn"
                        style={{ color: 'var(--dept-accent)' }}
                        onClick={() => setCompareGroup(wardrobeOverlaps[0]!)}
                      >
                        {t('Compare')}
                      </button>
                    </div>
                  )}
                </>
              )}
              {!loading && (
                <ReportStore
                  unitsOf={unitsOfOrigin}
                  onCopied={() => setToast({ message: t('Report copied. Paste it into a message to send it.') })}
                />
              )}
            </>
          )}
        </div>

        {tab !== 'settings' && sideTab === 'bag' && inBagItems.length > 0 && (
          <footer className="ob-sidepanel-footer">
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                <span style={{ fontSize: 12, color: 'var(--ob-muted)' }}>
                  {countLabel(deptTotalUnits)} · {t('{n} store|{n} stores', { n: deptStoreOrigins.length })}
                </span>
                <span key={`${deptTotalMinor}-${displayCurrency}`} className="ob-tabular ob-price-tick" style={{ fontSize: 16, fontWeight: 600 }}>
                  {formatMoney(deptTotalMinor, displayCurrency)}
                </span>
              </div>
              {usesOfflineFx && <p className="ob-fx-note">{fxNote}</p>}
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

        {sharedOverlays}
      </div>
    );
  }

  const heroTitle = effectiveDept === 'all' ? t('Your bag') : t(DEPARTMENT_META[effectiveDept].label);
  const heroSubtitle =
    effectiveDept === 'all'
      ? [countLabel(deptTotalUnits), t('{n} store|{n} stores', { n: deptStoreOrigins.length }), t('{n} department|{n} departments', { n: populatedDepts.length })].join(' · ')
      : [t(DEPARTMENT_META[effectiveDept].subtitle), countLabel(deptTotalUnits), t('{n} store|{n} stores', { n: deptStoreOrigins.length })].join(' · ');

  const heroStyle =
    effectiveDept === 'all'
      ? undefined
      : ({ '--hero-bg': 'linear-gradient(135deg, var(--dept-wash) 0%, var(--ob-surface) 100%)' } as React.CSSProperties);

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
              ['bag', `${t('Bag')}${bagTotalUnits ? ` (${bagTotalUnits})` : ''}`],
              ['saved', `${t('Saved')}${savedTotalUnits ? ` (${savedTotalUnits})` : ''}`],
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

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            className="ob-icon-btn"
            aria-label={t('Keyboard shortcuts')}
            title={`${t('Keyboard shortcuts')} (?)`}
            onClick={() => setShortcutsOpen(true)}
          >
            <IconKeyboard size={15} />
          </button>
          <button type="button" className="ob-btn ob-btn-secondary" onClick={() => openAddForm()}>
            <IconPlus size={13} />{' '}{t('Add Item')}
          </button>
        </div>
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
                <div className="ob-dept-hero" data-dept={effectiveDept} style={heroStyle}>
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
                    accentColor={effectiveDept === 'all' ? undefined : `var(--ob-${effectiveDept})`}
                  />
                  <div className="ob-toolbar-end">
                    {deptItems.length > 2 && (
                      <div className="ob-search">
                        <span style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--ob-faint)', display: 'flex' }}>
                          <IconSearch size={13} />
                        </span>
                        <input
                          ref={bagSearchInputRef}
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
                <div className="ob-summary-card" data-dept={effectiveDept}>
                  <h2 className="ob-serif" style={{ margin: 0, fontSize: 21, fontWeight: 500 }}>
                    {t('Summary')}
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
                              data-dept={deptId}
                              onClick={() => selectDepartment(deptId)}
                            >
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 500 }}>
                                <span style={{ width: 8, height: 8, borderRadius: 999, background: 'var(--dept-accent)' }} aria-hidden="true" />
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
                                  if (!el) return;
                                  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
                                  el.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center' });
                                  if (!reducedMotion) {
                                    el.animate(
                                      [{ transform: 'scale(1)' }, { transform: 'scale(1.015)' }, { transform: 'scale(1)' }],
                                      { duration: 360, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
                                    );
                                  }
                                }, 40);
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

                  <div style={{ borderTop: '1px solid var(--ob-border)', paddingTop: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                      <span style={{ fontSize: 13, fontWeight: 600 }}>{t('Estimated subtotal')}</span>
                      <span key={`${deptTotalMinor}-${displayCurrency}`} className="ob-tabular ob-price-tick" style={{ fontSize: 19, fontWeight: 600 }}>
                        {formatMoney(deptTotalMinor, displayCurrency)}
                      </span>
                    </div>
                    {usesOfflineFx && <p className="ob-fx-note">{fxNote}</p>}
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
                    spentThisMonthMinor={spentThisMonthMinor}
                    onTrimClick={() => setTab('insights')}
                  />

                  <button type="button" className="ob-btn ob-btn-primary" style={{ width: '100%' }} onClick={() => setTab('insights')}>
                    {t('See Insights')}
                    <span className="ob-arrow">→</span>
                  </button>

                  {checkoutGroups.length >= 1 && (
                    <button
                      type="button"
                      className="ob-btn ob-btn-secondary"
                      style={{ width: '100%' }}
                      onClick={() => setCheckoutOpen(true)}
                    >
                      <IconChecklist size={14} />
                      {t('Start checkout')}
                    </button>
                  )}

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
            <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <h1 className="ob-serif" style={{ margin: 0, fontSize: 32, fontWeight: 500 }}>
                  {t('Saved for later')}
                </h1>
                {savedItems.length > 0 && (
                  <p className="ob-tabular" style={{ margin: '4px 0 0', fontSize: 13.5, color: 'var(--ob-muted)' }}>
                    {countLabel(savedTotalUnits)} · <strong style={{ color: 'var(--ob-ink)' }}>{formatMoney(savedTotalMinor, displayCurrency)}</strong>
                  </p>
                )}
              </div>
              {savedItems.length > 0 && (
                <button
                  type="button"
                  className="ob-btn ob-btn-secondary"
                  onClick={() => void handleMoveAllSavedToBag()}
                >
                  {t('Move all to bag')}
                </button>
              )}
            </div>

            {savedItems.length > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                {savedItems.length >= 3 && (
                  <div className="ob-search" style={{ maxWidth: 320 }}>
                    <span style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--ob-faint)', display: 'flex' }}>
                      <IconSearch size={13} />
                    </span>
                    <input
                      ref={savedSearchInputRef}
                      className="ob-input"
                      style={{ paddingLeft: 32, paddingTop: 7, paddingBottom: 7, borderRadius: 999, fontSize: 12.5 }}
                      type="search"
                      aria-label={t('Filter products')}
                      placeholder={t('Filter products…')}
                      value={savedSearch}
                      onChange={(e) => setSavedSearch(e.target.value)}
                    />
                  </div>
                )}
                <button
                  type="button"
                  className="ob-chip"
                  aria-pressed={savedDroppedOnly}
                  data-active={savedDroppedOnly ? 'true' : 'false'}
                  onClick={() => setSavedDroppedOnly((v) => !v)}
                >
                  {t('Dropped in price')}
                  {savedDroppedCount > 0 && <span className="ob-chip-count">{savedDroppedCount}</span>}
                </button>
              </div>
            )}

            {savedItems.length === 0 ? (
              <div className="ob-panel" style={{ padding: 28, color: 'var(--ob-muted)' }}>
                {t('Items you pause from your bag land here so you can rethink purchases without losing links.')}
              </div>
            ) : filteredSavedItems.length === 0 ? (
              <div className="ob-panel" style={{ textAlign: 'center', padding: 28, color: 'var(--ob-muted)' }}>
                {t('No items match that filter.')}{' '}
                <button
                  type="button"
                  className="ob-text-btn"
                  onClick={() => {
                    setSavedSearch('');
                    setSavedDroppedOnly(false);
                  }}
                >
                  {t('Reset filters')}
                </button>
              </div>
            ) : (
              DEPARTMENT_ORDER.filter((d) => filteredSavedByDept[d].length > 0).map((d) => {
                const meta = DEPARTMENT_META[d];
                const deptUnits = filteredSavedByDept[d].reduce((s, i) => s + i.quantity, 0);
                return (
                  <section key={d} className="ob-dept-section" data-dept={d}>
                    <div className="ob-dept-divider">
                      <div className="ob-dept-divider-left">
                        <span className="ob-dept-pill-dot" aria-hidden="true" />
                        <span className="ob-dept-divider-title">{t(meta.label)}</span>
                        <span className="ob-dept-divider-meta">{countLabel(deptUnits)}</span>
                      </div>
                    </div>
                    <div className="ob-store-card">
                      {filteredSavedByDept[d].map((item) => (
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
                          onRemove={on.remove}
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
              onPermanentDelete={(item) => void handlePermanentDeleteFromHistory(item)}
              onExportBoughtCsv={handleExportBoughtCsv}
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
              recentOverlaps={recentOverlaps}
              spentThisMonthMinor={spentThisMonthMinor}
              onOpenInsights={on.open}
              onSaveForLater={(id) => void handleSaveToggle(id)}
              onCompareGroup={setCompareGroup}
              onSelectCategory={handleSelectCategoryFromInsights}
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
              onRefreshFxRates={handleRefreshFxRates}
              onExportCsv={handleExportCsv}
              onExportJson={(opts) => handleExportJson(opts)}
              onImportJson={handleImportJson}
              onLoadSample={() => void loadSampleBag()}
              onClearSample={() => void clearSampleBag()}
              onDeleteAll={() => void handleDeleteAll()}
              onReportStore={() => setReportOpen(true)}
            />
          </div>
        )}
      </main>

      <CheckoutModal
        open={checkoutOpen}
        groups={checkoutGroups}
        displayCurrency={displayCurrency}
        onOpenStoreBag={handleCheckoutOpenStoreBag}
        onMarkStoreBought={(origin, returnDays) => void handleCheckoutMarkStoreBought(origin, returnDays)}
        onClose={() => setCheckoutOpen(false)}
      />

      <ShortcutHelpModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      {sharedOverlays}
    </div>
  );
};
