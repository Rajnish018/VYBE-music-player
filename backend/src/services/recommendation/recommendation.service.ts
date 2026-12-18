import { tracksService } from './tracks/tracks.service';
import { albumsService } from './albums/albums.service';
import { artistsService } from './artists/artists.service';

export class RecommendationService {
  async tracks(
    userId: string,
    limit: number,
    seedTrackId?: string,
    excludeRecent = false,
    focusArtistId?: string,
  ) {
    return tracksService.recommendations(
      userId,
      limit,
      seedTrackId,
      excludeRecent,
      focusArtistId,
    );
  }

  async albums(userId: string, limit: number) {
    return albumsService.getAlbumRecommendations(
      userId,
      limit,
    );
  }

  async artists(userId: string, limit: number) {
    return artistsService.recommendations(
      userId,
      limit,
    );
  }
}

export const recommendationService =
  new RecommendationService();