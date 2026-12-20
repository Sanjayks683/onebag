import React, { useState } from 'react';
import {
  CATEGORY_META,
  analyzeSkincareBag,
  askBagAdvisor,
  buildRoutinePlan,
  computeBudgetTrimPlan,
  convertMinor,
  detectOverlaps,
  formatMoney,
  getBestVerifiedSaving,
  type CartItemRecord,
  type CategoryId,
  type CurrencyCode,
  type OneBagSettings,
} from '@onebag/core';
import { IconArrowRight } from './Icons.tsx';

interface InsightsViewProps {
  items: CartItemRecord[];
  settings: OneBagSettings;
  onOpenInsights: (item: CartItemRecord) => void;
  onSaveForLater: (id: string) => void;
  onSwitchCheaper?: (itemId: string) => void;
  onOpenSettings: () => void;
}

export const InsightsView: React.FC<InsightsViewProps> = ({
  items,
  settings,
  onOpenInsights,
  onSaveForLater,
  onSwitchCheaper,
  onOpenSettings,
}) => {
  const [question, setQuestion] = useState('');
  const [aiReply, setAiReply] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const active = items.filter((i) => i.status === 'in_bag' && !i.deletedAt);
  const displayCurrency = settings.displayCurrency;
  const totalMinor = active.reduce(
    (s, i) => s + convertMinor(i.priceMinor * i.quantity, i.currency, displayCurrency),
    0,
  );
  const savingsTotalMinor = active.reduce((s, i) => {
    const best = getBestVerifiedSaving(i);
    if (!best?.savingsMinor) return s;
    return s + convertMinor(best.savingsMinor * i.quantity, best.currency, displayCurrency);
  }, 0);

  const overlaps = detectOverlaps(active, displayCurrency);
  const conflicts = analyzeSkincareBag(active);
  const routine = buildRoutinePlan(active);
  const trimPlan = computeBudgetTrimPlan(active, settings.monthlyBudgetMinor, displayCurrency);

  // Category spend breakdown
  const catMap = new Map<CategoryId, number>();
  for (const item of active) {
    const val = convertMinor(item.priceMinor * item.quantity, item.currency, displayCurrency);
    catMap.set(item.category, (catMap.get(item.category) ?? 0) + val);
  }
  const catRows = Array.from(catMap.entries())
    .map(([category, amountMinor]) => ({ category, amountMinor }))
    .sort((a, b) => b.amountMinor - a.amountMinor);
  const maxCat = Math.max(1, ...catRows.map((c) => c.amountMinor));

  const runAdvisor = async (prompt: string) => {
    setAiLoading(true);
    setAiError(null);
    setAiReply(null);
    try {
      const reply = await askBagAdvisor(prompt, active, settings);
      setAiReply(reply);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Advisor request failed.');
    } finally {
      setAiLoading(false);
    }
  };

  if (active.length === 0) {
    return (
      <div className="ob-panel" style={{ padding: 28, textAlign: 'center', color: 'var(--ob-muted)' }}>
        Add items to your bag to unlock overlap detection, skincare conflict checks, spending breakdown, and trim-to-budget advice.
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }} className="ob-enter">
      {/* KPI Row (max 4 calm editorial cards) */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
        <div className="ob-panel">
          <div style={{ fontSize: 12, color: 'var(--ob-muted)' }}>Estimated subtotal</div>
          <div className="ob-tabular" style={{ fontSize: 22, fontWeight: 500, marginTop: 4 }}>
            {formatMoney(totalMinor, displayCurrency)}
          </div>
        </div>
        <div className="ob-panel">
          <div style={{ fontSize: 12, color: 'var(--ob-muted)' }}>Verified savings found</div>
          <div className="ob-tabular" style={{ fontSize: 22, fontWeight: 500, marginTop: 4, color: savingsTotalMinor > 0 ? 'var(--ob-success)' : 'var(--ob-ink)' }}>
            {formatMoney(savingsTotalMinor, displayCurrency)}
          </div>
        </div>
        <div className="ob-panel">
          <div style={{ fontSize: 12, color: 'var(--ob-muted)' }}>Duplicate groups</div>
          <div className="ob-tabular" style={{ fontSize: 22, fontWeight: 500, marginTop: 4, color: overlaps.length > 0 ? 'var(--ob-accent)' : 'var(--ob-ink)' }}>
            {overlaps.length}
          </div>
        </div>
        <div className="ob-panel">
          <div style={{ fontSize: 12, color: 'var(--ob-muted)' }}>Skincare alerts</div>
          <div className="ob-tabular" style={{ fontSize: 22, fontWeight: 500, marginTop: 4, color: conflicts.some((c) => c.severity === 'high' || c.severity === 'caution') ? 'var(--ob-accent)' : 'var(--ob-success)' }}>
            {conflicts.filter((c) => c.severity === 'high' || c.severity === 'caution').length}
          </div>
        </div>
      </div>

      {/* Category Spend Chart */}
      <section className="ob-panel">
        <h2 className="ob-serif" style={{ margin: '0 0 14px', fontSize: 20, fontWeight: 500 }}>
          Spending by category
        </h2>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
          {catRows.map(({ category, amountMinor }) => {
            const pct = Math.max(4, Math.round((amountMinor / maxCat) * 100));
            const share = Math.round((amountMinor / Math.max(1, totalMinor)) * 100);
            return (
              <div key={category} className="ob-cat-row">
                <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ob-ink-soft)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {CATEGORY_META[category].label}
                </span>
                <div style={{ height: 8, borderRadius: 999, background: 'var(--ob-surface-2)', overflow: 'hidden' }}>
                  <div
                    style={{
                      height: '100%',
                      width: `${pct}%`,
                      borderRadius: 999,
                      background: 'var(--ob-ink)',
                      transition: 'width 320ms var(--ob-ease)',
                    }}
                  />
                </div>
                <span className="ob-tabular" style={{ fontSize: 12.5, textAlign: 'right', color: 'var(--ob-ink)' }}>
                  {formatMoney(amountMinor, displayCurrency)} <span style={{ color: 'var(--ob-faint)' }}>{share}%</span>
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {/* Overlaps & Duplicates */}
      {overlaps.length > 0 && (
        <section className="ob-panel">
          <h2 className="ob-serif" style={{ margin: '0 0 12px', fontSize: 20, fontWeight: 500 }}>
            Overlapping items
          </h2>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {overlaps.map((group) => (
              <div
                key={group.key}
                style={{
                  padding: 13,
                  borderRadius: 12,
                  background: 'var(--ob-bg)',
                  border: '1px solid var(--ob-border)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
                  <strong style={{ fontSize: 13.5 }}>
                    {group.itemIds.length}× {group.label}
                  </strong>
                  <span className="ob-tabular" style={{ fontSize: 12.5, color: 'var(--ob-accent)' }}>
                    {formatMoney(group.totalMinor, displayCurrency)} combined
                  </span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {group.itemIds.map((id) => {
                    const item = active.find((x) => x.id === id);
                    if (!item) return null;
                    return (
                      <div key={id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, fontSize: 12.5, flexWrap: 'wrap' }}>
                        <button type="button" className="ob-text-btn" style={{ color: 'var(--ob-ink)', whiteSpace: 'normal', textAlign: 'left' }} onClick={() => onOpenInsights(item)}>
                          {item.title}
                          {item.fabric?.raw ? ` (${item.fabric.raw})` : ''}
                        </button>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
                          <span className="ob-tabular">
                            {formatMoney(convertMinor(item.priceMinor * item.quantity, item.currency, displayCurrency), displayCurrency)}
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
          </div>
        </section>
      )}

      {/* Trim to Budget */}
      {trimPlan.overByMinor > 0 && (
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
                }}
              >
                <div>
                  <div style={{ fontWeight: 600 }}>{s.title}</div>
                  <div style={{ fontSize: 11.5, color: 'var(--ob-muted)' }}>{s.note}</div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
                  <span className="ob-tabular" style={{ color: 'var(--ob-success)', fontWeight: 500 }}>
                    −{formatMoney(s.savingsMinor, displayCurrency)}
                  </span>
                  {s.kind !== 'switch-store' ? (
                    <button type="button" className="ob-btn ob-btn-secondary" style={{ padding: '6px 10px', fontSize: 11.5 }} onClick={() => onSaveForLater(s.itemId)}>
                      Save
                    </button>
                  ) : onSwitchCheaper ? (
                    <button type="button" className="ob-btn ob-btn-secondary" style={{ padding: '6px 10px', fontSize: 11.5, borderColor: 'var(--ob-success-line)', color: 'var(--ob-success)' }} onClick={() => onSwitchCheaper(s.itemId)}>
                      Switch store
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Skincare Routine & Conflicts */}
      {conflicts.length > 0 || routine.am.length > 0 || routine.pmNightA.length > 0 ? (
        <section className="ob-panel">
          <h2 className="ob-serif" style={{ margin: '0 0 12px', fontSize: 20, fontWeight: 500 }}>
            Skincare routine & conflicts
          </h2>
          {conflicts.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
              {conflicts.map((c) => (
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

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
            {[
              { label: 'AM', list: routine.am },
              { label: 'PM · Night A', list: routine.pmNightA },
              { label: 'PM · Night B', list: routine.pmNightB },
            ].map((col) => (
              <div
                key={col.label}
                style={{
                  padding: 12,
                  borderRadius: 12,
                  background: 'var(--ob-bg)',
                  border: '1px solid var(--ob-border)',
                }}
              >
                <div className="ob-tabular" style={{ fontSize: 11, color: 'var(--ob-muted)', marginBottom: 6 }}>
                  {col.label}
                </div>
                {col.list.length === 0 ? (
                  <div style={{ fontSize: 12, color: 'var(--ob-faint)' }}>Rest / gentle hydration</div>
                ) : (
                  <ol style={{ margin: 0, paddingLeft: 16, fontSize: 12.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {col.list.map((item) => (
                      <li key={`${col.label}-${item.id}`}>{item.title}</li>
                    ))}
                  </ol>
                )}
              </div>
            ))}
          </div>
          {routine.missingSteps.length > 0 && (
            <div style={{ fontSize: 12, color: 'var(--ob-muted)', marginTop: 10 }}>
              Suggested basics not yet in bag: {routine.missingSteps.join(' · ')}.
            </div>
          )}
          <div style={{ fontSize: 11, color: 'var(--ob-faint)', marginTop: 8 }}>
            General ingredient reference, not medical advice.
          </div>
        </section>
      ) : null}

      {/* Opt-in Ask My Bag Stylist */}
      <section className="ob-panel">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 10 }}>
          <h2 className="ob-serif" style={{ margin: 0, fontSize: 20, fontWeight: 500 }}>
            Ask about your bag
          </h2>
          {settings.aiProvider === 'off' && (
            <button type="button" className="ob-text-btn" onClick={onOpenSettings}>
              Connect LM Studio or API key →
            </button>
          )}
        </div>
        {settings.aiProvider === 'off' ? (
          <p style={{ margin: 0, fontSize: 13, color: 'var(--ob-muted)' }}>
            Optional offline/BYOK stylist assistant is turned off. Connect a local LM Studio server or add your own Gemini/OpenAI key in Settings to ask questions about outfits, gaps, or what to cut first.
          </p>
        ) : (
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
        )}
      </section>
    </div>
  );
};
