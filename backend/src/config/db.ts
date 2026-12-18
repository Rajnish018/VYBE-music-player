import { PrismaClient } from '@prisma/client';

function databaseUrlWithPoolSettings(): string | undefined {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) return undefined;

  const connectionLimit = process.env.PRISMA_CONNECTION_LIMIT || '10';
  const poolTimeout = process.env.PRISMA_POOL_TIMEOUT_SECONDS || '30';

  try {
    const url = new URL(databaseUrl);
    // Explicit settings prevent Prisma from choosing the small CPU-derived
    // default pool (five connections in the reported failure). Deployments
    // with a shared database can override both values without code changes.
    if (!url.searchParams.has('connection_limit')) {
      url.searchParams.set('connection_limit', connectionLimit);
    }
    if (!url.searchParams.has('pool_timeout')) {
      url.searchParams.set('pool_timeout', poolTimeout);
    }
    return url.toString();
  } catch {
    // Let Prisma report an invalid DATABASE_URL using its normal startup error.
    return databaseUrl;
  }
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    datasources: {
      db: {
        url: databaseUrlWithPoolSettings(),
      },
    },
    log: ['warn', 'error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}
