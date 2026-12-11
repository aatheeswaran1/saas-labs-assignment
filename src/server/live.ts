// SSE hub: clients subscribe to one run; a stored event notifies the run; subscribers get a
// fresh full snapshot, at most once per `throttleMs`. A full snapshot every time (never a
// diff) means a reconnecting client recovers by itself.

export type SseMessage = { event: 'snapshot'; data: unknown } | { event: 'ping'; data: number };
export type Send = (message: SseMessage) => void;

export interface LiveHubOptions {
  loadSnapshot: (runId: string) => Promise<unknown>;
  onError: (err: unknown, runId: string) => void;
  throttleMs?: number;
  heartbeatMs?: number;
}

interface Channel {
  clients: Set<Send>;
  /** A flush is scheduled or running. */
  busy: boolean;
  /** Notified while busy: flush again afterwards so the last change is never lost. */
  dirty: boolean;
}

export type LiveHub = ReturnType<typeof createLiveHub>;

export function createLiveHub({
  loadSnapshot,
  onError,
  throttleMs = 250,
  heartbeatMs = 15_000,
}: LiveHubOptions) {
  const channels = new Map<string, Channel>();

  // The ping keeps proxies from closing an idle stream and lets the browser notice a dead one.
  const heartbeat = setInterval(() => {
    for (const channel of channels.values())
      for (const send of channel.clients) send({ event: 'ping', data: Date.now() });
  }, heartbeatMs);
  heartbeat.unref();

  async function sendSnapshot(runId: string, clients: Iterable<Send>) {
    try {
      const data = await loadSnapshot(runId);
      for (const send of clients) send({ event: 'snapshot', data });
    } catch (err) {
      onError(err, runId); // the next notify, or a reconnect, tries again
    }
  }

  async function flush(runId: string, channel: Channel) {
    channel.dirty = false;
    await sendSnapshot(runId, channel.clients);
    channel.busy = false;
    if (channel.dirty) notify(runId);
  }

  /** Call after an event for `runId` is committed. Cheap when nobody watches the run. */
  function notify(runId: string) {
    const channel = channels.get(runId);
    if (!channel) return;
    if (channel.busy) {
      channel.dirty = true;
      return;
    }
    channel.busy = true;
    setTimeout(() => void flush(runId, channel), throttleMs);
  }

  /** Adds a client and sends it a snapshot right away. Returns the unsubscribe function. */
  function subscribe(runId: string, send: Send): () => void {
    let channel = channels.get(runId);
    if (!channel) {
      channel = { clients: new Set(), busy: false, dirty: false };
      channels.set(runId, channel);
    }
    channel.clients.add(send);
    void sendSnapshot(runId, [send]);

    return () => {
      channel.clients.delete(send);
      if (channel.clients.size === 0 && channels.get(runId) === channel) channels.delete(runId);
    };
  }

  function close() {
    clearInterval(heartbeat);
    channels.clear();
  }

  return { subscribe, notify, close };
}
