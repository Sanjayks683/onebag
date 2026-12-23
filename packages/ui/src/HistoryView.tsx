import React, { useState } from 'react';
import {
  convertMinor,
  domainToDisplayName,
  formatMoney,
  getItemLineTotalMinor,
  type CartItemRecord,
  type CurrencyCode,
  type StoreRecord,
} from '@onebag/core';
import { IconBag } from './Icons.tsx';

interface HistoryViewProps {
  bought: CartItemRecord[];
  removed: CartItemRecord[];
  stores: Map<string, StoreRecord>;
  displayCurrency: CurrencyCode;
  onOpen: (item: CartItemRecord) => void;
  onRestore: (item: CartItemRecord) => void;
}

/** Where bought and removed items go, so nothing that leaves the bag is ever just gone. */
export const HistoryView: React.FC<HistoryViewProps> = ({ bought, removed, stores, displayCurrency, onOpen, onRestore }) => {
  const spent = bought.reduce((s, i) => s + convertMinor(getItemLineTotalMinor(i), i.currency, displayCurrency), 0);
  const list = (items: CartItemRecord[], when: (i: CartItemRecord) => number, action: string) => (
    <div className="ob-panel ob-history-list">
      {items.map((item) => (
        <HistoryRow
          key={item.id}
          item={item}
          storeName={stores.get(item.origin)?.displayName || domainToDisplayName(item.origin)}
          displayCurrency={displayCurrency}
          when={when(item)}
          action={action}
          onOpen={item.deletedAt ? undefined : onOpen}
          onRestore={onRestore}
        />
      ))}
    </div>
  );

  return (
    <div className="ob-history ob-enter">
      <section>
        <div className="ob-section-head">
          <h2 className="ob-serif">Bought</h2>
          {bought.length > 0 && <span className="ob-tabular">{formatMoney(spent, displayCurrency)}</span>}
        </div>
        {bought.length > 0 ? (
          list(bought, (i) => i.updatedAt, 'Move to bag')
        ) : (
          <div className="ob-panel ob-empty-note">Items you mark as bought show up here with what you spent.</div>
        )}
      </section>

      <section>
        <div className="ob-section-head">
          <h2 className="ob-serif">Removed in the last 30 days</h2>
        </div>
        {removed.length > 0 ? (
          list(removed, (i) => i.deletedAt ?? i.updatedAt, 'Put back')
        ) : (
          <div className="ob-panel ob-empty-note">Nothing removed. Anything you or a store takes out of your bag can be put back from here.</div>
        )}
      </section>
    </div>
  );
};

const HistoryRow: React.FC<{
  item: CartItemRecord;
  storeName: string;
  displayCurrency: CurrencyCode;
  when: number;
  action: string;
  onOpen?: (item: CartItemRecord) => void;
  onRestore: (item: CartItemRecord) => void;
}> = ({ item, storeName, displayCurrency, when, action, onOpen, onRestore }) => {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const date = new Date(when).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const meta = [storeName, item.variantLabel, item.quantity > 1 ? `Qty ${item.quantity}` : null, date].filter(Boolean).join(' · ');
  return (
    <article className="ob-history-row">
      <span className="ob-history-thumb">
        {item.imageUrl && failedUrl !== item.imageUrl ? (
          <img src={item.imageUrl} alt="" onError={() => setFailedUrl(item.imageUrl)} />
        ) : (
          <IconBag size={16} />
        )}
      </span>
      <div className="ob-history-text">
        {onOpen ? (
          <button type="button" className="ob-item-title" onClick={() => onOpen(item)}>
            {item.title}
          </button>
        ) : (
          <span className="ob-item-title" data-static="true">{item.title}</span>
        )}
        <div className="ob-item-meta">{meta}</div>
      </div>
      <span className="ob-price">{formatMoney(convertMinor(getItemLineTotalMinor(item), item.currency, displayCurrency), displayCurrency)}</span>
      <button type="button" className="ob-btn ob-btn-secondary ob-btn-small" aria-label={`${action}: ${item.title}`} onClick={() => onRestore(item)}>
        {action}
      </button>
    </article>
  );
};
