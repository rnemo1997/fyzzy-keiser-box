// Dev only: run the A300 poller against a local server (not part of the bundle):
//   CLOUD_URL=… BRIDGE_UID=… BRIDGE_SECRET=… npx tsx scripts/a300-harness.ts
// It heartbeats like the box does, so the cloud decides whether to look for boards.
import { startA300, configureA300 } from '../src/a300/boards.js';
const url = process.env.CLOUD_URL!;
const uid = process.env.BRIDGE_UID ?? 'sim-box';
const secret = process.env.BRIDGE_SECRET ?? 'sim-secret';
const beat = async () => {
  const res = await fetch(`${url}/api/bridge/heartbeat`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ deviceUid: uid, deviceSecret: secret, state: 'running' }) });
  const reply: any = await res.json();
  console.log('heartbeat', res.status, JSON.stringify(reply.a300));
  configureA300(reply.a300);
};
setInterval(() => beat().catch((e) => console.log('heartbeat failed', e.message)), 5000);
beat().catch(() => {});
startA300(async (boards) => {
  const res = await fetch(`${url}/api/bridge/a300`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Device-Uid': uid, 'X-Device-Secret': secret }, body: JSON.stringify({ boards }) });
  const n = boards.reduce((a, b) => a + b.frames.length, 0);
  console.log('posted', boards.length, 'boards,', n, 'frames →', res.status, await res.text());
  if (!res.ok) throw new Error('HTTP ' + res.status);
});
