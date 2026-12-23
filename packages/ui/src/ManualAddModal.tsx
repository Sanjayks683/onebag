import React, { useEffect, useRef, useState } from 'react';
import {
  CATEGORY_META,
  PLACEHOLDER_ORIGIN,
  domainToDisplayName,
  parsePrice,
  safeHttpUrl,
  type CategoryId,
  type CurrencyCode,
} from '@onebag/core';
import { IconClose } from './Icons.tsx';
import { StoreLogoTile } from './StoreLogoTile.tsx';
import { useDialog } from './useDialog.ts';

export interface ManualItemInput {
  productUrl: string;
  title: string;
  brand: string;
  variantLabel: string;
  priceMinor: number;
  currency: CurrencyCode;
  /** Null leaves it to auto-detection. */
  category: CategoryId | null;
  specsText: string;
  imageUrl: string;
  origin: string;
  displayName: string;
}

interface ManualAddModalProps {
  open: boolean;
  defaultCurrency: CurrencyCode;
  initialUrl?: string;
  initialTitle?: string;
  /** Shown on top of the form, e.g. why the page could not be read automatically. */
  notice?: string | null;
  onClose: () => void;
  onAdd: (input: ManualItemInput) => Promise<void>;
}

export const ManualAddModal: React.FC<ManualAddModalProps> = ({
  open,
  defaultCurrency,
  initialUrl = '',
  initialTitle = '',
  notice = null,
  onClose,
  onAdd,
}) => {
  const [url, setUrl] = useState(initialUrl);
  const [title, setTitle] = useState(initialTitle);
  const [brand, setBrand] = useState('');
  const [variant, setVariant] = useState('');
  const [price, setPrice] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>(defaultCurrency);
  const [category, setCategory] = useState<CategoryId | 'auto'>('auto');
  const [specs, setSpecs] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [showMore, setShowMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialog(dialogRef, open, onClose);

  // The display currency loads after this form is first created, and can change while it is closed
  useEffect(() => {
    if (open && !price) setCurrency(defaultCurrency);
    if (open) setError(null);
  }, [open, defaultCurrency]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!title.trim()) {
      setError('Enter a product name.');
      return;
    }
    const parsedPrice = parsePrice(price, currency, defaultCurrency);
    if (!parsedPrice) {
      setError('Enter a valid price (for example, 1499 or 49.99).');
      return;
    }

    let safeUrl = url.trim();
    if (!safeUrl) safeUrl = `${PLACEHOLDER_ORIGIN}/item`;
    if (/^(javascript|data|vbscript|file):/i.test(safeUrl)) {
      setError('Enter a valid http:// or https:// product URL.');
      return;
    }
    if (!/^https?:\/\//i.test(safeUrl)) safeUrl = `https://${safeUrl}`;
    const validatedUrl = safeHttpUrl(safeUrl);
    if (!validatedUrl) {
      setError('That URL looks invalid.');
      return;
    }
    safeUrl = validatedUrl;

    let origin = PLACEHOLDER_ORIGIN;
    try {
      origin = new URL(safeUrl).origin;
    } catch {
      setError('That URL looks invalid.');
      return;
    }

    setSaving(true);
    try {
      await onAdd({
        productUrl: safeUrl,
        title: title.trim(),
        brand: brand.trim(),
        variantLabel: variant.trim(),
        priceMinor: parsedPrice.priceMinor,
        currency: parsedPrice.currency as CurrencyCode,
        category: category === 'auto' ? null : category,
        specsText: specs.trim(),
        imageUrl: imageUrl.trim(),
        origin,
        displayName: domainToDisplayName(origin),
      });
      setUrl('');
      setTitle('');
      setBrand('');
      setVariant('');
      setPrice('');
      setSpecs('');
      setImageUrl('');
      setCategory('auto');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save item.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      ref={dialogRef}
      className="ob-backdrop ob-backdrop-center"
      role="dialog"
      aria-modal="true"
      aria-label="Add an item"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ob-modal">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
          <h2 className="ob-serif" style={{ margin: 0, fontSize: 22, fontWeight: 500 }}>
            Add an item
          </h2>
          <button type="button" className="ob-icon-btn" aria-label="Close" onClick={onClose}>
            <IconClose />
          </button>
        </div>

        {notice && (
          <div className="ob-note-strip" style={{ marginBottom: 12 }}>
            {notice}
          </div>
        )}

        <form noValidate onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="ob-field">
            <label className="ob-label" htmlFor="ob-add-url">Product link (optional)</label>
            <input
              id="ob-add-url"
              className="ob-input"
              data-autofocus
              inputMode="url"
              placeholder="https://www.zara.com/..."
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
            {(() => {
              const trimmed = url.trim();
              if (!trimmed || trimmed.length < 4) return null;
              try {
                const full = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
                const origin = new URL(full).origin;
                const name = domainToDisplayName(origin);
                if (!name || name === 'Store') return null;
                return (
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 11.5, color: 'var(--ob-muted)', marginTop: 2 }}>
                    <StoreLogoTile name={name} origin={origin} logoDataUrl={null} size={18} />
                    <span>Groups under <strong style={{ color: 'var(--ob-ink)' }}>{name}</strong></span>
                  </div>
                );
              } catch {
                return null;
              }
            })()}
          </div>

          <div className="ob-field">
            <label className="ob-label" htmlFor="ob-add-title">Product name</label>
            <input
              id="ob-add-title"
              className="ob-input"
              placeholder="Minimalist 10% Niacinamide Serum 30 ml"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="ob-field">
              <label className="ob-label" htmlFor="ob-add-price">Price</label>
              <input
                id="ob-add-price"
                className="ob-input ob-tabular"
                inputMode="decimal"
                placeholder="599"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            </div>
            <div className="ob-field">
              <label className="ob-label" htmlFor="ob-add-currency">Currency</label>
              <select
                id="ob-add-currency"
                className="ob-select"
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
              >
                <option value="INR">INR (₹)</option>
                <option value="USD">USD ($)</option>
                <option value="EUR">EUR (€)</option>
                <option value="GBP">GBP (£)</option>
                <option value="AED">AED</option>
                <option value="JPY">JPY (¥)</option>
              </select>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="ob-field">
              <label className="ob-label" htmlFor="ob-add-variant">Size / shade / volume</label>
              <input
                id="ob-add-variant"
                className="ob-input"
                placeholder="Size L · Black or 30 ml"
                value={variant}
                onChange={(e) => setVariant(e.target.value)}
              />
            </div>
            <div className="ob-field">
              <label className="ob-label" htmlFor="ob-add-cat">Category</label>
              <select
                id="ob-add-cat"
                className="ob-select"
                value={category}
                onChange={(e) => setCategory(e.target.value as CategoryId | 'auto')}
              >
                <option value="auto">Auto-detect</option>
                {(Object.keys(CATEGORY_META) as CategoryId[]).map((c) => (
                  <option key={c} value={c}>{CATEGORY_META[c].label}</option>
                ))}
              </select>
            </div>
          </div>

          <button
            type="button"
            className="ob-text-btn"
            style={{ width: 'fit-content' }}
            onClick={() => setShowMore((s) => !s)}
          >
            {showMore ? 'Hide extra details' : 'Add brand, photo or fabric (optional)'}
          </button>

          {showMore && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div className="ob-field">
                  <label className="ob-label" htmlFor="ob-add-brand">Brand</label>
                  <input
                    id="ob-add-brand"
                    className="ob-input"
                    placeholder="Uniqlo"
                    value={brand}
                    onChange={(e) => setBrand(e.target.value)}
                  />
                </div>
                <div className="ob-field">
                  <label className="ob-label" htmlFor="ob-add-img">Image URL</label>
                  <input
                    id="ob-add-img"
                    className="ob-input"
                    placeholder="https://..."
                    value={imageUrl}
                    onChange={(e) => setImageUrl(e.target.value)}
                  />
                </div>
              </div>

              <div className="ob-field">
                <label className="ob-label" htmlFor="ob-add-specs">Fabric or ingredients</label>
                <input
                  id="ob-add-specs"
                  className="ob-input"
                  placeholder="100% Cotton  or  Aqua, Retinol, Squalane"
                  value={specs}
                  onChange={(e) => setSpecs(e.target.value)}
                />
              </div>
            </>
          )}

          {error && (
            <div role="alert" style={{ fontSize: 13, color: 'var(--ob-danger)' }}>{error}</div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
            <button type="button" className="ob-btn ob-btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="ob-btn ob-btn-primary" disabled={saving}>
              {saving ? 'Adding…' : 'Add to OneBag'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
