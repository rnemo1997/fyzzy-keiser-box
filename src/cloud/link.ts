// Outbound link to Fyzzy cloud. Everything is client-initiated (no inbound ports):
//  - heartbeat: announce presence + learn whether we've been claimed by a practice
//  - ingest:    drain the local outbox (reps batches) once linked
//  - live:      push realtime events over a WebSocket (Phase 4)
import WebSocket from 'ws';
import { createHash } from 'node:crypto';
import { config } from '../config.js';
import { loadState, saveState } from '../state.js';
import { ack, peek, pending } from '../buffer/db.js';
import { currentVersion } from '../update/updater.js';
import { handshakeAgeSec } from '../remote/wg.js';
import { readHealth } from '../remote/health.js';
import { logger } from '../util/log.js';

const log = logger('cloud');

export interface HeartbeatReply {
  claimed: boolean;
  practiceId?: number;
  /** The practice's current UTC offset in minutes (e.g. 120 for CEST, 660 for
   *  AEDT). The box uses this for the Hub export window so it never depends on
   *  the Pi's OS timezone. Absent → fall back to the system tz. */
  tzOffsetMinutes?: number;
  timezone?: string;
  /** On-demand sync command from the cloud: re-export this window now. */
  sync?: { from: string; to: string };
  /** On-demand: run an OTA update check now (instead of waiting for the timer). */
  checkUpdate?: boolean;
  /** Keiser Hub login pushed from Fyzzy (the practice set it there). Sent only
   *  when the box doesn't have it yet or it changed (see hubCredFp). */
  hubCredentials?: { email: string; password: string };
  /** Whether this practice uses A300 boards and where to look for them; absent on an older cloud. */
  a300?: { enabled: boolean; search: boolean; hosts: string[] };
  /** Cloud → Bridge commands to run against the Hub (e.g. create a Hub account
   *  for a client). Run via the Fyzzy support account; report back per command. */
  commands?: BridgeCmd[];
}

export interface BridgeCmd {
  id: number;
  type: string;
  payload: Record<string, any>;
}

export class CloudLink {
  private ws: WebSocket | null = null;

  private url(pathname: string): string { return new URL(pathname, config.cloud.baseUrl).toString(); }

  /** Announce presence + discover claim status. Called on a timer. */
  async heartbeat(hubReachable: boolean): Promise<HeartbeatReply> {
    const st = loadState();
    // Second liveness signal (net-layer): seconds since the last WireGuard
    // handshake with the hub. null when not enrolled / tunnel down.
    const wgHandshakeAgeSec = await handshakeAgeSec();
    // Host health (undervoltage/brownout + CPU temp) so a power problem shows up
    // in the fleet view without SSH.
    const health = await readHealth();
    // Fingerprint of the Hub login we currently have, so the cloud only re-sends
    // credentials when we're missing them or they changed.
    const hubCredFp = st.hub?.email && st.hub?.password
      ? createHash('sha256').update(`${st.hub.email}\n${st.hub.password}`).digest('hex')
      : null;
    const res = await fetch(this.url('/api/bridge/heartbeat'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceUid: st.deviceUid,
        deviceSecret: st.deviceSecret,
        state: st.lifecycle,
        fw: currentVersion(),
        hubReachable,
        pending: pending(),
        liveLagMs: st.lastLiveLagMs ?? null,
        liveLagAt: st.lastLiveLagAt ?? null,
        wgHandshakeAgeSec, // server maps this to wg_last_handshake_at
        hubCredFp,         // server sends hubCredentials only when this differs
        undervoltage: health.undervoltage, // Pi brownout flag (null = unknown)
        tempC: health.tempC,               // CPU temperature °C
      }),
    });
    if (!res.ok) throw new Error(`heartbeat HTTP ${res.status}`);
    const reply = (await res.json()) as HeartbeatReply;

    // First time we learn we've been claimed → go running + remember the practice.
    if (reply.claimed && !st.cloud) {
      saveState({ lifecycle: 'running', cloud: { practiceId: reply.practiceId! } });
      log.info(`claimed by practice ${reply.practiceId}`);
    }
    return reply;
  }

  /** Drain the outbox to the cloud. Safe to call often; acks only what the cloud accepted. */
  async flushOutbox(): Promise<number> {
    const st = loadState();
    if (!st.cloud) return 0; // not linked yet
    let sent = 0;
    for (;;) {
      const batch = peek(50);
      if (batch.length === 0) break;
      const res = await fetch(this.url('/api/bridge/ingest'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Device-Uid': st.deviceUid,
          'X-Device-Secret': st.deviceSecret,
        },
        body: JSON.stringify({ items: batch.map((b) => ({ kind: b.kind, payload: JSON.parse(b.payload) })) }),
      });
      if (!res.ok) { log.warn(`ingest HTTP ${res.status} — will retry`); break; }
      ack(batch.map((b) => b.id));
      sent += batch.length;
    }
    if (sent) log.info(`flushed ${sent} outbox items`);
    return sent;
  }

  /** Push a near-instant presence snapshot (who is on which machine right now). */
  async postPresence(present: unknown[]): Promise<void> {
    const st = loadState();
    if (!st.cloud) return; // not linked yet
    const res = await fetch(this.url('/api/bridge/presence'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Device-Uid': st.deviceUid,
        'X-Device-Secret': st.deviceSecret,
      },
      body: JSON.stringify({ present }),
    });
    if (!res.ok) throw new Error(`presence HTTP ${res.status}`);
  }

  /** A300 boards: their status and the reps they reported since last time. */
  async postA300(boards: unknown[]): Promise<void> {
    const st = loadState();
    if (!st.cloud) return; // not linked yet
    const res = await fetch(this.url('/api/bridge/a300'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Device-Uid': st.deviceUid,
        'X-Device-Secret': st.deviceSecret,
      },
      body: JSON.stringify({ boards }),
    });
    if (!res.ok) throw new Error(`a300 HTTP ${res.status}`);
  }

  /** #206: send finished A400 set traces (100 Hz position/velocity/force). */
  async postTraces(traces: unknown[]): Promise<void> {
    const st = loadState();
    if (!st.cloud) return; // not linked yet
    const res = await fetch(this.url('/api/bridge/traces'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Device-Uid': st.deviceUid,
        'X-Device-Secret': st.deviceSecret,
      },
      body: JSON.stringify({ traces }),
    });
    if (!res.ok) throw new Error(`traces HTTP ${res.status}`);
  }

  /** Sync the Hub's machine inventory so Fyzzy can auto-create machines. */
  async postMachines(machines: unknown[]): Promise<void> {
    const st = loadState();
    if (!st.cloud) return; // not linked yet
    const res = await fetch(this.url('/api/bridge/machines'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Device-Uid': st.deviceUid,
        'X-Device-Secret': st.deviceSecret,
      },
      body: JSON.stringify({ machines }),
    });
    if (!res.ok) throw new Error(`machines HTTP ${res.status}`);
  }

  /** Report the outcome of a queued command back to the cloud. */
  async postCommandResult(commandId: number, ok: boolean, result?: Record<string, any>, error?: string): Promise<void> {
    const st = loadState();
    if (!st.cloud) return;
    const res = await fetch(this.url('/api/bridge/command-result'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Device-Uid': st.deviceUid,
        'X-Device-Secret': st.deviceSecret,
      },
      body: JSON.stringify({ deviceUid: st.deviceUid, deviceSecret: st.deviceSecret, commandId, ok, result, error }),
    });
    if (!res.ok) throw new Error(`command-result HTTP ${res.status}`);
  }

  /** Realtime uplink for live machine events (Phase 4). */
  connectLive(onOpen?: (send: (event: unknown) => void) => void): void {
    const st = loadState();
    if (!st.cloud) return;
    const wsUrl = config.cloud.wsUrl || config.cloud.baseUrl.replace(/^http/, 'ws') + '/bridge/live';
    this.ws = new WebSocket(wsUrl, { headers: { 'X-Device-Uid': st.deviceUid, 'X-Device-Secret': st.deviceSecret } });
    this.ws.on('open', () => { log.info('live ws open'); onOpen?.((e) => this.ws?.send(JSON.stringify(e))); });
    this.ws.on('close', () => { log.warn('live ws closed — reconnect in 5s'); setTimeout(() => this.connectLive(onOpen), 5000); });
    this.ws.on('error', (err) => log.warn('live ws error', (err as Error).message));
  }

  sendLive(event: unknown): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(event));
  }
}
