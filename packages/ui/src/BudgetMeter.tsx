import React from 'react';
import { formatMoney, t } from '@onebag/core';

interface BudgetMeterProps {
  totalMinor: number;
  budgetMinor: number | null;
  currency: string;
  onTrimClick?: () => void;
}

/** Thin Glossier-inspired threshold meter; completely hidden until the user sets a budget. */
export const BudgetMeter: React.FC<BudgetMeterProps> = ({
  totalMinor,
  budgetMinor,
  currency,
  onTrimClick,
}) => {
  if (!budgetMinor || budgetMinor <= 0) return null;

  const pct = Math.min(100, Math.round((totalMinor / budgetMinor) * 100));
  const over = totalMinor > budgetMinor;
  const near = !over && pct >= 85;
  const fill = over ? 'var(--ob-danger)' : near ? 'var(--ob-accent)' : 'var(--ob-success)';

  return (
    <div className="ob-budget">
      <div className="ob-budget-row">
        <span>
          {over ? (
            <strong style={{ color: 'var(--ob-danger)', fontWeight: 600 }}>
              {t('{amount} over budget', { amount: formatMoney(totalMinor - budgetMinor, currency) })}
            </strong>
          ) : (
            <span>{t('{amount} left in budget', { amount: formatMoney(budgetMinor - totalMinor, currency) })}</span>
          )}
        </span>
        <span className="ob-tabular" style={{ fontSize: 11.5, color: 'var(--ob-ink-soft)' }}>
          {formatMoney(totalMinor, currency, { compact: true })} / {formatMoney(budgetMinor, currency, { compact: true })}
        </span>
      </div>
      <div className="ob-budget-track" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="ob-budget-fill" style={{ width: `${pct}%`, background: fill }} />
      </div>
      {over && onTrimClick && (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className="ob-text-btn" data-tone="accent" onClick={onTrimClick}>
            {t('Trim to budget →')}
          </button>
        </div>
      )}
    </div>
  );
};
