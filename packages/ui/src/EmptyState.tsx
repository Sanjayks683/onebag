import React from 'react';
import { t } from '@onebag/core';
import { BrandMark } from './BrandMark.tsx';
import { IconArrowRight, IconPlus } from './Icons.tsx';

interface EmptyStateProps {
  compact?: boolean;
  addLabel?: string;
  onAddManual: () => void;
  onLoadSample: () => void;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  compact = false,
  addLabel = t('Add Item Manually'),
  onAddManual,
  onLoadSample,
}) => (
  <div
    className={`ob-panel ob-enter${compact ? '' : ' ob-first-run'}`}
    style={{
      maxWidth: compact ? '100%' : 620,
      margin: compact ? '12px 0' : '28px auto',
      padding: compact ? '26px 20px' : '40px 36px',
      textAlign: 'center',
    }}
  >
    <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 16 }}>
      <BrandMark size={compact ? 30 : 38} />
    </div>
    <h1
      className="ob-serif"
      style={{
        margin: 0,
        fontSize: compact ? 24 : 34,
        fontWeight: 500,
        lineHeight: 1.15,
        letterSpacing: '-0.025em',
      }}
    >
      {t('Every lifestyle bag, in one calm place.')}
    </h1>
    <p
      style={{
        margin: '12px auto 24px',
        maxWidth: '46ch',
        color: 'var(--ob-muted)',
        fontSize: compact ? 13 : 14.5,
        lineHeight: 1.55,
      }}
    >
      {t("Shop as you normally do. When you add something to a store's bag, it shows up here too, so you can see everything you want in one place and what it adds up to.")}
    </p>

    <div
      className="ob-first-steps"
      style={{
        display: 'grid',
        gridTemplateColumns: compact ? '1fr' : 'repeat(3, 1fr)',
        gap: 10,
        textAlign: 'left',
        marginBottom: 26,
      }}
    >
      {[
        ['01', t('Shop anywhere'), t('Works with most clothing, shoe and beauty stores. Nothing to set up.')],
        ['02', t('Buy smarter'), t('Hear when a price drops, you already have two like it, or products clash.')],
        ['03', t('Stay private'), t('Everything stays in your browser. No account and no tracking.')],
      ].map(([num, head, copy]) => (
        <div
          key={num}
          style={{
            padding: '12px 13px',
            borderRadius: 12,
            background: 'var(--ob-bg)',
            border: '1px solid var(--ob-border)',
          }}
        >
          <div className="ob-tabular" style={{ fontSize: 11, color: 'var(--ob-accent)', fontWeight: 500 }}>
            {num}
          </div>
          <div style={{ fontSize: 13, fontWeight: 600, marginTop: 4 }}>{head}</div>
          <div style={{ fontSize: 12, color: 'var(--ob-muted)', marginTop: 3, lineHeight: 1.45 }}>{copy}</div>
        </div>
      ))}
    </div>

    <div style={{ display: 'flex', justifyContent: 'center', gap: 10, flexWrap: 'wrap' }}>
      <button type="button" className="ob-btn ob-btn-primary" onClick={onLoadSample}>
        {t('See an Example')}
        <IconArrowRight size={14} className="ob-arrow" />
      </button>
      <button type="button" className="ob-btn ob-btn-secondary" onClick={onAddManual}>
        <IconPlus size={13} /> {addLabel}
      </button>
    </div>
  </div>
);
