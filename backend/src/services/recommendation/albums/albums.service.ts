import { getUserAlbumSignals } from './get-user-album-signals';
import { getAlbumCandidates } from './get-album-candidates';
import { scoreAlbums } from './score-albums';
import { deduplicateAlbums } from './deduplicate-albums';
import { getAlbumPreviews } from './get-album-previews';

export async function getAlbumRecommendations(
  userId: string,
  limit: number,
) {
  // 1. Fetch album candidates and user listening signals concurrently.
  const [albumGroups, signals] = await Promise.all([
    getAlbumCandidates(userId),
    getUserAlbumSignals(userId),
  ]);

  if (!albumGroups.length) {
    return [];
  }

  // 2. Calculate recommendation scores.
  const scoredAlbums = scoreAlbums(albumGroups, signals);

  // 3. Remove duplicate albums and rank by score.
  const rankedAlbums = deduplicateAlbums(scoredAlbums).sort(
    (a, b) => b.score - a.score || a.id.localeCompare(b.id),
  );

  // 4. Limit recommendations to two albums per artist.
  const selectedAlbums: typeof rankedAlbums = [];
  const perArtist = new Map<string, number>();

  for (const album of rankedAlbums) {
    const count = perArtist.get(album.artist) || 0;

    if (count >= 2) {
      continue;
    }

    selectedAlbums.push(album);
    perArtist.set(album.artist, count + 1);

    if (selectedAlbums.length >= limit) {
      break;
    }
  }

  // 5. Fetch preview tracks for selected albums.
  const selectedAlbumIds = selectedAlbums
    .map((album) => album.albumId)
    .filter((id): id is string => Boolean(id));

  const previews = await getAlbumPreviews(userId, selectedAlbumIds);

  // 6. Attach preview tracks to their corresponding albums.
  for (const album of selectedAlbums) {
    if (album.albumId) {
      album.tracks = previews.get(album.albumId) || [];
    }
  }

  return selectedAlbums;
}

export const albumsService = {
  getAlbumRecommendations,
};