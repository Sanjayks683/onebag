import React, { useEffect, useRef, useState } from 'react';
import {
  ACTIVE_LABELS,
  buildSmartCompareLinks,
  computeCostPerWear,
  convertMinor,
  formatMoney,
  formatUnitPrice,
  formatUnitSize,
  getItemLineTotalMinor,
  getPriceChangeMinor,
  isPlaceholderOrigin,
  safeHttpUrl,
  type ActiveKey,
  type CartItemRecord,
  type CurrencyCode,
  type MatchStatus,
  type OneBagSettings,
  type RoutineConflict,
} from '@onebag/core';
import { IconArrowUpRight, IconCheck, IconClose, IconRefresh, IconTrash } from './Icons.tsx';
import { EditDetails, type ItemDetailsPatch } from './EditDetails.tsx';
import { useDialog } from './useDialog.ts';

const MATCH_LABELS: Record<MatchStatus, string> = {
  exact_match: 'same product',
  better_pack: 'bigger pack',
  different_size: 'different size',
  possible_dupe: 'different product',
  possible_counterfeit: 'suspiciously cheap',
  unverified: 'price not checked',
};

interface ItemInsightsDrawerProps {
  item: CartItemRecord | null;
  storeName: string;
  displayCurrency: CurrencyCode;
  settings: OneBagSettings;
  conflicts: RoutineConflict[];
  onClose: () => void;
  onUpdateWears: (id: string, wears: number) => void;
  onSaveToggle: (id: string) => void;
  onMarkBought: (id: string) => void;
  onRemove: (id: string) => void;
  onUpdateDetails: (id: string, patch: ItemDetailsPatch) => Promise<void>;
  onApplyOffer?: (itemId: string, offer: CartItemRecord['alternateOffers'][number]) => void;
  onRunPriceCheck?: (item: CartItemRecord) => Promise<void>;
  onFetchInci?: (item: CartItemRecord) => Promise<void>;
}

export const ItemInsightsDrawer: React.FC<ItemInsightsDrawerProps> = ({
  item,
  storeName,
  displayCurrency,
  settings,
  conflicts,
  onClose,
  onUpdateWears,
  onSaveToggle,
  onMarkBought,
  onRemove,
  onUpdateDetails,
  onApplyOffer,
  onRunPriceCheck,
  onFetchInci,
}) => {
  const [checkingPrices, setCheckingPrices] = useState(false);
  const [priceError, setPriceError] = useState<string | null>(null);
  const [fetchingInci, setFetchingInci] = useState(false);
  const [inciError, setInciError] = useState<string | null>(null);

  useEffect(() => {
    setPriceError(null);
    setInciError(null);
  }, [item?.id]);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialog(dialogRef, Boolean(item), onClose);

  if (!item) return null;

  const currentMinor = convertMinor(getItemLineTotalMinor(item), item.currency, displayCurrency);
  const priceChange = getPriceChangeMinor(item);
  const priceMissing = currentMinor <= 0;
  const unitPrice = !item.variants || item.variants.length <= 1 ? formatUnitPrice(item.priceMinor, item.currency, item.unitSize) : null;
  const sizeLabel = formatUnitSize(item.unitSize);
  const compareLinks = buildSmartCompareLinks(item, settings.region);
  const itemConflicts = conflicts.filter((c) => c.itemIds.includes(item.id));
  const exactOffers = item.alternateOffers.filter((o) => o.matchStatus === 'exact_match');
  const excludedOffers = item.alternateOffers.filter((o) => o.matchStatus !== 'exact_match');
  const cpwMinor = computeCostPerWear(currentMinor, item.estimatedWears || 30);
  const canAutoCheck =
    (settings.priceMatchProvider === 'serpapi' && Boolean(settings.serpApiKey.trim())) ||
    (settings.priceMatchProvider === 'serper' && Boolean(settings.serperApiKey.trim())) ||
    (settings.priceMatchProvider === 'searxng' && Boolean(settings.searxngUrl.trim()));

  const handlePriceCheck = async () => {
    if (!onRunPriceCheck) return;
    setCheckingPrices(true);
    setPriceError(null);
    try {
      await onRunPriceCheck(item);
    } catch (err) {
      setPriceError(err instanceof Error ? err.message : 'Price lookup failed.');
    } finally {
      setCheckingPrices(false);
    }
  };

  const handleFetchInci = async () => {
    if (!onFetchInci) return;
    setFetchingInci(true);
    setInciError(null);
    try {
      await onFetchInci(item);
    } catch (err) {
      setInciError(err instanceof Error ? err.message : 'Could not load ingredient list.');
    } finally {
      setFetchingInci(false);
    }
  };

  return (
    <div
      ref={dialogRef}
      className="ob-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Details for ${item.title}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="ob-drawer">
        <div className="ob-drawer-head">
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 12, color: 'var(--ob-muted)', marginBottom: 3 }}>
              {storeName}
              {item.brand && item.brand.toLowerCase() !== storeName.toLowerCase() ? ` · ${item.brand}` : ''}
            </div>
            <h2 className="ob-serif" style={{ margin: 0, fontSize: 21, fontWeight: 500, lineHeight: 1.22 }}>
              {item.title}
            </h2>
            <div className="ob-tabular" style={{ marginTop: 6, fontSize: 13, color: 'var(--ob-ink-soft)' }}>
              {priceMissing ? 'Price missing' : formatMoney(currentMinor, displayCurrency)}
              {item.variants && item.variants.length > 1
                ? ` · ${item.variants.map((v) => `${v.label} ×${v.quantity}`).join(', ')}`
                : (
                  <>
                    {sizeLabel ? ` · ${sizeLabel}` : ''}
                    {unitPrice ? ` · ${unitPrice}` : ''}
                  </>
                )}
            </div>
            {priceChange !== null && (
              <div style={{ marginTop: 5, fontSize: 12.5, fontWeight: 600, color: priceChange < 0 ? 'var(--ob-success)' : 'var(--ob-muted)' }}>
                {formatMoney(convertMinor(Math.abs(priceChange), item.currency, displayCurrency), displayCurrency)}{' '}
                {priceChange < 0 ? 'cheaper' : 'more'} than when you added it
              </div>
            )}
          </div>
          <button type="button" className="ob-icon-btn" aria-label="Close item details" onClick={onClose}>
            <IconClose size={17} />
          </button>
        </div>

        <div className="ob-drawer-body">
          {priceMissing && <EditDetails item={item} onSave={onUpdateDetails} />}

          {/* Alternate Store Price Comparison */}
          <section className="ob-panel">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 }}>
              <h3 className="ob-panel-title" style={{ margin: 0 }}>Compare elsewhere</h3>
              {canAutoCheck && onRunPriceCheck && (
                <button
                  type="button"
                  className="ob-text-btn"
                  disabled={checkingPrices}
                  onClick={handlePriceCheck}
                >
                  <IconRefresh size={12} />
                  {checkingPrices ? 'Checking…' : 'Refresh prices'}
                </button>
              )}
            </div>

            {exactOffers.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
                {exactOffers.map((offer) => {
                  const offerMinor = convertMinor(offer.priceMinor, offer.currency, displayCurrency);
                  const saved = offer.savingsMinor
                    ? convertMinor(offer.savingsMinor, offer.currency, displayCurrency)
                    : 0;
                  const safeOfferUrl = safeHttpUrl(offer.url);
                  return (
                    <div
                      key={`${offer.merchant}-${offer.url}`}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        padding: '10px 12px',
                        borderRadius: 10,
                        border: `1px solid ${saved > 0 ? 'var(--ob-success-line)' : 'var(--ob-border)'}`,
                        background: saved > 0 ? 'var(--ob-success-soft)' : 'var(--ob-bg)',
                        color: 'var(--ob-ink)',
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>{offer.merchant}</div>
                        <div style={{ fontSize: 11.5, color: 'var(--ob-muted)' }}>
                          {saved > 0 ? `Save ${formatMoney(saved, displayCurrency)} · exact match` : 'Verified match'}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                        <span className="ob-tabular" style={{ fontSize: 13, fontWeight: 600 }}>
                          {formatMoney(offerMinor, displayCurrency)}
                        </span>
                        {saved > 0 && onApplyOffer && (
                          <button
                            type="button"
                            className="ob-btn ob-btn-secondary"
                            style={{ padding: '5px 9px', fontSize: 11.5 }}
                            onClick={() => onApplyOffer(item.id, offer)}
                          >
                            Switch
                          </button>
                        )}
                        {safeOfferUrl && (
                          <a
                            href={safeOfferUrl}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={`Open ${offer.merchant} listing`}
                            style={{ display: 'inline-flex', color: 'var(--ob-ink)' }}
                          >
                            <IconArrowUpRight size={13} />
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {excludedOffers.length > 0 && (
              <div style={{ fontSize: 11.5, color: 'var(--ob-muted)', marginBottom: 12, lineHeight: 1.45 }}>
                Not counted as cheaper:{' '}
                {excludedOffers.map((o) => `${o.merchant} (${MATCH_LABELS[o.matchStatus] ?? 'not checked'})`).join(', ')}.
              </div>
            )}

            {priceError && (
              <div style={{ fontSize: 12, color: 'var(--ob-danger)', marginBottom: 10 }}>{priceError}</div>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {compareLinks.map((link) => {
                const safeLinkUrl = safeHttpUrl(link.url);
                if (!safeLinkUrl) return null;
                return (
                  <a
                    key={link.label}
                    href={safeLinkUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="ob-btn ob-btn-secondary"
                    style={{ padding: '7px 11px', fontSize: 12 }}
                  >
                    {link.label}
                    <IconArrowUpRight size={11.5} className="ob-arrow-diag" />
                  </a>
                );
              })}
            </div>
            {!canAutoCheck && (
              <div style={{ marginTop: 10, fontSize: 11.5, color: 'var(--ob-muted)' }}>
                Each link searches that store for this product.
              </div>
            )}
          </section>

          {/* Skincare Actives & Conflicts */}
          {(item.category === 'skincare' || item.detectedActives.length > 0 || item.gtin) && (
            <section className="ob-panel">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
                <h3 className="ob-panel-title" style={{ margin: 0 }}>Ingredients & routine</h3>
                {item.gtin && onFetchInci && (
                  <button type="button" className="ob-text-btn" disabled={fetchingInci} onClick={handleFetchInci}>
                    {fetchingInci ? 'Looking…' : 'Find ingredients'}
                  </button>
                )}
              </div>

              {item.detectedActives.length > 0 ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                  {item.detectedActives.map((k) => (
                    <span
                      key={k}
                      style={{
                        display: 'inline-block',
                        whiteSpace: 'nowrap',
                        padding: '4px 9px',
                        borderRadius: 999,
                        background: 'var(--ob-surface-2)',
                        border: '1px solid var(--ob-border)',
                        fontSize: 11.5,
                        color: 'var(--ob-ink-soft)',
                      }}
                    >
                      {ACTIVE_LABELS[k as ActiveKey]?.split(' (')[0] ?? k}
                    </span>
                  ))}
                </div>
              ) : (
                <div style={{ fontSize: 12, color: 'var(--ob-muted)', marginBottom: 8 }}>
                  No key ingredients found on the label.
                </div>
              )}

              {itemConflicts.map((c) => (
                <div
                  key={c.id}
                  className="ob-note-strip"
                  data-tone={c.severity === 'compatible' ? 'success' : 'accent'}
                  style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 3, marginTop: 8 }}
                >
                  <strong style={{ fontSize: 12 }}>{c.title}</strong>
                  <span style={{ fontWeight: 400, opacity: 0.92 }}>{c.detail}</span>
                </div>
              ))}

              {inciError && (
                <div style={{ fontSize: 12, color: 'var(--ob-danger)', marginTop: 8 }}>{inciError}</div>
              )}

              {item.ingredientsRaw && (
                <details style={{ marginTop: 10 }}>
                  <summary style={{ fontSize: 11.5, color: 'var(--ob-muted)', cursor: 'pointer' }}>
                    Full ingredient list
                  </summary>
                  <p style={{ fontSize: 11.5, color: 'var(--ob-ink-soft)', lineHeight: 1.5, margin: '6px 0 0' }}>
                    {item.ingredientsRaw}
                  </p>
                </details>
              )}
              <div style={{ fontSize: 11, color: 'var(--ob-faint)', marginTop: 10 }}>
                General ingredient reference, not medical advice.
              </div>
            </section>
          )}

          {/* Material / Fabric + Cost Per Wear */}
          <section className="ob-panel">
            <h3 className="ob-panel-title">Value breakdown</h3>
            {item.fabric && (
              <div
                style={{
                  padding: '9px 11px',
                  borderRadius: 10,
                  background: item.fabric.note ? 'var(--ob-accent-soft)' : 'var(--ob-bg)',
                  border: `1px solid ${item.fabric.note ? 'var(--ob-accent-line)' : 'var(--ob-border)'}`,
                  marginBottom: 12,
                  fontSize: 12.5,
                }}
              >
                <div style={{ fontWeight: 600, color: item.fabric.note ? 'var(--ob-accent)' : 'var(--ob-ink)' }}>
                  {item.fabric.raw}
                </div>
                {item.fabric.note && (
                  <div style={{ fontSize: 11.5, color: 'var(--ob-accent)', marginTop: 2 }}>
                    {item.fabric.note}
                  </div>
                )}
              </div>
            )}

            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 6 }}>
              <span style={{ fontSize: 12.5, color: 'var(--ob-ink-soft)' }}>
                Estimated {item.category === 'skincare' || item.category === 'makeup' ? 'uses' : 'wears'}
              </span>
              <span className="ob-tabular" style={{ fontSize: 13, fontWeight: 600 }}>
                {formatMoney(cpwMinor, displayCurrency)} / {item.category === 'skincare' || item.category === 'makeup' ? 'use' : 'wear'}
              </span>
            </div>
            <input
              type="range"
              min={5}
              max={120}
              step={5}
              value={item.estimatedWears || 30}
              aria-label="Estimated wears or uses"
              style={{ width: '100%', accentColor: '#8f5a1f' }}
              onChange={(e) => onUpdateWears(item.id, Number(e.target.value))}
            />
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--ob-faint)', marginTop: 2 }}>
              <span>5</span>
              <span>{item.estimatedWears || 30} {item.category === 'skincare' || item.category === 'makeup' ? 'uses' : 'wears'}</span>
              <span>120</span>
            </div>
          </section>

          {!priceMissing && <EditDetails item={item} onSave={onUpdateDetails} />}

          {/* Actions */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {safeHttpUrl(item.productUrl) && !isPlaceholderOrigin(item.productUrl) && (
              <a
                href={safeHttpUrl(item.productUrl) as string}
                target="_blank"
                rel="noreferrer"
                className="ob-btn ob-btn-primary"
                style={{ width: '100%' }}
              >
                View on {storeName}
                <IconArrowUpRight size={14} />
              </a>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <button
                type="button"
                className="ob-btn ob-btn-secondary"
                onClick={() => {
                  onSaveToggle(item.id);
                  onClose();
                }}
              >
                {item.status === 'in_bag' ? 'Save for later' : 'Move to bag'}
              </button>
              <button
                type="button"
                className="ob-btn ob-btn-secondary"
                disabled={item.status === 'purchased'}
                onClick={() => {
                  onMarkBought(item.id);
                  onClose();
                }}
              >
                <IconCheck size={13} /> {item.status === 'purchased' ? 'Bought' : 'Mark as bought'}
              </button>
            </div>
            <div style={{ display: 'flex', justifyContent: 'center', marginTop: 4 }}>
              <button
                type="button"
                className="ob-text-btn"
                data-tone="danger"
                onClick={() => {
                  onRemove(item.id);
                  onClose();
                }}
              >
                <IconTrash size={12.5} /> Remove from OneBag
              </button>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
};
