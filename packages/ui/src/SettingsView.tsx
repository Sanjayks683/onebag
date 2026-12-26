import React, { useEffect, useRef, useState } from 'react';
import {
  SUPPORTED_LANGUAGES,
  isEncryptedBackup,
  isUsingLiveFxRates,
  minorMultiplier,
  parsePrice,
  t,
  type CurrencyCode,
  type LanguageSetting,
  type OneBagSettings,
  type StoreRecord,
  type ThemePreference,
} from '@onebag/core';
import { IconLock, IconRefresh } from './Icons.tsx';
import { SegmentedControl } from './SegmentedControl.tsx';
import { StoreLogoTile } from './StoreLogoTile.tsx';

const PRIVACY_URL = 'https://github.com/Sanjayks683/onebag/blob/main/PRIVACY.md';

export interface BackupExportOptions {
  compact?: boolean;
  passphrase?: string;
}

export interface BackupImportResult {
  imported: number;
  skipped: number;
  needsPassphrase?: boolean;
}

export interface FxRefreshResult {
  ok: boolean;
  updatedAt?: number;
  source?: string;
  error?: string;
}

function formatRelativeAge(ts: number): string {
  const diffMs = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${Math.max(1, mins)}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  return `${days}d`;
}

export interface SettingsViewProps {
  settings: OneBagSettings;
  stores?: StoreRecord[];
  hasSampleItems: boolean;
  onUpdateSettings: (patch: Partial<OneBagSettings>) => void;
  onToggleIgnoreStore?: (origin: string) => void;
  onRefreshFxRates?: () => Promise<FxRefreshResult | void> | void;
  onExportCsv?: () => Promise<void> | void;
  onExportJson?: (opts?: BackupExportOptions) => Promise<void> | void;
  onExportBackup?: (opts?: BackupExportOptions) => Promise<void> | void;
  onImportJson?: (raw: string, passphrase?: string) => Promise<BackupImportResult>;
  onImportBackup?: (raw: string, passphrase?: string) => Promise<BackupImportResult>;
  onLoadSample: () => void;
  onClearSample: () => void;
  onDeleteAll: () => void;
  onReportStore?: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  stores = [],
  hasSampleItems,
  onUpdateSettings,
  onToggleIgnoreStore,
  onRefreshFxRates,
  onExportCsv,
  onExportJson,
  onExportBackup,
  onImportJson,
  onImportBackup,
  onLoadSample,
  onClearSample,
  onDeleteAll,
  onReportStore,
}) => {
  const mult = minorMultiplier(settings.displayCurrency);
  const [budgetDraft, setBudgetDraft] = useState(
    settings.monthlyBudgetMinor ? String(Math.round(settings.monthlyBudgetMinor / mult)) : '',
  );
  const [budgetMsg, setBudgetMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [dataStatus, setDataStatus] = useState<{ text: string; isError?: boolean } | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  // Opt-in live FX rates refresh state
  const [refreshingFx, setRefreshingFx] = useState(false);
  const [fxError, setFxError] = useState<string | null>(null);
  const [fxFreshOverride, setFxFreshOverride] = useState<{ updatedAt: number; source?: string } | null>(null);

  // Compact & encrypted backup controls
  const [compactBackup, setCompactBackup] = useState(false);
  const [exportPassphrase, setExportPassphrase] = useState('');
  const [exporting, setExporting] = useState(false);

  // Encrypted backup import unlock flow
  const [pendingEncryptedRaw, setPendingEncryptedRaw] = useState<string | null>(null);
  const [unlockPassphrase, setUnlockPassphrase] = useState('');
  const [unlocking, setUnlocking] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const exportHandler = onExportBackup ?? onExportJson;
  const importHandler = onImportBackup ?? onImportJson;

  useEffect(() => {
    setBudgetDraft(
      settings.monthlyBudgetMinor ? String(Math.round(settings.monthlyBudgetMinor / mult)) : '',
    );
  }, [settings.monthlyBudgetMinor, settings.displayCurrency, mult]);

  useEffect(() => {
    setFxFreshOverride(null);
  }, [settings.fxCache?.updatedAt, settings.liveFxRates]);

  const handleRefreshFx = async () => {
    if (!onRefreshFxRates || refreshingFx) return;
    setRefreshingFx(true);
    setFxError(null);
    try {
      const res = await onRefreshFxRates();
      if (res && res.ok === false) {
        setFxError(t('Could not refresh rates'));
      } else if (res && typeof res.updatedAt === 'number' && res.updatedAt > 0) {
        setFxFreshOverride({ updatedAt: res.updatedAt, source: res.source });
      }
    } catch {
      setFxError(t('Could not refresh rates'));
    } finally {
      setRefreshingFx(false);
    }
  };

  const liveFxEnabled = settings.liveFxRates ?? false;
  const showFxRow = liveFxEnabled || Boolean(settings.fxCache);
  const fxUpdatedAt = fxFreshOverride?.updatedAt ?? settings.fxCache?.updatedAt ?? null;
  const fxSource = fxFreshOverride?.source ?? settings.fxCache?.source;
  const fxUsingLive = Boolean(fxUpdatedAt) && (liveFxEnabled || isUsingLiveFxRates());

  const saveBudget = () => {
    if (!budgetDraft.trim()) {
      onUpdateSettings({ monthlyBudgetMinor: null });
      setBudgetMsg({ text: t('Budget cleared.'), ok: true });
      return;
    }
    const parsed = parsePrice(budgetDraft, settings.displayCurrency);
    if (!parsed) {
      setBudgetMsg({ text: t('Enter an amount above zero, for example 15000.'), ok: false });
      return;
    }
    onUpdateSettings({ monthlyBudgetMinor: parsed.priceMinor });
    setBudgetMsg({ text: t('Monthly budget saved.'), ok: true });
  };

  const handleExport = async () => {
    if (!exportHandler || exporting) return;
    setExporting(true);
    setDataStatus(null);
    try {
      const passphrase = exportPassphrase.trim() || undefined;
      await exportHandler({ compact: compactBackup, passphrase });
      setExportPassphrase('');
      setDataStatus({ text: t('Backup downloaded.') });
    } catch (err) {
      setDataStatus({
        text: err instanceof Error ? err.message : t("That couldn't be saved. Try again."),
        isError: true,
      });
    } finally {
      setExporting(false);
    }
  };

  const formatRestoreSummary = (imported: number, skipped: number) =>
    [
      t('Restored {n} item.|Restored {n} items.', { n: imported }),
      skipped > 0 ? t('Skipped {n} that could not be read.', { n: skipped }) : '',
    ]
      .join(' ')
      .trim();

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !importHandler) return;

    setDataStatus(null);
    const raw = await file.text();
    const looksEncrypted = isEncryptedBackup(raw);

    try {
      const result = await importHandler(raw);
      if (result.needsPassphrase) {
        setPendingEncryptedRaw(raw);
        setUnlockPassphrase('');
        return;
      }
      setPendingEncryptedRaw(null);
      setUnlockPassphrase('');
      setDataStatus({ text: formatRestoreSummary(result.imported, result.skipped) });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('ENCRYPTED_BACKUP_NEEDS_PASSPHRASE') || looksEncrypted) {
        setPendingEncryptedRaw(raw);
        setUnlockPassphrase('');
        return;
      }
      setDataStatus({ text: msg || t('Could not read backup file.'), isError: true });
    }
  };

  const handleUnlockEncrypted = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingEncryptedRaw || !importHandler || !unlockPassphrase.trim() || unlocking) return;
    setUnlocking(true);
    setDataStatus(null);
    try {
      const result = await importHandler(pendingEncryptedRaw, unlockPassphrase.trim());
      if (result.needsPassphrase) {
        setDataStatus({ text: t('Could not read backup file.'), isError: true });
        return;
      }
      setPendingEncryptedRaw(null);
      setUnlockPassphrase('');
      setDataStatus({ text: formatRestoreSummary(result.imported, result.skipped) });
    } catch (err) {
      setDataStatus({
        text: err instanceof Error ? err.message : t('Could not read backup file.'),
        isError: true,
      });
    } finally {
      setUnlocking(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 660 }} className="ob-enter">
      <section className="ob-panel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <h2 className="ob-serif" style={{ margin: 0, fontSize: 20, fontWeight: 500 }}>
          {t('Preferences')}
        </h2>

        <div className="ob-field">
          <span className="ob-label">{t('Appearance')}</span>
          <div style={{ width: 'fit-content' }}>
            <SegmentedControl<ThemePreference>
              ariaLabel={t('Appearance')}
              value={settings.theme ?? 'auto'}
              onChange={(theme) => onUpdateSettings({ theme })}
              options={[
                { value: 'auto', label: t('Auto') },
                { value: 'light', label: t('Light') },
                { value: 'dark', label: t('Dark') },
              ]}
            />
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
          <div className="ob-field">
            <label className="ob-label" htmlFor="set-currency">{t('Currency')}</label>
            <select
              id="set-currency"
              className="ob-select"
              value={settings.displayCurrency}
              onChange={(e) => onUpdateSettings({ displayCurrency: e.target.value as CurrencyCode })}
            >
              <option value="INR">{t('INR (₹)')}</option>
              <option value="USD">{t('USD ($)')}</option>
              <option value="EUR">{t('EUR (€)')}</option>
              <option value="GBP">{t('GBP (£)')}</option>
              <option value="AED">{t('AED')}</option>
              <option value="JPY">{t('JPY (¥)')}</option>
            </select>
          </div>
          <div className="ob-field">
            <label className="ob-label" htmlFor="set-region">{t('Shopping region')}</label>
            <select
              id="set-region"
              className="ob-select"
              value={settings.region}
              onChange={(e) => onUpdateSettings({ region: e.target.value as OneBagSettings['region'] })}
            >
              <option value="in">{t('India')}</option>
              <option value="us">{t('United States')}</option>
              <option value="gb">{t('United Kingdom')}</option>
              <option value="eu">{t('Europe')}</option>
            </select>
          </div>
          <div className="ob-field">
            <label className="ob-label" htmlFor="set-language">{t('Language')}</label>
            <select
              id="set-language"
              className="ob-select"
              value={settings.language}
              onChange={(e) => onUpdateSettings({ language: e.target.value as LanguageSetting })}
            >
              <option value="auto">{t('Auto')}</option>
              {SUPPORTED_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.nativeLabel === lang.label ? lang.nativeLabel : `${lang.nativeLabel} (${lang.label})`}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="ob-fx-block">
          <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={liveFxEnabled}
              onChange={(e) => {
                setFxError(null);
                onUpdateSettings({ liveFxRates: e.target.checked });
              }}
            />
            <span>{t('Update exchange rates daily')}</span>
          </label>
          {showFxRow && (
            <div className="ob-fx-row">
              <span className="ob-fx-status" title={fxUsingLive && fxSource ? fxSource : undefined}>
                {fxUsingLive && fxUpdatedAt
                  ? t('Rates updated {time} ago', { time: formatRelativeAge(fxUpdatedAt) })
                  : t('Converted using offline estimates')}
              </span>
              {onRefreshFxRates && (
                <button
                  type="button"
                  className="ob-btn ob-btn-secondary ob-btn-small"
                  disabled={refreshingFx}
                  onClick={() => void handleRefreshFx()}
                >
                  <IconRefresh size={12} />
                  {refreshingFx ? t('Refreshing…') : t('Refresh rates')}
                </button>
              )}
            </div>
          )}
          {fxError && (
            <span role="alert" className="ob-fx-error">
              {fxError}
            </span>
          )}
        </div>

        <div className="ob-field">
          <label className="ob-label" htmlFor="set-budget">
            {t('Monthly budget')} ({settings.displayCurrency})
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
              placeholder={t('Leave blank to hide budget bar')}
              value={budgetDraft}
              onChange={(e) => {
                setBudgetDraft(e.target.value);
                setBudgetMsg(null);
              }}
            />
            <button type="submit" className="ob-btn ob-btn-secondary">
              {t('Save')}
            </button>
          </form>
          {budgetMsg && (
            <span
              role={budgetMsg.ok ? 'status' : 'alert'}
              style={{ fontSize: 12.5, color: budgetMsg.ok ? 'var(--ob-success)' : 'var(--ob-danger)' }}
            >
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
          {t('Show a quick "Added to OneBag · Undo" popup when shopping')}
        </label>
        <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: 13, cursor: 'pointer' }}>
          <input
            type="checkbox"
            style={{ marginTop: 3 }}
            checked={settings.priceWatch === true}
            onChange={(e) => onUpdateSettings({ priceWatch: e.target.checked })}
          />
          <span>
            {t('Tell me when something gets cheaper')}
            <span style={{ display: 'block', color: 'var(--ob-muted)', marginTop: 2 }}>
              {t("About once a day, OneBag opens the product's page in the background to see its price.")}
            </span>
          </span>
        </label>
      </section>

      {/* Simple Data Actions + Compact / Encrypted Backups */}
      <section className="ob-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h2 className="ob-serif" style={{ margin: 0, fontSize: 20, fontWeight: 500 }}>
          {t('Your data')}
        </h2>

        <div className="ob-backup-options">
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12.5, cursor: 'pointer', flex: '1 1 190px' }}>
            <input
              type="checkbox"
              checked={compactBackup}
              onChange={(e) => setCompactBackup(e.target.checked)}
            />
            <span>{t('Compact backup (no photos)')}</span>
          </label>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: '1 1 220px', minWidth: 180 }}>
            <label
              htmlFor="set-backup-pass"
              style={{ display: 'inline-flex', alignItems: 'center', color: 'var(--ob-muted)', flexShrink: 0 }}
              title={t('Encrypt with passphrase')}
            >
              <IconLock size={13.5} />
              <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' }}>
                {t('Encrypt with passphrase')}
              </span>
            </label>
            <input
              id="set-backup-pass"
              type="password"
              autoComplete="new-password"
              className="ob-input"
              style={{ padding: '7px 10px', fontSize: 12.5 }}
              placeholder={t('Encrypt with passphrase')}
              value={exportPassphrase}
              onChange={(e) => setExportPassphrase(e.target.value)}
            />
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {hasSampleItems ? (
            <button
              type="button"
              className="ob-btn ob-btn-secondary"
              onClick={() => {
                onClearSample();
                setDataStatus({ text: t('Example bag removed.') });
              }}
            >
              {t('Remove Example Bag')}
            </button>
          ) : (
            <button
              type="button"
              className="ob-btn ob-btn-secondary"
              onClick={() => {
                onLoadSample();
                setDataStatus({ text: t('Example bag added.') });
              }}
            >
              {t('See Example Bag')}
            </button>
          )}
          {exportHandler && (
            <button
              type="button"
              className="ob-btn ob-btn-secondary"
              disabled={exporting}
              onClick={() => void handleExport()}
            >
              {t('Export Backup')}
            </button>
          )}
          {onExportCsv && (
            <button
              type="button"
              className="ob-btn ob-btn-secondary"
              onClick={() => {
                setDataStatus(null);
                void onExportCsv();
              }}
            >
              {t('Export CSV')}
            </button>
          )}
          {importHandler && (
            <>
              <button
                type="button"
                className="ob-btn ob-btn-secondary"
                onClick={() => fileInputRef.current?.click()}
              >
                {t('Import Backup')}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json"
                tabIndex={-1}
                aria-hidden="true"
                style={{ display: 'none' }}
                onChange={(e) => void handleFileChange(e)}
              />
            </>
          )}
        </div>

        {pendingEncryptedRaw !== null && (
          <form
            className="ob-backup-options"
            style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}
            onSubmit={(e) => void handleUnlockEncrypted(e)}
          >
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600, color: 'var(--ob-ink)' }}>
              <IconLock size={13.5} />
              <span>{t('Unlock encrypted backup')}</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <input
                type="password"
                autoFocus
                autoComplete="current-password"
                className="ob-input"
                style={{ flex: '1 1 180px', padding: '7px 10px', fontSize: 12.5 }}
                aria-label={t('Passphrase')}
                placeholder={t('Passphrase')}
                value={unlockPassphrase}
                onChange={(e) => setUnlockPassphrase(e.target.value)}
              />
              <button
                type="submit"
                className="ob-btn ob-btn-primary ob-btn-small"
                disabled={unlocking || !unlockPassphrase.trim()}
              >
                {t('Unlock encrypted backup')}
              </button>
              <button
                type="button"
                className="ob-text-btn"
                onClick={() => {
                  setPendingEncryptedRaw(null);
                  setUnlockPassphrase('');
                  setDataStatus(null);
                }}
              >
                {t('Cancel')}
              </button>
            </div>
          </form>
        )}

        {dataStatus && (
          <div
            role={dataStatus.isError ? 'alert' : 'status'}
            style={{ fontSize: 12.5, color: dataStatus.isError ? 'var(--ob-danger)' : 'var(--ob-muted)' }}
          >
            {dataStatus.text}
          </div>
        )}

        <div style={{ paddingTop: 8, borderTop: '1px solid var(--ob-border)' }}>
          {confirmClearAll ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12.5, color: 'var(--ob-danger)', fontWeight: 500 }}>
                {t("Delete every item, store, and setting? This can't be undone.")}
              </span>
              <button
                type="button"
                className="ob-btn"
                style={{ background: 'var(--ob-danger)', color: 'var(--ob-accent-on)', padding: '7px 12px', fontSize: 12 }}
                onClick={() => {
                  onDeleteAll();
                  setConfirmClearAll(false);
                  setDataStatus({ text: t('All local data cleared.') });
                }}
              >
                {t('Delete everything')}
              </button>
              <button type="button" className="ob-text-btn" onClick={() => setConfirmClearAll(false)}>
                {t('Cancel')}
              </button>
            </div>
          ) : (
            <button type="button" className="ob-text-btn" data-tone="danger" onClick={() => setConfirmClearAll(true)}>
              {t('Delete all local data')}
            </button>
          )}
        </div>
      </section>

      {stores.length > 0 && onToggleIgnoreStore && (
        <section className="ob-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h2 className="ob-serif" style={{ margin: 0, fontSize: 20, fontWeight: 500 }}>
            {t('Stores')}
          </h2>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--ob-muted)' }}>{t('Pause a store to stop OneBag from adding things from it.')}</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {stores.map((s) => (
              <div key={s.origin} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, fontSize: 12.5 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  <StoreLogoTile name={s.displayName} origin={s.origin} logoDataUrl={s.logoDataUrl} size={22} />
                  <span>{s.displayName}</span>
                  {s.ignored && <span className="ob-tag">{t('Paused')}</span>}
                </span>
                <button type="button" className="ob-text-btn" onClick={() => onToggleIgnoreStore(s.origin)}>
                  {s.ignored ? t('Resume') : t('Pause')}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Trust & Support Footer */}
      <footer className="ob-settings-footer">
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <a href={PRIVACY_URL} target="_blank" rel="noreferrer" className="ob-text-btn">
            {t('Privacy policy')}
          </a>
          {onReportStore && (
            <button type="button" className="ob-text-btn" onClick={onReportStore}>
              {t("This store isn't working?")}
            </button>
          )}
        </div>
        <div>{t('Everything stays in your browser. No account and no tracking.')}</div>
      </footer>
    </div>
  );
};
