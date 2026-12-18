import { withRecommendationDbLimit } from '../shared/recommendation-db';
import { prisma } from '../../../config/db';
import { playableTrackWhere } from '../shared/playable-track';

export type AlbumPreviewTrack = {
  id: string;
  title: string;
  artist: string;
  duration: number;
  thumbnailUrl: string | null;
};

export async function getAlbumPreviews(
  userId: string,
  albumIds: string[],
): Promise<Map<string, AlbumPreviewTrack[]>> {
  const tracksByAlbum = new Map<string, AlbumPreviewTrack[]>();

  if (!albumIds.length) {
    return tracksByAlbum;
  }

  const previewTracks = await withRecommendationDbLimit(() => prisma.track.findMany({
    where: {
      ...playableTrackWhere(userId),
      albumId: {
        in: albumIds,
      },
    },
    orderBy: [
      { popularityScore: 'desc' },
      { trackNumber: 'asc' },
      { title: 'asc' },
    ],
    take: albumIds.length * 3,
    select: {
      id: true,
      albumId: true,
      title: true,
      artist: true,
      duration: true,
      thumbnailUrl: true,
    },
  }));

  for (const track of previewTracks) {
    if (!track.albumId) continue;

    const albumTracks = tracksByAlbum.get(track.albumId) || [];

    if (albumTracks.length >= 3) continue;

    albumTracks.push({
      id: track.id,
      title: track.title,
      artist: track.artist,
      duration: track.duration,
      thumbnailUrl: track.thumbnailUrl,
    });

    tracksByAlbum.set(track.albumId, albumTracks);
  }

  return tracksByAlbum;
}