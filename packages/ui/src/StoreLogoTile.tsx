import React, { useState } from 'react';
import { buildBrandLogoSvgDataUrl } from '@onebag/core';

interface StoreLogoTileProps {
  name: string;
  origin?: string;
  logoDataUrl: string | null;
  monogramColor?: string;
  size?: number;
}

export const StoreLogoTile: React.FC<StoreLogoTileProps> = ({
  name,
  origin,
  logoDataUrl,
  size = 38,
}) => {
  const [failed, setFailed] = useState(false);
  const src = !failed && logoDataUrl ? logoDataUrl : buildBrandLogoSvgDataUrl(name, origin);

  return (
    <div
      className="ob-store-logo"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <img
        src={src}
        alt=""
        loading="lazy"
        onError={() => setFailed(true)}
      />
    </div>
  );
};
