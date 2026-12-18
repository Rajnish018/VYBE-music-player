import { Router } from 'express';
import { registerUuidParams } from '../middleware/validateUuidParams';
import { authenticate } from '../middleware/auth.middleware';

import {
  getPlaylists,
  createPlaylist,
  getPlaylistById,
  renamePlaylist,
  deletePlaylist,
  addTrackToPlaylist,
  removeTrackFromPlaylist,
} from '../controller/playlist.controller';

const router = Router();
registerUuidParams(router, ['id', 'trackId']);

// All playlist routes require authentication.
router.use(authenticate);

// GET /api/playlists
router.get('/', getPlaylists);

// POST /api/playlists
router.post('/', createPlaylist);

// GET /api/playlists/:id
router.get('/:id', getPlaylistById);

// PATCH /api/playlists/:id
router.patch('/:id', renamePlaylist);

// DELETE /api/playlists/:id
router.delete('/:id', deletePlaylist);

// POST /api/playlists/:id/tracks
router.post('/:id/tracks', addTrackToPlaylist);

// DELETE /api/playlists/:id/tracks/:trackId
router.delete('/:id/tracks/:trackId', removeTrackFromPlaylist);

export default router;