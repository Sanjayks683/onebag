import React, { useState } from 'react';
import {
  CATEGORY_COLORS,
  CATEGORY_META,
  convertMinor,
  formatMoney,
  formatUnitPrice,
  formatVariantSummary,
  getBestVerifiedSaving,
  getItemLineTotalMinor,
  getPriceChangeMinor,
  type CartItemRecord,
  type CurrencyCode,
  t,
} from '@onebag/core';
import { IconBag, IconBookmark } from './Icons.tsx';
import { QtyStepper } from './QtyStepper.tsx';
import { StoreLogoTile } from './StoreLogoTile.tsx';

export interface CartItemRowProps {
  item: CartItemRecord;
  displayCurrency: CurrencyCode;
  compact?: boolean;
  storeBadgeName?: string;
  storeLogoDataUrl?: string | null;
  storeOrigin?: string;
  onQtyChange: (id: string, nextQty: number) => void;
  onVariantQtyChange?: (id: string, variantLabel: string, nextQty: number) => void;
  onOpenInsights: (item: CartItemRecord) => void;
  onSaveToggle?: (id: string) => void;
  onQuickSave?: (item: CartItemRecord) => void;
  onRemove?: (id: string) => void;
  hasConflict?: boolean;
}

/** Memoized: in a large bag, changing one item must not redraw all the others. */
export const CartItemRow = React.memo<CartItemRowProps>(function CartItemRow({
  item,
  displayCurrency,
  compact = false,
  storeBadgeName,
  storeLogoDataUrl,
  storeOrigin,
  onQtyChange,
  onVariantQtyChange,
  onOpenInsights,
  onSaveToggle,
  onQuickSave,
  onRemove,
  hasConflict = false,
}) {
  // Remember which photo failed, not just that one did: the cached copy arrives later under a new URL
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  const hasMultiVariants = Boolean(item.variants && item.variants.length > 1);
  const lineMinor = convertMinor(getItemLineTotalMinor(item), item.currency, displayCurrency);
  const mrpLineMinor =
    !hasMultiVariants && item.mrpMinor && item.mrpMinor > item.priceMinor
      ? convertMinor(item.mrpMinor * item.quantity, item.currency, displayCurrency)
      : null;

  const variantSummary = hasMultiVariants ? formatVariantSummary(item.variants!, t) : '';
  const unitLabel = !hasMultiVariants ? formatUnitPrice(item.priceMinor, item.currency, item.unitSize) : null;
  const metaParts = !hasMultiVariants ? [item.variantLabel, unitLabel].filter(Boolean) : [];

  const eyebrowText = [item.brand || storeBadgeName, t(CATEGORY_META[item.category].shortLabel)]
    .filter(Boolean)
    .join(' · ');

  // Strictly at most ONE quiet actionable pill/hint per card (per website.md restraint)
  const isOutOfStock = item.availability === 'out_of_stock';
  const bestSaving = getBestVerifiedSaving(item);
  const priceChange = getPriceChangeMinor(item);
  let hint: { tone: 'success' | 'accent'; text: string } | null = null;
  if (!isOutOfStock) {
    if (lineMinor <= 0) {
      hint = { tone: 'accent', text: t('Price missing · Add it →') };
    } else if (priceChange !== null && priceChange < 0) {
      hint = {
        tone: 'success',
        text: t('{amount} cheaper than when you added it', {
          amount: formatMoney(convertMinor(-priceChange, item.currency, displayCurrency), displayCurrency),
        }),
      };
    } else if (bestSaving && bestSaving.savingsMinor) {
      const saved = convertMinor(bestSaving.savingsMinor, bestSaving.currency, displayCurrency);
      hint = {
        tone: 'success',
        text: t('Save {amount} at {store} →', { amount: formatMoney(saved, displayCurrency), store: bestSaving.merchant }),
      };
    } else if (hasConflict) {
      hint = {
        tone: 'accent',
        text: t('May not mix with another product →'),
      };
    } else if (item.fabric?.note) {
      const leadFiber = item.fabric.fibers[0];
      const fiberName = leadFiber?.name ? t(capitalize(leadFiber.name)) : t('Synthetic');
      const pctPrefix = leadFiber?.pct ? `${leadFiber.pct}% ` : '';
      hint = {
        tone: 'accent',
        text: `${pctPrefix}${fiberName} · ${t('View details →')}`,
      };
    }
  }

  return (
    <article className="ob-item" data-compact={compact ? 'true' : 'false'}>
      <button
        type="button"
        className="ob-media"
        aria-label={t('Details for {title}', { title: item.title })}
        onClick={() => onOpenInsights(item)}
      >
        {item.imageUrl && failedUrl !== item.imageUrl ? (
          <img
            src={item.imageUrl}
            alt=""
            onError={() => setFailedUrl(item.imageUrl)}
          />
        ) : (
          <span style={{ color: 'var(--ob-faint)' }}>
            <IconBag size={22} />
          </span>
        )}
      </button>

      <div className="ob-item-body">
        <div>
          <div className="ob-item-eyebrow">
            {storeBadgeName && (
              <StoreLogoTile
                name={storeBadgeName}
                origin={storeOrigin ?? item.origin}
                logoDataUrl={storeLogoDataUrl ?? null}
                size={18}
              />
            )}
            <span
              style={{
                width: 6,
                height: 6,
                borderRadius: 999,
                background: CATEGORY_COLORS[item.category],
                flexShrink: 0,
              }}
              aria-hidden="true"
            />
            <span className="ob-item-brand">{eyebrowText}</span>
          </div>
          <div className="ob-item-top">
            <button
              type="button"
              className="ob-item-title"
              onClick={() => onOpenInsights(item)}
            >
              {item.title}
            </button>
            {compact && onQuickSave && (
              <button
                type="button"
                className="ob-item-quick-save"
                aria-label={item.status === 'saved' ? t('Move to bag') : t('Save for later')}
                aria-pressed={item.status === 'saved'}
                data-saved={item.status === 'saved' ? 'true' : undefined}
                title={item.status === 'saved' ? t('Move to bag') : t('Save for later')}
                onClick={() => onQuickSave(item)}
              >
                <IconBookmark size={13} />
              </button>
            )}
          </div>
          {hasMultiVariants ? (
            <div className="ob-variant-list" role="list" aria-label={t('Selected sizes and variants')}>
              <div className="ob-variant-badge-row">
                <span className="ob-variant-badge">{variantSummary}</span>
              </div>
              {item.variants!.map((v) => (
                <div key={v.label} className="ob-variant-row" role="listitem">
                  <div className="ob-variant-info">
                    <span className="ob-variant-label">{v.label}</span>
                    <span className="ob-variant-price ob-tabular">
                      {formatMoney(convertMinor(v.priceMinor, item.currency, displayCurrency), displayCurrency)}
                    </span>
                  </div>
                  {item.status === 'in_bag' && onVariantQtyChange && (
                    <QtyStepper
                      quantity={v.quantity}
                      itemTitle={`${item.title} (${v.label})`}
                      onChange={(next) => onVariantQtyChange(item.id, v.label, next)}
                    />
                  )}
                </div>
              ))}
            </div>
          ) : (
            metaParts.length > 0 && <div className="ob-item-meta">{metaParts.join(' · ')}</div>
          )}
          {item.note && <div className="ob-item-note">{item.note}</div>}
        </div>

        <div className="ob-item-bottom">
          <div className="ob-price-group">
            <span className="ob-price">{lineMinor > 0 ? formatMoney(lineMinor, displayCurrency) : '—'}</span>
            {mrpLineMinor && (
              <span className="ob-mrp">{formatMoney(mrpLineMinor, displayCurrency)}</span>
            )}
          </div>

          <div className="ob-item-controls">
            {!compact && onSaveToggle && (
              <button
                type="button"
                className="ob-text-btn"
                onClick={() => onSaveToggle(item.id)}
              >
                {item.status === 'saved' ? t('Move to bag') : t('Save for later')}
              </button>
            )}
            {!compact && item.status === 'saved' && onRemove && (
              <button
                type="button"
                className="ob-text-btn"
                data-tone="danger"
                onClick={() => onRemove(item.id)}
              >
                {t('Remove')}
              </button>
            )}
            {item.status === 'in_bag' && !hasMultiVariants && (
              <QtyStepper
                quantity={item.quantity}
                itemTitle={item.title}
                onChange={(next) => onQtyChange(item.id, next)}
              />
            )}
          </div>
        </div>

        {isOutOfStock ? (
          <button
            type="button"
            className="ob-avail-pill"
            data-status="out_of_stock"
            style={{ width: 'fit-content', cursor: 'pointer' }}
            onClick={() => onOpenInsights(item)}
          >
            {t('Out of stock')}
          </button>
        ) : (
          hint && (
            <button
              type="button"
              className="ob-hint"
              data-tone={hint.tone}
              onClick={() => onOpenInsights(item)}
            >
              <span className="ob-hint-dot" aria-hidden="true" />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {hint.text}
              </span>
            </button>
          )
        )}
      </div>
    </article>
  );
});

function capitalize(s: string): string {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}
