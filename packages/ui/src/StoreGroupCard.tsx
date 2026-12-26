import React, { useEffect, useRef, useState } from 'react';
import {
  convertMinor,
  currencySymbol,
  domainToDisplayName,
  formatMoney,
  getItemLineTotalMinor,
  getStoreSignature,
  isPlaceholderOrigin,
  minorMultiplier,
  parsePrice,
  safeHttpUrl,
  type CartItemRecord,
  type CurrencyCode,
  type StoreRecord,
  t,
} from '@onebag/core';
import { IconArrowUpRight, IconCheck, IconChevronDown, IconPause, IconTag, IconTrash } from './Icons.tsx';
import { StoreLogoTile } from './StoreLogoTile.tsx';
import { CartItemRow } from './CartItemRow.tsx';
import { FreeShippingBar, PromoCodePill, computeFreeShippingStatus } from './StoreExtras.tsx';
import { SlideList } from './motion.tsx';

export interface StoreMetaPatch {
  promoCode?: string | null;
  freeShippingThresholdMinor?: number | null;
  freeShippingCurrency?: string | null;
}

export interface StoreGroupCardProps {
  origin: string;
  cardId?: string;
  store?: StoreRecord;
  items: CartItemRecord[];
  displayCurrency: CurrencyCode;
  compact?: boolean;
  index?: number;
  conflictItemIds: Set<string>;
  onQtyChange: (id: string, nextQty: number) => void;
  onVariantQtyChange?: (id: string, variantLabel: string, nextQty: number) => void;
  onOpenInsights: (item: CartItemRecord) => void;
  onSaveToggle: (id: string) => void;
  onQuickSave?: (item: CartItemRecord) => void;
  onMarkStoreBought: (origin: string) => void;
  onClearStore: (origin: string) => void;
  onIgnoreStore?: (origin: string) => void;
  onUpdateStoreMeta?: (origin: string, patch: StoreMetaPatch) => void;
}

function thresholdMinorToInput(minor: number | null | undefined, currency: string): string {
  if (!minor || minor <= 0) return '';
  const mult = minorMultiplier(currency);
  const decimals = mult === 1000 ? 3 : mult === 100 ? 2 : 0;
  return (minor / mult).toFixed(minor % mult === 0 ? 0 : decimals);
}

/** Same props, looking inside `items`: the list is rebuilt on every change even when this store's items are not. */
function sameProps(a: StoreGroupCardProps, b: StoreGroupCardProps): boolean {
  if (a.items.length !== b.items.length || a.items.some((item, i) => item !== b.items[i])) return false;
  const aKeys = Object.keys(a) as Array<keyof StoreGroupCardProps>;
  const bKeys = Object.keys(b) as Array<keyof StoreGroupCardProps>;
  if (aKeys.length !== bKeys.length) return false;
  return bKeys.every((k) => k === 'items' || a[k] === b[k]);
}

export const StoreGroupCard = React.memo<StoreGroupCardProps>(function StoreGroupCard({
  origin,
  cardId,
  store,
  items,
  displayCurrency,
  compact = false,
  index = 0,
  conflictItemIds,
  onQtyChange,
  onVariantQtyChange,
  onOpenInsights,
  onSaveToggle,
  onQuickSave,
  onMarkStoreBought,
  onClearStore,
  onIgnoreStore,
  onUpdateStoreMeta,
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [promoDraft, setPromoDraft] = useState('');
  const [shipDraft, setShipDraft] = useState('');
  const [shipError, setShipError] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const promoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const menu = menuRef.current;
    const menuItems = () => Array.from(menu?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        menu?.querySelector<HTMLElement>('.ob-split-caret')?.focus();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const all = menuItems();
        const at = all.indexOf(document.activeElement as HTMLElement);
        all[(at + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
      } else if (e.key === 'Tab') {
        setMenuOpen(false);
      }
    };
    menuItems()[0]?.focus();
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (editorOpen) {
      promoInputRef.current?.focus();
    }
  }, [editorOpen]);

  const displayName = store?.displayName || domainToDisplayName(origin);
  const sig = getStoreSignature(origin);
  // Items added by hand and the example bag have no site to open or pause
  const byHand = isPlaceholderOrigin(origin) || items.every((i) => i.isSample);
  const host = byHand ? '' : safeHost(origin);
  const cartUrl = byHand ? null : (safeHttpUrl(store?.cartUrl) ?? safeHttpUrl(`${origin}/cart`));

  const totalUnits = items.reduce((s, i) => s + i.quantity, 0);
  const subtotalMinor = items.reduce(
    (s, i) => s + convertMinor(getItemLineTotalMinor(i), i.currency, displayCurrency),
    0,
  );

  const storeCurrency = (items[0]?.currency || displayCurrency).toUpperCase();
  const shipCurrency = (store?.freeShippingCurrency?.trim() || storeCurrency).toUpperCase();
  const promoCode = store?.promoCode?.trim() || '';
  const shippingStatus = computeFreeShippingStatus(store, items, storeCurrency);
  const hasSavedMeta = Boolean(promoCode || (store?.freeShippingThresholdMinor && store.freeShippingThresholdMinor > 0));

  const openEditor = () => {
    setPromoDraft(promoCode);
    setShipDraft(thresholdMinorToInput(store?.freeShippingThresholdMinor, shipCurrency));
    setShipError(null);
    setEditorOpen(true);
  };

  const handleSaveMeta = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onUpdateStoreMeta) return;
    const cleanCode = promoDraft.trim();
    const rawShip = shipDraft.trim();
    let nextThreshold: number | null = null;
    let nextCurrency: string | null = null;

    if (rawShip) {
      const parsed = parsePrice(rawShip, null, shipCurrency);
      if (!parsed || parsed.priceMinor <= 0) {
        setShipError(t('Enter a price above zero, for example 1499.'));
        return;
      }
      nextThreshold = parsed.priceMinor;
      nextCurrency = parsed.currency;
    }

    onUpdateStoreMeta(origin, {
      promoCode: cleanCode || null,
      freeShippingThresholdMinor: nextThreshold,
      freeShippingCurrency: nextThreshold ? nextCurrency : null,
    });
    setShipError(null);
    setEditorOpen(false);
  };

  const handleRemoveMeta = () => {
    if (!onUpdateStoreMeta) return;
    onUpdateStoreMeta(origin, {
      promoCode: null,
      freeShippingThresholdMinor: null,
      freeShippingCurrency: null,
    });
    setShipError(null);
    setEditorOpen(false);
  };

  return (
    <section
      id={cardId ?? `store-card-${encodeURIComponent(origin)}`}
      className="ob-store-card ob-enter"
      data-menu-open={menuOpen ? 'true' : undefined}
      aria-label={t('{store} bag', { store: displayName })}
      style={
        {
          '--store-accent': sig.accent,
          '--store-wash': sig.wash,
          '--store-border': sig.border,
          animationDelay: `${Math.min(index, 6) * 55}ms`,
        } as React.CSSProperties
      }
    >
      <header className="ob-store-head">
        <div className="ob-store-identity">
          <StoreLogoTile
            name={displayName}
            origin={origin}
            logoDataUrl={store?.logoDataUrl ?? null}
            size={compact ? 36 : 42}
          />
          <div style={{ minWidth: 0 }}>
            <div className="ob-store-name">{displayName}</div>
            <div className="ob-store-meta">
              <span>{t('{n} item|{n} items', { n: totalUnits })}</span>
              <span>·</span>
              <span className="ob-tabular" style={{ color: 'var(--ob-ink-soft)', fontWeight: 500 }}>
                {formatMoney(subtotalMinor, displayCurrency)}
              </span>
              {!compact && host && (
                <span className="ob-store-host">
                  <span>·</span>
                  <span>{host}</span>
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="ob-store-actions" ref={menuRef}>
          <div className="ob-split-btn">
            {cartUrl && (
              <a
                href={cartUrl}
                target="_blank"
                rel="noreferrer"
                className="ob-split-main"
                aria-label={t('Open your {store} bag in a new tab', { store: displayName })}
              >
                <span>{compact ? t('Bag') : t('Open Bag')}</span>
                <IconArrowUpRight size={12.5} />
              </a>
            )}
            <button
              type="button"
              className="ob-split-caret"
              aria-label={t('More actions for {store}', { store: displayName })}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              data-solo={cartUrl ? undefined : 'true'}
              onClick={() => setMenuOpen((o) => !o)}
            >
              <IconChevronDown size={13} />
            </button>

            {menuOpen && (
              <div className="ob-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  className="ob-menu-item"
                  onClick={() => {
                    setMenuOpen(false);
                    onMarkStoreBought(origin);
                  }}
                >
                  <IconCheck size={13} />{' '}{t('Mark bought')}
                </button>
                {onUpdateStoreMeta && (
                  <button
                    type="button"
                    role="menuitem"
                    className="ob-menu-item"
                    onClick={() => {
                      setMenuOpen(false);
                      openEditor();
                    }}
                  >
                    <IconTag size={13} />{' '}
                    {promoCode ? t('Edit promo code') : t('Add promo code')}
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  className="ob-menu-item"
                  data-tone="danger"
                  onClick={() => {
                    setMenuOpen(false);
                    onClearStore(origin);
                  }}
                >
                  <IconTrash size={13} />{' '}{t('Remove all items')}
                </button>
                {onIgnoreStore && !byHand && (
                  <button
                    type="button"
                    role="menuitem"
                    className="ob-menu-item"
                    onClick={() => {
                      setMenuOpen(false);
                      onIgnoreStore(origin);
                    }}
                  >
                    <IconPause size={13} />{' '}{t('Pause this site')}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      {editorOpen && onUpdateStoreMeta && (
        <form
          className="ob-promo-editor"
          data-compact={compact ? 'true' : undefined}
          onSubmit={handleSaveMeta}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              setEditorOpen(false);
            }
          }}
        >
          <div className="ob-promo-editor-fields">
            <div className="ob-field">
              <label className="ob-label" htmlFor={`promo-${encodeURIComponent(origin)}`}>
                {t('Promo code')}
              </label>
              <input
                ref={promoInputRef}
                id={`promo-${encodeURIComponent(origin)}`}
                type="text"
                className="ob-input ob-promo-input"
                placeholder="WELCOME15"
                maxLength={40}
                autoComplete="off"
                spellCheck={false}
                value={promoDraft}
                onChange={(e) => setPromoDraft(e.target.value)}
              />
            </div>
            <div className="ob-field">
              <label className="ob-label" htmlFor={`ship-${encodeURIComponent(origin)}`}>
                {t('Free shipping')} ({shipCurrency})
              </label>
              <input
                id={`ship-${encodeURIComponent(origin)}`}
                type="text"
                inputMode="decimal"
                className="ob-input ob-tabular"
                placeholder={`${currencySymbol(shipCurrency)} 999`}
                value={shipDraft}
                onChange={(e) => {
                  setShipDraft(e.target.value);
                  setShipError(null);
                }}
              />
            </div>
          </div>

          {shipError && (
            <span role="alert" className="ob-promo-editor-error">
              {shipError}
            </span>
          )}

          <div className="ob-promo-editor-actions">
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
              <button type="submit" className="ob-btn ob-btn-primary ob-btn-small">
                {t('Save')}
              </button>
              <button
                type="button"
                className="ob-text-btn"
                onClick={() => setEditorOpen(false)}
              >
                {t('Cancel')}
              </button>
            </div>
            {hasSavedMeta && (
              <button
                type="button"
                className="ob-text-btn"
                data-tone="danger"
                onClick={handleRemoveMeta}
              >
                {promoCode && !(store?.freeShippingThresholdMinor && store.freeShippingThresholdMinor > 0)
                  ? t('Remove promo code')
                  : t('Remove')}
              </button>
            )}
          </div>
        </form>
      )}

      {!editorOpen && (promoCode || shippingStatus) && (
        <div className="ob-store-substrip" data-compact={compact ? 'true' : undefined}>
          {shippingStatus ? (
            <FreeShippingBar status={shippingStatus} />
          ) : (
            <span className="ob-promo-label">{t('Promo code')}</span>
          )}
          {promoCode && <PromoCodePill code={promoCode} />}
        </div>
      )}

      <SlideList fadeNew>
        {items.map((item) => (
          <CartItemRow
            key={item.id}
            item={item}
            displayCurrency={displayCurrency}
            compact={compact}
            hasConflict={conflictItemIds.has(item.id)}
            onQtyChange={onQtyChange}
            onVariantQtyChange={onVariantQtyChange}
            onOpenInsights={onOpenInsights}
            onSaveToggle={onSaveToggle}
            onQuickSave={onQuickSave}
          />
        ))}
      </SlideList>
    </section>
  );
}, sameProps);

function safeHost(origin: string): string {
  try {
    return new URL(origin).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}
