import React, { useState } from 'react';
import {
  minorMultiplier,
  type AiProviderKind,
  type CaptureLogEntry,
  type CurrencyCode,
  type OneBagSettings,
  type PriceMatchProviderKind,
} from '@onebag/core';

interface SettingsViewProps {
  settings: OneBagSettings;
  logs: CaptureLogEntry[];
  hasSampleItems: boolean;
  onUpdateSettings: (patch: Partial<OneBagSettings>) => void;
  onExportJson: () => void;
  onImportJson: (raw: string) => Promise<void>;
  onLoadSample: () => void;
  onClearSample: () => void;
  onDeleteAll: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  logs,
  hasSampleItems,
  onUpdateSettings,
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
  const [budgetSavedMsg, setBudgetSavedMsg] = useState<string | null>(null);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const saveBudget = () => {
    const clean = budgetDraft.replace(/[^\d.]/g, '');
    if (!clean) {
      onUpdateSettings({ monthlyBudgetMinor: null });
      setBudgetSavedMsg('Budget cleared — meter hidden.');
      return;
    }
    const num = Number(clean);
    if (Number.isFinite(num) && num > 0) {
      onUpdateSettings({ monthlyBudgetMinor: Math.round(num * mult) });
      setBudgetSavedMsg('Monthly budget saved.');
    } else {
      setBudgetSavedMsg('Enter a valid positive number.');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 680 }} className="ob-enter">
      {/* Core Preferences */}
      <section className="ob-panel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <h2 className="ob-serif" style={{ margin: 0, fontSize: 20, fontWeight: 500 }}>
          Preferences
        </h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
          <div className="ob-field">
            <label className="ob-label" htmlFor="set-currency">Display currency</label>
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
            <label className="ob-label" htmlFor="set-region">Store compare region</label>
            <select
              id="set-region"
              className="ob-select"
              value={settings.region}
              onChange={(e) => onUpdateSettings({ region: e.target.value as OneBagSettings['region'] })}
            >
              <option value="in">India (Myntra, Nykaa, Ajio, Tira)</option>
              <option value="us">United States (Sephora, Ulta, Nordstrom)</option>
              <option value="gb">United Kingdom (ASOS, Sephora UK)</option>
              <option value="eu">Europe (ASOS, Google Shopping EU)</option>
            </select>
          </div>
        </div>

        <div className="ob-field">
          <label className="ob-label" htmlFor="set-budget">
            Monthly lifestyle budget ({settings.displayCurrency}, leave blank to hide meter)
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              id="set-budget"
              className="ob-input ob-tabular"
              placeholder="e.g. 20000"
              value={budgetDraft}
              onChange={(e) => setBudgetDraft(e.target.value)}
            />
            <button type="button" className="ob-btn ob-btn-secondary" onClick={saveBudget}>
              Save Budget
            </button>
          </div>
          {budgetSavedMsg && (
            <span style={{ fontSize: 12, color: 'var(--ob-success)' }}>{budgetSavedMsg}</span>
          )}
        </div>

        <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={settings.showCaptureToast}
            onChange={(e) => onUpdateSettings({ showCaptureToast: e.target.checked })}
          />
          Show subtle 3-second "Added to OneBag · Undo" confirmation on stores
        </label>
      </section>

      {/* Cross-Store Price Match */}
      <section className="ob-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h2 className="ob-serif" style={{ margin: 0, fontSize: 20, fontWeight: 500 }}>
          Cross-store price check
        </h2>
        <div className="ob-field">
          <label className="ob-label" htmlFor="set-pm">Provider</label>
          <select
            id="set-pm"
            className="ob-select"
            value={settings.priceMatchProvider}
            onChange={(e) => onUpdateSettings({ priceMatchProvider: e.target.value as PriceMatchProviderKind })}
          >
            <option value="smart-links">Smart compare links only (free, zero API key)</option>
            <option value="serpapi">SerpApi Google Shopping (BYO key · 250 free/mo)</option>
            <option value="serper">Serper.dev Shopping (BYO key · 2,500 free signup)</option>
            <option value="searxng">Self-hosted SearXNG URL</option>
          </select>
        </div>

        {settings.priceMatchProvider === 'serpapi' && (
          <div className="ob-field">
            <label className="ob-label" htmlFor="set-serpapi">SerpApi key (stored locally only)</label>
            <input
              id="set-serpapi"
              type="password"
              className="ob-input ob-tabular"
              value={settings.serpApiKey}
              onChange={(e) => onUpdateSettings({ serpApiKey: e.target.value })}
            />
          </div>
        )}
        {settings.priceMatchProvider === 'serper' && (
          <div className="ob-field">
            <label className="ob-label" htmlFor="set-serper">Serper.dev API key (stored locally only)</label>
            <input
              id="set-serper"
              type="password"
              className="ob-input ob-tabular"
              value={settings.serperApiKey}
              onChange={(e) => onUpdateSettings({ serperApiKey: e.target.value })}
            />
          </div>
        )}
        {settings.priceMatchProvider === 'searxng' && (
          <div className="ob-field">
            <label className="ob-label" htmlFor="set-searxng">SearXNG base URL</label>
            <input
              id="set-searxng"
              className="ob-input"
              placeholder="https://search.example.org"
              value={settings.searxngUrl}
              onChange={(e) => onUpdateSettings({ searxngUrl: e.target.value })}
            />
          </div>
        )}
      </section>

      {/* Optional AI Stylist */}
      <section className="ob-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h2 className="ob-serif" style={{ margin: 0, fontSize: 20, fontWeight: 500 }}>
          Optional bag advisor
        </h2>
        <div className="ob-field">
          <label className="ob-label" htmlFor="set-ai">Endpoint</label>
          <select
            id="set-ai"
            className="ob-select"
            value={settings.aiProvider}
            onChange={(e) => onUpdateSettings({ aiProvider: e.target.value as AiProviderKind })}
          >
            <option value="off">Off (100% deterministic offline)</option>
            <option value="lmstudio">Local LM Studio (127.0.0.1:1234)</option>
            <option value="gemini">Google Gemini (BYO key)</option>
            <option value="openai">OpenAI (BYO key)</option>
          </select>
        </div>

        {settings.aiProvider === 'lmstudio' && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="ob-field">
              <label className="ob-label" htmlFor="set-lms-url">LM Studio URL</label>
              <input
                id="set-lms-url"
                className="ob-input ob-tabular"
                value={settings.lmStudioUrl}
                onChange={(e) => onUpdateSettings({ lmStudioUrl: e.target.value })}
              />
            </div>
            <div className="ob-field">
              <label className="ob-label" htmlFor="set-lms-model">Model ID</label>
              <input
                id="set-lms-model"
                className="ob-input ob-tabular"
                value={settings.lmStudioModel}
                onChange={(e) => onUpdateSettings({ lmStudioModel: e.target.value })}
              />
            </div>
          </div>
        )}
        {settings.aiProvider === 'gemini' && (
          <div className="ob-field">
            <label className="ob-label" htmlFor="set-gemini">Gemini API key (stored locally only)</label>
            <input
              id="set-gemini"
              type="password"
              className="ob-input ob-tabular"
              value={settings.geminiApiKey}
              onChange={(e) => onUpdateSettings({ geminiApiKey: e.target.value })}
            />
          </div>
        )}
        {settings.aiProvider === 'openai' && (
          <div className="ob-field">
            <label className="ob-label" htmlFor="set-openai">OpenAI API key (stored locally only)</label>
            <input
              id="set-openai"
              type="password"
              className="ob-input ob-tabular"
              value={settings.openaiApiKey}
              onChange={(e) => onUpdateSettings({ openaiApiKey: e.target.value })}
            />
          </div>
        )}
      </section>

      {/* Local Data & Backup */}
      <section className="ob-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h2 className="ob-serif" style={{ margin: 0, fontSize: 20, fontWeight: 500 }}>
          Local data
        </h2>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button type="button" className="ob-btn ob-btn-secondary" onClick={onExportJson}>
            Export Backup (JSON)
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
                  await onImportJson(await file.text());
                  setImportStatus('Backup imported cleanly.');
                } catch (err) {
                  setImportStatus(err instanceof Error ? err.message : 'Import failed.');
                }
                e.target.value = '';
              }}
            />
          </label>
          {hasSampleItems ? (
            <button type="button" className="ob-btn ob-btn-secondary" onClick={onClearSample}>
              Clear Sample Items
            </button>
          ) : (
            <button type="button" className="ob-btn ob-btn-secondary" onClick={onLoadSample}>
              Load Sample Bag
            </button>
          )}
        </div>
        {importStatus && <div style={{ fontSize: 12, color: 'var(--ob-muted)' }}>{importStatus}</div>}

        <div style={{ paddingTop: 6, borderTop: '1px solid var(--ob-border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          {confirmClearAll ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12.5, color: 'var(--ob-danger)', fontWeight: 500 }}>
                Delete every local item and store?
              </span>
              <button
                type="button"
                className="ob-btn"
                style={{ background: 'var(--ob-danger)', color: '#fffdf9', padding: '7px 12px', fontSize: 12 }}
                onClick={() => {
                  onDeleteAll();
                  setConfirmClearAll(false);
                }}
              >
                Confirm Delete
              </button>
              <button type="button" className="ob-text-btn" onClick={() => setConfirmClearAll(false)}>
                Cancel
              </button>
            </div>
          ) : (
            <button type="button" className="ob-text-btn" data-tone="danger" onClick={() => setConfirmClearAll(true)}>
              Delete All Local Data
            </button>
          )}
        </div>
      </section>

      {/* Collapsed Detection Telemetry (per website.md) */}
      <details className="ob-panel">
        <summary style={{ fontSize: 13, fontWeight: 600, cursor: 'pointer', color: 'var(--ob-ink-soft)' }}>
          Behind the scenes · Detection & API details ({logs.length})
        </summary>
        {logs.length === 0 ? (
          <p style={{ margin: '10px 0 0', fontSize: 12, color: 'var(--ob-muted)' }}>
            No live capture events recorded in this browser yet.
          </p>
        ) : (
          <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 240, overflowY: 'auto' }}>
            {logs.slice(0, 30).map((entry) => (
              <div
                key={entry.id}
                className="ob-tabular"
                style={{
                  fontSize: 11.5,
                  padding: '6px 8px',
                  borderRadius: 8,
                  background: 'var(--ob-bg)',
                  border: '1px solid var(--ob-border)',
                  color: 'var(--ob-ink-soft)',
                }}
              >
                [{entry.status}] {entry.source} · {entry.origin} — {entry.detail}
                {entry.confidence !== undefined ? ` (${Math.round(entry.confidence * 100)}%)` : ''}
              </div>
            ))}
          </div>
        )}
      </details>
    </div>
  );
};
