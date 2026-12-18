import type { Readable } from 'node:stream';

export interface StorageByteRange {
  start: number;
  end: number;
}

export interface StorageObjectMetadata {
  key: string;
  name: string;
  size: number;
  contentType: string;
}

export interface PutStorageObjectInput {
  localPath: string;
  key: string;
  overwriteExisting?: boolean;
}

export interface StorageAdapter {
  readonly provider: string;
  putObject(input: PutStorageObjectInput): Promise<StorageObjectMetadata>;
  getObjectStream(
    key: string,
    range?: StorageByteRange,
  ): Promise<Readable>;
  headObject(key: string): Promise<StorageObjectMetadata>;
  deleteObject(key: string): Promise<void>;
}

export class StorageObjectNotFoundError extends Error {
  constructor() {
    super('Storage object not found.');
    this.name = 'StorageObjectNotFoundError';
  }
}
