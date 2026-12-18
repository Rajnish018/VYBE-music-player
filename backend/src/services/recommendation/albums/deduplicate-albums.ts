import {
  deduplicateAlbumCandidates,
  type AlbumCandidate,
} from '../../../utils/albumIdentity';

export function deduplicateAlbums<T extends AlbumCandidate>(
  albums: T[],
): T[] {
  return deduplicateAlbumCandidates(albums);
}