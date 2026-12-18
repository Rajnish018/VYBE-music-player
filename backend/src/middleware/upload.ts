import multer from 'multer';
import path from 'path';
import fs from 'fs';
import {
  AUDIO_EXTENSIONS,
  AUDIO_MIME_TYPES,
  MAX_AUDIO_UPLOAD_BYTES,
} from '../services/audioUploadValidationService';

/*
 * ============================================================
 * Admin upload middleware
 *
 * Supported multipart fields:
 *   audio -> one audio file
 *   cover -> one image file
 * ============================================================
 */

const allowedCoverExtensions = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
]);

const allowedCoverMimeTypes = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);

/*
 * Temporary upload directory.
 * This resolves to backend/tmp in the compiled application.
 */
const uploadDir = path.join(__dirname, '../../tmp');

fs.mkdirSync(uploadDir, { recursive: true, mode: 0o700 });
fs.chmodSync(uploadDir, 0o700);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, uploadDir);
  },

  filename: (_req, file, cb) => {
    const uniqueSuffix =
      `${Date.now()}-${Math.round(Math.random() * 1e9)}`;

    const extension = path.extname(file.originalname).toLowerCase();

    cb(
      null,
      `${file.fieldname}-${uniqueSuffix}${extension}`,
    );
  },
});

const fileFilter: multer.Options['fileFilter'] = (
  _req,
  file,
  cb,
) => {
  const ext = path.extname(file.originalname).toLowerCase();

  /* ---------------- AUDIO ---------------- */
  if (file.fieldname === 'audio') {
    if (!AUDIO_EXTENSIONS.has(ext)) {
      return cb(
        new multer.MulterError('LIMIT_UNEXPECTED_FILE', 'audio'),
      );
    }

    if (!AUDIO_MIME_TYPES.has(file.mimetype.toLowerCase())) {
      return cb(
        new Error(
          `Invalid audio MIME type: ${file.mimetype}.`,
        ),
      );
    }

    return cb(null, true);
  }

  /* ---------------- COVER ---------------- */
  if (file.fieldname === 'cover') {
    if (!allowedCoverExtensions.has(ext)) {
      return cb(
        new multer.MulterError('LIMIT_UNEXPECTED_FILE', 'cover'),
      );
    }

    if (!allowedCoverMimeTypes.has(file.mimetype.toLowerCase())) {
      return cb(
        new Error(
          `Invalid cover MIME type: ${file.mimetype}. Supported: JPG, JPEG, PNG, WEBP, GIF.`,
        ),
      );
    }

    return cb(null, true);
  }

  /* Any other multipart field is rejected. */
  return cb(
    new multer.MulterError('LIMIT_UNEXPECTED_FILE', file.fieldname),
  );
};

/*
 * Base uploader.
 * Use upload.single('audio') for audio-only endpoints.
 */
export const upload = multer({
  storage,
  limits: {
    fileSize: MAX_AUDIO_UPLOAD_BYTES,
    files: 2,
  },
  fileFilter,
});

/*
 * Main admin track uploader.
 * Accepts:
 *   audio: required, max 1
 *   cover: optional, max 1
 */
export const adminTrackUpload = upload.fields([
  {
    name: 'audio',
    maxCount: 1,
  },
  {
    name: 'cover',
    maxCount: 1,
  },
]);

export default upload;
