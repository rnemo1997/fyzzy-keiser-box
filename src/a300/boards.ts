// A300 boards: small Fyzzy boards that listen on an A300's PROGRAM port and
// offer each rep on GET /reps?since=N. The Bridge finds them on its own
// networks, polls them a few times a second and passes the reps on to the
// cloud, where a client who "logged in" on the machine sees them live.
//
// The cloud decides (with every heartbeat) whether this Bridge looks for
// boards at all: only for a practice that added a board on the web, or is
// adding one now. Then: mDNS (_fyzzy-a300._tcp), the addresses the cloud
// knows, and, only while the practice is adding a board or an added board is
// lost, a sweep of the Bridge's own private /24s. A Bridge at a practice
// without an A300 never touches the network for this.
// For development, FYZZY_A300_HOSTS / FYZZY_A300_SWEEP=1 switch it on locally.
import os from 'node:os';
import { Bonjour } from 'bonjour-service';
import { logger } from '../util/log.js';

const log = logger('a300');

export interface A300Frame {
  seq: number;
  at: string;          // ISO time of the rep, from the board's uptime clock
  echip: string;
  rep: number;
  ready: boolean;
  resistance: number;
  power_w: number;
  work: number;
}

export interface A300BoardReport {
  uid: string;
  fw?: string;
  ip?: string;
  echip_present?: boolean | null;
  frames: A300Frame[];
}

interface Board {
  host: string;            // ip[:port]
  uid: string;
  fw?: string;
  since: number | null;    // last seq passed on; null = not synced yet
  echip: boolean | null;
  lastOkAt: number;
  statusAt: number;
  queue: A300Frame[];      // read from the board, not yet accepted by the cloud
  busy: boolean;
}

const POLL_MS = 400;
const STATUS_MS = 10_000;
const SWEEP_MS = 60_000;
const FORGET_MS = 5 * 60_000;
const MAX_QUEUE = 500;

const boards = new Map<string, Board>();   // by host

/** What the cloud last told this Bridge about A300 boards. */
export interface A300Config { enabled: boolean; search: boolean; hosts: string[] }
let cfg: A300Config = { enabled: false, search: false, hosts: [] };
const envOn = !!process.env.FYZZY_A300_HOSTS || process.env.FYZZY_A300_SWEEP === '1';
const enabled = (): boolean => cfg.enabled || envOn;
let mdnsStarted = false;

/** Called with every heartbeat reply. Off → forget the boards and stop polling. */
export function configureA300(next: Partial<A300Config> | undefined): void {
  const was = { on: enabled(), search: cfg.search, hosts: cfg.hosts.join(',') };
  cfg = { enabled: !!next?.enabled, search: !!next?.search, hosts: (next?.hosts ?? []).filter((h) => typeof h === 'string' && /^[\w.:-]{3,80}$/.test(h)) };
  if (!enabled()) {
    if (boards.size) log.info('A300: switched off by the cloud');
    boards.clear();
    return;
  }
  if (!mdnsStarted) { mdnsStarted = true; browseMdns(); }
  if (!was.on || (cfg.search && !was.search) || cfg.hosts.join(',') !== was.hosts) sweep().catch(() => {});
}
let post: ((reports: A300BoardReport[]) => Promise<void>) | null = null;
let lastPostAt = 0;
let posting = false;

async function getJson(url: string, timeoutMs: number): Promise<any> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** Is this address a Fyzzy A300 board? Adds it when it is. */
async function probe(host: string, timeoutMs = 700): Promise<void> {
  if (boards.has(host)) return;
  try {
    const st = await getJson(`http://${host}/status`, timeoutMs);
    const uid = typeof st?.hostname === 'string' ? st.hostname : '';
    if (!uid.startsWith('fyzzy-a300-')) return;
    // The same board on a new address replaces its old entry.
    for (const [h, b] of boards) if (b.uid === uid) boards.delete(h);
    boards.set(host, {
      host, uid, fw: st.fw, since: null, echip: chipFrom(st), lastOkAt: Date.now(), statusAt: Date.now(), queue: [], busy: false,
    });
    log.info(`found A300 board ${uid} at ${host} (fw ${st.fw ?? '?'})`);
  } catch { /* not a board, or not reachable */ }
}

/** rev B reports the eChip-detect line: p6 low = an eChip is in the machine. */
function chipFrom(status: any): boolean | null {
  const p6 = status?.pins?.p6;
  return p6 === 0 ? true : p6 === 1 ? false : null;
}

async function sweep(): Promise<void> {
  const hosts = new Set<string>();
  for (const h of (process.env.FYZZY_A300_HOSTS ?? '').split(',').map((s) => s.trim()).filter(Boolean)) hosts.add(h);
  if (!enabled()) return;
  for (const h of cfg.hosts) hosts.add(h);
  const all = cfg.search || process.env.FYZZY_A300_SWEEP === '1';
  for (const list of all ? Object.values(os.networkInterfaces()) : []) {
    for (const a of list ?? []) {
      // Private /24s only; never sweep a VPN or a public range.
      if (a.family !== 'IPv4' || a.internal || !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)) continue;
      if (a.netmask !== '255.255.255.0') continue;
      const base = a.address.split('.').slice(0, 3).join('.');
      for (let i = 1; i < 255; i++) if (`${base}.${i}` !== a.address) hosts.add(`${base}.${i}`);
    }
  }
  const todo = [...hosts].filter((h) => !boards.has(h));
  const workers = Array.from({ length: 32 }, async () => {
    for (let h = todo.pop(); h; h = todo.pop()) await probe(h);
  });
  await Promise.all(workers);
}

function browseMdns(): void {
  try {
    const bonjour = new Bonjour();
    bonjour.find({ type: 'fyzzy-a300' }, (svc: any) => {
      const ip = (svc.addresses ?? []).find((a: string) => /^\d+\.\d+\.\d+\.\d+$/.test(a));
      if (ip && enabled()) probe(svc.port && svc.port !== 80 ? `${ip}:${svc.port}` : ip, 1500).catch(() => {});
    });
  } catch (e: any) {
    log.debug(`mdns browse unavailable: ${e.message}`);
  }
}

async function poll(b: Board): Promise<void> {
  if (b.busy) return;
  b.busy = true;
  try {
    const now = Date.now();
    if (now - b.statusAt > STATUS_MS) {
      b.statusAt = now;
      const st = await getJson(`http://${b.host}/status`, 1500);
      b.fw = st.fw ?? b.fw;
      b.echip = chipFrom(st);
    }
    // First contact: skip what the board already had; only new reps count.
    const data = await getJson(`http://${b.host}/reps?since=${b.since ?? 4294967295}`, 1500);
    const last = Number(data.last ?? 0);
    if (b.since === null || last < b.since) {      // synced for the first time, or the board restarted
      b.since = b.since === null ? last : 0;
      b.lastOkAt = Date.now();
      return;
    }
    const received = Date.now();
    let since: number = b.since;
    for (const f of data.frames ?? []) {
      if (typeof f.seq !== 'number' || f.seq <= since) continue;
      since = f.seq;
      b.queue.push({
        seq: f.seq,
        at: new Date(received - Math.max(0, Number(data.now_ms) - Number(f.ms))).toISOString(),
        echip: String(f.echip ?? ''),
        rep: Number(f.rep ?? 0),
        ready: !!f.ready,
        resistance: Number(f.resistance ?? 0),
        power_w: Number(f.power_w ?? 0),
        work: Number(f.work ?? 0),
      });
    }
    b.since = since;
    if (b.queue.length > MAX_QUEUE) b.queue.splice(0, b.queue.length - MAX_QUEUE);
    b.lastOkAt = Date.now();
  } catch (e: any) {
    log.debug(`${b.uid}: ${e.message}`);
    if (Date.now() - b.lastOkAt > FORGET_MS) {
      boards.delete(b.host);
      log.info(`A300 board ${b.uid} at ${b.host} gone; will look for it again`);
    }
  } finally {
    b.busy = false;
  }
}

/** Pass on what is queued: at once when there are reps, else as a slow sign of life. */
async function flush(): Promise<void> {
  if (!post || posting || boards.size === 0) return;
  const hasFrames = [...boards.values()].some((b) => b.queue.length > 0);
  if (!hasFrames && Date.now() - lastPostAt < STATUS_MS) return;
  posting = true;
  try {
    const live = [...boards.values()].filter((b) => Date.now() - b.lastOkAt < 30_000 || b.queue.length > 0);
    const sent = live.map((b) => ({ board: b, count: b.queue.length }));
    await post(live.map((b) => ({
      uid: b.uid, fw: b.fw, ip: b.host.split(':')[0], echip_present: b.echip, frames: b.queue.slice(),
    })));
    for (const s of sent) s.board.queue.splice(0, s.count);   // accepted; keep what arrived meanwhile
    lastPostAt = Date.now();
  } catch (e: any) {
    log.debug(`cloud: ${e.message} — keeping ${[...boards.values()].reduce((n, b) => n + b.queue.length, 0)} reps for the next try`);
  } finally {
    posting = false;
  }
}

/** Start looking for boards and passing their reps on. `send` posts to the cloud. */
export function startA300(send: (reports: A300BoardReport[]) => Promise<void>): void {
  post = send;
  if (envOn) { mdnsStarted = true; browseMdns(); }
  sweep().catch(() => {});
  setInterval(() => sweep().catch(() => {}), SWEEP_MS);
  setInterval(() => {
    for (const b of boards.values()) poll(b).then(flush).catch(() => {});
    flush().catch(() => {});
  }, POLL_MS);
}
