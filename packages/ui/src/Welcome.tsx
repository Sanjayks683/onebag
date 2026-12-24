import React from 'react';
import { t } from '@onebag/core';
import { BrandMark } from './BrandMark.tsx';

interface WelcomeProps {
  compact?: boolean;
  onAgree: () => void;
}

const PRIVACY_URL = 'https://github.com/Sanjayks683/onebag/blob/main/PRIVACY.md';

const POINTS: Array<[string, string]> = [
  [
    'What OneBag reads',
    'On store pages: the product (name, size, price, photo), your clicks on buttons like “Add to bag”, what is in the store’s bag, and whether an order went through.',
  ],
  ['What it’s for', 'Showing everything you’ve put in different stores’ bags in one list, and keeping that list up to date.'],
  ['Where it stays', 'In this browser, on this device. OneBag’s makers never receive it. There is no account and there are no ads.'],
];

/** Shown before anything else. Nothing is read on any page until the button is pressed. */
export const Welcome: React.FC<WelcomeProps> = ({ compact = false, onAgree }) => (
  <main className="ob-welcome" style={{ padding: compact ? 14 : '48px 20px', maxWidth: 640, margin: '0 auto' }}>
    <div className="ob-panel ob-first-run" style={{ padding: compact ? '24px 18px' : '40px 40px 34px' }}>
      <BrandMark size={compact ? 32 : 42} />
      <h1 className="ob-serif" style={{ margin: '14px 0 0', fontSize: compact ? 26 : 36, fontWeight: 500, lineHeight: 1.15, letterSpacing: '-0.025em' }}>
        {t('Welcome to OneBag')}
      </h1>
      <p style={{ margin: '10px 0 22px', color: 'var(--ob-muted)', fontSize: compact ? 13.5 : 15, lineHeight: 1.55 }}>
        {t('Shop as you normally do, and see all your shopping bags in one place. Before it starts, here is what OneBag does.')}
      </p>
      <dl style={{ margin: 0, display: 'grid', gap: 16 }}>
        {POINTS.map(([head, copy]) => (
          <div key={head} style={{ borderTop: '1px solid var(--ob-border)', paddingTop: 14 }}>
            <dt style={{ fontSize: 14, fontWeight: 600 }}>{t(head)}</dt>
            <dd style={{ margin: '4px 0 0', fontSize: 13.5, lineHeight: 1.55, color: 'var(--ob-muted)' }}>{t(copy)}</dd>
          </div>
        ))}
      </dl>
      <button type="button" className="ob-btn ob-btn-primary" style={{ width: '100%', justifyContent: 'center', marginTop: 26 }} onClick={onAgree}>
        {t('Agree and start')}
      </button>
      <p style={{ margin: '14px 0 0', fontSize: 12.5, lineHeight: 1.55, color: 'var(--ob-muted)' }}>
        {t('OneBag stays off until you agree. If you’d rather not, just close this. Store pages that are already open need a reload once.')}{' '}
        <a href={PRIVACY_URL} target="_blank" rel="noreferrer" style={{ color: 'inherit' }}>
          {t('Privacy policy')}
        </a>
      </p>
    </div>
  </main>
);
