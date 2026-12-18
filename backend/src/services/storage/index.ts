import { megaService } from '../megaService';
import { MegaStorageAdapter } from './megaStorageAdapter';
import { StorageAdapter } from './storageAdapter';

const storageAdapters = new Map<string, StorageAdapter>([
  ['MEGA', new MegaStorageAdapter(megaService)],
]);

export function getStorageAdapter(provider: string): StorageAdapter {
  const adapter = storageAdapters.get(provider.toUpperCase());
  if (!adapter) {
    throw new Error('Unsupported storage provider.');
  }
  return adapter;
}

export * from './storageAdapter';
