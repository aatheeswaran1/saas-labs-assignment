import { useEffect, useState } from 'react';
import type { Dashboard } from '../server/view.js';

export interface RunOption {
  run_id: string;
  events: number;
}

const RUNS_POLL_MS = 3000;
/** Two missed heartbeats (server pings every 15 s): treat the stream as dead and reopen it. */
const STALE_MS = 35_000;

/** The run list, most recently active first. Polled: it only feeds the selector. */
export function useRuns(): RunOption[] {
  const [runs, setRuns] = useState<RunOption[]>([]);
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const res = await fetch('/api/runs');
        if (!res.ok) return;
        const body = (await res.json()) as { runs: RunOption[] };
        if (active) setRuns(body.runs);
      } catch {
        // offline: keep the last list, try again on the next tick
      }
    };
    void load();
    const timer = setInterval(() => void load(), RUNS_POLL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  return runs;
}

export type Connection = 'connecting' | 'connected' | 'disconnected';

/**
 * Live dashboard of one run over SSE. Every message is a full snapshot, so a reconnect
 * (by the browser, or by our watchdog) recovers the whole state by itself.
 */
export function useLiveDashboard(runId: string | null) {
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [connection, setConnection] = useState<Connection>('connecting');

  useEffect(() => {
    if (!runId) return;
    let source: EventSource | undefined;
    let watchdog: ReturnType<typeof setTimeout> | undefined;

    // EventSource retries on its own, but not after an HTTP error, and it may not notice
    // a silently dropped connection. The watchdog covers both.
    const alive = () => {
      clearTimeout(watchdog);
      watchdog = setTimeout(() => {
        source?.close();
        setConnection('disconnected');
        connect();
      }, STALE_MS);
    };

    const connect = () => {
      source = new EventSource(`/api/live?run_id=${encodeURIComponent(runId)}`);
      source.onopen = () => setConnection('connected');
      source.onerror = () => setConnection('disconnected');
      source.addEventListener('ping', alive);
      source.addEventListener('snapshot', (e) => {
        alive();
        setConnection('connected');
        setDashboard(JSON.parse(e.data) as Dashboard);
      });
      alive();
    };

    connect();
    return () => {
      clearTimeout(watchdog);
      source?.close();
    };
  }, [runId]);

  // After switching runs, hide the old run's snapshot until the new one arrives.
  return { dashboard: dashboard?.run_id === runId ? dashboard : null, connection };
}
