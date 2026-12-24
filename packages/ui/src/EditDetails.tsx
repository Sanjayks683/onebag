import React, { useEffect, useState } from 'react';
import { CATEGORY_META, minorMultiplier, parsePrice, type CartItemRecord, type CategoryId, t } from '@onebag/core';

export interface ItemDetailsPatch {
  category?: CategoryId;
  priceMinor?: number;
  note?: string | null;
}

interface EditDetailsProps {
  item: CartItemRecord;
  onSave: (id: string, patch: ItemDetailsPatch) => Promise<void>;
}

const asInput = (item: CartItemRecord): string => {
  const mult = minorMultiplier(item.currency);
  return item.priceMinor > 0 ? (item.priceMinor / mult).toFixed(item.priceMinor % mult === 0 ? 0 : 2) : '';
};

/** A personal note, plus fixes for what OneBag read wrong from the store's page. */
export const EditDetails: React.FC<EditDetailsProps> = ({ item, onSave }) => {
  const [note, setNote] = useState(item.note ?? '');
  const [category, setCategory] = useState<CategoryId>(item.category);
  const [price, setPrice] = useState(asInput(item));
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const manySizes = (item.variants?.length ?? 0) > 1;

  useEffect(() => {
    setNote(item.note ?? '');
    setCategory(item.category);
    setPrice(asInput(item));
    setMessage(null);
  }, [item.id]);

  const dirty = note.trim() !== (item.note ?? '') || category !== item.category || (!manySizes && price.trim() !== asInput(item));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const patch: ItemDetailsPatch = { note, category };
    if (!manySizes && price.trim() !== asInput(item)) {
      const parsed = parsePrice(price, item.currency);
      if (!parsed) {
        setMessage({ text: t('Enter a price above zero, for example 1499.'), ok: false });
        return;
      }
      patch.priceMinor = parsed.priceMinor;
    }
    try {
      await onSave(item.id, patch);
      setMessage({ text: t('Saved.'), ok: true });
    } catch {
      setMessage({ text: t("That couldn't be saved. Try again."), ok: false });
    }
  };

  const edit = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setMessage(null);
  };

  return (
    <section className="ob-panel">
      <h3 className="ob-panel-title">{t('Your details')}</h3>
      <form noValidate onSubmit={save} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="ob-field">
          <label className="ob-label" htmlFor="ob-edit-note">{t('Note to self')}</label>
          <textarea
            id="ob-edit-note"
            className="ob-input"
            rows={2}
            maxLength={280}
            placeholder={t('Gift for Mum, wait for the sale…')}
            value={note}
            onChange={(e) => edit(setNote)(e.target.value)}
          />
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: manySizes ? '1fr' : '1fr 1fr', gap: 10 }}>
          <div className="ob-field">
            <label className="ob-label" htmlFor="ob-edit-category">{t('Category')}</label>
            <select
              id="ob-edit-category"
              className="ob-select"
              value={category}
              onChange={(e) => edit(setCategory)(e.target.value as CategoryId)}
            >
              {(Object.keys(CATEGORY_META) as CategoryId[]).map((c) => (
                <option key={c} value={c}>{t(CATEGORY_META[c].label)}</option>
              ))}
            </select>
          </div>
          {!manySizes && (
            <div className="ob-field">
              <label className="ob-label" htmlFor="ob-edit-price">{t('Price each')} ({item.currency})</label>
              <input
                id="ob-edit-price"
                className="ob-input ob-tabular"
                inputMode="decimal"
                placeholder="1499"
                value={price}
                onChange={(e) => edit(setPrice)(e.target.value)}
              />
            </div>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button type="submit" className="ob-btn ob-btn-secondary" disabled={!dirty}>{t('Save')}</button>
          {message && (
            <span role={message.ok ? 'status' : 'alert'} style={{ fontSize: 12.5, color: message.ok ? 'var(--ob-success)' : 'var(--ob-danger)' }}>
              {message.text}
            </span>
          )}
        </div>
      </form>
    </section>
  );
};
