import React from 'react';

interface BrandMarkProps {
  size?: number;
}

/** Minimalist woven-handle tote silhouette designed specifically for OneBag. */
export const BrandMark: React.FC<BrandMarkProps> = ({ size = 22 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 28 28"
    fill="none"
    aria-hidden="true"
    style={{ flexShrink: 0 }}
  >
    <rect x="4" y="9" width="20" height="16" rx="4" fill="var(--ob-brand-mark-bg)" />
    <path
      d="M9.5 11.5V7.5a4.5 4.5 0 0 1 9 0v4"
      stroke="var(--ob-brand-mark-bg)"
      strokeWidth="2.1"
      strokeLinecap="round"
    />
    <path
      d="M9.5 15.5h9"
      stroke="var(--ob-brand-mark-stroke)"
      strokeWidth="1.5"
      strokeLinecap="round"
      opacity="0.7"
    />
    <circle cx="14" cy="20" r="1.4" fill="var(--ob-accent)" />
  </svg>
);
