import React, { useMemo, useState } from 'react';
import {
  dateLocale,
  convertMinor,
  domainToDisplayName,
  formatMoney,
  getItemLineTotalMinor,
  type CartItemRecord,
  type CurrencyCode,
  type StoreRecord,
  t,
} from '@onebag/core';
import { IconBag, IconSearch, IconTrash } from './Icons.tsx';
import { ReturnControl } from './ReturnControl.tsx';

export interface HistoryViewProps {
  bought: CartItemRecord[];
  removed: CartItemRecord[];
  stores: Map<string, StoreRecord>;
  displayCurrency: CurrencyCode;
  onOpen: (item: CartItemRecord) => void;
  onRestore: (item: CartItemRecord) => void;
  onSetReturnBy: (id: string, returnBy: number | null) => void;
  onPermanentDelete?: (item: CartItemRecord) => void;
  onExportBoughtCsv?: () => Promise<void> | void;
}

function monthKeyOf(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function monthLabelOf(key: string): string {
  const [y, m] = key.split('-').map(Number);
  if (!y || !m) return key;
  return new Date(y, m - 1, 15).toLocaleDateString(dateLocale(), { month: 'short', year: 'numeric' });
}

/** Where bought and removed items go, so nothing that leaves the bag is ever just gone. */
export const HistoryView: React.FC<HistoryViewProps> = ({
  bought,
  removed,
  stores,
  displayCurrency,
  onOpen,
  onRestore,
  onSetReturnBy,
  onPermanentDelete,
  onExportBoughtCsv,
}) => {
  const [query, setQuery] = useState('');
  const [monthFilter, setMonthFilter] = useState<string>('all');

  const showFilters = bought.length >= 4 || removed.length >= 4 || bought.length + removed.length >= 4;

  const months = useMemo(() => {
    const keys = new Set<string>();
    for (const i of bought) keys.add(monthKeyOf(i.boughtAt ?? i.updatedAt));
    for (const i of removed) keys.add(monthKeyOf(i.deletedAt ?? i.updatedAt));
    return Array.from(keys).sort((a, b) => b.localeCompare(a));
  }, [bought, removed]);

  const activeMonth = monthFilter !== 'all' && !months.includes(monthFilter) ? 'all' : monthFilter;
  const q = query.trim().toLowerCase();

  const matches = (item: CartItemRecord, whenTs: number): boolean => {
    if (activeMonth !== 'all' && monthKeyOf(whenTs) !== activeMonth) return false;
    if (!q) return true;
    const storeName = stores.get(item.origin)?.displayName || domainToDisplayName(item.origin);
    return (
      item.title.toLowerCase().includes(q) ||
      storeName.toLowerCase().includes(q) ||
      (item.brand?.toLowerCase().includes(q) ?? false) ||
      (item.variantLabel?.toLowerCase().includes(q) ?? false) ||
      (item.note?.toLowerCase().includes(q) ?? false)
    );
  };

  const filteredBought = useMemo(
    () => bought.filter((i) => matches(i, i.boughtAt ?? i.updatedAt)),
    [bought, activeMonth, q, stores],
  );
  const filteredRemoved = useMemo(
    () => removed.filter((i) => matches(i, i.deletedAt ?? i.updatedAt)),
    [removed, activeMonth, q, stores],
  );

  const hasActiveFilter = Boolean(q) || activeMonth !== 'all';
  const spent = filteredBought.reduce(
    (s, i) => s + convertMinor(getItemLineTotalMinor(i), i.currency, displayCurrency),
    0,
  );

  const list = (
    items: CartItemRecord[],
    when: (i: CartItemRecord) => number,
    action: string,
    isRemovedList: boolean,
  ) => (
    <div className="ob-panel ob-history-list">
      {items.map((item) => (
        <HistoryRow
          key={item.id}
          item={item}
          storeName={stores.get(item.origin)?.displayName || domainToDisplayName(item.origin)}
          storeDays={stores.get(item.origin)?.returnDays}
          displayCurrency={displayCurrency}
          when={when(item)}
          action={action}
          onOpen={item.deletedAt ? undefined : onOpen}
          onRestore={onRestore}
          onSetReturnBy={item.deletedAt ? undefined : onSetReturnBy}
          onPermanentDelete={isRemovedList ? onPermanentDelete : undefined}
        />
      ))}
    </div>
  );

  return (
    <div className="ob-history ob-enter">
      {showFilters && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="ob-search" style={{ maxWidth: 360, flex: 'none' }}>
            <span
              style={{
                position: 'absolute',
                left: 11,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--ob-muted)',
                pointerEvents: 'none',
                display: 'inline-flex',
              }}
              aria-hidden="true"
            >
              <IconSearch size={14} />
            </span>
            <input
              type="search"
              className="ob-input"
              style={{ paddingLeft: 32 }}
              aria-label={t('Filter products')}
              placeholder={t('Filter products…')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {months.length > 0 && (
            <div className="ob-scroll-x" role="group" aria-label={t('Filter by month')}>
              <button
                type="button"
                className="ob-chip"
                aria-pressed={activeMonth === 'all'}
                data-active={activeMonth === 'all' ? 'true' : 'false'}
                onClick={() => setMonthFilter('all')}
              >
                {t('All')}
              </button>
              {months.map((m) => (
                <button
                  key={m}
                  type="button"
                  className="ob-chip"
                  aria-pressed={activeMonth === m}
                  data-active={activeMonth === m ? 'true' : 'false'}
                  onClick={() => setMonthFilter(m)}
                >
                  {monthLabelOf(m)}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {hasActiveFilter && filteredBought.length === 0 && filteredRemoved.length === 0 ? (
        <div className="ob-panel ob-empty-note" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <span>{t('No items match that filter.')}</span>
          <button
            type="button"
            className="ob-btn ob-btn-secondary ob-btn-small"
            onClick={() => {
              setQuery('');
              setMonthFilter('all');
            }}
          >
            {t('Reset filters')}
          </button>
        </div>
      ) : (
        <>
          <section>
            <div className="ob-section-head">
              <h2 className="ob-serif">{t('Bought')}</h2>
              {((filteredBought.length > 0 && spent > 0) || (bought.length > 0 && onExportBoughtCsv)) && (
                <div className="ob-section-head-end">
                  {filteredBought.length > 0 && spent > 0 && (
                    <span className="ob-tabular">{formatMoney(spent, displayCurrency)}</span>
                  )}
                  {bought.length > 0 && onExportBoughtCsv && (
                    <button
                      type="button"
                      className="ob-btn ob-btn-secondary ob-btn-small"
                      aria-label={t('Export bought history (CSV)')}
                      onClick={() => void onExportBoughtCsv()}
                    >
                      {t('Export CSV')}
                    </button>
                  )}
                </div>
              )}
            </div>
            {filteredBought.length > 0 ? (
              list(filteredBought, (i) => i.boughtAt ?? i.updatedAt, t('Move to bag'), false)
            ) : (
              <div className="ob-panel ob-empty-note">
                {hasActiveFilter
                  ? t('No items match that filter.')
                  : t('Items you mark as bought show up here with what you spent.')}
              </div>
            )}
          </section>

          <section>
            <div className="ob-section-head">
              <h2 className="ob-serif">{t('Removed in the last 30 days')}</h2>
            </div>
            {filteredRemoved.length > 0 ? (
              list(filteredRemoved, (i) => i.deletedAt ?? i.updatedAt, t('Put back'), true)
            ) : (
              <div className="ob-panel ob-empty-note">
                {hasActiveFilter
                  ? t('No items match that filter.')
                  : t('Nothing removed. Anything you or a store takes out of your bag can be put back from here.')}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
};

const HistoryRow: React.FC<{
  item: CartItemRecord;
  storeName: string;
  storeDays?: number;
  displayCurrency: CurrencyCode;
  when: number;
  action: string;
  onOpen?: (item: CartItemRecord) => void;
  onRestore: (item: CartItemRecord) => void;
  onSetReturnBy?: (id: string, returnBy: number | null) => void;
  onPermanentDelete?: (item: CartItemRecord) => void;
}> = ({
  item,
  storeName,
  storeDays,
  displayCurrency,
  when,
  action,
  onOpen,
  onRestore,
  onSetReturnBy,
  onPermanentDelete,
}) => {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const date = new Date(when).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' });
  const meta = [storeName, item.variantLabel, item.quantity > 1 ? t('Qty {n}', { n: item.quantity }) : null, date].filter(Boolean).join(' · ');
  const lineMinor = convertMinor(getItemLineTotalMinor(item), item.currency, displayCurrency);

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
        {onSetReturnBy && <ReturnControl item={item} storeDays={storeDays} onSetReturnBy={onSetReturnBy} />}
      </div>
      <span className="ob-price">{lineMinor > 0 ? formatMoney(lineMinor, displayCurrency) : '—'}</span>
      <div className="ob-history-actions">
        <button
          type="button"
          className="ob-btn ob-btn-secondary ob-btn-small"
          aria-label={`${action}: ${item.title}`}
          onClick={() => onRestore(item)}
        >
          {action}
        </button>
        {onPermanentDelete && (
          <button
            type="button"
            className="ob-icon-btn"
            style={{ width: 30, height: 30 }}
            aria-label={t('Remove {title}', { title: item.title })}
            title={t('Remove')}
            onClick={() => onPermanentDelete(item)}
          >
            <IconTrash size={13} />
          </button>
        )}
      </div>
    </article>
  );
};
