// Task 2.4 — headless full-game check. Runs n=60 and n=13 with saturated
// chat, prints PASS or the violations, exits 1 on failure.
// No top-level await: everything runs inside main().
import { runGame } from '../tests/sim/harness';
import { auditPacing, auditSecrecy } from '../tests/sim/audits';

async function main(): Promise<void> {
  let failed = false;
  for (const n of [60, 13]) {
    const log = await runGame({ n, seed: 1, chat: true });
    const violations = [...auditSecrecy(log), ...auditPacing(log)];
    const big = log.snapshotBytes.filter((b) => b > 50_000);
    if (log.finalPayload === null) {
      violations.push('sim: no final event');
    }
    if (big.length > 0) {
      violations.push(`sim: ${big.length} snapshots exceed 50_000 bytes`);
    }
    const peak = log.net.peakPerSecond();
    const hostTimes = log.net.events
      .filter((e) => e.event !== 'chat')
      .map((e) => e.at)
      .sort((a, b) => a - b);
    let hostOnlyPeak = 0;
    for (let i = 0; i < hostTimes.length; i++) {
      const start = hostTimes[i] as number;
      let count = 0;
      for (let j = i; j < hostTimes.length && (hostTimes[j] as number) < start + 1000; j++) count += 1;
      if (count > hostOnlyPeak) hostOnlyPeak = count;
    }
    const maxSnapshotBytes = log.snapshotBytes.reduce((max, bytes) => Math.max(max, bytes), 0);
    if (violations.length === 0) {
      console.log(
        `n=${n} PASS final=yes results=${log.results.length} aggregate-peak=${peak}/s host-only-peak=${hostOnlyPeak}/s snapshot-max=${maxSnapshotBytes}B (${log.snapshotBytes.length} steps) sim=${log.simSeconds.toFixed(1)}s`,
      );
    } else {
      failed = true;
      console.log(
        `n=${n} FAIL (${violations.length} violations, aggregate-peak=${peak}/s host-only-peak=${hostOnlyPeak}/s snapshot-max=${maxSnapshotBytes}B)`,
      );
      for (const m of violations) console.log(`  ${m}`);
    }
  }
  if (failed) process.exit(1);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
