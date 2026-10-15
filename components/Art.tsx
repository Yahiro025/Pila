'use client';

import { useState } from 'react';
import type { JSX } from 'react';
import { assetUrl } from '../lib/assets';
import type { AssetName } from '../lib/assets';
import { ASSET_SIZES } from '../lib/asset-sizes';

// Task 4.0 — decorative image. Missing or unloadable assets must leave the
// screen exactly as the text-only version: the img removes itself on error.
export interface ArtProps {
  name: AssetName;
  width?: number;
  height?: number;
  className?: string;
}

export function Art({ name, width, height, className }: ArtProps): JSX.Element | null {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  const size = ASSET_SIZES[name];
  return (
    <img
      className={className}
      src={assetUrl(name)}
      alt=""
      width={width ?? size?.w}
      height={height ?? size?.h}
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={(): void => {
        setFailed(true);
      }}
    />
  );
}

export default Art;
