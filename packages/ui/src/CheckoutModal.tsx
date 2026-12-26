import React, { useEffect, useRef, useState } from 'react';
import {
  convertMinor,
  domainToDisplayName,
  formatMoney,
  getItemLineTotalMinor,
  isPlaceholderOrigin,
  safeHttpUrl,
  t,
  type CartItemRecord,
  type StoreRecord,
} from '@onebag/core';
import { IconArrowUpRight, IconCheck, IconChecklist, IconClose } from './Icons.tsx';
import { StoreLogoTile } from './StoreLogoTile.tsx';
import { FreeShippingBar, PromoCodePill, computeFreeShippingStatus } from './StoreExtras.tsx';
import { useDialog } from './useDialog.ts';

export interface CheckoutStoreGroup {
  origin: string;
  store: StoreRecord;
  items: CartItemRecord[];
  subtotalMinor: number;
  currency: string;
}

export interface CheckoutModalProps {
  open: boolean;
  groups: CheckoutStoreGroup[];
  displayCurrency: string;
  onOpenStoreBag: (origin: string, cartUrl?: string) => void;
  onMarkStoreBought: (origin: string, returnDays?: number) => void;
  onClose: () => void;
}

/** Guided multi-store checkout checklist that tracks store-by-store completion cleanly during a session. */
export const CheckoutModal: React.FC<CheckoutModalProps> = ({
  open,
  groups,
  displayCurrency,
  onOpenStoreBag,
  onMarkStoreBought,
  onClose,
}) => {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [sessionGroups, setSessionGroups] = useState<CheckoutStoreGroup[]>(groups);
  const [doneOrigins, setDoneOrigins] = useState<Set<string>>(() => new Set());
  const [returnPrefs, setReturnPrefs] = useState<Record<string, boolean>>({});
  const wasOpenRef = useRef(false);

  useDialog(dialogRef, open, onClose);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true;
      setSessionGroups(groups);
      setDoneOrigins(new Set());
      const prefs: Record<string, boolean> = {};
      for (const g of groups) {
        if (g.store.returnDays && g.store.returnDays > 0) {
          prefs[g.origin] = true;
        }
      }
      setReturnPrefs(prefs);
    } else if (!open) {
      wasOpenRef.current = false;
    } else if (open && sessionGroups.length === 0 && groups.length > 0) {
      setSessionGroups(groups);
    }
  }, [open, groups, sessionGroups.length]);

  if (!open) return null;

  // Keep completed stores visible in-place while refreshing live subtotals/items for pending stores
  const liveByOrigin = new Map(groups.map((g) => [g.origin, g]));
  const displayGroups = sessionGroups.map((g) => liveByOrigin.get(g.origin) ?? g);
  const totalCount = displayGroups.length;
  const doneCount = displayGroups.filter((g) => doneOrigins.has(g.origin)).length;
  const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 100;
  const allDone = totalCount > 0 && doneCount >= totalCount;

  const remainingMinor = displayGroups.reduce((sum, g) => {
    if (doneOrigins.has(g.origin)) return sum;
    return sum + convertMinor(g.subtotalMinor, g.currency, displayCurrency);
  }, 0);

  return (
    <div
      ref={dialogRef}
      className="ob-backdrop ob-backdrop-center"
      role="dialog"
      aria-modal="true"
      aria-label={t('Checkout checklist')}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ob-checkout-modal">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 9 }}>
            <IconChecklist size={18} />
            <h2 className="ob-serif" style={{ margin: 0, fontSize: 22, fontWeight: 500 }}>
              {t('Checkout checklist')}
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

        {totalCount > 0 && (
          <div className="ob-checkout-progress">
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ fontWeight: 600, color: allDone ? 'var(--ob-success)' : 'var(--ob-ink)' }}>
                {allDone ? t('All checked out') : `${doneCount} / ${totalCount} · ${t('{n} store|{n} stores', { n: totalCount })}`}
              </span>
              <span className="ob-tabular" style={{ fontSize: 12, color: 'var(--ob-muted)' }}>
                {pct}%
              </span>
            </div>
            <div
              className="ob-budget-track"
              role="progressbar"
              aria-label={t('Checkout checklist')}
              aria-valuenow={pct}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className="ob-budget-fill"
                style={{ width: `${pct}%`, background: allDone ? 'var(--ob-success)' : 'var(--ob-accent)' }}
              />
            </div>
          </div>
        )}

        {allDone ? (
          <div
            className="ob-panel"
            style={{
              textAlign: 'center',
              padding: '28px 20px',
              background: 'var(--ob-success-soft)',
              borderColor: 'var(--ob-success-line)',
            }}
          >
            <div
              style={{
                width: 40,
                height: 40,
                borderRadius: 999,
                margin: '0 auto 10px',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'var(--ob-success)',
                color: 'var(--ob-accent-on)',
              }}
            >
              <IconCheck size={18} />
            </div>
            <h3 className="ob-serif" style={{ margin: 0, fontSize: 21, fontWeight: 500, color: 'var(--ob-ink)' }}>
              {t('All checked out')}
            </h3>
            <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--ob-muted)' }}>
              {t('Marked {n} item as bought|Marked {n} items as bought', {
                n: displayGroups.reduce((sum, g) => sum + g.items.reduce((s, i) => s + i.quantity, 0), 0),
              })}
            </p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {displayGroups.map((group) => {
              const done = doneOrigins.has(group.origin);
              const storeName = group.store.displayName || domainToDisplayName(group.origin);
              const units = group.items.reduce((sum, i) => sum + i.quantity, 0);
              const displaySubtotal = convertMinor(group.subtotalMinor, group.currency, displayCurrency);
              const byHand = isPlaceholderOrigin(group.origin) || group.items.every((i) => i.isSample);
              const cartUrl = byHand
                ? undefined
                : (safeHttpUrl(group.store.cartUrl) ?? safeHttpUrl(`${group.origin}/cart`) ?? undefined);
              const returnDays = group.store.returnDays && group.store.returnDays > 0 ? group.store.returnDays : null;
              const useReturnReminder = returnDays !== null ? (returnPrefs[group.origin] ?? true) : false;
              const previewItems = group.items.slice(0, 4);
              const extraCount = Math.max(0, group.items.length - previewItems.length);
              const promoCode = group.store.promoCode?.trim() || '';
              const shippingStatus = computeFreeShippingStatus(
                group.store,
                group.items,
                group.currency || displayCurrency,
                group.subtotalMinor,
              );

              return (
                <section
                  key={group.origin}
                  className={`ob-checkout-store${done ? ' ob-checkout-store-done' : ''}`}
                  data-done={done ? 'true' : undefined}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                      <StoreLogoTile
                        name={storeName}
                        origin={group.origin}
                        logoDataUrl={group.store.logoDataUrl}
                        size={32}
                      />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ob-ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {storeName}
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--ob-muted)' }}>
                          {t('{n} item|{n} items', { n: units })}
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                      <span className="ob-tabular" style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--ob-ink)' }}>
                        {displaySubtotal > 0 ? formatMoney(displaySubtotal, displayCurrency) : '—'}
                      </span>
                      {done && (
                        <span className="ob-sparkline-badge" data-tone="success">
                          <IconCheck size={11} /> {t('Bought')}
                        </span>
                      )}
                    </div>
                  </div>

                  {!done && (
                    <>
                      <div className="ob-checkout-items">
                        {previewItems.map((item) => {
                          const itemMinor = convertMinor(getItemLineTotalMinor(item), item.currency, displayCurrency);
                          return (
                            <div
                              key={item.id}
                              style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10 }}
                            >
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {item.title}
                                {item.quantity > 1 ? ` ×${item.quantity}` : ''}
                              </span>
                              <span className="ob-tabular" style={{ flexShrink: 0, color: 'var(--ob-muted)' }}>
                                {itemMinor > 0 ? formatMoney(itemMinor, displayCurrency) : '—'}
                              </span>
                            </div>
                          );
                        })}
                        {extraCount > 0 && (
                          <div style={{ fontSize: 11.5, color: 'var(--ob-muted)' }}>
                            +{t('{n} item|{n} items', { n: extraCount })}
                          </div>
                        )}
                      </div>

                      {shippingStatus && <FreeShippingBar status={shippingStatus} />}

                      {returnDays !== null && (
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--ob-muted)', cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            checked={useReturnReminder}
                            onChange={(e) =>
                              setReturnPrefs((prev) => ({
                                ...prev,
                                [group.origin]: e.target.checked,
                              }))
                            }
                          />
                          <span>{t('Set {n}d return reminder', { n: returnDays })}</span>
                        </label>
                      )}

                      <div className="ob-checkout-actions">
                        {promoCode && <PromoCodePill code={promoCode} />}
                        <div className="ob-checkout-actions-end">
                          {cartUrl && (
                            <button
                              type="button"
                              className="ob-btn ob-btn-secondary ob-btn-small"
                              onClick={() => onOpenStoreBag(group.origin, cartUrl)}
                            >
                              {t('Open Bag')}
                              <IconArrowUpRight size={12} className="ob-arrow-diag" />
                            </button>
                          )}
                          <button
                            type="button"
                            className="ob-btn ob-btn-primary ob-btn-small"
                            onClick={() => {
                              const chosenDays = returnDays !== null && useReturnReminder ? returnDays : undefined;
                              setDoneOrigins((prev) => {
                                const next = new Set(prev);
                                next.add(group.origin);
                                return next;
                              });
                              onMarkStoreBought(group.origin, chosenDays);
                            }}
                          >
                            <IconCheck size={12.5} />
                            {t('Mark store bought')}
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </section>
              );
            })}
          </div>
        )}

        <footer className="ob-checkout-footer">
          <div>
            <span style={{ color: 'var(--ob-muted)', fontSize: 12.5, marginRight: 8 }}>
              {t('Remaining')}:
            </span>
            <strong className="ob-tabular" style={{ fontSize: 15 }}>
              {formatMoney(remainingMinor, displayCurrency)}
            </strong>
          </div>
          <button
            type="button"
            className={allDone ? 'ob-btn ob-btn-primary ob-btn-small' : 'ob-btn ob-btn-secondary ob-btn-small'}
            onClick={onClose}
          >
            {allDone ? t('OK') : t('Close')}
          </button>
        </footer>
      </div>
    </div>
  );
};
