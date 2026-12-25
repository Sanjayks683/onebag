import React, { useEffect, useRef, useState } from 'react';
import {
  ACTIVE_LABELS,
  analyzePriceHistory,
  buildSmartCompareLinks,
  computeCostPerWear,
  convertMinor,
  formatMoney,
  formatUnitPrice,
  formatUnitSize,
  getItemLineTotalMinor,
  getPriceChangeMinor,
  isPlaceholderOrigin,
  minorMultiplier,
  parsePrice,
  safeHttpUrl,
  type ActiveKey,
  type CartItemRecord,
  type CategoryId,
  type CurrencyCode,
  type MatchStatus,
  type OneBagSettings,
  type RoutineConflict,
  t,
} from '@onebag/core';
import { IconArrowUpRight, IconBell, IconCheck, IconClose, IconRefresh, IconTrash } from './Icons.tsx';
import { EditDetails, type ItemDetailsPatch } from './EditDetails.tsx';
import { PriceSparkline } from './PriceSparkline.tsx';
import { useDialog } from './useDialog.ts';

const MATCH_LABELS: Record<MatchStatus, string> = {
  exact_match: 'same product',
  better_pack: 'bigger pack',
  different_size: 'different size',
  possible_dupe: 'different product',
  possible_counterfeit: 'suspiciously cheap',
  unverified: 'price not checked',
};

const CONSUMABLE_CATEGORIES = new Set<CategoryId>(['skincare', 'makeup', 'haircare', 'fragrance', 'home']);
const BEAUTY_CATEGORIES = new Set<CategoryId>(['skincare', 'makeup', 'haircare']);
const FABRIC_NOTE_SUFFIX = '— check breathability for this price';

function formatActiveLabel(key: string): string {
  if (key === 'spf') return t('SPF');
  const full = ACTIVE_LABELS[key as ActiveKey];
  if (!full) return t(key);
  const shortName = full.split(' (')[0]!;
  return t(shortName);
}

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

function formatRelativeAge(ts: number): string {
  const diffMs = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${Math.max(1, mins)}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  return `${days}d`;
}

function targetMinorToInput(minor: number | undefined, currency: string): string {
  if (!minor || minor <= 0) return '';
  const mult = minorMultiplier(currency);
  return (minor / mult).toFixed(minor % mult === 0 ? 0 : 2);
}

export interface ItemInsightsDrawerProps {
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
  onFetchInci?: (item: CartItemRecord) => Promise<void>;
  onCheckPriceNow?: (item: CartItemRecord) => Promise<void> | void;
  onSetTargetPrice?: (item: CartItemRecord, targetMinor: number | undefined) => void;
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
  onFetchInci,
  onCheckPriceNow,
  onSetTargetPrice,
}) => {
  const [fetchingInci, setFetchingInci] = useState(false);
  const [inciError, setInciError] = useState<string | null>(null);
  const [checkingPrice, setCheckingPrice] = useState(false);
  const [checkPriceError, setCheckPriceError] = useState<string | null>(null);
  const [targetDraft, setTargetDraft] = useState(() =>
    item ? targetMinorToInput(item.targetPriceMinor, item.currency) : '',
  );
  const [targetError, setTargetError] = useState<string | null>(null);

  useEffect(() => {
    setInciError(null);
    setCheckPriceError(null);
    setCheckingPrice(false);
    setTargetError(null);
  }, [item?.id]);

  useEffect(() => {
    if (!item) return;
    setTargetDraft(targetMinorToInput(item.targetPriceMinor, item.currency));
    setTargetError(null);
  }, [item?.id, item?.targetPriceMinor, item?.currency]);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialog(dialogRef, Boolean(item), onClose);

  if (!item) return null;

  const currentMinor = convertMinor(getItemLineTotalMinor(item), item.currency, displayCurrency);
  const priceChange = getPriceChangeMinor(item);
  const priceMissing = currentMinor <= 0 || item.priceMinor <= 0;
  const unitPrice = !item.variants || item.variants.length <= 1 ? formatUnitPrice(item.priceMinor, item.currency, item.unitSize) : null;
  const sizeLabel = formatUnitSize(item.unitSize);
  const compareLinks = buildSmartCompareLinks(item, settings.region);
  const itemConflicts = conflicts.filter((c) => c.itemIds.includes(item.id));
  const exactOffers = item.alternateOffers.filter((o) => o.matchStatus === 'exact_match');
  const excludedOffers = item.alternateOffers.filter((o) => o.matchStatus !== 'exact_match');
  const isConsumable = CONSUMABLE_CATEGORIES.has(item.category);
  const cpwMinor = !priceMissing ? computeCostPerWear(currentMinor, item.estimatedWears || 30) : 0;
  const showIngredientsSection = BEAUTY_CATEGORIES.has(item.category) || item.detectedActives.length > 0;
  const priceSummary = analyzePriceHistory(item);
  const hasSparkline = priceSummary.points.length >= 2;
  const canCheckPrice = Boolean(onCheckPriceNow && !isPlaceholderOrigin(item.productUrl) && !item.isSample);
  const hasAvailability = item.availability === 'out_of_stock' || item.availability === 'in_stock';
  const showPriceWatchPanel = Boolean(
    hasSparkline || item.priceCheckedAt || hasAvailability || canCheckPrice || onSetTargetPrice,
  );
  const showValuePanel = Boolean(item.fabric) || !priceMissing;

  const handleFetchInci = async () => {
    if (!onFetchInci) return;
    setFetchingInci(true);
    setInciError(null);
    try {
      await onFetchInci(item);
    } catch (err) {
      setInciError(err instanceof Error ? err.message : t('Could not load ingredient list.'));
    } finally {
      setFetchingInci(false);
    }
  };

  const handleCheckPriceNow = async () => {
    if (!onCheckPriceNow || checkingPrice) return;
    setCheckingPrice(true);
    setCheckPriceError(null);
    try {
      await onCheckPriceNow(item);
    } catch (err) {
      setCheckPriceError(err instanceof Error ? err.message : t("That couldn't be saved. Try again."));
    } finally {
      setCheckingPrice(false);
    }
  };

  const handleSaveTargetPrice = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSetTargetPrice) return;
    setTargetError(null);
    const trimmed = targetDraft.trim();
    if (!trimmed) {
      onSetTargetPrice(item, undefined);
      return;
    }
    const parsed = parsePrice(trimmed, item.currency);
    if (!parsed) {
      setTargetError(t('Enter a price above zero, for example 1499.'));
      return;
    }
    onSetTargetPrice(item, parsed.priceMinor);
  };

  const formatInDisplayCurrency = (minor: number, currency: string) =>
    formatMoney(convertMinor(minor, currency, displayCurrency), displayCurrency);

  return (
    <div
      ref={dialogRef}
      className="ob-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t('Details for {title}', { title: item.title })}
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
              {priceMissing ? t('Price missing') : formatMoney(currentMinor, displayCurrency)}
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
                {t(priceChange < 0 ? '{amount} cheaper than when you added it' : '{amount} more than when you added it', {
                  amount: formatMoney(convertMinor(Math.abs(priceChange), item.currency, displayCurrency), displayCurrency),
                })}
              </div>
            )}
          </div>
          <button type="button" className="ob-icon-btn" aria-label={t('Close item details')} onClick={onClose}>
            <IconClose size={17} />
          </button>
        </div>

        <div className="ob-drawer-body">
          {priceMissing && <EditDetails item={item} onSave={onUpdateDetails} />}

          {/* Local Price History Sparkline, Freshness, Availability & Target Alert */}
          {showPriceWatchPanel && (
            <section className="ob-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {hasSparkline && (
                <PriceSparkline item={item} formatPrice={formatInDisplayCurrency} />
              )}

              {(item.priceCheckedAt || hasAvailability || canCheckPrice) && (
                <div className="ob-price-meta-row">
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {hasAvailability && (
                      <span
                        className="ob-avail-pill"
                        data-status={item.availability}
                      >
                        {item.availability === 'out_of_stock' ? t('Out of stock') : t('In stock')}
                      </span>
                    )}
                    {item.priceCheckedAt && (
                      <span>
                        {t('Checked {time} ago', { time: formatRelativeAge(item.priceCheckedAt) })}
                      </span>
                    )}
                  </div>
                  {canCheckPrice && (
                    <button
                      type="button"
                      className="ob-text-btn"
                      disabled={checkingPrice}
                      onClick={() => void handleCheckPriceNow()}
                    >
                      <IconRefresh size={12} />
                      {checkingPrice ? t('Checking…') : t('Check price now')}
                    </button>
                  )}
                </div>
              )}

              {checkPriceError && (
                <div role="alert" style={{ fontSize: 12, color: 'var(--ob-danger)' }}>
                  {checkPriceError}
                </div>
              )}

              {onSetTargetPrice && (
                <form noValidate onSubmit={handleSaveTargetPrice} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <label
                      className="ob-label"
                      htmlFor="ob-target-price"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                    >
                      <IconBell size={12.5} />
                      <span>{t('Alert below')} ({item.currency})</span>
                    </label>
                    {priceSummary.hitTargetPrice && !hasSparkline && (
                      <span className="ob-sparkline-badge" data-tone="success">
                        {t('Target reached')}
                      </span>
                    )}
                  </div>
                  <div className="ob-target-row">
                    <input
                      id="ob-target-price"
                      className="ob-input ob-tabular"
                      inputMode="decimal"
                      placeholder={t('Target price')}
                      value={targetDraft}
                      onChange={(e) => {
                        setTargetDraft(e.target.value);
                        setTargetError(null);
                      }}
                    />
                    <button
                      type="submit"
                      className="ob-btn ob-btn-secondary ob-btn-small"
                      disabled={targetDraft.trim() === targetMinorToInput(item.targetPriceMinor, item.currency)}
                    >
                      {t('Save')}
                    </button>
                    {item.targetPriceMinor && item.targetPriceMinor > 0 && (
                      <button
                        type="button"
                        className="ob-text-btn"
                        onClick={() => {
                          setTargetDraft('');
                          setTargetError(null);
                          onSetTargetPrice(item, undefined);
                        }}
                      >
                        {t('Remove')}
                      </button>
                    )}
                  </div>
                  {targetError && (
                    <div role="alert" style={{ fontSize: 12, color: 'var(--ob-danger)' }}>
                      {targetError}
                    </div>
                  )}
                </form>
              )}
            </section>
          )}

          {/* Alternate Store Price Comparison */}
          <section className="ob-panel">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 }}>
              <h3 className="ob-panel-title" style={{ margin: 0 }}>{t('Compare elsewhere')}</h3>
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
                          {saved > 0 ? t('Save {amount} · exact match', { amount: formatMoney(saved, displayCurrency) }) : t('Verified match')}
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
                            {t('Switch')}
                          </button>
                        )}
                        {safeOfferUrl && (
                          <a
                            href={safeOfferUrl}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={t('Open {store} listing', { store: offer.merchant })}
                            className="ob-offer-link"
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
                {t('Not counted as cheaper:')}{' '}
                {excludedOffers.map((o) => `${o.merchant} (${t(MATCH_LABELS[o.matchStatus] ?? 'price not checked')})`).join(', ')}.
              </div>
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
            <div style={{ marginTop: 10, fontSize: 11.5, color: 'var(--ob-muted)' }}>{t('Each link searches that store for this product.')}</div>
          </section>

          {/* Skincare / Beauty Actives & Conflicts — strictly gated on beauty categories or detected actives */}
          {showIngredientsSection && (
            <section className="ob-panel">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
                <h3 className="ob-panel-title" style={{ margin: 0 }}>{t('Ingredients & routine')}</h3>
                {item.gtin && onFetchInci && (
                  <button type="button" className="ob-text-btn" disabled={fetchingInci} onClick={handleFetchInci}>
                    {fetchingInci ? t('Looking…') : t('Find ingredients')}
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
                      {formatActiveLabel(k)}
                    </span>
                  ))}
                </div>
              ) : (
                <div style={{ fontSize: 12, color: 'var(--ob-muted)', marginBottom: 8 }}>
                  {t('No key ingredients found on the label.')}
                </div>
              )}

              {itemConflicts.map((c) => (
                <div
                  key={c.id}
                  className="ob-note-strip"
                  data-tone={c.severity === 'compatible' ? 'success' : 'accent'}
                  style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 3, marginTop: 8 }}
                >
                  <strong style={{ fontSize: 12 }}>{translateConflictText(c, 'title')}</strong>
                  <span style={{ fontWeight: 400, opacity: 0.92 }}>{translateConflictText(c, 'detail')}</span>
                </div>
              ))}

              {inciError && (
                <div role="alert" style={{ fontSize: 12, color: 'var(--ob-danger)', marginTop: 8 }}>{inciError}</div>
              )}

              {item.ingredientsRaw && (
                <details style={{ marginTop: 10 }}>
                  <summary style={{ fontSize: 11.5, color: 'var(--ob-muted)', cursor: 'pointer' }}>
                    {t('Full ingredient list')}
                  </summary>
                  <p style={{ fontSize: 11.5, color: 'var(--ob-ink-soft)', lineHeight: 1.5, margin: '6px 0 0' }}>
                    {item.ingredientsRaw}
                  </p>
                </details>
              )}
              <div style={{ fontSize: 11, color: 'var(--ob-faint)', marginTop: 10 }}>
                {t('General ingredient reference, not medical advice.')}
              </div>
            </section>
          )}

          {/* Material / Fabric + Cost Per Wear (Cost-per-wear hidden when price is missing) */}
          {showValuePanel && (
            <section className="ob-panel">
              <h3 className="ob-panel-title">{t('Value breakdown')}</h3>
              {item.fabric && (
                <div
                  style={{
                    padding: '9px 11px',
                    borderRadius: 10,
                    background: item.fabric.note ? 'var(--ob-accent-soft)' : 'var(--ob-bg)',
                    border: `1px solid ${item.fabric.note ? 'var(--ob-accent-line)' : 'var(--ob-border)'}`,
                    marginBottom: priceMissing ? 0 : 12,
                    fontSize: 12.5,
                  }}
                >
                  <div style={{ fontWeight: 600, color: item.fabric.note ? 'var(--ob-accent)' : 'var(--ob-ink)' }}>
                    {item.fabric.raw}
                  </div>
                  {item.fabric.note && (
                    <div style={{ fontSize: 11.5, color: 'var(--ob-accent)', marginTop: 2 }}>
                      {translateFabricNote(item.fabric.note)}
                    </div>
                  )}
                </div>
              )}

              {!priceMissing && (
                <>
                  <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 6 }}>
                    <span style={{ fontSize: 12.5, color: 'var(--ob-ink-soft)' }}>
                      {t(isConsumable ? 'Estimated uses' : 'Estimated wears')}
                    </span>
                    <span className="ob-tabular" style={{ fontSize: 13, fontWeight: 600 }}>
                      {formatMoney(cpwMinor, displayCurrency)} / {t(isConsumable ? 'use' : 'wear')}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={120}
                    step={5}
                    value={item.estimatedWears || 30}
                    aria-label={t('Estimated wears or uses')}
                    style={{ width: '100%', accentColor: 'var(--ob-accent)' }}
                    onChange={(e) => onUpdateWears(item.id, Number(e.target.value))}
                  />
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--ob-faint)', marginTop: 2 }}>
                    <span>5</span>
                    <span>
                      {t(isConsumable ? '{n} use|{n} uses' : '{n} wear|{n} wears', { n: item.estimatedWears || 30 })}
                    </span>
                    <span>120</span>
                  </div>
                </>
              )}
            </section>
          )}

          {!priceMissing && <EditDetails item={item} onSave={onUpdateDetails} />}

          {/* Actions */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {safeHttpUrl(item.productUrl) && !isPlaceholderOrigin(item.productUrl) && !item.isSample && (
              <a
                href={safeHttpUrl(item.productUrl) as string}
                target="_blank"
                rel="noreferrer"
                className="ob-btn ob-btn-primary"
                style={{ width: '100%' }}
              >
                {t('View on {store}', { store: storeName })}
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
                {item.status === 'in_bag' ? t('Save for later') : t('Move to bag')}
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
                <IconCheck size={13} /> {item.status === 'purchased' ? t('Bought') : t('Mark as bought')}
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
                <IconTrash size={12.5} />{' '}{t('Remove from OneBag')}
              </button>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
};
