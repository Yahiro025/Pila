'use client';

import type { JSX } from 'react';
import { HostShell } from '../../components/host/HostShell';
import '../../components/host/host.css';
import { useHost } from '../../lib/useHost';

export default function HostPage(): JSX.Element {
  const host = useHost();
  return (
    <HostShell
      view={host.view}
      error={host.error}
      onStart={host.start}
      onPause={host.pause}
      onResume={host.resume}
      onSkip={host.skip}
      onToggleChat={host.toggleChat}
      onReset={host.resetRoom}
    />
  );
}
