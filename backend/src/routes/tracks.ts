import { Router } from 'express';
import { authenticate } from '../middleware/auth.middleware';
import { registerUuidParams } from '../middleware/validateUuidParams';
import {
  getTracks,
  getUserLibrary,
  searchTracks,
  saveYouTubeTrack,
  getTrackCover,
  getTrackById,
  getAlbumByKey,
  saveAlbumToLibrary,
  createPlaybackTicket,
  grantTrackAccess,
  revokeTrackAccess,
  streamTrack,
  saveTrackToLibrary,
  updateTrackVisibility,
} from '../controller/tracks.controller';
import {
  getHlsMasterPlaylist,
  getHlsMediaPlaylist,
  streamHlsSegment,
} from '../controller/hls.controller';

const router = Router();
registerUuidParams(router, ['id', 'userId']);

router.get('/', authenticate, getTracks);

router.get('/library', authenticate, getUserLibrary);

router.get('/search', authenticate, searchTracks);

router.get('/albums/:albumKey', authenticate, getAlbumByKey);

router.post('/albums/:albumKey/save', authenticate, saveAlbumToLibrary);

router.post('/youtube/save', authenticate, saveYouTubeTrack);

router.get('/:id/cover', authenticate, getTrackCover);

router.get('/:id/hls/master.m3u8', getHlsMasterPlaylist);

router.get('/:id/hls/:profile/index.m3u8', getHlsMediaPlaylist);

router.get(
  '/:id/hls/:profile/segments/:segmentIndex',
  streamHlsSegment,
);

router.patch('/:id/visibility', authenticate, updateTrackVisibility);

router.put('/:id/access/:userId', authenticate, grantTrackAccess);

router.delete('/:id/access/:userId', authenticate, revokeTrackAccess);

router.get('/:id', authenticate, getTrackById);

router.post('/:id/playback-ticket', authenticate, createPlaybackTicket);

router.head('/:id/play', streamTrack);

router.get('/:id/play', streamTrack);

router.post('/:id/save', authenticate, saveTrackToLibrary);

export default router;
