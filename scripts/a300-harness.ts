// Dev only: run the A300 poller against a local server (not part of the bundle): CLOUD_URL=… FYZZY_A300_HOSTS=ip npx tsx scripts/a300-harness.ts.
import { startA300 } from '../src/a300/boards.js';
const url = process.env.CLOUD_URL!;
startA300(async (boards) => {
  const res = await fetch(`${url}/api/bridge/a300`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Device-Uid': 'sim-box', 'X-Device-Secret': 'sim-secret' }, body: JSON.stringify({ boards }) });
  const n = boards.reduce((a, b) => a + b.frames.length, 0);
  if (n) console.log('posted', n, 'frames →', res.status, await res.text());
  if (!res.ok) throw new Error('HTTP ' + res.status);
});
