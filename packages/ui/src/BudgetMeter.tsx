import React from 'react';
import { formatMoney, t } from '@onebag/core';

export interface BudgetMeterProps {
  totalMinor: number;
  budgetMinor: number | null;
  currency: string;
  spentThisMonthMinor?: number;
  onTrimClick?: () => void;
}

/** Thin Glossier-inspired threshold meter; completely hidden until the user sets a budget. */
export const BudgetMeter: React.FC<BudgetMeterProps> = ({
  totalMinor,
  budgetMinor,
  currency,
  spentThisMonthMinor = 0,
  onTrimClick,
}) => {
  if (!budgetMinor || budgetMinor <= 0) return null;

  const safeSpent = Number.isFinite(spentThisMonthMinor) && spentThisMonthMinor > 0 ? Math.round(spentThisMonthMinor) : 0;
  const combinedMinor = totalMinor + safeSpent;
  const pct = Math.min(100, Math.round((combinedMinor / budgetMinor) * 100));
  const over = combinedMinor > budgetMinor;
  const near = !over && pct >= 85;
  const fill = over ? 'var(--ob-danger)' : near ? 'var(--ob-accent)' : 'var(--ob-success)';

  return (
    <div className="ob-budget">
      <div className="ob-budget-row">
        <span>
          {over ? (
            <strong style={{ color: 'var(--ob-danger)', fontWeight: 600 }}>
              {t('{amount} over budget', { amount: formatMoney(combinedMinor - budgetMinor, currency) })}
            </strong>
          ) : (
            <span>{t('{amount} left in budget', { amount: formatMoney(budgetMinor - combinedMinor, currency) })}</span>
          )}
        </span>
        <span className="ob-tabular" style={{ fontSize: 11.5, color: 'var(--ob-ink-soft)' }}>
          {formatMoney(combinedMinor, currency, { compact: true })} / {formatMoney(budgetMinor, currency, { compact: true })}
        </span>
      </div>
      <div
        className="ob-budget-track"
        role="progressbar"
        aria-label={t('Monthly budget progress')}
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div className="ob-budget-fill" style={{ width: `${pct}%`, background: fill }} />
      </div>
      {(safeSpent > 0 || (over && onTrimClick)) && (
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          {safeSpent > 0 ? (
            <span className="ob-tabular" style={{ fontSize: 11.5, color: 'var(--ob-muted)' }}>
              {t('Already bought this month')}: {formatMoney(safeSpent, currency)}
            </span>
          ) : (
            <span />
          )}
          {over && onTrimClick && (
            <button type="button" className="ob-text-btn" data-tone="accent" onClick={onTrimClick}>
              {t('Trim to budget →')}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
