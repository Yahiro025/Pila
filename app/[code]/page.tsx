'use client';

import { useParams } from 'next/navigation';
import type { JSX } from 'react';
import { PlayerApp } from '../../components/player/PlayerApp';

export default function PlayerPage(): JSX.Element {
  const params = useParams<{ code: string }>();
  const code = (params.code ?? '').toUpperCase();
  return <PlayerApp code={code} />;
}
