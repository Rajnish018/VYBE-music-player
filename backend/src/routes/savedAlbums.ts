import { Router } from 'express';
import { authenticate } from '../middleware/auth.middleware';
import { registerUuidParams } from '../middleware/validateUuidParams';
import { getAlbumSaveStatus, listSavedAlbums, saveAlbum, unsaveAlbum } from '../controller/savedAlbum.controller';

export const albumSaveRoutes = Router();
registerUuidParams(albumSaveRoutes, ['id']);
albumSaveRoutes.use(authenticate);
albumSaveRoutes.get('/:id/save-status', getAlbumSaveStatus);
albumSaveRoutes.post('/:id/save', saveAlbum);
albumSaveRoutes.delete('/:id/save', unsaveAlbum);

export const userSavedAlbumRoutes = Router();
userSavedAlbumRoutes.use(authenticate);
userSavedAlbumRoutes.get('/me/saved-albums', listSavedAlbums);
