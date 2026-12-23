import React, { useEffect, useState } from 'react';
import {
  minorMultiplier,
  parsePrice,
  type CurrencyCode,
  type OneBagSettings,
  type StoreRecord,
} from '@onebag/core';
import { StoreLogoTile } from './StoreLogoTile.tsx';

interface SettingsViewProps {
  settings: OneBagSettings;
  stores?: StoreRecord[];
  hasSampleItems: boolean;
  onUpdateSettings: (patch: Partial<OneBagSettings>) => void;
  onToggleIgnoreStore?: (origin: string) => void;
  onExportJson: () => void;
  onImportJson: (raw: string) => Promise<{ imported: number; skipped: number }>;
  onLoadSample: () => void;
  onClearSample: () => void;
  onDeleteAll: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  stores = [],
  hasSampleItems,
  onUpdateSettings,
  onToggleIgnoreStore,
  onExportJson,
  onImportJson,
  onLoadSample,
  onClearSample,
  onDeleteAll,
}) => {
  const mult = minorMultiplier(settings.displayCurrency);
  const [budgetDraft, setBudgetDraft] = useState(
    settings.monthlyBudgetMinor ? String(Math.round(settings.monthlyBudgetMinor / mult)) : '',
  );
  const [budgetMsg, setBudgetMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [dataStatus, setDataStatus] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  useEffect(() => {
    setBudgetDraft(
      settings.monthlyBudgetMinor ? String(Math.round(settings.monthlyBudgetMinor / mult)) : '',
    );
  }, [settings.monthlyBudgetMinor, settings.displayCurrency, mult]);

  const saveBudget = () => {
    if (!budgetDraft.trim()) {
      onUpdateSettings({ monthlyBudgetMinor: null });
      setBudgetMsg({ text: 'Budget cleared.', ok: true });
      return;
    }
    const parsed = parsePrice(budgetDraft, settings.displayCurrency);
    if (!parsed) {
      setBudgetMsg({ text: 'Enter an amount above zero, for example 15000.', ok: false });
      return;
    }
    onUpdateSettings({ monthlyBudgetMinor: parsed.priceMinor });
    setBudgetMsg({ text: 'Monthly budget saved.', ok: true });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 660 }} className="ob-enter">
      <section className="ob-panel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <h2 className="ob-serif" style={{ margin: 0, fontSize: 20, fontWeight: 500 }}>
          Preferences
        </h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
          <div className="ob-field">
            <label className="ob-label" htmlFor="set-currency">Currency</label>
            <select
              id="set-currency"
              className="ob-select"
              value={settings.displayCurrency}
              onChange={(e) => onUpdateSettings({ displayCurrency: e.target.value as CurrencyCode })}
            >
              <option value="INR">INR (₹)</option>
              <option value="USD">USD ($)</option>
              <option value="EUR">EUR (€)</option>
              <option value="GBP">GBP (£)</option>
              <option value="AED">AED</option>
              <option value="JPY">JPY (¥)</option>
            </select>
          </div>
          <div className="ob-field">
            <label className="ob-label" htmlFor="set-region">Shopping region</label>
            <select
              id="set-region"
              className="ob-select"
              value={settings.region}
              onChange={(e) => onUpdateSettings({ region: e.target.value as OneBagSettings['region'] })}
            >
              <option value="in">India</option>
              <option value="us">United States</option>
              <option value="gb">United Kingdom</option>
              <option value="eu">Europe</option>
            </select>
          </div>
        </div>

        <div className="ob-field">
          <label className="ob-label" htmlFor="set-budget">
            Monthly budget ({settings.displayCurrency})
          </label>
          <form
            style={{ display: 'flex', gap: 8 }}
            onSubmit={(e) => {
              e.preventDefault();
              saveBudget();
            }}
          >
            <input
              id="set-budget"
              inputMode="decimal"
              className="ob-input ob-tabular"
              placeholder="Leave blank to hide budget bar"
              value={budgetDraft}
              onChange={(e) => {
                setBudgetDraft(e.target.value);
                setBudgetMsg(null);
              }}
            />
            <button type="submit" className="ob-btn ob-btn-secondary">
              Save
            </button>
          </form>
          {budgetMsg && (
            <span role="status" style={{ fontSize: 12.5, color: budgetMsg.ok ? 'var(--ob-success)' : 'var(--ob-danger)' }}>
              {budgetMsg.text}
            </span>
          )}
        </div>

        <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={settings.showCaptureToast}
            onChange={(e) => onUpdateSettings({ showCaptureToast: e.target.checked })}
          />
          Show a quick "Added to OneBag · Undo" popup when shopping
        </label>
      </section>

      {/* Simple Data Actions */}
      <section className="ob-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h2 className="ob-serif" style={{ margin: 0, fontSize: 20, fontWeight: 500 }}>
          Your data
        </h2>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {hasSampleItems ? (
            <button
              type="button"
              className="ob-btn ob-btn-secondary"
              onClick={() => {
                onClearSample();
                setDataStatus('Sample items removed.');
              }}
            >
              Clear Sample Items
            </button>
          ) : (
            <button
              type="button"
              className="ob-btn ob-btn-secondary"
              onClick={() => {
                onLoadSample();
                setDataStatus('Sample bag loaded.');
              }}
            >
              Load Sample Bag
            </button>
          )}
          <button
            type="button"
            className="ob-btn ob-btn-secondary"
            onClick={() => {
              onExportJson();
              setDataStatus('Backup downloaded.');
            }}
          >
            Export Backup
          </button>
          <label className="ob-btn ob-btn-secondary" style={{ cursor: 'pointer' }}>
            Import Backup
            <input
              type="file"
              accept="application/json"
              style={{ display: 'none' }}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                try {
                  const { imported, skipped } = await onImportJson(await file.text());
                  setDataStatus(
                    `Restored ${imported} ${imported === 1 ? 'item' : 'items'}.${skipped > 0 ? ` Skipped ${skipped} that could not be read.` : ''}`,
                  );
                } catch (err) {
                  setDataStatus(err instanceof Error ? err.message : 'Could not read backup file.');
                }
                e.target.value = '';
              }}
            />
          </label>
        </div>
        {dataStatus && <div role="status" style={{ fontSize: 12.5, color: 'var(--ob-muted)' }}>{dataStatus}</div>}

        <div style={{ paddingTop: 8, borderTop: '1px solid var(--ob-border)' }}>
          {confirmClearAll ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12.5, color: 'var(--ob-danger)', fontWeight: 500 }}>
                Delete every item, store, and setting? This can't be undone.
              </span>
              <button
                type="button"
                className="ob-btn"
                style={{ background: 'var(--ob-danger)', color: '#fffdf9', padding: '7px 12px', fontSize: 12 }}
                onClick={() => {
                  onDeleteAll();
                  setConfirmClearAll(false);
                  setDataStatus('All local data cleared.');
                }}
              >
                Delete everything
              </button>
              <button type="button" className="ob-text-btn" onClick={() => setConfirmClearAll(false)}>
                Cancel
              </button>
            </div>
          ) : (
            <button type="button" className="ob-text-btn" data-tone="danger" onClick={() => setConfirmClearAll(true)}>
              Delete all local data
            </button>
          )}
        </div>
      </section>

      {stores.length > 0 && onToggleIgnoreStore && (
        <section className="ob-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h2 className="ob-serif" style={{ margin: 0, fontSize: 20, fontWeight: 500 }}>
            Stores
          </h2>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--ob-muted)' }}>Pause a store to stop OneBag from adding things from it.</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {stores.map((s) => (
              <div key={s.origin} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, fontSize: 12.5 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  <StoreLogoTile name={s.displayName} origin={s.origin} logoDataUrl={s.logoDataUrl} size={22} />
                  <span>{s.displayName}</span>
                  {s.ignored && <span className="ob-tag">Paused</span>}
                </span>
                <button type="button" className="ob-text-btn" onClick={() => onToggleIgnoreStore(s.origin)}>
                  {s.ignored ? 'Resume' : 'Pause'}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
