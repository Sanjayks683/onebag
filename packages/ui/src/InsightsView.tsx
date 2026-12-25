import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CATEGORY_COLORS,
  CATEGORY_META,
  DEPARTMENT_META,
  DEPARTMENT_ORDER,
  analyzeSkincareBag,
  buildRoutinePlan,
  computeBudgetTrimPlan,
  computeUnitPriceMinor,
  convertMinor,
  detectOverlaps,
  formatMoney,
  formatUnitSize,
  getBestVerifiedSaving,
  getDepartmentForCategory,
  getItemLineTotalMinor,
  type CartItemRecord,
  type CategoryId,
  type CurrencyCode,
  type DepartmentId,
  type OneBagSettings,
  type OverlapGroup,
  type RecentPurchaseOverlap,
  type RoutineConflict,
  type UnitSize,
  t,
} from '@onebag/core';
import { CategoryDonut } from './CategoryDonut.tsx';
import { IconCompare } from './Icons.tsx';

const FABRIC_NOTE_SUFFIX = '— check breathability for this price';

function translateFabricNote(note: string): string {
  if (note.endsWith(FABRIC_NOTE_SUFFIX)) {
    const prefix = note.slice(0, -FABRIC_NOTE_SUFFIX.length).trim();
    return `${prefix} ${t(FABRIC_NOTE_SUFFIX)}`;
  }
  return t(note);
}

function translateConflictText(conflict: RoutineConflict, field: 'title' | 'detail'): string {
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

function unitScale(unit: UnitSize['unit']): { mult: number; label: string } {
  if (unit === 'ml') return { mult: 10, label: '10ml' };
  if (unit === 'g') return { mult: 10, label: '10g' };
  if (unit === 'oz') return { mult: 1, label: 'oz' };
  return { mult: 1, label: 'pc' };
}

export interface InsightsViewProps {
  items: CartItemRecord[];
  settings: OneBagSettings;
  initialDepartment?: DepartmentId | 'all';
  onOpenInsights: (item: CartItemRecord) => void;
  onSaveForLater: (id: string) => void;
  onSwitchCheaper?: (itemId: string) => void;
  onCompareGroup?: (group: OverlapGroup) => void;
  recentOverlaps?: RecentPurchaseOverlap[];
  spentThisMonthMinor?: number;
  onSelectCategory?: (category: CategoryId) => void;
}

export const InsightsView: React.FC<InsightsViewProps> = ({
  items,
  settings,
  initialDepartment = 'all',
  onOpenInsights,
  onSaveForLater,
  onSwitchCheaper,
  onCompareGroup,
  recentOverlaps = [],
  spentThisMonthMinor = 0,
  onSelectCategory,
}) => {
  const [dept, setDept] = useState<DepartmentId | 'all'>(initialDepartment);
  const deptTabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    setDept(initialDepartment);
  }, [initialDepartment]);

  const active = useMemo(() => items.filter((i) => i.status === 'in_bag' && !i.deletedAt), [items]);
  const displayCurrency: CurrencyCode = settings.displayCurrency;
  const safeSpentThisMonth =
    Number.isFinite(spentThisMonthMinor) && spentThisMonthMinor > 0 ? Math.round(spentThisMonthMinor) : 0;

  const byDepartment = useMemo(() => {
    const map: Record<DepartmentId, CartItemRecord[]> = {
      wardrobe: [],
      beauty: [],
      accessories: [],
    };
    for (const item of active) {
      map[getDepartmentForCategory(item.category)].push(item);
    }
    return map;
  }, [active]);

  const populatedDepts = useMemo(
    () => DEPARTMENT_ORDER.filter((d) => byDepartment[d].length > 0),
    [byDepartment],
  );

  const effectiveDept: DepartmentId | 'all' =
    dept !== 'all' && byDepartment[dept].length === 0 ? 'all' : dept;

  const scopedItems = effectiveDept === 'all' ? active : byDepartment[effectiveDept];
  const wardrobeItems = effectiveDept === 'all' || effectiveDept === 'wardrobe' ? byDepartment.wardrobe : [];
  const beautyItems = effectiveDept === 'all' || effectiveDept === 'beauty' ? byDepartment.beauty : [];
  const accessoriesItems = effectiveDept === 'all' || effectiveDept === 'accessories' ? byDepartment.accessories : [];

  const totalMinor = scopedItems.reduce(
    (s, i) => s + convertMinor(getItemLineTotalMinor(i), i.currency, displayCurrency),
    0,
  );
  const totalUnits = scopedItems.reduce((s, i) => s + i.quantity, 0);
  const savingsTotalMinor = scopedItems.reduce((s, i) => {
    const best = getBestVerifiedSaving(i);
    if (!best?.savingsMinor) return s;
    return s + convertMinor(best.savingsMinor * i.quantity, best.currency, displayCurrency);
  }, 0);

  // Strict domain-scoped analysis — never mix skincare alerts with clothing overlaps
  const wardrobeOverlaps = useMemo(
    () => detectOverlaps(wardrobeItems, displayCurrency),
    [wardrobeItems, displayCurrency],
  );
  const wardrobeFabricNotes = useMemo(
    () => wardrobeItems.filter((i) => Boolean(i.fabric?.note)),
    [wardrobeItems],
  );
  const wardrobeDeals = useMemo(
    () => wardrobeItems.filter((i) => Boolean(getBestVerifiedSaving(i)?.savingsMinor)),
    [wardrobeItems],
  );

  const beautyConflicts = useMemo(() => analyzeSkincareBag(beautyItems), [beautyItems]);
  const beautyAlertCount = beautyConflicts.filter(
    (c) => c.severity === 'high' || c.severity === 'caution',
  ).length;
  const beautyRoutine = useMemo(() => buildRoutinePlan(beautyItems), [beautyItems]);
  const beautyDeals = useMemo(
    () => beautyItems.filter((i) => Boolean(getBestVerifiedSaving(i)?.savingsMinor)),
    [beautyItems],
  );

  const accessoriesOverlaps = useMemo(
    () => detectOverlaps(accessoriesItems, displayCurrency),
    [accessoriesItems, displayCurrency],
  );
  const accessoriesDeals = useMemo(
    () => accessoriesItems.filter((i) => Boolean(getBestVerifiedSaving(i)?.savingsMinor)),
    [accessoriesItems],
  );

  const accessoriesUnitComparisons = useMemo(() => {
    const withSize = accessoriesItems
      .filter((i) => Boolean(i.unitSize) && i.priceMinor > 0)
      .map((item) => {
        const size = item.unitSize!;
        const scale = unitScale(size.unit);
        const perSingle = computeUnitPriceMinor(item.priceMinor, size);
        if (perSingle === null) return null;
        const perScaledDisplayMinor = convertMinor(
          Math.round(perSingle * scale.mult),
          item.currency,
          displayCurrency,
        );
        return {
          item,
          unit: size.unit,
          scaleLabel: scale.label,
          sizeLabel: formatUnitSize(size) ?? '',
          perScaledDisplayMinor,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (withSize.length < 2) return [];
    return withSize.sort((a, b) => a.perScaledDisplayMinor - b.perScaledDisplayMinor);
  }, [accessoriesItems, displayCurrency]);

  const accessoriesCategoryBreakdown = useMemo(() => {
    const map = new Map<CategoryId, { count: number; amountMinor: number }>();
    let deptTotal = 0;
    for (const item of accessoriesItems) {
      const amt = convertMinor(getItemLineTotalMinor(item), item.currency, displayCurrency);
      deptTotal += amt;
      const cur = map.get(item.category) ?? { count: 0, amountMinor: 0 };
      cur.count += item.quantity;
      cur.amountMinor += amt;
      map.set(item.category, cur);
    }
    const safeTotal = Math.max(1, deptTotal);
    return Array.from(map.entries())
      .map(([category, info]) => ({
        category,
        count: info.count,
        amountMinor: info.amountMinor,
        pct: Math.round((info.amountMinor / safeTotal) * 100),
      }))
      .sort((a, b) => b.amountMinor - a.amountMinor);
  }, [accessoriesItems, displayCurrency]);

  const scopedIds = useMemo(() => new Set(scopedItems.map((i) => i.id)), [scopedItems]);
  const scopedRecentOverlaps = useMemo(
    () => recentOverlaps.filter((o) => scopedIds.has(o.bagItemId)),
    [recentOverlaps, scopedIds],
  );

  const trimPlan = useMemo(
    () => computeBudgetTrimPlan(active, settings.monthlyBudgetMinor, displayCurrency, safeSpentThisMonth),
    [active, settings.monthlyBudgetMinor, displayCurrency, safeSpentThisMonth],
  );

  // Category spend slices for SVG Donut
  const catSlices = useMemo(() => {
    const catMap = new Map<CategoryId, number>();
    for (const item of scopedItems) {
      const val = convertMinor(getItemLineTotalMinor(item), item.currency, displayCurrency);
      catMap.set(item.category, (catMap.get(item.category) ?? 0) + val);
    }
    return Array.from(catMap.entries())
      .map(([category, amountMinor]) => ({ category, amountMinor }))
      .sort((a, b) => b.amountMinor - a.amountMinor);
  }, [scopedItems, displayCurrency]);

  const tabValues: Array<DepartmentId | 'all'> = ['all', ...populatedDepts];
  const handleDeptKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabValues.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabValues.length) % tabValues.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = tabValues.length - 1;
    if (nextIdx === null) return;
    e.preventDefault();
    const target = tabValues[nextIdx];
    if (!target) return;
    setDept(target);
    deptTabRefs.current[nextIdx]?.focus();
  };

  const renderOverlapGroupCard = (group: OverlapGroup, pool: CartItemRecord[]) => (
    <div
      key={group.key}
      style={{
        padding: 13,
        borderRadius: 12,
        background: 'var(--dept-wash)',
        border: '1px solid var(--dept-border)',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 8, flexWrap: 'wrap' }}>
        <strong style={{ fontSize: 13.5, color: 'var(--dept-deep)' }}>
          {group.itemIds.length}× {group.label}
        </strong>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
          <span className="ob-tabular" style={{ fontSize: 12.5, color: 'var(--dept-accent)', fontWeight: 600 }}>
            {t('{amount} together', { amount: formatMoney(group.totalMinor, displayCurrency) })}
          </span>
          {onCompareGroup && (
            <button
              type="button"
              className="ob-btn ob-btn-secondary ob-btn-small"
              onClick={() => onCompareGroup(group)}
            >
              <IconCompare size={13} />
              {t('Compare')}
            </button>
          )}
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {group.itemIds.map((id) => {
          const item = pool.find((x) => x.id === id);
          if (!item) return null;
          return (
            <div key={id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, fontSize: 12.5, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="ob-text-btn"
                style={{ color: 'var(--ob-ink)', whiteSpace: 'normal', textAlign: 'left' }}
                onClick={() => onOpenInsights(item)}
              >
                {item.title}
                {item.fabric?.raw ? ` (${item.fabric.raw})` : ''}
              </button>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
                <span className="ob-tabular">
                  {formatMoney(convertMinor(getItemLineTotalMinor(item), item.currency, displayCurrency), displayCurrency)}
                </span>
                <button type="button" className="ob-text-btn" onClick={() => onSaveForLater(item.id)}>
                  {t('Save instead')}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  const renderDealCard = (item: CartItemRecord, keyPrefix: string) => {
    const best = getBestVerifiedSaving(item)!;
    const saved = convertMinor((best.savingsMinor ?? 0) * item.quantity, best.currency, displayCurrency);
    return (
      <div
        key={`${keyPrefix}-${item.id}`}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          padding: '11px 13px',
          borderRadius: 12,
          background: 'var(--ob-success-soft)',
          border: '1px solid var(--ob-success-line)',
          fontSize: 12.5,
          flexWrap: 'wrap',
        }}
      >
        <div>
          <div style={{ fontWeight: 600, color: 'var(--ob-ink)' }}>{item.title}</div>
          <div style={{ color: 'var(--ob-success)', fontSize: 12, marginTop: 2 }}>
            {t('Save {amount} at {store}', { amount: formatMoney(saved, displayCurrency), store: best.merchant })}
          </div>
        </div>
        {onSwitchCheaper && (
          <button
            type="button"
            className="ob-btn ob-btn-secondary"
            style={{ padding: '6px 11px', fontSize: 12, borderColor: 'var(--ob-success-line)', color: 'var(--ob-success)' }}
            onClick={() => onSwitchCheaper(item.id)}
          >
            {t('Switch store')}
          </button>
        )}
      </div>
    );
  };

  if (active.length === 0) {
    return (
      <div className="ob-panel" style={{ padding: 32, textAlign: 'center', color: 'var(--ob-muted)' }}>
        {t('Add items to your bag to unlock department spend charts, wardrobe overlap checks, and skincare routine planning.')}
      </div>
    );
  }

  // Determine if all unit comparisons share one unit so we can calmly highlight best value
  const singleUnitKind =
    accessoriesUnitComparisons.length >= 2 &&
    accessoriesUnitComparisons.every((u) => u.unit === accessoriesUnitComparisons[0]!.unit);
  const bestUnitMinor =
    singleUnitKind &&
    accessoriesUnitComparisons[0]!.perScaledDisplayMinor <
      accessoriesUnitComparisons[accessoriesUnitComparisons.length - 1]!.perScaledDisplayMinor
      ? accessoriesUnitComparisons[0]!.perScaledDisplayMinor
      : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }} className="ob-enter">
      {/* Department Filter Pills (auto-hides empty departments; full ARIA tablist keyboard nav) */}
      {populatedDepts.length > 1 && (
        <div className="ob-dept-tabs" role="tablist" aria-label={t('Filter insights by department')}>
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
            onClick={() => setDept('all')}
            onKeyDown={(e) => handleDeptKeyDown(e, 0)}
          >
            {t('All')}
            <span className="ob-dept-count">{active.reduce((s, i) => s + i.quantity, 0)}</span>
          </button>
          {populatedDepts.map((d, i) => {
            const meta = DEPARTMENT_META[d];
            const count = byDepartment[d].reduce((s, item) => s + item.quantity, 0);
            const tabIdx = i + 1;
            return (
              <button
                key={d}
                ref={(el) => {
                  deptTabRefs.current[tabIdx] = el;
                }}
                type="button"
                role="tab"
                aria-selected={effectiveDept === d}
                tabIndex={effectiveDept === d ? 0 : -1}
                data-active={effectiveDept === d ? 'true' : 'false'}
                data-dept={d}
                className="ob-dept-tab"
                onClick={() => setDept(d)}
                onKeyDown={(e) => handleDeptKeyDown(e, tabIdx)}
              >
                <span className="ob-dept-dot" aria-hidden="true" />
                {t(meta.shortLabel)}
                <span className="ob-dept-count">{count}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Calm KPI Row */}
      <div className="ob-kpi-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 12 }}>
        <div className="ob-kpi-card" style={{ '--kpi-accent': 'var(--ob-accent)' } as React.CSSProperties}>
          <div style={{ fontSize: 12, color: 'var(--ob-muted)' }}>
            {effectiveDept === 'all' ? t('Total bag value') : t('{name} total', { name: t(DEPARTMENT_META[effectiveDept].shortLabel) })}
          </div>
          <div className="ob-tabular" style={{ fontSize: 22, fontWeight: 600, marginTop: 4 }}>
            {formatMoney(totalMinor, displayCurrency)}
          </div>
        </div>

        {savingsTotalMinor > 0 && (
          <div className="ob-kpi-card" style={{ '--kpi-accent': 'var(--ob-success)' } as React.CSSProperties}>
            <div style={{ fontSize: 12, color: 'var(--ob-muted)' }}>{t('Verified savings')}</div>
            <div className="ob-tabular" style={{ fontSize: 22, fontWeight: 600, marginTop: 4, color: 'var(--ob-success)' }}>
              {formatMoney(savingsTotalMinor, displayCurrency)}
            </div>
          </div>
        )}

        {(effectiveDept === 'all' || effectiveDept === 'wardrobe') && wardrobeItems.length > 0 && (
          <div className="ob-kpi-card" style={{ '--kpi-accent': 'var(--ob-wardrobe)' } as React.CSSProperties}>
            <div style={{ fontSize: 12, color: 'var(--ob-muted)' }}>{t('Wardrobe overlaps')}</div>
            <div
              className="ob-tabular"
              style={{ fontSize: 22, fontWeight: 600, marginTop: 4, color: wardrobeOverlaps.length > 0 ? 'var(--ob-wardrobe)' : 'var(--ob-ink)' }}
            >
              {wardrobeOverlaps.length}
            </div>
          </div>
        )}

        {(effectiveDept === 'all' || effectiveDept === 'beauty') && beautyItems.length > 0 && (
          <div className="ob-kpi-card" style={{ '--kpi-accent': 'var(--ob-beauty)' } as React.CSSProperties}>
            <div style={{ fontSize: 12, color: 'var(--ob-muted)' }}>{t('Skincare alerts')}</div>
            <div
              className="ob-tabular"
              style={{ fontSize: 22, fontWeight: 600, marginTop: 4, color: beautyAlertCount > 0 ? 'var(--ob-rose)' : 'var(--ob-beauty)' }}
            >
              {beautyAlertCount}
            </div>
          </div>
        )}
      </div>

      {/* Zero-dep Interactive SVG Spend Donut */}
      <section className="ob-panel">
        <h2 className="ob-serif" style={{ margin: '0 0 16px', fontSize: 21, fontWeight: 500 }}>
          {t('Spending breakdown')}
        </h2>
        <CategoryDonut
          slices={catSlices}
          totalMinor={totalMinor}
          itemCount={totalUnits}
          currency={displayCurrency}
          onSelectCategory={onSelectCategory}
        />
      </section>

      {/* Recently Purchased Overlaps (calm nudge for items similar to recent buys) */}
      {scopedRecentOverlaps.length > 0 && (
        <section className="ob-panel" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {scopedRecentOverlaps.map((overlap) => {
            const bagItem = scopedItems.find((i) => i.id === overlap.bagItemId);
            if (!bagItem) return null;
            const recencyText =
              overlap.daysAgo === 0
                ? t(overlap.message)
                : `${overlap.label} · ${t('Bought similar {n}d ago', { n: overlap.daysAgo })}`;
            return (
              <div
                key={`${overlap.bagItemId}-${overlap.purchasedItemId}`}
                className="ob-note-strip"
                style={{ flexWrap: 'wrap' }}
              >
                <div style={{ minWidth: 0 }}>
                  <button
                    type="button"
                    className="ob-text-btn"
                    style={{ color: 'var(--ob-ink)', fontWeight: 600, whiteSpace: 'normal', textAlign: 'left' }}
                    onClick={() => onOpenInsights(bagItem)}
                  >
                    {bagItem.title}
                  </button>
                  <div style={{ fontSize: 12, color: 'var(--ob-accent)', marginTop: 2 }}>
                    {recencyText}
                  </div>
                </div>
                <button type="button" className="ob-text-btn" data-tone="accent" onClick={() => onSaveForLater(bagItem.id)}>
                  {t('Save instead')}
                </button>
              </div>
            );
          })}
        </section>
      )}

      {/* Department-Separated: WARDROBE INSIGHTS */}
      {(effectiveDept === 'all' || effectiveDept === 'wardrobe') && wardrobeItems.length > 0 && (
        <section
          className="ob-insight-dept"
          data-dept="wardrobe"
          aria-label={t('Wardrobe insights')}
        >
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
            <h2 className="ob-serif" style={{ margin: 0, fontSize: 22, fontWeight: 500, color: 'var(--dept-deep)' }}>
              {t('Wardrobe')}
            </h2>
            <span style={{ fontSize: 12.5, color: 'var(--ob-muted)' }}>
              {t('Clothes & footwear only')}
            </span>
          </div>

          {wardrobeOverlaps.length === 0 && wardrobeFabricNotes.length === 0 && wardrobeDeals.length === 0 ? (
            <div style={{ fontSize: 13, color: 'var(--ob-muted)' }}>
              {t('No duplicate silhouettes or fabric flags found in your wardrobe items.')}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {wardrobeOverlaps.map((group) => renderOverlapGroupCard(group, wardrobeItems))}

              {wardrobeFabricNotes.map((item) => (
                <div
                  key={`fab-${item.id}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '11px 13px',
                    borderRadius: 12,
                    background: 'var(--ob-bg)',
                    border: '1px solid var(--ob-border)',
                    fontSize: 12.5,
                    flexWrap: 'wrap',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600 }}>{item.title}</div>
                    <div style={{ color: 'var(--ob-muted)', fontSize: 12, marginTop: 2 }}>
                      {item.fabric?.note ? translateFabricNote(item.fabric.note) : ''}
                    </div>
                  </div>
                  <button type="button" className="ob-text-btn" onClick={() => onOpenInsights(item)}>
                    {t('View details')}
                  </button>
                </div>
              ))}

              {wardrobeDeals.map((item) => renderDealCard(item, 'deal-w'))}
            </div>
          )}
        </section>
      )}

      {/* Department-Separated: BEAUTY INSIGHTS */}
      {(effectiveDept === 'all' || effectiveDept === 'beauty') && beautyItems.length > 0 && (
        <section
          className="ob-insight-dept"
          data-dept="beauty"
          aria-label={t('Beauty insights')}
        >
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
            <h2 className="ob-serif" style={{ margin: 0, fontSize: 22, fontWeight: 500, color: 'var(--dept-deep)' }}>
              {t('Beauty')}
            </h2>
            <span style={{ fontSize: 12.5, color: 'var(--ob-muted)' }}>
              {t('Skincare, makeup & haircare only')}
            </span>
          </div>

          {beautyConflicts.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
              {beautyConflicts.map((c) => (
                <div
                  key={c.id}
                  className="ob-note-strip"
                  data-tone={c.severity === 'compatible' ? 'success' : 'accent'}
                  style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 3 }}
                >
                  <strong style={{ fontSize: 12.5 }}>{translateConflictText(c, 'title')}</strong>
                  <span style={{ fontWeight: 400 }}>{translateConflictText(c, 'detail')}</span>
                </div>
              ))}
            </div>
          )}

          {beautyDeals.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
              {beautyDeals.map((item) => renderDealCard(item, 'deal-b'))}
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10 }}>
            {[
              { slot: 'am', label: t('AM Routine'), list: beautyRoutine.am },
              { slot: 'pm-a', label: t('PM · Night A'), list: beautyRoutine.pmNightA },
              { slot: 'pm-b', label: t('PM · Night B'), list: beautyRoutine.pmNightB },
            ].map((col) => (
              <div key={col.slot} className="ob-routine-card" data-slot={col.slot}>
                <div className="ob-routine-slot">{col.label}</div>
                {col.list.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: 'var(--ob-muted)' }}>{t('Rest / gentle hydration')}</div>
                ) : (
                  <ol style={{ margin: 0, paddingLeft: 16, fontSize: 12.5, display: 'flex', flexDirection: 'column', gap: 5 }}>
                    {col.list.map((item) => (
                      <li key={`${col.slot}-${item.id}`}>
                        <button
                          type="button"
                          className="ob-text-btn"
                          style={{ color: 'var(--ob-ink)', whiteSpace: 'normal', textAlign: 'left', fontWeight: 500 }}
                          onClick={() => onOpenInsights(item)}
                        >
                          {item.title}
                        </button>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            ))}
          </div>

          {beautyRoutine.missingSteps.length > 0 && (
            <div style={{ fontSize: 12.5, color: 'var(--ob-muted)', marginTop: 12 }}>
              {t('Suggested basics not in bag:')} {beautyRoutine.missingSteps.map((s) => t(s)).join(' · ')}.
            </div>
          )}
          <div style={{ fontSize: 11, color: 'var(--ob-faint)', marginTop: 8 }}>
            {t('General ingredient reference, not medical advice.')}
          </div>
        </section>
      )}

      {/* Department-Separated: ACCESSORIES & MORE INSIGHTS */}
      {(effectiveDept === 'all' || effectiveDept === 'accessories') && accessoriesItems.length > 0 && (
        <section
          className="ob-insight-dept"
          data-dept="accessories"
          aria-label={t('Accessories & More')}
        >
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
            <h2 className="ob-serif" style={{ margin: 0, fontSize: 22, fontWeight: 500, color: 'var(--dept-deep)' }}>
              {t('Accessories & More')}
            </h2>
            <span style={{ fontSize: 12.5, color: 'var(--ob-muted)' }}>
              {t(DEPARTMENT_META.accessories.subtitle)}
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {accessoriesOverlaps.map((group) => renderOverlapGroupCard(group, accessoriesItems))}

            {accessoriesDeals.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ob-muted)' }}>
                  {t('Verified deals')}
                </div>
                {accessoriesDeals.map((item) => renderDealCard(item, 'deal-a'))}
              </div>
            )}

            {accessoriesUnitComparisons.length >= 2 && (
              <div
                style={{
                  padding: 13,
                  borderRadius: 12,
                  background: 'var(--ob-bg)',
                  border: '1px solid var(--ob-border)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ob-ink)' }}>
                  {t('Unit price comparison')}
                </div>
                {accessoriesUnitComparisons.map((entry) => {
                  const isBest = bestUnitMinor !== null && entry.perScaledDisplayMinor === bestUnitMinor;
                  return (
                    <div
                      key={`unit-${entry.item.id}`}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        fontSize: 12.5,
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <button
                          type="button"
                          className="ob-text-btn"
                          style={{ color: 'var(--ob-ink)', whiteSpace: 'normal', textAlign: 'left', fontWeight: 500 }}
                          onClick={() => onOpenInsights(entry.item)}
                        >
                          {entry.item.title}
                        </button>
                        {entry.sizeLabel && (
                          <span style={{ marginLeft: 6, fontSize: 11.5, color: 'var(--ob-muted)' }}>
                            ({entry.sizeLabel})
                          </span>
                        )}
                      </div>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                        {isBest && (
                          <span className="ob-sparkline-badge" data-tone="success">
                            {t('Lowest')}
                          </span>
                        )}
                        <span
                          className="ob-tabular"
                          style={{ fontWeight: 600, color: isBest ? 'var(--ob-success)' : 'var(--ob-ink)' }}
                        >
                          {formatMoney(entry.perScaledDisplayMinor, displayCurrency)}/{entry.scaleLabel}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {accessoriesCategoryBreakdown.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {accessoriesCategoryBreakdown.map((row) => (
                  <button
                    key={row.category}
                    type="button"
                    className="ob-donut-row-btn"
                    style={{ width: '100%', margin: 0, cursor: onSelectCategory ? 'pointer' : 'default' }}
                    onClick={() => onSelectCategory?.(row.category)}
                  >
                    <span
                      className="ob-donut-swatch"
                      style={{ background: CATEGORY_COLORS[row.category] ?? 'var(--ob-muted)' }}
                      aria-hidden="true"
                    />
                    <span className="ob-donut-label">
                      {t(CATEGORY_META[row.category].label)}{' '}
                      <span style={{ color: 'var(--ob-muted)', fontWeight: 400 }}>({row.count})</span>
                    </span>
                    <span className="ob-donut-pct ob-tabular">{row.pct}%</span>
                    <span className="ob-donut-amt ob-tabular">{formatMoney(row.amountMinor, displayCurrency)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Trim to Budget (only shown when user configured budget & is over) */}
      {effectiveDept === 'all' && trimPlan.overByMinor > 0 && (
        <section className="ob-panel" style={{ borderColor: 'var(--ob-accent-line)' }}>
          <h2 className="ob-serif" style={{ margin: '0 0 6px', fontSize: 20, fontWeight: 500 }}>
            {t('Trim to budget')}
          </h2>
          <p style={{ margin: '0 0 8px', fontSize: 13, color: 'var(--ob-muted)' }}>
            {t('You are {amount} over budget. With these changes your bag comes to', { amount: formatMoney(trimPlan.overByMinor, displayCurrency) })}{' '}
            <strong className="ob-tabular" style={{ color: 'var(--ob-ink)' }}>
              {formatMoney(trimPlan.projectedTotalMinor, displayCurrency)}
            </strong>.
          </p>
          {safeSpentThisMonth > 0 && (
            <p className="ob-tabular" style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--ob-muted)' }}>
              {t('Already bought this month')}: {formatMoney(safeSpentThisMonth, displayCurrency)}
            </p>
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {trimPlan.suggestions.map((s) => (
              <div
                key={`${s.kind}-${s.itemId}`}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  padding: '9px 12px',
                  borderRadius: 10,
                  background: 'var(--ob-bg)',
                  border: '1px solid var(--ob-border)',
                  fontSize: 12.5,
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <div style={{ fontWeight: 600 }}>{s.title}</div>
                  <div style={{ fontSize: 11.5, color: 'var(--ob-muted)' }}>{s.note}</div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
                  <span className="ob-tabular" style={{ color: 'var(--ob-success)', fontWeight: 600 }}>
                    −{formatMoney(s.savingsMinor, displayCurrency)}
                  </span>
                  {s.kind !== 'switch-store' ? (
                    <button type="button" className="ob-btn ob-btn-secondary" style={{ padding: '6px 10px', fontSize: 11.5 }} onClick={() => onSaveForLater(s.itemId)}>
                      {t('Save')}
                    </button>
                  ) : onSwitchCheaper ? (
                    <button
                      type="button"
                      className="ob-btn ob-btn-secondary"
                      style={{ padding: '6px 10px', fontSize: 11.5, borderColor: 'var(--ob-success-line)', color: 'var(--ob-success)' }}
                      onClick={() => onSwitchCheaper(s.itemId)}
                    >
                      {t('Switch store')}
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
