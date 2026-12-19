import { request } from './client';

const uploadKeysByFile = new WeakMap();

function getFiles(formData) {
  return [...formData.entries()]
    .filter(([, value]) => value instanceof File)
    .map(([field, file]) => ({ field, file }));
}

function getUploadFingerprint(formData, files) {
  const fields = [...formData.entries()]
    .filter(([, value]) => typeof value === 'string')
    .map(([field, value]) => [field, value])
    .sort(([left], [right]) => left.localeCompare(right));

  return JSON.stringify({
    fields,
    files: files.map(({ field, file }) => [
      field,
      file.name,
      file.size,
      file.lastModified,
      file.type,
    ]),
  });
}

export function getUploadIdempotencyKey(formData) {
  const files = getFiles(formData);
  const primaryFile =
    files.find(({ field }) => field === 'audio')?.file ??
    files[0]?.file;

  if (!primaryFile) {
    return crypto.randomUUID();
  }

  let keysByFingerprint =
    uploadKeysByFile.get(primaryFile);

  if (!keysByFingerprint) {
    keysByFingerprint = new Map();
    uploadKeysByFile.set(primaryFile, keysByFingerprint);
  }

  const fingerprint =
    getUploadFingerprint(formData, files);
  let key = keysByFingerprint.get(fingerprint);

  if (!key) {
    key = crypto.randomUUID();
    keysByFingerprint.set(fingerprint, key);
  }

  return key;
}

export function clearUploadIdempotencyKey(formData) {
  const files = getFiles(formData);
  const primaryFile =
    files.find(({ field }) => field === 'audio')?.file ??
    files[0]?.file;

  if (primaryFile) {
    uploadKeysByFile
      .get(primaryFile)
      ?.delete(getUploadFingerprint(formData, files));
  }
}

export const adminApi = {
  uploadTrack(
    formData,
    token,
    signal,
    idempotencyKey,
  ) {
    return request(
      '/api/admin/tracks',
      {
        method: 'POST',
        body: formData,
        signal,
        headers: idempotencyKey
          ? { 'Idempotency-Key': idempotencyKey }
          : undefined,
        timeout: 120_000,
      },
      token,
    );
  },
};