import dotenv from 'dotenv';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import type { Readable } from 'node:stream';
import { getStorageAdapter } from '../services/storage';

const LIMITS = {
  samples: 20,
  concurrency: 2,
  rangeBytes: 2 * 1024 * 1024,
  warmups: 2,
};
const MAX_TOTAL_BYTES = 44 * 1024 * 1024;

interface Options {
  objectKey: string;
  samples: number;
  concurrency: number;
  rangeBytes: number;
  warmups: number;
}

interface SampleResult {
  bytes: number;
  durationMs: number;
  throughputMibPerSecond: number;
}

dotenv.config({ path: path.join(__dirname, '../../.env') });
dotenv.config({ path: path.join(__dirname, '../../../.env') });

function printUsage(): void {
  console.log([
    'Usage:',
    '  npm run benchmark:storage -- --confirm-read --object-key <MEGA_NODE_ID>',
    '    [--samples 20] [--concurrency 2] [--range-bytes 2097152] [--warmups 2]',
    '',
    'Reads bounded byte ranges from one existing MEGA object. It never uploads,',
    'deletes, or prints the object key or MEGA credentials.',
  ].join('\n'));
}

function parseInteger(
  args: Map<string, string>,
  name: string,
  fallback: number,
  maximum: number,
): number {
  const raw = args.get(name);
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw)) {
    throw new Error(`--${name} must be a positive integer.`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0 || value > maximum) {
    throw new Error(`--${name} must be between 1 and ${maximum}.`);
  }
  return value;
}

function parseOptions(argv: string[]): Options | null {
  if (argv.includes('--help')) {
    printUsage();
    return null;
  }

  const args = new Map<string, string>();
  let confirmedRead = false;
  for (let index = 0; index < argv.length; index += 1) {
    const name = argv[index];
    if (name === '--confirm-read') {
      confirmedRead = true;
      continue;
    }
    if (!['--object-key', '--samples', '--concurrency', '--range-bytes', '--warmups']
      .includes(name)) {
      throw new Error(`Unknown option: ${name}`);
    }
    const value = argv[index + 1];
    if (!value || value.startsWith('--')) {
      throw new Error(`${name} requires a value.`);
    }
    if (args.has(name.slice(2))) {
      throw new Error(`${name} may only be specified once.`);
    }
    args.set(name.slice(2), value);
    index += 1;
  }

  const objectKey = args.get('object-key')?.trim();
  if (!confirmedRead || !objectKey) {
    printUsage();
    throw new Error('A test object key and explicit --confirm-read are required.');
  }

  const options = {
    objectKey,
    samples: parseInteger(args, 'samples', LIMITS.samples, LIMITS.samples),
    concurrency: parseInteger(
      args,
      'concurrency',
      LIMITS.concurrency,
      LIMITS.concurrency,
    ),
    rangeBytes: parseInteger(
      args,
      'range-bytes',
      LIMITS.rangeBytes,
      LIMITS.rangeBytes,
    ),
    warmups: parseInteger(args, 'warmups', LIMITS.warmups, LIMITS.warmups),
  };
  if ((options.samples + options.warmups) * options.rangeBytes > MAX_TOTAL_BYTES) {
    throw new Error('Configured reads exceed the 44 MiB transfer limit.');
  }
  return options;
}

async function consumeRange(
  stream: Readable,
  expectedBytes: number,
): Promise<number> {
  let bytes = 0;
  for await (const chunk of stream) {
    bytes += Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(chunk);
    if (bytes > expectedBytes) {
      stream.destroy();
      throw new Error('The storage stream exceeded the requested byte range.');
    }
  }
  if (bytes !== expectedBytes) {
    throw new Error('The storage stream returned an incomplete byte range.');
  }
  return bytes;
}

async function readRange(
  key: string,
  start: number,
  end: number,
  expectedBytes: number,
): Promise<SampleResult> {
  const startedAt = performance.now();
  const stream = await getStorageAdapter('MEGA').getObjectStream(key, {
    start,
    end,
  });
  const bytes = await consumeRange(stream, expectedBytes);
  const durationMs = performance.now() - startedAt;
  return {
    bytes,
    durationMs,
    throughputMibPerSecond: durationMs > 0
      ? bytes / (1024 * 1024) / (durationMs / 1000)
      : 0,
  };
}

function percentile(values: number[], quantile: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * quantile) - 1] ?? 0;
}

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));
  if (!options) return;

  const storage = getStorageAdapter('MEGA');
  const headStartedAt = performance.now();
  const metadata = await storage.headObject(options.objectKey);
  const headLatencyMs = performance.now() - headStartedAt;
  const rangeBytes = Math.min(options.rangeBytes, metadata.size);
  if (!Number.isSafeInteger(metadata.size) || metadata.size <= 0) {
    throw new Error('The selected test object has invalid size metadata.');
  }

  for (let index = 0; index < options.warmups; index += 1) {
    await readRange(options.objectKey, 0, rangeBytes - 1, rangeBytes);
  }

  const latencies: number[] = [];
  const throughputs: number[] = [];
  const errors = new Map<string, number>();
  let totalBytes = 0;
  let nextSample = 0;
  const measuredStartedAt = performance.now();
  const workers = Array.from(
    { length: Math.min(options.concurrency, options.samples) },
    async () => {
      while (nextSample < options.samples) {
        const sampleIndex = nextSample;
        nextSample += 1;
        const maxStart = metadata.size - rangeBytes;
        const start = maxStart > 0
          ? (sampleIndex * rangeBytes) % (maxStart + 1)
          : 0;
        try {
          const result = await readRange(
            options.objectKey,
            start,
            start + rangeBytes - 1,
            rangeBytes,
          );
          totalBytes += result.bytes;
          latencies.push(result.durationMs);
          throughputs.push(result.throughputMibPerSecond);
        } catch (error) {
          const errorName = error instanceof Error ? error.name : 'UnknownError';
          errors.set(errorName, (errors.get(errorName) ?? 0) + 1);
        }
      }
    },
  );
  await Promise.all(workers);
  const measuredElapsedMs = performance.now() - measuredStartedAt;

  const report = {
    provider: 'MEGA',
    objectSizeBytes: metadata.size,
    requestedRangeBytes: options.rangeBytes,
    actualRangeBytes: rangeBytes,
    samples: options.samples,
    warmups: options.warmups,
    concurrency: options.concurrency,
    headLatencyMs: Number(headLatencyMs.toFixed(2)),
    completedSamples: latencies.length,
    failedSamples: options.samples - latencies.length,
    totalBytesRead: totalBytes,
    measuredElapsedMs: Number(measuredElapsedMs.toFixed(2)),
    aggregateThroughputMibPerSecond: measuredElapsedMs > 0
      ? Number((totalBytes / (1024 * 1024) / (measuredElapsedMs / 1000)).toFixed(3))
      : 0,
    latencyMs: latencies.length > 0
      ? {
          p50: Number(percentile(latencies, 0.5).toFixed(2)),
          p95: Number(percentile(latencies, 0.95).toFixed(2)),
          max: Number(Math.max(...latencies).toFixed(2)),
        }
      : null,
    perSampleThroughputMibPerSecond: throughputs.length > 0
      ? {
          median: Number(percentile(throughputs, 0.5).toFixed(3)),
          min: Number(Math.min(...throughputs).toFixed(3)),
          max: Number(Math.max(...throughputs).toFixed(3)),
        }
      : null,
    errors: Object.fromEntries(errors),
  };

  console.log(JSON.stringify(report, null, 2));
  if (errors.size > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  let message = error instanceof Error
    ? error.message
    : 'An unexpected error occurred.';
  const objectKeyIndex = process.argv.indexOf('--object-key');
  const secrets = [
    process.env.MEGA_EMAIL,
    process.env.MEGA_PASSWORD,
    objectKeyIndex >= 0 ? process.argv[objectKeyIndex + 1] : undefined,
  ].filter((value): value is string => Boolean(value));
  for (const secret of secrets) {
    message = message.split(secret).join('[redacted]');
  }
  console.error(`Storage benchmark failed: ${message}`);
  process.exitCode = 1;
});
