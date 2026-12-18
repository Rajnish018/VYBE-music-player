import {
  Router,
} from 'express';

import {
  getPublicArtists,
  getPublicArtist,
  getPublicArtistBySlug,
} from '../controller/artist.controller';

import {
  authenticate,
} from '../middleware/auth.middleware';
import { validateArtistParam } from '../middleware/validateUuidParams';
import {
  followArtist,
  getFollowStatus,
  getArtistTracks,
  listFollowedArtists,
  unfollowArtist,
} from '../controller/artistFollow.controller';
import { getRecommendedArtists } from '../controller/artistRecommendation.controller';
import { getDailyMix, getRecommendedAlbums, getRecommendedTracks, recordPlaybackEvent } from '../controller/recommendation.controller';
import { recordPlaybackMetric } from '../controller/playbackMetrics.controller';
import { getFollowingFeed, getFollowingFeedPreferences, updateFollowingFeedPreferences } from '../controller/followingFeed.controller';

const router = Router();
router.param('id', validateArtistParam('id'));

router.get('/recommendations/tracks', authenticate, getRecommendedTracks);
router.get('/recommendations/albums', authenticate, getRecommendedAlbums);
router.get('/recommendations/daily-mix', authenticate, getDailyMix);
router.post('/playback-events', authenticate, recordPlaybackEvent);
router.post('/playback-metrics', authenticate, recordPlaybackMetric);

/*
|--------------------------------------------------------------------------
| USER ARTIST ROUTES
|--------------------------------------------------------------------------
|
| Mounted:
|
| app.use(
|   '/api/artists',
|   publicArtistRoutes,
| );
|
| These routes are READ ONLY.
|
| Normal authenticated users can see:
|
| - artist id
| - artist name
| - normalized name
| - cover URL
| - description
| - track count
|
| They cannot:
|
| - create artists
| - edit artists
| - delete artists
| - upload artwork
|
|--------------------------------------------------------------------------
*/

router.get(
  '/',
  authenticate,
  getPublicArtists,
);

router.get('/following', authenticate, listFollowedArtists);
router.get('/following/releases', authenticate, getFollowingFeed);
router.get('/following/preferences', authenticate, getFollowingFeedPreferences);
router.patch('/following/preferences', authenticate, updateFollowingFeedPreferences);
router.get('/recommendations', authenticate, getRecommendedArtists);
router.get('/slug/:slug', authenticate, getPublicArtistBySlug);
router.get('/:id/tracks', authenticate, getArtistTracks);
router.post('/:id/follow', authenticate, followArtist);
router.get('/:id/follow', authenticate, getFollowStatus);
router.delete('/:id/follow', authenticate, unfollowArtist);

router.get(
  '/:id',
  authenticate,
  getPublicArtist,
);

export default router;
