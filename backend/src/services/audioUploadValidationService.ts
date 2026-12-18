import path from 'node:path';
import { open, stat } from 'node:fs/promises';

export const MAX_AUDIO_UPLOAD_BYTES = 100 * 1024 * 1024;

export const AUDIO_EXTENSIONS = new Set([
  '.aac',
  '.flac',
  '.m4a',
  '.mp3',
  '.oga',
  '.ogg',
  '.wav',
  '.webm',
]);

export const AUDIO_MIME_TYPES = new Set([
  'audio/aac',
  'audio/flac',
  'audio/m4a',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/wav',
  'audio/wave',
  'audio/webm',
  'audio/x-m4a',
  'audio/x-mpeg-3',
  'audio/x-mp3',
  'audio/x-wav',
]);

export type AudioSignature =
  | 'aac'
  | 'aiff'
  | 'flac'
  | 'm4a'
  | 'mp3'
  | 'ogg'
  | 'wav'
  | 'webm'
  | 'unknown';

export class AudioUploadValidationError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AudioUploadValidationError';
  }
}

const extensionSignature: Record<string, AudioSignature> = {
  '.aac': 'aac',
  '.flac': 'flac',
  '.m4a': 'm4a',
  '.mp3': 'mp3',
  '.oga': 'ogg',
  '.ogg': 'ogg',
  '.wav': 'wav',
  '.webm': 'webm',
};

export async function detectAudioSignature(
  filePath: string,
): Promise<AudioSignature> {
  const file = await open(filePath, 'r');
  try {
    const header = Buffer.alloc(12);
    const { bytesRead } = await file.read(header, 0, header.length, 0);
    const bytes = header.subarray(0, bytesRead);
    const ascii = bytes.toString('ascii');
    if (
      bytes.length >= 2 &&
      bytes[0] === 0xff &&
      (bytes[1] & 0xf6) === 0xf0
    ) {
      return 'aac';
    }

    if (
      ascii.startsWith('ID3') ||
      (bytes.length >= 2 &&
        bytes[0] === 0xff &&
        (bytes[1] & 0xe0) === 0xe0)
    ) {
      return 'mp3';
    }
    if (ascii.startsWith('fLaC')) return 'flac';
    if (ascii.startsWith('OggS')) return 'ogg';
    if (
      bytes.length >= 12 &&
      ascii.startsWith('RIFF') &&
      ascii.slice(8, 12) === 'WAVE'
    ) {
      return 'wav';
    }
    if (ascii.startsWith('FORM')) return 'aiff';
    if (
      bytes.length >= 8 &&
      ascii.slice(4, 8) === 'ftyp'
    ) {
      return 'm4a';
    }
    if (
      bytes.length >= 4 &&
      bytes[0] === 0x1a &&
      bytes[1] === 0x45 &&
      bytes[2] === 0xdf &&
      bytes[3] === 0xa3
    ) {
      return 'webm';
    }
    return 'unknown';
  } finally {
    await file.close();
  }
}

export async function validateAudioUploadFile(
  filePath: string,
  originalName: string,
  mimeType: string,
  declaredSize: number,
): Promise<void> {
  const extension = path.extname(originalName).toLowerCase();
  const normalizedMimeType = mimeType.toLowerCase();

  if (!AUDIO_EXTENSIONS.has(extension)) {
    throw new AudioUploadValidationError(
      'UNSUPPORTED_AUDIO_EXTENSION',
      'The audio file extension is not supported.',
    );
  }
  if (!AUDIO_MIME_TYPES.has(normalizedMimeType)) {
    throw new AudioUploadValidationError(
      'UNSUPPORTED_AUDIO_MIME_TYPE',
      'The audio MIME type is not supported.',
    );
  }
  if (
    !Number.isSafeInteger(declaredSize) ||
    declaredSize <= 0 ||
    declaredSize > MAX_AUDIO_UPLOAD_BYTES
  ) {
    throw new AudioUploadValidationError(
      'INVALID_AUDIO_SIZE',
      'The audio file is empty or exceeds the upload size limit.',
    );
  }

  const fileStats = await stat(filePath);
  if (
    !fileStats.isFile() ||
    fileStats.size !== declaredSize ||
    fileStats.size > MAX_AUDIO_UPLOAD_BYTES
  ) {
    throw new AudioUploadValidationError(
      'INVALID_AUDIO_FILE',
      'The uploaded audio file is invalid.',
    );
  }

  const signature = await detectAudioSignature(filePath);
  if (signature !== extensionSignature[extension]) {
    throw new AudioUploadValidationError(
      'AUDIO_SIGNATURE_MISMATCH',
      'The file contents do not match the declared audio format.',
    );
  }
}
