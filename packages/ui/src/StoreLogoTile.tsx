import React, { useEffect, useMemo, useState } from 'react';
import { buildDirectStoreIconCandidates } from '@onebag/core';
import { IconBag } from './Icons.tsx';

export interface StoreLogoTileProps {
  name: string;
  origin?: string;
  logoDataUrl: string | null;
  /** @deprecated Unused; retained as optional for caller compatibility. */
  monogramColor?: string;
  size?: number;
}

/**
 * Displays ONLY the real brand logo/icon fetched directly from the brand's own website.
 * Walks real origin candidates (`logoDataUrl` -> `apple-touch-icon.png` -> `favicon.ico`)
 * and renders a clean neutral bag icon only if the store cannot be reached. Never generates fake logos.
 */
const PLACEHOLDER_HOST_RE = /(?:^|\.)(?:example|local|invalid|test|localhost)$/i;

function isPlaceholderOrigin(origin: string): boolean {
  try {
    return PLACEHOLDER_HOST_RE.test(new URL(origin).hostname);
  } catch {
    return true;
  }
}

export const StoreLogoTile: React.FC<StoreLogoTileProps> = ({
  name,
  origin,
  logoDataUrl,
  size = 38,
}) => {
  const candidates = useMemo(() => {
    const list: string[] = [];
    if (logoDataUrl) list.push(logoDataUrl);
    if (origin && !isPlaceholderOrigin(origin)) {
      for (const url of buildDirectStoreIconCandidates(origin)) {
        if (!list.includes(url)) list.push(url);
      }
    }
    return list;
  }, [logoDataUrl, origin]);

  const [idx, setIdx] = useState(0);

  useEffect(() => {
    setIdx(0);
  }, [logoDataUrl, origin]);

  const currentSrc = candidates[idx];
  const isSvgBadge = Boolean(currentSrc?.startsWith('data:image/svg+xml'));

  return (
    <div
      className="ob-store-logo"
      data-svg-badge={isSvgBadge ? 'true' : undefined}
      style={{ width: size, height: size }}
      title={name}
      aria-hidden="true"
    >
      {currentSrc ? (
        <img
          src={currentSrc}
          alt=""
          referrerPolicy="no-referrer"
          style={{ objectFit: isSvgBadge ? 'cover' : 'contain', padding: isSvgBadge ? 0 : (size >= 32 ? 3 : 1) }}
          onLoad={(e) => {
            if (e.currentTarget.naturalWidth <= 1 || e.currentTarget.naturalHeight <= 1) {
              setIdx((prev) => prev + 1);
            }
          }}
          onError={() => setIdx((prev) => prev + 1)}
        />
      ) : (
        <span style={{ color: 'var(--ob-muted)', display: 'flex' }}>
          <IconBag size={Math.max(11, Math.round(size * 0.45))} />
        </span>
      )}
    </div>
  );
};
