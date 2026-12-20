import React, { useEffect, useMemo, useState } from 'react';
import { buildDirectStoreIconCandidates } from '@onebag/core';
import { IconBag } from './Icons.tsx';

interface StoreLogoTileProps {
  name: string;
  origin?: string;
  logoDataUrl: string | null;
  monogramColor?: string;
  size?: number;
}

/**
 * Displays ONLY the real brand logo/icon fetched directly from the brand's own website.
 * Walks real origin candidates (`logoDataUrl` -> `apple-touch-icon.png` -> `favicon.ico`)
 * and renders a clean neutral bag icon only if the store cannot be reached. Never generates fake logos.
 */
export const StoreLogoTile: React.FC<StoreLogoTileProps> = ({
  name,
  origin,
  logoDataUrl,
  size = 38,
}) => {
  const candidates = useMemo(() => {
    const list: string[] = [];
    if (logoDataUrl) list.push(logoDataUrl);
    if (origin) {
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

  return (
    <div
      className="ob-store-logo"
      style={{ width: size, height: size }}
      title={name}
      aria-hidden="true"
    >
      {currentSrc ? (
        <img
          src={currentSrc}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          style={{ objectFit: 'contain', padding: size >= 32 ? 3 : 1 }}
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
