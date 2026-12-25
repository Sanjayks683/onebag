import React, { useRef, useState } from 'react';
import {
  computeCostPerWear,
  convertMinor,
  domainToDisplayName,
  formatMoney,
  formatUnitSize,
  formatVariantSummary,
  getItemLineTotalMinor,
  t,
  type CartItemRecord,
  type CategoryId,
  type StoreRecord,
} from '@onebag/core';
import { IconBag, IconClose, IconCompare } from './Icons.tsx';
import { StoreLogoTile } from './StoreLogoTile.tsx';
import { useDialog } from './useDialog.ts';

export interface CompareModalProps {
  open: boolean;
  title: string;
  items: CartItemRecord[];
  storesByOrigin: Record<string, StoreRecord>;
  displayCurrency: string;
  onKeepOne: (keepId: string, saveOthersIds: string[]) => void;
  onOpenItem?: (item: CartItemRecord) => void;
  onClose: () => void;
}

const CONSUMABLE_CATEGORIES = new Set<CategoryId>(['skincare', 'makeup', 'haircare', 'fragrance', 'home']);

/** Visual side-by-side overlap comparator ("Which one stays?") for duplicate items in the bag. */
export const CompareModal: React.FC<CompareModalProps> = ({
  open,
  title,
  items,
  storesByOrigin,
  displayCurrency,
  onKeepOne,
  onOpenItem,
  onClose,
}) => {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [failedImages, setFailedImages] = useState<Record<string, string>>({});

  useDialog(dialogRef, open, onClose);

  if (!open || items.length === 0) return null;

  const pricedLines = items
    .map((item) => ({
      id: item.id,
      lineMinor: convertMinor(getItemLineTotalMinor(item), item.currency, displayCurrency),
      unitMinor: convertMinor(item.priceMinor, item.currency, displayCurrency),
    }))
    .filter((x) => x.lineMinor > 0);

  const minLineMinor = pricedLines.length >= 2 ? Math.min(...pricedLines.map((x) => x.lineMinor)) : null;
  const maxLineMinor = pricedLines.length >= 2 ? Math.max(...pricedLines.map((x) => x.lineMinor)) : null;
  const hasPriceDifference = minLineMinor !== null && maxLineMinor !== null && minLineMinor < maxLineMinor;

  return (
    <div
      ref={dialogRef}
      className="ob-backdrop ob-backdrop-center"
      role="dialog"
      aria-modal="true"
      aria-label={t('Which one stays?')}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ob-compare-modal">
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 7, color: 'var(--ob-muted)', fontSize: 12, fontWeight: 600 }}>
              <IconCompare size={14} />
              <span>{title}</span>
            </div>
            <h2 className="ob-serif" style={{ margin: '4px 0 0', fontSize: 23, fontWeight: 500, lineHeight: 1.15 }}>
              {t('Which one stays?')}
            </h2>
          </div>
          <button
            type="button"
            className="ob-icon-btn"
            data-autofocus
            aria-label={t('Close')}
            onClick={onClose}
          >
            <IconClose />
          </button>
        </div>

        <div className="ob-compare-grid">
          {items.map((item) => {
            const store = storesByOrigin[item.origin];
            const storeName = store?.displayName || domainToDisplayName(item.origin);
            const lineMinor = convertMinor(getItemLineTotalMinor(item), item.currency, displayCurrency);
            const unitMinor = convertMinor(item.priceMinor, item.currency, displayCurrency);
            const isLowest = hasPriceDifference && lineMinor > 0 && lineMinor === minLineMinor;
            const hasMultiVariants = Boolean(item.variants && item.variants.length > 1);
            const variantText = hasMultiVariants
              ? formatVariantSummary(item.variants!, t)
              : [item.variantLabel, formatUnitSize(item.unitSize)].filter(Boolean).join(' · ');
            const isConsumable = CONSUMABLE_CATEGORIES.has(item.category);
            const cpwMinor = lineMinor > 0 ? computeCostPerWear(lineMinor, item.estimatedWears || 30) : null;
            const otherIds = items.filter((o) => o.id !== item.id).map((o) => o.id);

            const mediaContent =
              item.imageUrl && failedImages[item.id] !== item.imageUrl ? (
                <img
                  src={item.imageUrl}
                  alt=""
                  onError={() =>
                    setFailedImages((prev) => ({
                      ...prev,
                      [item.id]: item.imageUrl ?? '',
                    }))
                  }
                />
              ) : (
                <IconBag size={24} />
              );

            return (
              <article
                key={item.id}
                className="ob-compare-col"
                data-best={isLowest ? 'true' : undefined}
              >
                {onOpenItem ? (
                  <button
                    type="button"
                    className="ob-compare-media"
                    style={{ padding: 0, cursor: 'pointer' }}
                    aria-label={t('Details for {title}', { title: item.title })}
                    onClick={() => onOpenItem(item)}
                  >
                    {mediaContent}
                  </button>
                ) : (
                  <div className="ob-compare-media">{mediaContent}</div>
                )}

                <div className="ob-compare-meta">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                      <StoreLogoTile
                        name={storeName}
                        origin={item.origin}
                        logoDataUrl={store?.logoDataUrl ?? null}
                        size={18}
                      />
                      <span
                        style={{
                          fontSize: 11.5,
                          fontWeight: 600,
                          color: 'var(--ob-muted)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {storeName}
                      </span>
                    </span>
                    {isLowest && (
                      <span className="ob-sparkline-badge" data-tone="success">
                        {t('Lowest')}
                      </span>
                    )}
                  </div>

                  {onOpenItem ? (
                    <button
                      type="button"
                      className="ob-item-title"
                      onClick={() => onOpenItem(item)}
                    >
                      {item.title}
                    </button>
                  ) : (
                    <div className="ob-item-title" data-static="true">
                      {item.title}
                    </div>
                  )}

                  {variantText && <div className="ob-item-meta">{variantText}</div>}
                </div>

                <div className="ob-compare-facts">
                  <div className="ob-compare-fact">
                    <span>{item.quantity > 1 ? `${t('Price')} (×${item.quantity})` : t('Price')}</span>
                    <span style={{ fontWeight: 600, color: isLowest ? 'var(--ob-success)' : 'var(--ob-ink)' }}>
                      {lineMinor > 0 ? formatMoney(lineMinor, displayCurrency) : '—'}
                    </span>
                  </div>

                  {item.quantity > 1 && unitMinor > 0 && (
                    <div className="ob-compare-fact">
                      <span>{t('Price each')}</span>
                      <span>{formatMoney(unitMinor, displayCurrency)}</span>
                    </div>
                  )}

                  {item.fabric?.raw && (
                    <div className="ob-compare-fact">
                      <span>{t('Fabric')}</span>
                      <span
                        style={{
                          color: item.fabric.note ? 'var(--ob-accent)' : 'var(--ob-ink)',
                          maxWidth: '64%',
                          overflowWrap: 'anywhere',
                        }}
                      >
                        {item.fabric.raw}
                      </span>
                    </div>
                  )}

                  {cpwMinor !== null && (
                    <div className="ob-compare-fact">
                      <span>{t(isConsumable ? 'Estimated uses' : 'Estimated wears')}</span>
                      <span>
                        {formatMoney(cpwMinor, displayCurrency)} / {t(isConsumable ? 'use' : 'wear')}
                      </span>
                    </div>
                  )}
                </div>

                {item.note && <div className="ob-item-note">{item.note}</div>}

                <div className="ob-compare-actions">
                  <button
                    type="button"
                    className="ob-btn ob-btn-primary"
                    style={{ width: '100%', padding: '9px 12px', fontSize: 12 }}
                    onClick={() => {
                      onKeepOne(item.id, otherIds);
                      onClose();
                    }}
                  >
                    {t('Keep this · Save others')}
                  </button>
                  {onOpenItem && (
                    <button
                      type="button"
                      className="ob-text-btn"
                      style={{ alignSelf: 'center' }}
                      onClick={() => onOpenItem(item)}
                    >
                      {t('View details')}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
};
