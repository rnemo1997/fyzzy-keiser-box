// #206 / #145 (Stacey 3-12): the Keiser A400's 100 Hz per-set trace.
//
// Every Hub export zip carries a time_series.csv next to reps.csv: per sample
// the set-relative counter ("Epoch Time", 10 ms steps) and L/R position,
// velocity, force and power. The cloud needs it to measure hold times and to
// draw the real ROM line the Keiser screen shows.
//
// The tail export runs every 3 s over the last ~6 minutes, so we must NOT send
// the trace every tick. Instead we keep the newest copy of each set in memory
// and send it once the set has been quiet for SET_QUIET_MS (a hold produces no
// samples at all, so this must be longer than any realistic hold). If a set
// grows after it was sent, it is sent again (the cloud replaces it).
import zlib from 'node:zlib';
import type { RepRow } from './apolloClient.js';
import { parseCsv } from './apolloClient.js';

export const TRACE_COLUMNS: Array<[string, string]> = [
  ['epoch', 'Epoch Time'],
  ['L Position', 'L Position'],
  ['R Position', 'R Position'],
  ['L Velocity', 'L Velocity'],
  ['R Velocity', 'R Velocity'],
  ['L Force (N)', 'L Force (N)'],
  ['R Force (N)', 'R Force (N)'],
  ['L Power', 'L Power'],
  ['R Power', 'R Power'],
];

const SET_QUIET_MS = 45_000;
const FORGET_MS = 6 * 60 * 60 * 1000;

interface SetBuf {
  userId: string;
  model: string;
  set: string;
  firstCompletedAt: number;
  lastCompletedAt: number;
  rows: Map<number, string[]>;   // counter → values (dedupes overlapping exports)
  changedAt: number;             // wall clock of the last new sample
  sentCount: number;             // rows already delivered
}

export interface TracePayload {
  userId: string; model: number; set: number; hz: number;
  firstCompletedAt: number; lastCompletedAt: number;
  columns: string[]; data: string;
}

export class TraceCollector {
  private sets = new Map<string, SetBuf>();

  /**
   * Absorb one export: reps (to know each set's time span) + the raw
   * time_series.csv text. Sets are keyed on user + machine + set number + the
   * set's first rep time, because the Hub's set counter restarts after a
   * re-login (#152) and would otherwise merge two different sets.
   */
  absorb(reps: RepRow[], timeSeriesCsv: string | undefined, now = Date.now()): void {
    if (!timeSeriesCsv || reps.length === 0) return;
    const spans = new Map<string, { first: number; last: number }>();
    for (const r of reps) {
      const t = Number(r['Completed At']);
      if (!r['User ID'] || !r['Model Number'] || !Number.isFinite(t)) continue;
      const k = `${r['User ID']}|${r['Model Number']}|${r['Set']}`;
      const s = spans.get(k);
      if (!s) spans.set(k, { first: t, last: t });
      else { s.first = Math.min(s.first, t); s.last = Math.max(s.last, t); }
    }
    for (const row of parseCsv(timeSeriesCsv)) {
      const k = `${row['User ID']}|${row['Model Number']}|${row['Set']}`;
      const span = spans.get(k);
      if (!span) continue;
      const key = `${k}|${span.first}`;
      let buf = this.sets.get(key);
      if (!buf) {
        const [userId, model, set] = k.split('|');
        buf = { userId, model, set, firstCompletedAt: span.first, lastCompletedAt: span.last, rows: new Map(), changedAt: now, sentCount: 0 };
        this.sets.set(key, buf);
      }
      buf.lastCompletedAt = Math.max(buf.lastCompletedAt, span.last);
      const counter = Number(row['Epoch Time']);
      if (!Number.isFinite(counter) || buf.rows.has(counter)) continue;
      buf.rows.set(counter, TRACE_COLUMNS.slice(1).map(([, src]) => row[src] ?? ''));
      buf.changedAt = now;
    }
  }

  /** Sets that are finished (quiet) and have rows the cloud has not seen yet. */
  due(now = Date.now()): Array<{ key: string; payload: TracePayload; rows: number }> {
    const out: Array<{ key: string; payload: TracePayload; rows: number }> = [];
    for (const [key, b] of this.sets) {
      if (now - b.changedAt > FORGET_MS) { this.sets.delete(key); continue; }
      if (now - b.changedAt < SET_QUIET_MS || b.rows.size <= b.sentCount) continue;
      const lines = [...b.rows.entries()].sort((a, c) => a[0] - c[0]).map(([c, v]) => [c, ...v].join(','));
      out.push({
        key,
        rows: b.rows.size,
        payload: {
          userId: b.userId, model: Number(b.model), set: Number(b.set), hz: 100,
          firstCompletedAt: b.firstCompletedAt, lastCompletedAt: b.lastCompletedAt,
          columns: TRACE_COLUMNS.map(([name]) => name),
          data: zlib.gzipSync(lines.join('\n')).toString('base64'),
        },
      });
    }
    return out;
  }

  markSent(key: string, rows: number): void {
    const b = this.sets.get(key);
    if (b) b.sentCount = rows;
  }

  get size(): number { return this.sets.size; }
}
