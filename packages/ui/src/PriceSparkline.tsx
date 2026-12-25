import React from 'react';
import { analyzePriceHistory, t, type CartItemRecord } from '@onebag/core';

export interface PriceSparklineProps {
  item: CartItemRecord;
  formatPrice: (minor: number, currency: string) => string;
}

const SVG_W = 240;
const SVG_H = 56;
const PAD_X = 6;
const PAD_Y = 8;

/** Calm editorial SVG sparkline summarizing an item's local price history. */
export const PriceSparkline: React.FC<PriceSparklineProps> = ({ item, formatPrice }) => {
  const summary = analyzePriceHistory(item);
  const { points, lowestMinor, highestMinor, currentMinor, isAllTimeLow, hitTargetPrice, possibleFakeDiscount } = summary;

  if (points.length < 2) return null;

  const targetMinor =
    item.targetPriceMinor && Number.isFinite(item.targetPriceMinor) && item.targetPriceMinor > 0
      ? Math.round(item.targetPriceMinor)
      : null;

  const minVal = targetMinor !== null ? Math.min(lowestMinor, targetMinor) : lowestMinor;
  const maxVal = targetMinor !== null ? Math.max(highestMinor, targetMinor) : highestMinor;
  const span = maxVal - minVal;

  const mapY = (minor: number): number => {
    if (span <= 0) return SVG_H / 2;
    return PAD_Y + (1 - (minor - minVal) / span) * (SVG_H - PAD_Y * 2);
  };

  const coords = points.map((p, idx) => {
    const x = PAD_X + (idx / (points.length - 1)) * (SVG_W - PAD_X * 2);
    const y = mapY(p.priceMinor);
    return { x, y, priceMinor: p.priceMinor };
  });

  const polyPoints = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const first = coords[0]!;
  const last = coords[coords.length - 1]!;
  const baselineY = SVG_H - 2;
  const areaPath = [
    `M ${first.x.toFixed(1)} ${baselineY}`,
    ...coords.map((c) => `L ${c.x.toFixed(1)} ${c.y.toFixed(1)}`),
    `L ${last.x.toFixed(1)} ${baselineY} Z`,
  ].join(' ');

  const targetY = targetMinor !== null ? mapY(targetMinor) : null;

  let badge: { tone: 'success' | 'accent'; label: string } | null = null;
  if (hitTargetPrice) {
    badge = { tone: 'success', label: t('Target reached') };
  } else if (isAllTimeLow) {
    badge = { tone: 'success', label: t('Lowest since saved') };
  } else if (possibleFakeDiscount) {
    badge = { tone: 'accent', label: t('Was lower recently') };
  }

  const strokeTone = hitTargetPrice || isAllTimeLow ? 'var(--ob-success)' : 'var(--ob-accent)';
  const ariaSummary = `${t('Price history')}: ${t('Low')} ${formatPrice(lowestMinor, item.currency)}, ${t('High')} ${formatPrice(highestMinor, item.currency)}, ${t('Now')} ${formatPrice(currentMinor, item.currency)}`;

  return (
    <div className="ob-sparkline-card">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ob-ink-soft)' }}>
          {t('Price history')}
        </span>
        {badge && (
          <span className="ob-sparkline-badge" data-tone={badge.tone}>
            {badge.label}
          </span>
        )}
      </div>

      <svg
        className="ob-sparkline-svg"
        viewBox={`0 0 ${SVG_W} ${SVG_H}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={ariaSummary}
        style={{ color: strokeTone }}
      >
        {targetY !== null && (
          <line
            x1={PAD_X}
            y1={targetY}
            x2={SVG_W - PAD_X}
            y2={targetY}
            stroke="var(--ob-success)"
            strokeWidth="1.1"
            strokeDasharray="3 3"
            strokeOpacity="0.65"
          />
        )}
        <path d={areaPath} fill="currentColor" fillOpacity="0.11" stroke="none" />
        <polyline
          points={polyPoints}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle
          cx={last.x}
          cy={last.y}
          r="3.4"
          fill="currentColor"
          stroke="var(--ob-bg)"
          strokeWidth="1.5"
        />
      </svg>

      <div className="ob-sparkline-meta">
        <span>
          {t('Low')} <strong style={{ color: 'var(--ob-ink-soft)', fontWeight: 600 }}>{formatPrice(lowestMinor, item.currency)}</strong>
        </span>
        <span>
          {t('High')} <strong style={{ color: 'var(--ob-ink-soft)', fontWeight: 600 }}>{formatPrice(highestMinor, item.currency)}</strong>
        </span>
      </div>
    </div>
  );
};
