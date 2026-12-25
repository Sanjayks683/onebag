import React from 'react';
import { domainToDisplayName, isPlaceholderOrigin, isReturnDue, safeHttpUrl, t, type CartItemRecord, type StoreRecord } from '@onebag/core';
import { returnText } from '@onebag/ui';

interface ReturnsDueProps {
  bought: CartItemRecord[];
  stores: Map<string, StoreRecord>;
  onKeep: (id: string) => void;
}

/** Things that can be sent back for only a few more days. */
export const ReturnsDue: React.FC<ReturnsDueProps> = ({ bought, stores, onKeep }) => {
  const due = bought.filter((i) => isReturnDue(i)).sort((a, b) => a.returnBy! - b.returnBy!);
  if (due.length === 0) return null;
  return (
    <section className="ob-store-offer" style={{ flexDirection: 'column', gap: 10 }} aria-label={t('Returns')}>
      {due.slice(0, 3).map((item) => {
        const link = isPlaceholderOrigin(item.origin) ? null : safeHttpUrl(item.origin);
        return (
          <div key={item.id}>
            <div style={{ fontSize: 13.5, fontWeight: 600 }}>{returnText(item)}</div>
            <div style={{ fontSize: 12.5, color: 'var(--ob-muted)', marginTop: 2 }}>
              {item.title} · {stores.get(item.origin)?.displayName || domainToDisplayName(item.origin)}
            </div>
            <div style={{ display: 'flex', gap: 14, marginTop: 7 }}>
              {link && (
                <a className="ob-text-btn" href={link} target="_blank" rel="noreferrer">
                  {t('Go to the store')}
                </a>
              )}
              <button type="button" className="ob-text-btn" onClick={() => onKeep(item.id)}>
                {t('Keeping it')}
              </button>
            </div>
          </div>
        );
      })}
    </section>
  );
};

/** Asked once, when there is something to watch: this makes OneBag contact stores by itself. */
export const PriceWatchOffer: React.FC<{ onAnswer: (yes: boolean) => void }> = ({ onAnswer }) => (
  <section className="ob-store-offer" style={{ flexDirection: 'column' }} aria-label={t('Price drops')}>
    <div style={{ fontSize: 13.5, fontWeight: 600 }}>{t('Hear when these get cheaper?')}</div>
    <div style={{ fontSize: 12.5, color: 'var(--ob-muted)', marginTop: 2, lineHeight: 1.45 }}>
      {t("About once a day, OneBag opens the product's page in the background to see its price.")}
    </div>
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 10 }}>
      <button type="button" className="ob-btn ob-btn-primary" style={{ padding: '8px 14px', fontSize: 12.5 }} onClick={() => onAnswer(true)}>
        {t('Yes, tell me')}
      </button>
      <button type="button" className="ob-text-btn" onClick={() => onAnswer(false)}>
        {t('No thanks')}
      </button>
    </div>
  </section>
);
