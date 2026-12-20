import React, { useState } from 'react';
import { buildMonogramSvgDataUrl } from '@onebag/core';

interface StoreLogoTileProps {
  name: string;
  logoDataUrl: string | null;
  monogramColor: string;
  size?: number;
}

export const StoreLogoTile: React.FC<StoreLogoTileProps> = ({
  name,
  logoDataUrl,
  monogramColor,
  size = 36,
}) => {
  const [failed, setFailed] = useState(false);
  const src = !failed && logoDataUrl ? logoDataUrl : buildMonogramSvgDataUrl(name, monogramColor);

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
