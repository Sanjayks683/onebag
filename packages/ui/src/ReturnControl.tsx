import React, { useState } from 'react';
import { REMIND_DAYS, dateLocale, daysToReturn, returnDeadline, t, type CartItemRecord } from '@onebag/core';

interface ReturnControlProps {
  item: CartItemRecord;
  /** How long the store takes things back, when its pages say so. Only a suggestion. */
  storeDays?: number;
  onSetReturnBy: (id: string, returnBy: number | null) => void;
}

const toInput = (time: number): string => {
  const d = new Date(time);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** How long there is left, in words. */
export function returnText(item: CartItemRecord): string | null {
  const days = daysToReturn(item);
  if (days === null || days < 0) return null;
  if (days === 0) return t('Last day to return');
  return days <= REMIND_DAYS
    ? t('{n} day left to return|{n} days left to return', { n: days })
    : t('Return by {date}', { date: new Date(item.returnBy!).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' }) });
}

/** On something bought: a reminder to return it, which only exists once the shopper sets it. */
export const ReturnControl: React.FC<ReturnControlProps> = ({ item, storeDays, onSetReturnBy }) => {
  const [draft, setDraft] = useState<string | null>(null);
  const days = daysToReturn(item);
  const expired = Boolean(item.returnBy) && days !== null && days < 0;
  const text = returnText(item);
  const soon = days !== null && days >= 0 && days <= REMIND_DAYS;
  const suggested = storeDays ? returnDeadline(item.boughtAt ?? item.updatedAt, storeDays) : 0;
  const open = () => setDraft(item.returnBy ? toInput(item.returnBy) : suggested > Date.now() ? toInput(suggested) : '');

  if (draft !== null) {
    // Midday, so the day stays the same whatever the clock does
    const time = draft.length === 10 ? new Date(`${draft}T12:00`).getTime() : Number.NaN;
    const valid = Number.isFinite(time) && draft >= toInput(Date.now());
    return (
      <form
        className="ob-return-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          onSetReturnBy(item.id, time);
          setDraft(null);
        }}
      >
        <label className="ob-return-row" style={{ margin: 0 }}>
          {t('Last day to return')}
          <input type="date" className="ob-input" min={toInput(Date.now())} value={draft} autoFocus onChange={(e) => setDraft(e.target.value)} />
        </label>
        <button type="submit" className="ob-btn ob-btn-secondary" style={{ padding: '4px 10px', fontSize: 12 }} disabled={!valid}>
          {t('Set reminder')}
        </button>
        <button type="button" className="ob-text-btn" onClick={() => setDraft(null)}>
          {t('Cancel')}
        </button>
        {storeDays && !item.returnBy ? (
          <span className="ob-return-chip">
            {storeDays === 1
              ? t('This store takes things back for {n} day.|This store takes things back for {n} days.', { n: storeDays })
              : t('This store takes things back for {n} days.', { n: storeDays })}
          </span>
        ) : null}
      </form>
    );
  }
  return (
    <span className="ob-return-row">
      {expired ? (
        <>
          <span className="ob-return-chip">{t('Return window ended')}</span>
          <button type="button" className="ob-text-btn" onClick={() => onSetReturnBy(item.id, null)}>
            {t('Remove reminder')}
          </button>
        </>
      ) : text ? (
        <>
          <span className="ob-return-chip" data-soon={soon ? 'true' : undefined}>{text}</span>
          <button type="button" className="ob-text-btn" onClick={open}>
            {t('Change')}
          </button>
          <button type="button" className="ob-text-btn" onClick={() => onSetReturnBy(item.id, null)}>
            {t('Remove reminder')}
          </button>
        </>
      ) : (
        <button type="button" className="ob-btn ob-btn-secondary" style={{ padding: '4px 10px', fontSize: 12 }} onClick={open}>
          {t('Remind me to return it')}
        </button>
      )}
    </span>
  );
};
