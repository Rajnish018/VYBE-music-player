import dotenv from 'dotenv';
import path from 'node:path';

let disconnectDatabase: (() => Promise<void>) | undefined;

async function main(): Promise<void> {
  dotenv.config({
    path: path.join(__dirname, '../.env'),
  });
  dotenv.config({
    path: path.join(__dirname, '../../.env'),
  });

  const [{ prisma }, { megaService }, { runRenditionWorker }] =
    await Promise.all([
      import('./config/db'),
      import('./services/megaService'),
      import('./services/renditionWorkerService'),
    ]);

  disconnectDatabase = () => prisma.$disconnect();
  await prisma.$connect();
  await megaService.connect();

  const controller = new AbortController();
  const worker = runRenditionWorker(controller.signal);
  let stopping = false;

  const shutdown = async (signal: string) => {
    if (stopping) {
      return;
    }
    stopping = true;
    console.info(`[RENDITION_WORKER] ${signal} received; draining current job.`);
    controller.abort();
    await worker;
    await prisma.$disconnect();
  };

  process.once('SIGINT', () => {
    void shutdown('SIGINT').catch((error: unknown) => {
      console.error('[RENDITION_WORKER] Shutdown failed.', {
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
      process.exitCode = 1;
    });
  });
  process.once('SIGTERM', () => {
    void shutdown('SIGTERM').catch((error: unknown) => {
      console.error('[RENDITION_WORKER] Shutdown failed.', {
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
      process.exitCode = 1;
    });
  });
  await worker;
}

void main().catch(async (error: unknown) => {
  console.error('[RENDITION_WORKER] Startup failed.', {
    errorName: error instanceof Error ? error.name : 'UnknownError',
  });
  try {
    await disconnectDatabase?.();
  } catch (disconnectError) {
    console.error('[RENDITION_WORKER] Database shutdown failed.', {
      errorName: disconnectError instanceof Error
        ? disconnectError.name
        : 'UnknownError',
    });
  }
  process.exitCode = 1;
});
