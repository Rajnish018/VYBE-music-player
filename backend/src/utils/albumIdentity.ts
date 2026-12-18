export function normalizeAlbumPart(value: unknown): string {
  return String(value || '')
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase();
}

export function albumIdentity(name: unknown, artist: unknown, artistId?: unknown): string {
  const normalizedName = normalizeAlbumPart(name);
  const normalizedArtist = normalizeAlbumPart(artist);
  const artistIdentity = artistId ? `artist-id:${String(artistId)}` : `artist:${normalizedArtist || 'unknown'}`;
  return `${artistIdentity}::album:${normalizedName}`;
}

export function albumReleaseIdentity(name: unknown, artist: unknown, releaseYear: unknown, artistId?: unknown): string {
  const base = albumIdentity(name, artist, artistId);
  const year = Number(releaseYear);
  return Number.isInteger(year) && year > 0 ? `${base}::year:${year}` : base;
}

export type AlbumCandidate = {
  id: string;
  albumId?: string;
  key: string;
  name: string;
  artist: string;
  artistId: string | null;
  thumbnailUrl: string | null;
  releaseYear: number | null;
  releaseDate: Date | null;
  trackCount: number;
  score: number;
  reason: string;
  tracks: unknown[];
  artistIds?: string[];
};

export type AlbumGroupCandidate = {
  albumId?: string;
  album: string;
  albumArtist: string;
  albumCount: number;
  representativeTrackIds: string[];
  artistIds: string[];
  releaseYear: number | null;
  releaseDate?: Date | null;
  thumbnailUrl?: string | null;
};

/** Merge metadata-specific groups for one album using linked artist IDs. */
export function mergeAlbumGroups(groups: AlbumGroupCandidate[]): AlbumGroupCandidate[] {
  const merged: AlbumGroupCandidate[] = [];
  for (const group of groups) {
    const titleKey = normalizeAlbumPart(group.album);
    const groupArtistIds = new Set(group.artistIds);
    const match = merged.find((candidate) => {
      if (normalizeAlbumPart(candidate.album) !== titleKey) return false;
      if (candidate.releaseYear && group.releaseYear && candidate.releaseYear !== group.releaseYear) return false;
      const candidateArtistIds = new Set(candidate.artistIds);
      const hasSharedArtist = [...groupArtistIds].some((id) => candidateArtistIds.has(id));
      if (hasSharedArtist) return true;
      return !groupArtistIds.size && !candidateArtistIds.size
        && normalizeAlbumPart(candidate.albumArtist) === normalizeAlbumPart(group.albumArtist);
    });
    if (!match) {
      merged.push({ ...group, artistIds: [...new Set(group.artistIds)] });
      continue;
    }
    match.albumCount += group.albumCount;
    match.artistIds = [...new Set([...match.artistIds, ...group.artistIds])].sort();
    match.representativeTrackIds.push(...group.representativeTrackIds);
    if (!match.releaseYear) match.releaseYear = group.releaseYear;
    if (group.albumArtist.trim().length > match.albumArtist.trim().length) match.albumArtist = group.albumArtist;
    if (group.album.trim().length < match.album.trim().length) match.album = group.album;
  }
  return merged;
}

/** Merge metadata variants for the same normalized album identity. */
export function deduplicateAlbumCandidates<T extends AlbumCandidate>(albums: T[]): T[] {
  const unique = new Map<string, T>();
  for (const album of albums) {
    const artistIds = album.artistIds?.length ? [...album.artistIds].sort() : album.artistId ? [album.artistId] : [];
    const identity = album.albumId || albumReleaseIdentity(album.name, album.artist, album.releaseYear, album.artistId || artistIds.join(','));
    const current = unique.get(identity);
    if (!current) {
      unique.set(identity, { ...album, id: album.albumId || identity, key: album.name.trim() });
      continue;
    }
    unique.set(identity, {
      ...current,
      trackCount: current.trackCount + album.trackCount,
      thumbnailUrl: current.thumbnailUrl || album.thumbnailUrl,
      releaseYear: current.releaseYear || album.releaseYear,
      releaseDate: current.releaseDate || album.releaseDate,
      artistId: current.artistId || album.artistId,
      artistIds: [...new Set([...(current.artistIds || []), ...(album.artistIds || [])])].sort(),
      tracks: [...new Map([...current.tracks, ...album.tracks].map((track: any) => [track?.id || JSON.stringify(track), track])).values()].slice(0, 5),
      score: Math.max(current.score, album.score),
    });
  }
  return [...unique.values()];
}
