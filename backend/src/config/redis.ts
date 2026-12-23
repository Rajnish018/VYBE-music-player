import { Redis } from '@upstash/redis';

type RedisEntry = {
  value: unknown;
  expiresAt: number | null;
};

function createInMemoryRedis() {
  const store = new Map<string, RedisEntry>();

  const getEntry = (key: string): RedisEntry | null => {
    const entry = store.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== null && entry.expiresAt <= Date.now()) {
      store.delete(key);
      return null;
    }
    return entry;
  };

  const globToRegExp = (pattern: string) =>
    new RegExp(
      `^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`,
    );

  return {
    async ping(): Promise<string> {
      return 'PONG';
    },
    async get<T = unknown>(key: string): Promise<T | null> {
      const entry = getEntry(key);
      return entry ? (entry.value as T) : null;
    },
    async set(
      key: string,
      value: unknown,
      opts?: { ex?: number; nx?: boolean },
    ): Promise<string | null> {
      if (opts?.nx && getEntry(key) !== null) {
        return null;
      }
      const expiresAt =
        typeof opts?.ex === 'number' && opts.ex > 0
          ? Date.now() + opts.ex * 1000
          : null;
      store.set(key, { value, expiresAt });
      return 'OK';
    },
    async del(...keys: string[]): Promise<number> {
      let deleted = 0;
      for (const key of keys) {
        if (store.delete(key)) deleted += 1;
      }
      return deleted;
    },
    async scan(
      _cursor: number,
      opts?: { match?: string; count?: number },
    ): Promise<[string, string[]]> {
      const regex = opts?.match ? globToRegExp(opts.match) : null;
      const keys: string[] = [];
      for (const key of store.keys()) {
        if (getEntry(key) === null) continue;
        if (!regex || regex.test(key)) {
          keys.push(key);
        }
      }
      return ['0', keys];
    },
    async eval(
      script: string,
      keys: string[],
      args: string[],
    ): Promise<unknown> {
      const key = keys[0];
      if (!key) return null;

      // Rate-limit INCR + EXPIRE script
      if (script.includes('INCR')) {
        const windowSeconds = Math.max(1, Number(args[0]) || 60);
        const now = Date.now();
        const existing = getEntry(key);
        const count = existing ? Number(existing.value) + 1 : 1;
        const expiresAt =
          existing?.expiresAt && existing.expiresAt > now
            ? existing.expiresAt
            : now + windowSeconds * 1000;
        store.set(key, { value: count, expiresAt });
        const ttl = Math.max(1, Math.ceil((expiresAt - now) / 1000));
        return [count, ttl];
      }

      // Distributed lock compare-and-delete script
      if (script.includes('DEL')) {
        const existing = getEntry(key);
        if (existing && String(existing.value) === String(args[0])) {
          store.delete(key);
          return 1;
        }
        return 0;
      }

      return null;
    },
  };
}

const hasUpstashConfig = Boolean(
  process.env.UPSTASH_REDIS_REST_URL?.trim() &&
    process.env.UPSTASH_REDIS_REST_TOKEN?.trim() &&
    process.env.REDIS_DISABLED !== 'true',
);

const redis: Redis = hasUpstashConfig
  ? new Redis({
      url: process.env.UPSTASH_REDIS_REST_URL,
      token: process.env.UPSTASH_REDIS_REST_TOKEN,
    })
  : (createInMemoryRedis() as unknown as Redis);

export async function connectRedis() {
  if (!hasUpstashConfig) {
    console.warn('[Redis] Upstash credentials not configured — using in-memory fallback.');
    return;
  }

  try {
    const pong = await redis.ping();

    console.log(`[Redis] Connected: ${pong}`);
  } catch (error) {
    console.warn('[Redis] Connection error — continuing without blocking startup:', error);
  }
}

export async function disconnectRedis() {
  // Upstash REST is request-based; there is no persistent
  // socket connection that needs to be closed.
  console.log('[Redis] Disconnected');
}

export default redis;