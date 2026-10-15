'use client';

import { notFound, useParams } from 'next/navigation';
import type { JSX } from 'react';
import { PlayerApp } from '../../components/player/PlayerApp';

// create_room only ever issues 4 letters from this alphabet (supabase/schema.sql).
const ROOM_CODE = /^[A-HJ-NP-Z]{4}$/;

export default function PlayerPage(): JSX.Element {
  const params = useParams<{ code: string }>();
  const code = (params.code ?? '').toUpperCase();
  if (!ROOM_CODE.test(code)) notFound();
  return <PlayerApp code={code} />;
}
