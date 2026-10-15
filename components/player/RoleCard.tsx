'use client';

import type { JSX } from 'react';
import type { Role } from '../../lib/types';
import type { AssetName } from '../../lib/assets';
import { roleCard } from '../../lib/copy';
import { Art } from '../Art';

export interface RoleCardProps {
  role: Role;
  mates: string[];
}

interface ArtSpec {
  name: AssetName;
  w: number;
  h: number;
}

// Task 4.1 (D31, D25): decorative role badge above the demo's role text. The
// text stays exactly as it is (INSPECTOR, not the art's IMBESTIGADOR); the
// image is optional and leaves the card untouched when it fails to load.
const ROLE_ART: Record<Role, ArtSpec> = {
  S: { name: 'badges/role-sumingit', w: 96, h: 84 },
  I: { name: 'badges/role-imbestigador', w: 96, h: 82 },
};

// Demo reference/pila-demo.html line 697 (role ticket + `Kagrupo mo: ...`).
// The round eyebrow (`Round n / 3 · Grupo X`) is rendered by the shell,
// which owns the round and group names.
export function RoleCard({ role, mates }: RoleCardProps): JSX.Element {
  const card = roleCard(role, mates);
  const art: ArtSpec = ROLE_ART[role];
  return (
    <>
      <div className="ticket">
        <span className="hint">{card.kicker}</span>
        <div style={{ textAlign: 'center' }}>
          <Art name={art.name} width={art.w} height={art.h} />
        </div>
        <div className="big" style={{ fontSize: '38px' }}>
          {card.title}
        </div>
        <span>{card.body}</span>
      </div>
      <p className="hint">{card.mates}</p>
    </>
  );
}

export default RoleCard;
