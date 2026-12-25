import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CATEGORY_META,
  PLACEHOLDER_ORIGIN,
  domainToDisplayName,
  formatMoney,
  isSafeImageUrl,
  parsePrice,
  parseSharedList,
  safeHttpUrl,
  type CategoryId,
  type CurrencyCode,
  type ParsedShareItem,
  t,
} from '@onebag/core';
import { IconClose } from './Icons.tsx';
import { SegmentedControl } from './SegmentedControl.tsx';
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

export interface ManualAddModalProps {
  open: boolean;
  defaultCurrency: CurrencyCode;
  initialUrl?: string;
  initialTitle?: string;
  /** Shown on top of the form, e.g. why the page could not be read automatically. */
  notice?: string | null;
  onClose: () => void;
  onAdd: (input: ManualItemInput) => Promise<void>;
  onImportList?: (items: ParsedShareItem[]) => Promise<void> | void;
}

export const ManualAddModal: React.FC<ManualAddModalProps> = ({
  open,
  defaultCurrency,
  initialUrl = '',
  initialTitle = '',
  notice = null,
  onClose,
  onAdd,
  onImportList,
}) => {
  const [mode, setMode] = useState<'single' | 'paste'>('single');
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
  const [pasteText, setPasteText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const wasOpenRef = useRef(false);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialog(dialogRef, open, onClose);

  // Reset form fields and sync initialUrl/initialTitle whenever the modal opens
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true;
      setMode('single');
      setUrl(initialUrl);
      setTitle(initialTitle);
      setBrand('');
      setVariant('');
      setPrice('');
      setCurrency(defaultCurrency);
      setCategory('auto');
      setSpecs('');
      setImageUrl('');
      setShowMore(false);
      setPasteText('');
      setError(null);
      setSaving(false);
    } else if (!open) {
      wasOpenRef.current = false;
    }
  }, [open, initialUrl, initialTitle, defaultCurrency]);

  // Keep currency synced if defaultCurrency finishes loading while modal is open and price is blank
  useEffect(() => {
    if (open && !price) setCurrency(defaultCurrency);
  }, [open, defaultCurrency, price]);

  const parsedShareItems = useMemo(
    () => (mode === 'paste' && pasteText.trim() ? parseSharedList(pasteText, defaultCurrency) : []),
    [mode, pasteText, defaultCurrency],
  );

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!title.trim()) {
      setError(t('Enter a product name.'));
      return;
    }
    const parsedPrice = parsePrice(price, currency, defaultCurrency);
    if (!parsedPrice) {
      setError(t('Enter a valid price (for example, 1499 or 49.99).'));
      return;
    }

    let safeUrl = url.trim();
    if (!safeUrl) safeUrl = `${PLACEHOLDER_ORIGIN}/item`;
    if (/^(javascript|data|vbscript|file):/i.test(safeUrl)) {
      setError(t('That URL looks invalid.'));
      return;
    }
    if (!/^https?:\/\//i.test(safeUrl)) safeUrl = `https://${safeUrl}`;
    const validatedUrl = safeHttpUrl(safeUrl);
    if (!validatedUrl) {
      setError(t('That URL looks invalid.'));
      return;
    }
    safeUrl = validatedUrl;

    let origin = PLACEHOLDER_ORIGIN;
    try {
      origin = new URL(safeUrl).origin;
    } catch {
      setError(t('That URL looks invalid.'));
      return;
    }

    let safeImage = '';
    const trimmedImg = imageUrl.trim();
    if (trimmedImg) {
      if (!isSafeImageUrl(trimmedImg)) {
        setError(t('That URL looks invalid.'));
        return;
      }
      safeImage = /^data:/i.test(trimmedImg) ? trimmedImg : (safeHttpUrl(trimmedImg) ?? '');
      if (!safeImage) {
        setError(t('That URL looks invalid.'));
        return;
      }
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
        imageUrl: safeImage,
        origin,
        displayName: domainToDisplayName(origin),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not save item.'));
    } finally {
      setSaving(false);
    }
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onImportList || parsedShareItems.length === 0) return;
    setError(null);
    setSaving(true);
    try {
      await onImportList(parsedShareItems);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not save item.'));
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
      aria-label={t('Add an item')}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ob-modal">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
          <h2 className="ob-serif" style={{ margin: 0, fontSize: 22, fontWeight: 500 }}>
            {t('Add an item')}
          </h2>
          <button type="button" className="ob-icon-btn" aria-label={t('Close')} onClick={onClose}>
            <IconClose />
          </button>
        </div>

        {onImportList && (
          <div className="ob-modal-tabs">
            <SegmentedControl<'single' | 'paste'>
              ariaLabel={t('Add an item')}
              value={mode}
              onChange={(next) => {
                setMode(next);
                setError(null);
              }}
              options={[
                { value: 'single', label: t('Single item') },
                { value: 'paste', label: t('Paste shared list') },
              ]}
            />
          </div>
        )}

        {notice && mode === 'single' && (
          <div className="ob-note-strip" style={{ marginBottom: 12 }}>
            {notice}
          </div>
        )}

        {mode === 'paste' && onImportList ? (
          <form noValidate onSubmit={handleImportSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="ob-field">
              <label className="ob-label" htmlFor="ob-paste-list">
                {t('Paste shared list')}
              </label>
              <textarea
                id="ob-paste-list"
                className="ob-input"
                data-autofocus
                rows={5}
                placeholder={'• Linen Overshirt, Size M (₹2,990)\n  https://www.zara.com/...\nhttps://www.uniqlo.com/...'}
                value={pasteText}
                onChange={(e) => {
                  setPasteText(e.target.value);
                  setError(null);
                }}
              />
            </div>

            {pasteText.trim() && (
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: 12,
                  background: 'var(--ob-bg)',
                  border: '1px solid var(--ob-border)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                {parsedShareItems.length === 0 ? (
                  <span style={{ fontSize: 12.5, color: 'var(--ob-muted)' }}>{t('No items found')}</span>
                ) : (
                  <>
                    <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ob-ink-soft)' }}>
                      {t('{n} item|{n} items', { n: parsedShareItems.length })}
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                        maxHeight: 190,
                        overflowY: 'auto',
                      }}
                    >
                      {parsedShareItems.map((item, idx) => (
                        <div
                          key={`${item.productUrl ?? item.title}-${idx}`}
                          style={{
                            display: 'flex',
                            alignItems: 'baseline',
                            justifyContent: 'space-between',
                            gap: 10,
                            fontSize: 12.5,
                            paddingTop: idx > 0 ? 6 : 0,
                            borderTop: idx > 0 ? '1px solid var(--ob-border)' : undefined,
                          }}
                        >
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 500, color: 'var(--ob-ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {item.title}
                              {item.quantity > 1 ? ` ×${item.quantity}` : ''}
                            </div>
                            <div style={{ fontSize: 11.5, color: 'var(--ob-muted)' }}>
                              {[item.storeName, item.variantLabel].filter(Boolean).join(' · ')}
                            </div>
                          </div>
                          <span className="ob-tabular" style={{ flexShrink: 0, fontWeight: 600, color: 'var(--ob-ink-soft)' }}>
                            {item.priceMinor > 0 ? formatMoney(item.priceMinor * item.quantity, item.currency) : '—'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            {error && (
              <div role="alert" style={{ fontSize: 13, color: 'var(--ob-danger)' }}>{error}</div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
              <button type="button" className="ob-btn ob-btn-secondary" onClick={onClose}>
                {t('Cancel')}
              </button>
              <button
                type="submit"
                className="ob-btn ob-btn-primary"
                disabled={saving || parsedShareItems.length === 0}
              >
                {saving ? t('Adding…') : t('Import list')}
              </button>
            </div>
          </form>
        ) : (
          <form noValidate onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="ob-field">
              <label className="ob-label" htmlFor="ob-add-url">{t('Product link (optional)')}</label>
              <input
                id="ob-add-url"
                className="ob-input"
                data-autofocus
                inputMode="url"
                placeholder={t('https://www.zara.com/...')}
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
                      <span>{t('Groups under')}{' '}<strong style={{ color: 'var(--ob-ink)' }}>{name}</strong></span>
                    </div>
                  );
                } catch {
                  return null;
                }
              })()}
            </div>

            <div className="ob-field">
              <label className="ob-label" htmlFor="ob-add-title">{t('Product name')}</label>
              <input
                id="ob-add-title"
                className="ob-input"
                placeholder={t('Minimalist 10% Niacinamide Serum 30 ml')}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            <div className="ob-form-grid-2">
              <div className="ob-field">
                <label className="ob-label" htmlFor="ob-add-price">{t('Price')}</label>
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
                <label className="ob-label" htmlFor="ob-add-currency">{t('Currency')}</label>
                <select
                  id="ob-add-currency"
                  className="ob-select"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                >
                  <option value="INR">{t('INR (₹)')}</option>
                  <option value="USD">{t('USD ($)')}</option>
                  <option value="EUR">{t('EUR (€)')}</option>
                  <option value="GBP">{t('GBP (£)')}</option>
                  <option value="AED">{t('AED')}</option>
                  <option value="JPY">{t('JPY (¥)')}</option>
                </select>
              </div>
            </div>

            <div className="ob-form-grid-2">
              <div className="ob-field">
                <label className="ob-label" htmlFor="ob-add-variant">{t('Size / shade / volume')}</label>
                <input
                  id="ob-add-variant"
                  className="ob-input"
                  placeholder={t('Size L · Black or 30 ml')}
                  value={variant}
                  onChange={(e) => setVariant(e.target.value)}
                />
              </div>
              <div className="ob-field">
                <label className="ob-label" htmlFor="ob-add-cat">{t('Category')}</label>
                <select
                  id="ob-add-cat"
                  className="ob-select"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as CategoryId | 'auto')}
                >
                  <option value="auto">{t('Auto-detect')}</option>
                  {(Object.keys(CATEGORY_META) as CategoryId[]).map((c) => (
                    <option key={c} value={c}>{t(CATEGORY_META[c].label)}</option>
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
              {showMore ? t('Hide extra details') : t('Add brand, photo or fabric (optional)')}
            </button>

            {showMore && (
              <>
                <div className="ob-form-grid-2">
                  <div className="ob-field">
                    <label className="ob-label" htmlFor="ob-add-brand">{t('Brand')}</label>
                    <input
                      id="ob-add-brand"
                      className="ob-input"
                      placeholder={t('Uniqlo')}
                      value={brand}
                      onChange={(e) => setBrand(e.target.value)}
                    />
                  </div>
                  <div className="ob-field">
                    <label className="ob-label" htmlFor="ob-add-img">{t('Image URL')}</label>
                    <input
                      id="ob-add-img"
                      className="ob-input"
                      placeholder={t('https://...')}
                      value={imageUrl}
                      onChange={(e) => setImageUrl(e.target.value)}
                    />
                  </div>
                </div>

                <div className="ob-field">
                  <label className="ob-label" htmlFor="ob-add-specs">{t('Fabric or ingredients')}</label>
                  <input
                    id="ob-add-specs"
                    className="ob-input"
                    placeholder={t('100% Cotton  or  Aqua, Retinol, Squalane')}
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
                {t('Cancel')}
              </button>
              <button type="submit" className="ob-btn ob-btn-primary" disabled={saving}>
                {saving ? t('Adding…') : t('Add to OneBag')}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
