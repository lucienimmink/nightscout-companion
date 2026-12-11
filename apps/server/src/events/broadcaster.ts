import type { ServerResponse } from 'node:http';
import { SSE_EVENTS } from '@nsc/contracts';

export interface BroadcasterOptions {
  heartbeatMs: number;
  maxClients: number;
  isSessionValid: (hash: string) => boolean;
}

interface Client {
  res: ServerResponse;
  sessionHash: string;
  userId: string;
}

/**
 * Fan-out of server events to all connected, authenticated EventSource clients.
 * Event ids are monotonically increasing; on reconnect the client always receives a fresh
 * snapshot instead of a replay, so no event history is retained.
 */
export class EventBroadcaster {
  private readonly clients = new Set<Client>();
  private nextId = 1;
  private heartbeat: NodeJS.Timeout | undefined;

  private readonly options: BroadcasterOptions;

  constructor(options: BroadcasterOptions) {
    this.options = options;
  }

  get size(): number {
    return this.clients.size;
  }

  start(): void {
    this.heartbeat = setInterval(() => this.sendHeartbeat(), this.options.heartbeatMs);
    this.heartbeat.unref?.();
  }

  canAccept(): boolean {
    return this.clients.size < this.options.maxClients;
  }

  /** Registers a hijacked response as an SSE stream and sends the initial event. */
  add(
    res: ServerResponse,
    owner: { sessionHash: string; userId: string },
    initial: { event: string; data: unknown },
  ): void {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      'x-content-type-options': 'nosniff',
    });
    res.write('retry: 5000\n\n');
    const client: Client = { res, ...owner };
    this.clients.add(client);
    const remove = () => this.clients.delete(client);
    res.on('close', remove);
    res.on('error', remove);
    this.write(client, initial.event, initial.data);
  }

  broadcast(event: string, data: unknown): void {
    for (const client of this.clients) this.write(client, event, data);
  }

  /** Sends an event only to the streams of one user (all their sessions and devices). */
  sendToUser(userId: string, event: string, data: unknown): void {
    for (const client of this.clients)
      if (client.userId === userId) this.write(client, event, data);
  }

  private write(client: Client, event: string, data: unknown): void {
    if (client.res.writableEnded || client.res.destroyed) {
      this.clients.delete(client);
      return;
    }
    client.res.write(`id: ${this.nextId++}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  private sendHeartbeat(): void {
    const serverTime = new Date().toISOString();
    for (const client of this.clients) {
      // Sessions can expire or be logged out while a stream is open.
      if (!this.options.isSessionValid(client.sessionHash)) {
        client.res.end();
        this.clients.delete(client);
        continue;
      }
      client.res.write(`: keep-alive\n\n`);
      this.write(client, SSE_EVENTS.heartbeat, { serverTime });
    }
  }

  closeSession(sessionHash: string): void {
    for (const client of this.clients) {
      if (client.sessionHash === sessionHash) {
        client.res.end();
        this.clients.delete(client);
      }
    }
  }

  /** Ends every stream of a user (e.g. when the user is deleted). */
  closeUser(userId: string): void {
    for (const client of this.clients) {
      if (client.userId === userId) {
        client.res.end();
        this.clients.delete(client);
      }
    }
  }

  closeAll(): void {
    clearInterval(this.heartbeat);
    for (const client of this.clients) client.res.end();
    this.clients.clear();
  }
}
