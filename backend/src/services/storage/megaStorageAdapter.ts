import type { Readable } from 'node:stream';
import type { MegaService } from '../megaService';
import {
  StorageObjectNotFoundError,
} from './storageAdapter';
import type {
  PutStorageObjectInput,
  StorageAdapter,
  StorageByteRange,
  StorageObjectMetadata,
} from './storageAdapter';

export class MegaStorageAdapter implements StorageAdapter {
  readonly provider = 'MEGA';

  constructor(private readonly mega: MegaService) {}

  async putObject(
    input: PutStorageObjectInput,
  ): Promise<StorageObjectMetadata> {
    const pathParts = input.key.split('/').filter(Boolean);
    if (
      pathParts.length < 2 ||
      pathParts.some((part) => part === '.' || part === '..')
    ) {
      throw new Error('Storage object key is invalid.');
    }

    let parent = await this.mega.getOrCreateFolder(pathParts[0]);
    for (const folderName of pathParts.slice(1, -1)) {
      parent = await this.mega.getOrCreateFolder(folderName, parent);
    }

    const fileName = pathParts[pathParts.length - 1];
    if (input.overwriteExisting) {
      const existingFile = parent.children?.find(
        (child: { name?: string; directory?: boolean }) =>
          child.name === fileName && !child.directory,
      );
      if (existingFile) {
        await this.mega.deleteFile(this.mega.getNodeId(existingFile));
      }
    }

    const node = await this.mega.uploadFile(
      input.localPath,
      this.mega.getNodeId(parent),
      fileName,
    );
    const key = this.mega.getNodeId(node);
    return this.headObject(key);
  }

  async getObjectStream(
    key: string,
    range?: StorageByteRange,
  ): Promise<Readable> {
    const file = await this.getFile(key);
    const stream = range
      ? file.download(range)
      : file.download();
    if (!stream) {
      throw new Error('Storage provider returned no object stream.');
    }
    return stream;
  }

  async headObject(key: string): Promise<StorageObjectMetadata> {
    const file = await this.getFile(key);
    const size = Number(file.size);
    if (
      typeof file.name !== 'string' ||
      file.name.length === 0 ||
      !Number.isSafeInteger(size) ||
      size <= 0
    ) {
      throw new Error('Storage provider returned invalid object metadata.');
    }

    return {
      key,
      name: file.name,
      size,
      contentType: this.mega.getMimeType(file.name),
    };
  }

  async deleteObject(key: string): Promise<void> {
    await this.mega.deleteFile(key);
  }

  private async getFile(key: string) {
    await this.mega.connect();
    const file = this.mega.getFileByNodeId(key);
    if (!file || file.directory) {
      throw new StorageObjectNotFoundError();
    }
    return file;
  }
}
