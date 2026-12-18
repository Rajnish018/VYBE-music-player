import { createHash } from 'crypto';
import { createReadStream, promises as fs } from 'fs';
import type {
  NextFunction,
  Request,
  RequestHandler,
  Response,
} from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../config/db';
import { bigIntJsonReplacer } from '../utils/jsonSerialization';

const KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;
const RECORD_TTL_MS = 24 * 60 * 60 * 1000;

type UploadFile = Express.Multer.File;

function getUploadedFiles(req: Request): UploadFile[] {
  const files: UploadFile[] = [];

  if (req.file) {
    files.push(req.file);
  }

  if (Array.isArray(req.files)) {
    files.push(...req.files);
  } else if (req.files) {
    files.push(...Object.values(req.files).flat());
  }

  return files;
}

async function removeTemporaryFiles(files: UploadFile[]): Promise<void> {
  await Promise.all(
    files
      .filter((file) => file.path)
      .map(async (file) => {
        try {
          await fs.unlink(file.path);
        } catch (error) {
          if (
            error &&
            typeof error === 'object' &&
            'code' in error &&
            error.code === 'ENOENT'
          ) {
            return;
          }

          throw error;
        }
      }),
  );
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }

  if (
    value &&
    typeof value === 'object' &&
    Object.getPrototypeOf(value) === Object.prototype
  ) {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, child]) => [key, canonicalize(child)]),
    );
  }

  return value;
}

async function hashFile(file: UploadFile): Promise<string> {
  const hash = createHash('sha256');

  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(file.path);
    stream.on('data', (chunk: string | Buffer) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', resolve);
  });

  return hash.digest('hex');
}

async function hashRequest(
  req: Request,
  files: UploadFile[],
): Promise<string> {
  const fileHashes = await Promise.all(
    files.map(async (file) => ({
      fieldname: file.fieldname,
      originalname: file.originalname,
      mimetype: file.mimetype,
      size: file.size,
      sha256: await hashFile(file),
    })),
  );

  fileHashes.sort((left, right) =>
    JSON.stringify(left).localeCompare(JSON.stringify(right)),
  );

  return createHash('sha256')
    .update(
      JSON.stringify({
        method: req.method,
        path: `${req.baseUrl}${req.path}`,
        body: canonicalize(req.body),
        files: fileHashes,
      }),
    )
    .digest('hex');
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

function respondWithError(
  req: Request,
  res: Response,
  status: number,
  code: string,
  message: string,
): Response {
  return res.status(status).json({
    error: code,
    message,
    requestId: res.getHeader('X-Request-ID') || req.get('X-Request-ID'),
  });
}

function refreshRequestId(body: unknown, res: Response): unknown {
  if (
    body &&
    typeof body === 'object' &&
    !Array.isArray(body) &&
    'requestId' in body
  ) {
    return {
      ...body,
      requestId: res.getHeader('X-Request-ID'),
    };
  }

  return body;
}

export function idempotent(
  scope: string,
  handler: RequestHandler,
): RequestHandler {
  return async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    const idempotencyKey = req.get('Idempotency-Key');

    if (!idempotencyKey) {
      return handler(req, res, next);
    }

    const files = getUploadedFiles(req);

    try {
      if (!KEY_PATTERN.test(idempotencyKey)) {
        await removeTemporaryFiles(files);
        respondWithError(
          req,
          res,
          400,
          'INVALID_IDEMPOTENCY_KEY',
          'Idempotency-Key must be 8-128 URL-safe characters.',
        );
        return;
      }

      const userId = req.user?.id;

      if (!userId) {
        await removeTemporaryFiles(files);
        respondWithError(
          req,
          res,
          401,
          'AUTHENTICATION_REQUIRED',
          'Authentication is required for idempotent requests.',
        );
        return;
      }

      const requestHash = await hashRequest(req, files);
      const recordScope = `${scope}:${req.baseUrl}${req.path}`;
      const now = new Date();

      await prisma.idempotencyRecord.deleteMany({
        where: {
          expiresAt: { lte: now },
        },
      });

      let record;
      let isNewRecord = true;

      try {
        record = await prisma.idempotencyRecord.create({
          data: {
            userId,
            scope: recordScope,
            idempotencyKey,
            requestHash,
            expiresAt: new Date(now.getTime() + RECORD_TTL_MS),
          },
        });
      } catch (error) {
        if (!isUniqueConstraintError(error)) {
          throw error;
        }

        const existing = await prisma.idempotencyRecord.findUnique({
          where: {
            userId_scope_idempotencyKey: {
              userId,
              scope: recordScope,
              idempotencyKey,
            },
          },
        });

        if (!existing) {
          throw error;
        }

        record = existing;
        isNewRecord = false;
      }

      if (!isNewRecord) {
        await removeTemporaryFiles(files);

        if (record.requestHash !== requestHash) {
          respondWithError(
            req,
            res,
            409,
            'IDEMPOTENCY_KEY_REUSED',
            'This Idempotency-Key was already used with a different request.',
          );
          return;
        }

        if (
          record.status === 'COMPLETED' &&
          record.responseStatus !== null &&
          record.responseBody !== null
        ) {
          res.setHeader('Idempotency-Replayed', 'true');
          res.status(record.responseStatus).json(
            refreshRequestId(
              JSON.parse(record.responseBody) as unknown,
              res,
            ),
          );
          return;
        }

        res.setHeader('Retry-After', '2');
        respondWithError(
          req,
          res,
          409,
          'IDEMPOTENCY_IN_PROGRESS',
          'A request with this Idempotency-Key is still being processed.',
        );
        return;
      }

      let responseBody: unknown;
      let jsonWasCalled = false;
      const originalJson = res.json;

      res.json = function captureJson(body?: unknown): Response {
        responseBody = body;
        jsonWasCalled = true;
        return res;
      };

      try {
        await handler(req, res, next);
      } catch (error) {
        res.json = originalJson;
        throw error;
      }
      res.json = originalJson;

      if (!jsonWasCalled) {
        respondWithError(
          req,
          res,
          500,
          'IDEMPOTENCY_RESPONSE_MISSING',
          'The request did not produce a replayable response.',
        );
        return;
      }

      const serializedBody = JSON.stringify(
        responseBody,
        bigIntJsonReplacer,
      );

      if (serializedBody === undefined) {
        throw new Error('Idempotent response body is not JSON serializable.');
      }

      await prisma.idempotencyRecord.update({
        where: { id: record.id },
        data: {
          status: 'COMPLETED',
          responseStatus: res.statusCode,
          responseBody: serializedBody,
        },
      });

      originalJson.call(res, responseBody);
    } catch (error) {
      try {
        await removeTemporaryFiles(files);
      } catch (cleanupError) {
        next(
          new AggregateError(
            [error, cleanupError],
            'Idempotency request failed and its temporary upload could not be removed.',
          ),
        );
        return;
      }

      next(error);
    }
  };
}
