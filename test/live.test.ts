import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLiveHub, type SseMessage } from '../src/server/live.js';

// The hub with a fake snapshot loader and fake timers. The real SSE route is in api.test.ts.

const THROTTLE = 250;
const HEARTBEAT = 15_000;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(load?: (runId: string) => Promise<unknown>) {
  let version = 0;
  const loadSnapshot = vi.fn(load ?? (async (runId: string) => ({ runId, version: ++version })));
  const onError = vi.fn();
  const hub = createLiveHub({
    loadSnapshot,
    onError,
    throttleMs: THROTTLE,
    heartbeatMs: HEARTBEAT,
  });
  const client = () => {
    const messages: SseMessage[] = [];
    return { messages, send: (m: SseMessage) => void messages.push(m) };
  };
  const snapshots = (messages: SseMessage[]) =>
    messages.filter((m) => m.event === 'snapshot').map((m) => m.data);
  return { hub, loadSnapshot, onError, client, snapshots };
}

describe('live hub', () => {
  it('sends a snapshot to a new client right away', async () => {
    const { hub, client, snapshots } = setup();
    const c = client();
    hub.subscribe('r1', c.send);
    await vi.advanceTimersByTimeAsync(0);
    expect(snapshots(c.messages)).toEqual([{ runId: 'r1', version: 1 }]);
    hub.close();
  });

  it('throttles a burst of changes into one snapshot for all subscribers of the run', async () => {
    const { hub, loadSnapshot, client, snapshots } = setup();
    const a = client();
    const b = client();
    const other = client();
    hub.subscribe('r1', a.send);
    hub.subscribe('r1', b.send);
    hub.subscribe('r2', other.send);
    await vi.advanceTimersByTimeAsync(0);
    loadSnapshot.mockClear();

    for (let i = 0; i < 10; i++) hub.notify('r1');
    await vi.advanceTimersByTimeAsync(THROTTLE);

    expect(loadSnapshot).toHaveBeenCalledTimes(1);
    expect(snapshots(a.messages)).toHaveLength(2);
    expect(snapshots(b.messages)).toHaveLength(2);
    expect(snapshots(other.messages)).toHaveLength(1); // only its connect snapshot
    hub.close();
  });

  it('does not lose a change that arrives while a snapshot is loading', async () => {
    let release: () => void = () => {};
    let n = 0;
    const { hub, client, snapshots } = setup(async () => {
      n++;
      if (n === 2) await new Promise<void>((r) => (release = r)); // the first flush is slow
      return n;
    });
    const c = client();
    hub.subscribe('r1', c.send);
    await vi.advanceTimersByTimeAsync(0);

    hub.notify('r1');
    await vi.advanceTimersByTimeAsync(THROTTLE); // flush 1 starts loading, then stalls
    hub.notify('r1'); // arrives mid-load
    release();
    await vi.advanceTimersByTimeAsync(THROTTLE); // flush 2

    expect(snapshots(c.messages)).toEqual([1, 2, 3]);
    hub.close();
  });

  it('ignores changes to runs nobody watches', async () => {
    const { hub, loadSnapshot } = setup();
    hub.notify('r1');
    await vi.advanceTimersByTimeAsync(THROTTLE);
    expect(loadSnapshot).not.toHaveBeenCalled();
    hub.close();
  });

  it('stops sending after unsubscribe', async () => {
    const { hub, loadSnapshot, client } = setup();
    const c = client();
    const unsubscribe = hub.subscribe('r1', c.send);
    await vi.advanceTimersByTimeAsync(0);
    unsubscribe();
    hub.notify('r1');
    await vi.advanceTimersByTimeAsync(HEARTBEAT);
    expect(loadSnapshot).toHaveBeenCalledTimes(1);
    expect(c.messages).toHaveLength(1);
    hub.close();
  });

  it('sends a heartbeat ping to every client', async () => {
    const { hub, client } = setup();
    const a = client();
    const b = client();
    hub.subscribe('r1', a.send);
    hub.subscribe('r2', b.send);
    await vi.advanceTimersByTimeAsync(HEARTBEAT);
    expect(a.messages.filter((m) => m.event === 'ping')).toHaveLength(1);
    expect(b.messages.filter((m) => m.event === 'ping')).toHaveLength(1);
    hub.close();
  });

  it('reports a failed load and keeps working', async () => {
    let fail = true;
    const { hub, onError, client, snapshots } = setup(async () => {
      if (fail) throw new Error('db down');
      return 'ok';
    });
    const c = client();
    hub.subscribe('r1', c.send);
    await vi.advanceTimersByTimeAsync(0);
    expect(onError).toHaveBeenCalledWith(expect.any(Error), 'r1');

    fail = false;
    hub.notify('r1');
    await vi.advanceTimersByTimeAsync(THROTTLE);
    expect(snapshots(c.messages)).toEqual(['ok']);
    hub.close();
  });
});
