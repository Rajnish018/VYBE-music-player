import { Router } from 'express';
import { authenticate, requireAdmin } from '../middleware/auth.middleware';
import { registerUuidParams } from '../middleware/validateUuidParams';
import { idempotent } from '../middleware/idempotency';
import { upload, adminTrackUpload } from '../middleware/upload';
import {
  getMegaStorage,
  createTrack,
  replaceTrackAudio,
  deleteTrackAudio,
  uploadTrackCover,
  deleteTrackCover,
  deleteTrack,
  updateTrack,
} from '../controller/tracks.controller';
import { getAdminTracks, getAdminManageSongs } from '../controller/adminTracks.controller';
import {
  getPlaybackMetricsSummary,
  getRenditionWorkerMetricsSummary,
} from '../controller/playbackMetrics.controller';
import {
  cancelTrackRendition,
  retryTrackRendition,
} from '../controller/renditionAdmin.controller';
import {
  metadataStats,
  missingMetadata,
  metadataReview,
} from '../modules/metadata/controllers/metadata.controller';

const router = Router();
registerUuidParams(router, ['id', 'renditionId']);

router.get('/tracks', authenticate, requireAdmin, getAdminTracks);
router.get('/manage-songs', authenticate, requireAdmin, getAdminManageSongs);
router.delete('/manage-songs/:id', authenticate, requireAdmin, deleteTrack);
router.post(
  '/tracks/:id/renditions/:renditionId/cancel',
  authenticate,
  requireAdmin,
  cancelTrackRendition,
);
router.post(
  '/tracks/:id/renditions/:renditionId/retry',
  authenticate,
  requireAdmin,
  retryTrackRendition,
);
router.get('/metrics/playback', authenticate, requireAdmin, getPlaybackMetricsSummary);
router.get('/metrics/renditions', authenticate, requireAdmin, getRenditionWorkerMetricsSummary);
router.get('/storage/mega', authenticate, requireAdmin, getMegaStorage);
router.post(
  '/tracks',
  authenticate,
  requireAdmin,
  adminTrackUpload,
  idempotent('admin.track.create', createTrack),
);
router.post(
  '/tracks/:id/audio',
  authenticate,
  requireAdmin,
  upload.single('audio'),
  idempotent('admin.track.replace-audio', replaceTrackAudio),
);
router.delete('/tracks/:id/audio', authenticate, requireAdmin, deleteTrackAudio);
router.post(
  '/tracks/:id/cover',
  authenticate,
  requireAdmin,
  upload.single('cover'),
  idempotent('admin.track.upload-cover', uploadTrackCover),
);
router.delete('/tracks/:id/cover', authenticate, requireAdmin, deleteTrackCover);
router.delete('/tracks/:id', authenticate, requireAdmin, deleteTrack);
router.patch('/tracks/:id', authenticate, requireAdmin, updateTrack);
// Metadata audit — all endpoints require admin authorization.
router.get(
  '/metadata/stats',
  authenticate,
  requireAdmin,
  metadataStats,
);

router.get(
  '/metadata/missing',
  authenticate,
  requireAdmin,
  missingMetadata,
);

router.get(
  '/metadata/review',
  authenticate,
  requireAdmin,
  metadataReview,
);

export default router;
