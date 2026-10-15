// Task 4.0 — asset registry (plan Section 11). Art is decorative and additive.
export const ASSET_BASE = '/assets';

export type AssetName = `${'characters' | 'props' | 'badges' | 'icons' | 'ui' | 'backdrops' | 'rank'}/${string}`;

export const assetUrl = (name: AssetName): string => `${ASSET_BASE}/${name}.webp`;

export const avatarFor = (slot: number): AssetName => `characters/avatar-${(slot % 6) + 1}`;
