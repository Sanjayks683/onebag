import React, { useState } from 'react';
import { CATEGORY_COLORS, CATEGORY_META, formatMoney, type CategoryId, type CurrencyCode, t } from '@onebag/core';

export interface CategorySlice {
  category: CategoryId;
  amountMinor: number;
}

export interface CategoryDonutProps {
  slices: CategorySlice[];
  totalMinor: number;
  itemCount: number;
  currency: CurrencyCode;
  size?: number;
  onSelectCategory?: (category: CategoryId) => void;
}

export const CategoryDonut: React.FC<CategoryDonutProps> = ({
  slices,
  totalMinor,
  itemCount,
  currency,
  size = 176,
  onSelectCategory,
}) => {
  const [hovered, setHovered] = useState<CategoryId | null>(null);

  const safeTotal = Math.max(1, totalMinor);
  const stroke = 20;
  const radius = (size - stroke - 4) / 2;
  const circumference = 2 * Math.PI * radius;
  const center = size / 2;
  const gapPx = slices.length > 1 ? 3 : 0;

  let offset = 0;
  const arcs = slices.map((slice) => {
    const frac = Math.max(0, slice.amountMinor / safeTotal);
    const rawLen = frac * circumference;
    const drawLen = Math.max(1.5, rawLen - gapPx);
    const arc = {
      ...slice,
      color: CATEGORY_COLORS[slice.category] ?? 'var(--ob-muted)',
      dashArray: `${drawLen} ${Math.max(0, circumference - drawLen)}`,
      dashOffset: -offset,
      pct: Math.round(frac * 100),
    };
    offset += rawLen;
    return arc;
  });

  const activeArc = hovered ? arcs.find((a) => a.category === hovered) ?? null : null;

  return (
    <div className="ob-donut-wrap">
      <div className="ob-donut-figure" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={t('Spending breakdown by category')}>
          <circle
            cx={center}
            cy={center}
            r={radius}
            fill="none"
            stroke="var(--ob-surface-2)"
            strokeWidth={stroke}
          />
          {arcs.map((arc) => {
            const isActive = hovered === arc.category;
            const isDimmed = hovered !== null && hovered !== arc.category;
            return (
              <circle
                key={arc.category}
                cx={center}
                cy={center}
                r={radius}
                fill="none"
                stroke={arc.color}
                strokeWidth={isActive ? stroke + 3 : stroke}
                strokeLinecap="butt"
                strokeDasharray={arc.dashArray}
                strokeDashoffset={arc.dashOffset}
                transform={`rotate(-90 ${center} ${center})`}
                className="ob-donut-arc"
                data-active={isActive ? 'true' : undefined}
                data-dimmed={isDimmed ? 'true' : undefined}
                onMouseEnter={() => setHovered(arc.category)}
                onMouseLeave={() => setHovered(null)}
                onClick={() => onSelectCategory?.(arc.category)}
              >
                <title>{`${t(CATEGORY_META[arc.category].label)}: ${formatMoney(arc.amountMinor, currency)} (${arc.pct}%)`}</title>
              </circle>
            );
          })}
        </svg>
        <div className="ob-donut-center">
          <span className="ob-donut-total ob-tabular">
            {formatMoney(activeArc ? activeArc.amountMinor : totalMinor, currency)}
          </span>
          <span className="ob-donut-sub">
            {activeArc
              ? `${t(CATEGORY_META[activeArc.category].shortLabel)} · ${activeArc.pct}%`
              : t('{n} item|{n} items', { n: itemCount })}
          </span>
        </div>
      </div>

      <ul className="ob-donut-legend">
        {arcs.map((arc) => {
          const isActive = hovered === arc.category;
          const isDimmed = hovered !== null && hovered !== arc.category;
          return (
            <li key={arc.category}>
              <button
                type="button"
                className="ob-donut-row-btn"
                data-active={isActive ? 'true' : undefined}
                data-dimmed={isDimmed ? 'true' : undefined}
                onMouseEnter={() => setHovered(arc.category)}
                onMouseLeave={() => setHovered(null)}
                onFocus={() => setHovered(arc.category)}
                onBlur={() => setHovered(null)}
                onClick={() => onSelectCategory?.(arc.category)}
              >
                <span className="ob-donut-swatch" style={{ background: arc.color }} aria-hidden="true" />
                <span className="ob-donut-label">{t(CATEGORY_META[arc.category].label)}</span>
                <span className="ob-donut-pct ob-tabular">{arc.pct}%</span>
                <span className="ob-donut-amt ob-tabular">{formatMoney(arc.amountMinor, currency)}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
};
