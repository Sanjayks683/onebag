import React, { useMemo, useState } from 'react';
import {
  DEPARTMENT_META,
  DEPARTMENT_ORDER,
  analyzeSkincareBag,
  askBagAdvisor,
  buildRoutinePlan,
  computeBudgetTrimPlan,
  convertMinor,
  detectOverlaps,
  formatMoney,
  getBestVerifiedSaving,
  getDepartmentForCategory,
  getItemLineTotalMinor,
  type CartItemRecord,
  type CategoryId,
  type DepartmentId,
  type OneBagSettings,
} from '@onebag/core';
import { CategoryDonut } from './CategoryDonut.tsx';
import { IconArrowRight } from './Icons.tsx';

interface InsightsViewProps {
  items: CartItemRecord[];
  settings: OneBagSettings;
  initialDepartment?: DepartmentId | 'all';
  onOpenInsights: (item: CartItemRecord) => void;
  onSaveForLater: (id: string) => void;
  onSwitchCheaper?: (itemId: string) => void;
}

export const InsightsView: React.FC<InsightsViewProps> = ({
  items,
  settings,
  initialDepartment = 'all',
  onOpenInsights,
  onSaveForLater,
  onSwitchCheaper,
}) => {
  const [dept, setDept] = useState<DepartmentId | 'all'>(initialDepartment);
  const [question, setQuestion] = useState('');
  const [aiReply, setAiReply] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const active = useMemo(() => items.filter((i) => i.status === 'in_bag' && !i.deletedAt), [items]);
  const displayCurrency = settings.displayCurrency;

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

  const trimPlan = useMemo(
    () => computeBudgetTrimPlan(active, settings.monthlyBudgetMinor, displayCurrency),
    [active, settings.monthlyBudgetMinor, displayCurrency],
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

  const runAdvisor = async (prompt: string) => {
    setAiLoading(true);
    setAiError(null);
    setAiReply(null);
    try {
      const reply = await askBagAdvisor(prompt, scopedItems, settings);
      setAiReply(reply);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Advisor request failed.');
    } finally {
      setAiLoading(false);
    }
  };

  if (active.length === 0) {
    return (
      <div className="ob-panel" style={{ padding: 32, textAlign: 'center', color: 'var(--ob-muted)' }}>
        Add items to your bag to unlock department spend charts, wardrobe overlap checks, skincare routine planning, and verified savings.
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }} className="ob-enter">
      {/* Department Filter Pills (auto-hides empty departments) */}
      {populatedDepts.length > 1 && (
        <div className="ob-dept-tabs" role="tablist" aria-label="Filter insights by department">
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
            onClick={() => setDept('all')}
          >
            All
            <span className="ob-dept-count">{active.reduce((s, i) => s + i.quantity, 0)}</span>
          </button>
          {populatedDepts.map((d) => {
            const meta = DEPARTMENT_META[d];
            const count = byDepartment[d].reduce((s, i) => s + i.quantity, 0);
            return (
              <button
                key={d}
                type="button"
                role="tab"
                aria-selected={effectiveDept === d}
                data-active={effectiveDept === d ? 'true' : 'false'}
                className="ob-dept-tab"
                style={
                  {
                    '--dept-accent': meta.accent,
                    '--dept-deep': meta.accentDeep,
                    '--dept-wash': meta.wash,
                  } as React.CSSProperties
                }
                onClick={() => setDept(d)}
              >
                <span className="ob-dept-dot" aria-hidden="true" />
                {meta.shortLabel}
                <span className="ob-dept-count">{count}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Calm KPI Row */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 12 }}>
        <div className="ob-kpi-card" style={{ '--kpi-accent': 'var(--ob-ink)' } as React.CSSProperties}>
          <div style={{ fontSize: 12, color: 'var(--ob-muted)' }}>
            {effectiveDept === 'all' ? 'Total bag value' : `${DEPARTMENT_META[effectiveDept].shortLabel} total`}
          </div>
          <div className="ob-tabular" style={{ fontSize: 22, fontWeight: 600, marginTop: 4 }}>
            {formatMoney(totalMinor, displayCurrency)}
          </div>
        </div>

        <div className="ob-kpi-card" style={{ '--kpi-accent': 'var(--ob-success)' } as React.CSSProperties}>
          <div style={{ fontSize: 12, color: 'var(--ob-muted)' }}>Verified savings</div>
          <div
            className="ob-tabular"
            style={{ fontSize: 22, fontWeight: 600, marginTop: 4, color: savingsTotalMinor > 0 ? 'var(--ob-success)' : 'var(--ob-ink)' }}
          >
            {formatMoney(savingsTotalMinor, displayCurrency)}
          </div>
        </div>

        {(effectiveDept === 'all' || effectiveDept === 'wardrobe') && wardrobeItems.length > 0 && (
          <div className="ob-kpi-card" style={{ '--kpi-accent': 'var(--ob-wardrobe)' } as React.CSSProperties}>
            <div style={{ fontSize: 12, color: 'var(--ob-muted)' }}>Wardrobe overlaps</div>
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
            <div style={{ fontSize: 12, color: 'var(--ob-muted)' }}>Skincare alerts</div>
            <div
              className="ob-tabular"
              style={{ fontSize: 22, fontWeight: 600, marginTop: 4, color: beautyAlertCount > 0 ? 'var(--ob-rose)' : 'var(--ob-beauty)' }}
            >
              {beautyAlertCount}
            </div>
          </div>
        )}
      </div>

      {/* Zero-dep SVG Spend Donut */}
      <section className="ob-panel">
        <h2 className="ob-serif" style={{ margin: '0 0 16px', fontSize: 21, fontWeight: 500 }}>
          Spending breakdown
        </h2>
        <CategoryDonut
          slices={catSlices}
          totalMinor={totalMinor}
          itemCount={totalUnits}
          currency={displayCurrency}
        />
      </section>

      {/* Department-Separated: WARDROBE INSIGHTS */}
      {(effectiveDept === 'all' || effectiveDept === 'wardrobe') && wardrobeItems.length > 0 && (
        <section
          className="ob-insight-dept"
          aria-label="Wardrobe insights"
          style={
            {
              '--dept-accent': DEPARTMENT_META.wardrobe.accent,
              '--dept-border': DEPARTMENT_META.wardrobe.border,
            } as React.CSSProperties
          }
        >
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
            <h2 className="ob-serif" style={{ margin: 0, fontSize: 22, fontWeight: 500, color: DEPARTMENT_META.wardrobe.accentDeep }}>
              Wardrobe
            </h2>
            <span style={{ fontSize: 12.5, color: 'var(--ob-muted)' }}>
              Clothes & footwear only
            </span>
          </div>

          {wardrobeOverlaps.length === 0 && wardrobeFabricNotes.length === 0 && wardrobeDeals.length === 0 ? (
            <div style={{ fontSize: 13, color: 'var(--ob-muted)' }}>
              No duplicate silhouettes or fabric flags found in your wardrobe items.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {wardrobeOverlaps.map((group) => (
                <div
                  key={group.key}
                  style={{
                    padding: 13,
                    borderRadius: 12,
                    background: DEPARTMENT_META.wardrobe.wash,
                    border: `1px solid ${DEPARTMENT_META.wardrobe.border}`,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8, gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 13.5, color: DEPARTMENT_META.wardrobe.accentDeep }}>
                      {group.itemIds.length}× {group.label}
                    </strong>
                    <span className="ob-tabular" style={{ fontSize: 12.5, color: DEPARTMENT_META.wardrobe.accent, fontWeight: 600 }}>
                      {formatMoney(group.totalMinor, displayCurrency)} combined
                    </span>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {group.itemIds.map((id) => {
                      const item = wardrobeItems.find((x) => x.id === id);
                      if (!item) return null;
                      return (
                        <div key={id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, fontSize: 12.5, flexWrap: 'wrap' }}>
                          <button type="button" className="ob-text-btn" style={{ color: 'var(--ob-ink)', whiteSpace: 'normal', textAlign: 'left' }} onClick={() => onOpenInsights(item)}>
                            {item.title}
                            {item.fabric?.raw ? ` (${item.fabric.raw})` : ''}
                          </button>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
                            <span className="ob-tabular">
                              {formatMoney(convertMinor(getItemLineTotalMinor(item), item.currency, displayCurrency), displayCurrency)}
                            </span>
                            <button type="button" className="ob-text-btn" onClick={() => onSaveForLater(item.id)}>
                              Save instead
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}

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
                    <div style={{ color: 'var(--ob-muted)', fontSize: 12, marginTop: 2 }}>{item.fabric?.note}</div>
                  </div>
                  <button type="button" className="ob-text-btn" onClick={() => onOpenInsights(item)}>
                    View details
                  </button>
                </div>
              ))}

              {wardrobeDeals.map((item) => {
                const best = getBestVerifiedSaving(item)!;
                const saved = convertMinor((best.savingsMinor ?? 0) * item.quantity, best.currency, displayCurrency);
                return (
                  <div
                    key={`deal-w-${item.id}`}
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
                        Save {formatMoney(saved, displayCurrency)} at {best.merchant}
                      </div>
                    </div>
                    {onSwitchCheaper && (
                      <button
                        type="button"
                        className="ob-btn ob-btn-secondary"
                        style={{ padding: '6px 11px', fontSize: 12, borderColor: 'var(--ob-success-line)', color: 'var(--ob-success)' }}
                        onClick={() => onSwitchCheaper(item.id)}
                      >
                        Switch store
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Department-Separated: BEAUTY INSIGHTS */}
      {(effectiveDept === 'all' || effectiveDept === 'beauty') && beautyItems.length > 0 && (
        <section
          className="ob-insight-dept"
          aria-label="Beauty insights"
          style={
            {
              '--dept-accent': DEPARTMENT_META.beauty.accent,
              '--dept-border': DEPARTMENT_META.beauty.border,
            } as React.CSSProperties
          }
        >
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
            <h2 className="ob-serif" style={{ margin: 0, fontSize: 22, fontWeight: 500, color: DEPARTMENT_META.beauty.accentDeep }}>
              Beauty
            </h2>
            <span style={{ fontSize: 12.5, color: 'var(--ob-muted)' }}>
              Skincare, makeup & haircare only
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
                  <strong style={{ fontSize: 12.5 }}>{c.title}</strong>
                  <span style={{ fontWeight: 400 }}>{c.detail}</span>
                </div>
              ))}
            </div>
          )}

          {beautyDeals.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
              {beautyDeals.map((item) => {
                const best = getBestVerifiedSaving(item)!;
                const saved = convertMinor((best.savingsMinor ?? 0) * item.quantity, best.currency, displayCurrency);
                return (
                  <div
                    key={`deal-b-${item.id}`}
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
                        Save {formatMoney(saved, displayCurrency)} at {best.merchant}
                      </div>
                    </div>
                    {onSwitchCheaper && (
                      <button
                        type="button"
                        className="ob-btn ob-btn-secondary"
                        style={{ padding: '6px 11px', fontSize: 12, borderColor: 'var(--ob-success-line)', color: 'var(--ob-success)' }}
                        onClick={() => onSwitchCheaper(item.id)}
                      >
                        Switch store
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10 }}>
            {[
              { slot: 'am', label: 'AM Routine', list: beautyRoutine.am },
              { slot: 'pm-a', label: 'PM · Night A', list: beautyRoutine.pmNightA },
              { slot: 'pm-b', label: 'PM · Night B', list: beautyRoutine.pmNightB },
            ].map((col) => (
              <div key={col.slot} className="ob-routine-card" data-slot={col.slot}>
                <div className="ob-routine-slot">{col.label}</div>
                {col.list.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: 'var(--ob-muted)' }}>Rest / gentle hydration</div>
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
              Suggested basics not in bag: {beautyRoutine.missingSteps.join(' · ')}.
            </div>
          )}
          <div style={{ fontSize: 11, color: 'var(--ob-faint)', marginTop: 8 }}>
            General ingredient reference, not medical advice.
          </div>
        </section>
      )}

      {/* Trim to Budget (only shown when user configured budget & is over) */}
      {effectiveDept === 'all' && trimPlan.overByMinor > 0 && (
        <section className="ob-panel" style={{ borderColor: 'var(--ob-accent-line)' }}>
          <h2 className="ob-serif" style={{ margin: '0 0 6px', fontSize: 20, fontWeight: 500 }}>
            Trim to budget
          </h2>
          <p style={{ margin: '0 0 12px', fontSize: 13, color: 'var(--ob-muted)' }}>
            You are {formatMoney(trimPlan.overByMinor, displayCurrency)} over budget. Applying these swaps brings you to{' '}
            <strong className="ob-tabular" style={{ color: 'var(--ob-ink)' }}>
              {formatMoney(trimPlan.projectedTotalMinor, displayCurrency)}
            </strong>.
          </p>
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
                      Save
                    </button>
                  ) : onSwitchCheaper ? (
                    <button
                      type="button"
                      className="ob-btn ob-btn-secondary"
                      style={{ padding: '6px 10px', fontSize: 11.5, borderColor: 'var(--ob-success-line)', color: 'var(--ob-success)' }}
                      onClick={() => onSwitchCheaper(s.itemId)}
                    >
                      Switch store
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Opt-in Ask My Bag Advisor — shown ONLY when user enables it in Advanced settings */}
      {settings.aiProvider !== 'off' && (
        <section className="ob-panel">
          <h2 className="ob-serif" style={{ margin: '0 0 10px', fontSize: 20, fontWeight: 500 }}>
            Ask about your bag
          </h2>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {[
                'What should I drop first to save money?',
                'Put together an outfit from my bag',
                'Am I missing any skincare basic?',
              ].map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="ob-chip"
                  disabled={aiLoading}
                  onClick={() => {
                    setQuestion(prompt);
                    void runAdvisor(prompt);
                  }}
                >
                  {prompt}
                </button>
              ))}
            </div>
            <form
              style={{ display: 'flex', gap: 8 }}
              onSubmit={(e) => {
                e.preventDefault();
                if (!question.trim()) return;
                void runAdvisor(question.trim());
              }}
            >
              <input
                className="ob-input"
                placeholder="Ask anything about items in your bag…"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
              />
              <button type="submit" className="ob-btn ob-btn-primary" disabled={aiLoading || !question.trim()}>
                {aiLoading ? 'Thinking…' : 'Ask'}
                {!aiLoading && <IconArrowRight size={13} className="ob-arrow" />}
              </button>
            </form>
            {aiError && <div style={{ fontSize: 12, color: 'var(--ob-danger)' }}>{aiError}</div>}
            {aiReply && (
              <div style={{ padding: 12, borderRadius: 10, background: 'var(--ob-bg)', border: '1px solid var(--ob-border)', fontSize: 13, lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>
                {aiReply}
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
};
