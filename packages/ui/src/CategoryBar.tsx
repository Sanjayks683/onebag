import React from 'react';
import { CATEGORY_COLORS, CATEGORY_META, type CategoryId, t } from '@onebag/core';

interface CategoryBarProps {
  counts: Partial<Record<CategoryId, number>>;
  totalCount: number;
  selected: CategoryId | 'all';
  onSelect: (value: CategoryId | 'all') => void;
}

interface CategoryBarProps {
  counts: Partial<Record<CategoryId, number>>;
  totalCount: number;
  selected: CategoryId | 'all';
  onSelect: (value: CategoryId | 'all') => void;
  allowedCategories?: CategoryId[];
  accentColor?: string;
}

export const CategoryBar: React.FC<CategoryBarProps> = ({
  counts,
  totalCount,
  selected,
  onSelect,
  allowedCategories,
  accentColor,
}) => {
  const pool = allowedCategories ?? (Object.keys(CATEGORY_META) as CategoryId[]);
  const activeCategories = pool
    .filter((cat) => (counts[cat] ?? 0) > 0)
    .sort((a, b) => CATEGORY_META[a].order - CATEGORY_META[b].order);

  if (activeCategories.length <= 1) return null;

  return (
    <div className="ob-scroll-x" role="tablist" aria-label={t('Filter by lifestyle category')}>
      <button
        type="button"
        role="tab"
        aria-selected={selected === 'all'}
        data-active={selected === 'all' ? 'true' : 'false'}
        className="ob-chip"
        style={selected === 'all' && accentColor ? { background: accentColor, borderColor: accentColor } : undefined}
        onClick={() => onSelect('all')}
      >
        {t('All')}{' '}<span className="ob-chip-count">{totalCount}</span>
      </button>
      {activeCategories.map((cat) => (
        <button
          key={cat}
          type="button"
          role="tab"
          aria-selected={selected === cat}
          data-active={selected === cat ? 'true' : 'false'}
          className="ob-chip"
          style={selected === cat ? { background: CATEGORY_COLORS[cat], borderColor: CATEGORY_COLORS[cat] } : undefined}
          onClick={() => onSelect(cat)}
        >
          <span
            className="ob-cat-dot"
            style={{ background: selected === cat ? '#FFFDF9' : CATEGORY_COLORS[cat] }}
            aria-hidden="true"
          />
          {t(CATEGORY_META[cat].shortLabel)}
          <span className="ob-chip-count">{counts[cat]}</span>
        </button>
      ))}
    </div>
  );
};
