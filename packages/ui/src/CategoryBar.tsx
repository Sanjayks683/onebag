import React from 'react';
import { CATEGORY_META, type CategoryId } from '@onebag/core';

interface CategoryBarProps {
  counts: Partial<Record<CategoryId, number>>;
  totalCount: number;
  selected: CategoryId | 'all';
  onSelect: (value: CategoryId | 'all') => void;
}

const CAT_DOT: Record<CategoryId, string> = {
  clothes: '#4a3d31',
  footwear: '#234257',
  skincare: '#24684f',
  makeup: '#a82c56',
  haircare: '#6d4b37',
  fragrance: '#8f5a1f',
  accessories: '#564c40',
  jewelry: '#a07932',
  home: '#4f5a4a',
  other: '#6c6358',
};

export const CategoryBar: React.FC<CategoryBarProps> = ({
  counts,
  totalCount,
  selected,
  onSelect,
}) => {
  const activeCategories = (Object.keys(CATEGORY_META) as CategoryId[])
    .filter((cat) => (counts[cat] ?? 0) > 0)
    .sort((a, b) => CATEGORY_META[a].order - CATEGORY_META[b].order);

  if (activeCategories.length <= 1) return null;

  return (
    <div className="ob-scroll-x" role="tablist" aria-label="Filter by lifestyle category">
      <button
        type="button"
        role="tab"
        aria-selected={selected === 'all'}
        data-active={selected === 'all' ? 'true' : 'false'}
        className="ob-chip"
        onClick={() => onSelect('all')}
      >
        All <span className="ob-chip-count">{totalCount}</span>
      </button>
      {activeCategories.map((cat) => (
        <button
          key={cat}
          type="button"
          role="tab"
          aria-selected={selected === cat}
          data-active={selected === cat ? 'true' : 'false'}
          className="ob-chip"
          onClick={() => onSelect(cat)}
        >
          <span
            className="ob-cat-dot"
            style={{ background: selected === cat ? '#FFFDF9' : CAT_DOT[cat] }}
            aria-hidden="true"
          />
          {CATEGORY_META[cat].shortLabel}
          <span className="ob-chip-count">{counts[cat]}</span>
        </button>
      ))}
    </div>
  );
};
