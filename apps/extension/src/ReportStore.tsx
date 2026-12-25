import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  REPORT_PROBLEMS,
  buildStoreReport,
  describeBrowser,
  safeHttpUrl,
  t,
  type PageCheck,
  type ReportProblem,
  type StoreRecord,
} from '@onebag/core';
import { IconClose, useDialog } from '@onebag/ui';
import { hasHostAccess, isFirefox, requestHostAccess } from './sharing.ts';

const ISSUES_URL = 'https://github.com/Sanjayks683/onebag/issues/new';

interface ReportStoreProps {
  /** Units in OneBag for a store. */
  unitsOf: (origin: string) => number;
  onCopied: () => void;
}

/** Side panel: "This store isn't working?" Shows the whole report first. Nothing leaves without the shopper sending it. */
export const ReportStore: React.FC<ReportStoreProps> = ({ unitsOf, onCopied }) => {
  const [target, setTarget] = useState<{ url: string; page: PageCheck | null } | null>(null);
  const [notice, setNotice] = useState<'none' | 'no-store' | 'no-host-access'>('none');

  const open = async () => {
    if (isFirefox() && !(await hasHostAccess())) {
      setNotice('no-host-access');
      return;
    }
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id === undefined || !/^https?:/.test(tab.url ?? '')) {
      setNotice('no-store');
      return;
    }
    setNotice('none');
    const page = ((await chrome.tabs.sendMessage(tab.id, { type: 'ONEBAG_PAGE_CHECK' }).catch(() => null)) as PageCheck | null | undefined) ?? null;
    setTarget({ url: tab.url!, page });
  };

  if (typeof chrome === 'undefined' || !chrome.tabs?.query) return null;
  return (
    <div style={{ textAlign: 'center', padding: '14px 0 6px' }}>
      <button type="button" className="ob-text-btn" onClick={() => void open()}>
        {t("This store isn't working?")}
      </button>
      {notice === 'no-host-access' && (
        <div role="status" style={{ fontSize: 12.5, color: 'var(--ob-muted)', marginTop: 6, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
          <span>{t('Firefox needs permission to read store sites before OneBag can inspect this page.')}</span>
          <button
            type="button"
            className="ob-btn ob-btn-secondary ob-btn-small"
            onClick={() => {
              void requestHostAccess().then((granted) => {
                if (granted) {
                  setNotice('none');
                  void open();
                }
              });
            }}
          >
            {t('Allow OneBag on store sites')}
          </button>
        </div>
      )}
      {notice === 'no-store' && (
        <div role="status" style={{ fontSize: 12.5, color: 'var(--ob-muted)', marginTop: 6 }}>
          {t('Open the store first, then press this again.')}
        </div>
      )}
      {target && (
        <ReportDialog
          url={target.url}
          page={target.page}
          units={unitsOf(new URL(target.url).origin)}
          onClose={() => setTarget(null)}
          onCopied={onCopied}
        />
      )}
    </div>
  );
};

export interface ReportDialogProps {
  url?: string;
  page?: PageCheck | null;
  units?: number;
  stores?: StoreRecord[];
  unitsOf?: (origin: string) => number;
  onClose: () => void;
  onCopied: () => void;
}

export const ReportDialog: React.FC<ReportDialogProps> = ({
  url: initialUrl,
  page = null,
  units,
  stores = [],
  unitsOf,
  onClose,
  onCopied,
}) => {
  const ref = useRef<HTMLDivElement | null>(null);
  useDialog(ref, true, onClose);
  const [urlInput, setUrlInput] = useState(() => initialUrl || stores[0]?.origin || '');
  const [problem, setProblem] = useState<ReportProblem>('add');
  const [comment, setComment] = useState('');
  const [copyFailed, setCopyFailed] = useState(false);
  const [firefoxNeedsAccess, setFirefoxNeedsAccess] = useState(false);

  useEffect(() => {
    if (!isFirefox()) return;
    void hasHostAccess().then((allowed) => setFirefoxNeedsAccess(!allowed));
  }, []);

  const normalizedUrl = useMemo(() => {
    const raw = (initialUrl ?? urlInput).trim();
    if (!raw) return '';
    const candidate = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    return safeHttpUrl(candidate) ?? '';
  }, [initialUrl, urlInput]);

  const resolvedUnits = useMemo(() => {
    if (typeof units === 'number') return units;
    if (!normalizedUrl || !unitsOf) return 0;
    try {
      return unitsOf(new URL(normalizedUrl).origin);
    } catch {
      return 0;
    }
  }, [units, normalizedUrl, unitsOf]);

  const version =
    typeof chrome !== 'undefined' && chrome.runtime?.getManifest
      ? chrome.runtime.getManifest().version
      : '0.1.0';

  const report = useMemo(
    () =>
      buildStoreReport({
        url: normalizedUrl || 'https://unknown-store.invalid/',
        problem,
        comment,
        page,
        unitsInOneBag: resolvedUnits,
        version,
        browser: describeBrowser(navigator.userAgent),
      }),
    [normalizedUrl, problem, comment, page, resolvedUnits, version],
  );
  const box = useRef<HTMLPreElement | null>(null);
  useEffect(() => {
    box.current?.scrollTo({ top: 0 });
  }, [report]);

  const copy = async () => {
    const worked = await navigator.clipboard.writeText(report).then(
      () => true,
      () => false,
    );
    setCopyFailed(!worked);
    if (!worked) return;
    onCopied();
    onClose();
  };

  let hostLabel = 'store';
  if (normalizedUrl) {
    try {
      hostLabel = new URL(normalizedUrl).hostname;
    } catch {
      hostLabel = 'store';
    }
  }
  const issue = `${ISSUES_URL}?${new URLSearchParams({
    title: `Store not working: ${hostLabel}`,
    body: `\`\`\`text\n${report}\n\`\`\``,
  }).toString()}`;

  return (
    <div
      ref={ref}
      className="ob-backdrop ob-backdrop-center"
      role="dialog"
      aria-modal="true"
      aria-label={t('Report a store')}
      style={{ textAlign: 'left' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ob-modal">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
          <h2 className="ob-serif" style={{ margin: 0, fontSize: 22, fontWeight: 500 }}>
            {t('Report a store')}
          </h2>
          <button type="button" className="ob-icon-btn" aria-label={t('Close')} onClick={onClose}>
            <IconClose />
          </button>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {firefoxNeedsAccess && (
            <div className="ob-note-strip" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 8 }}>
              <span>{t('Firefox currently blocks OneBag from reading store sites. Allowing access often fixes this right away.')}</span>
              <button
                type="button"
                className="ob-btn ob-btn-secondary ob-btn-small"
                onClick={() => {
                  void requestHostAccess().then((granted) => {
                    if (granted) setFirefoxNeedsAccess(false);
                  });
                }}
              >
                {t('Allow OneBag on store sites')}
              </button>
            </div>
          )}

          {!initialUrl && (
            <div className="ob-field">
              <label className="ob-label" htmlFor="ob-report-url">{t('Store')}</label>
              {stores.length > 0 && (
                <select
                  className="ob-select"
                  aria-label={t('Stores')}
                  value={stores.some((s) => s.origin === urlInput) ? urlInput : ''}
                  onChange={(e) => {
                    if (e.target.value) setUrlInput(e.target.value);
                  }}
                >
                  <option value="">{t('Store')}</option>
                  {stores.map((s) => (
                    <option key={s.origin} value={s.origin}>
                      {s.displayName}
                    </option>
                  ))}
                </select>
              )}
              <input
                id="ob-report-url"
                className="ob-input"
                inputMode="url"
                data-autofocus
                placeholder="https://www.zara.com/..."
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
              />
            </div>
          )}

          <div className="ob-field">
            <label className="ob-label" htmlFor="ob-report-problem">{t('What goes wrong?')}</label>
            <select
              id="ob-report-problem"
              className="ob-select"
              data-autofocus={initialUrl ? true : undefined}
              value={problem}
              onChange={(e) => setProblem(e.target.value as ReportProblem)}
            >
              {(Object.keys(REPORT_PROBLEMS) as ReportProblem[]).map((key) => (
                <option key={key} value={key}>{t(REPORT_PROBLEMS[key])}</option>
              ))}
            </select>
          </div>
          <div className="ob-field">
            <label className="ob-label" htmlFor="ob-report-comment">{t('Anything to add? (optional)')}</label>
            <textarea id="ob-report-comment" className="ob-input" rows={2} maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} />
          </div>
          <div className="ob-field">
            <span className="ob-label">{t('This is the whole report')}</span>
            <pre ref={box} className="ob-report">{report}</pre>
            <span style={{ fontSize: 12.5, color: 'var(--ob-muted)', lineHeight: 1.45 }}>
              {t('OneBag sends nothing by itself. Copy it and send it to whoever gave you OneBag, or post it on GitHub, where anyone can read it.')}
            </span>
          </div>
          <button type="button" className="ob-btn ob-btn-primary" style={{ width: '100%', justifyContent: 'center' }} onClick={() => void copy()}>
            {t('Copy report')}
          </button>
          {copyFailed && (
            <div role="alert" style={{ fontSize: 13, color: 'var(--ob-danger)' }}>{t("Your browser didn't allow copying the report.")}</div>
          )}
          <a className="ob-text-btn" style={{ alignSelf: 'center' }} href={issue} target="_blank" rel="noreferrer">
            {t('Post on GitHub (needs an account)')}
          </a>
        </div>
      </div>
    </div>
  );
};
