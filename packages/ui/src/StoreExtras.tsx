import React, { useEffect, useRef, useState } from 'react';
import {
  convertMinor,
  formatMoney,
  getItemLineTotalMinor,
  t,
  type CartItemRecord,
  type StoreRecord,
} from '@onebag/core';
import { IconCheck, IconCopy } from './Icons.tsx';

export interface FreeShippingStatus {
  thresholdMinor: number;
  subtotalMinor: number;
  remainingMinor: number;
  currency: string;
  unlocked: boolean;
  pct: number;
}

/**
 * Compute free-shipping threshold progress in the store's shipping currency (converting item prices via active FX rates).
 */
export function computeFreeShippingStatus(
  store: StoreRecord | undefined,
  items: CartItemRecord[],
  fallbackCurrency: string,
  fallbackSubtotalMinor?: number,
): FreeShippingStatus | null {
  const thresholdMinor = store?.freeShippingThresholdMinor;
  if (!thresholdMinor || thresholdMinor <= 0) return null;

  const storeCurrency = (items[0]?.currency || fallbackCurrency || 'INR').toUpperCase();
  const currency = (store.freeShippingCurrency?.trim() || storeCurrency).toUpperCase();

  const subtotalMinor =
    items.length > 0
      ? items.reduce((sum, item) => sum + convertMinor(getItemLineTotalMinor(item), item.currency, currency), 0)
      : convertMinor(fallbackSubtotalMinor ?? 0, fallbackCurrency || currency, currency);

  const remainingMinor = Math.max(0, thresholdMinor - subtotalMinor);
  const unlocked = remainingMinor <= 0;
  const pct = unlocked ? 100 : Math.min(100, Math.max(0, Math.round((subtotalMinor / thresholdMinor) * 100)));

  return {
    thresholdMinor,
    subtotalMinor,
    remainingMinor,
    currency,
    unlocked,
    pct,
  };
}

export interface PromoCodePillProps {
  code: string;
  className?: string;
}

/** Tactile 1-click monospace promo code pill that copies to clipboard and flashes confirmation for 2 seconds. */
export const PromoCodePill: React.FC<PromoCodePillProps> = ({ code, className }) => {
  const clean = code.trim();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    setCopied(false);
  }, [clean]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  if (!clean) return null;

  const handleCopy = async () => {
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(clean);
        ok = true;
      }
    } catch {
      ok = false;
    }

    if (!ok && typeof document !== 'undefined') {
      try {
        const ta = document.createElement('textarea');
        ta.value = clean;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        // Ignore clipboard denial in restricted environments
      }
    }

    setCopied(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, 2000);
  };

  return (
    <button
      type="button"
      className={className ? `ob-promo-pill ${className}` : 'ob-promo-pill'}
      data-copied={copied ? 'true' : undefined}
      title={copied ? t('Promo code copied') : t('Copy code')}
      aria-label={copied ? t('Promo code copied') : `${t('Copy code')}: ${clean}`}
      onClick={() => void handleCopy()}
    >
      {copied ? (
        <>
          <IconCheck size={11.5} />
          <span>{t('Promo code copied')}</span>
        </>
      ) : (
        <>
          <span className="ob-promo-pill-code">{clean}</span>
          <IconCopy size={11.5} />
        </>
      )}
    </button>
  );
};

export interface FreeShippingBarProps {
  status: FreeShippingStatus;
}

/** Ultra-clean 1-line free-shipping progress bar or calm emerald unlocked indicator. */
export const FreeShippingBar: React.FC<FreeShippingBarProps> = ({ status }) => {
  const label = status.unlocked
    ? t('Free shipping unlocked')
    : t('Add {amount} more for free shipping', {
        amount: formatMoney(status.remainingMinor, status.currency),
      });

  return (
    <div className="ob-shipping-bar" data-unlocked={status.unlocked ? 'true' : undefined}>
      <span className="ob-shipping-caption">
        {status.unlocked && <IconCheck size={12} />}
        <span>{label}</span>
      </span>
      {!status.unlocked && (
        <div
          className="ob-shipping-track"
          role="progressbar"
          aria-label={label}
          aria-valuenow={status.pct}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div className="ob-shipping-fill" style={{ width: `${status.pct}%` }} />
        </div>
      )}
    </div>
  );
};
