/**
 * Port interface for Redis pub/sub operations.
 *
 * Separated from CacheProvider so that consumers who only need pub/sub
 * (e.g. event buses) do not pull in the full cache surface.
 */

/**
 * Minimal pub/sub subscriber contract — decouples `src/common/ports` from the
 * concrete `ioredis` client while remaining structurally satisfied by `Redis`.
 */
export interface PubSubSubscriber {
  subscribe(...channels: string[]): Promise<unknown>;
  unsubscribe(...channels: string[]): Promise<unknown>;
  on(event: 'message', listener: (channel: string, message: string) => void): this;
  on(event: 'error', listener: (error: Error) => void): this;
  on(event: 'end', listener: () => void): this;
  removeAllListeners?(event?: string | symbol): this;
  quit(): Promise<unknown>;
}

export interface PubSubProvider {
  /**
   * Publish a JSON-serialized payload on a Redis pub/sub channel.
   * Returns the number of subscribers that received the message
   * (0 is normal during a rolling deploy).
   */
  publish(channel: string, payload: unknown): Promise<number>;

  /**
   * Create a dedicated subscriber connection. Pub/sub in Redis
   * blocks the connection from running normal commands, so
   * subscribers must use a separate client. The caller is
   * responsible for calling `subscriber.quit()` on shutdown.
   */
  createSubscriber(): PubSubSubscriber;
}

export const PUBSUB_PROVIDER = Symbol('PUBSUB_PROVIDER');
