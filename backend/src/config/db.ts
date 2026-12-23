import { PrismaClient } from '@prisma/client';

function databaseUrlWithPoolSettings(): string | undefined {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) return undefined;

  const connectionLimit = process.env.PRISMA_CONNECTION_LIMIT || '5';
  const poolTimeout = process.env.PRISMA_POOL_TIMEOUT_SECONDS || '30';
  const connectTimeout = process.env.PRISMA_CONNECT_TIMEOUT_SECONDS || '15';

  try {
    const url = new URL(databaseUrl);
    // Neon's -pooler endpoint uses PgBouncer transaction pooling, which
    // closes/rejects prepared statements unless pgbouncer=true is set.
    if (
      url.hostname.includes('-pooler') &&
      !url.searchParams.has('pgbouncer')
    ) {
      url.searchParams.set('pgbouncer', 'true');
    }
    if (!url.searchParams.has('connection_limit')) {
      url.searchParams.set('connection_limit', connectionLimit);
    }
    if (!url.searchParams.has('pool_timeout')) {
      url.searchParams.set('pool_timeout', poolTimeout);
    }
    if (!url.searchParams.has('connect_timeout')) {
      url.searchParams.set('connect_timeout', connectTimeout);
    }
    return url.toString();
  } catch {
    // Let Prisma report an invalid DATABASE_URL using its normal startup error.
    return databaseUrl;
  }
}

function isBenignConnectionClose(message: string): boolean {
  return (
    /Error in PostgreSQL connection/i.test(message) &&
    /kind:\s*Closed/i.test(message)
  );
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

function createPrismaClient(): PrismaClient {
  try {
    const client = new PrismaClient({
      datasources: {
        db: {
          url: databaseUrlWithPoolSettings(),
        },
      },
      log: [
        { level: 'warn', emit: 'event' },
        { level: 'error', emit: 'event' },
      ],
    });

    client.$on('warn', (event) => {
      console.warn('[Database]', event.message);
    });
    client.$on('error', (event) => {
      if (isBenignConnectionClose(event.message)) {
        // Serverless PostgreSQL (Neon) closes idle pooled connections when
        // scaling to zero; Prisma automatically opens a fresh connection on
        // the next query.
        return;
      }
      console.error('[Database]', event.message);
    });

    return client;
  } catch (error) {
    console.warn('[Database] PrismaClient initialization failed — using fallback mock:', error);
    const noOpModel = {
      findMany: async () => [],
      findFirst: async () => null,
      findUnique: async () => null,
      count: async () => 0,
      create: async (d?: { data?: Record<string, unknown> }) => d?.data ?? {},
      update: async (d?: { data?: Record<string, unknown> }) => d?.data ?? {},
      upsert: async (d?: { create?: Record<string, unknown> }) => d?.create ?? {},
      delete: async () => ({}),
      deleteMany: async () => ({ count: 0 }),
    };
    return new Proxy(
      {
        $connect: async () => undefined,
        $disconnect: async () => undefined,
        $queryRaw: async () => [],
        $queryRawUnsafe: async () => [],
        $executeRaw: async () => 0,
        $transaction: async (arg: unknown) =>
          typeof arg === 'function' ? arg({}) : Array.isArray(arg) ? [] : undefined,
      },
      {
        get(target, prop: string) {
          if (prop in target) {
            return target[prop as keyof typeof target];
          }
          return noOpModel;
        },
      },
    ) as unknown as PrismaClient;
  }
}

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}
