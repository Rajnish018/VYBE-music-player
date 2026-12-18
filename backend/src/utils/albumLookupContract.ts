import { isArtistId, isUuid } from '../middleware/validateUuidParams';
import { parseIntegerQuery } from './apiContract';

export interface AlbumLookupQuery {
  albumId?: unknown;
  artistId?: unknown;
  albumArtist?: unknown;
  releaseYear?: unknown;
}

export interface AlbumLookupFilters {
  albumId?: string;
  artistId?: string;
  albumArtist?: string;
  releaseYear?: number;
}

export type AlbumLookupValidation =
  | { valid: true; value: AlbumLookupFilters }
  | { valid: false; message: string };

export function parseAlbumLookupQuery(
  query: AlbumLookupQuery,
  currentYear = new Date().getFullYear(),
): AlbumLookupValidation {
  const filters: AlbumLookupFilters = {};

  if (query.albumId !== undefined) {
    if (typeof query.albumId !== 'string' || !isUuid(query.albumId)) {
      return { valid: false, message: 'albumId must be an album UUID.' };
    }
    filters.albumId = query.albumId;
  }

  if (query.artistId !== undefined) {
    if (!isArtistId(query.artistId)) {
      return { valid: false, message: 'artistId must be a valid artist identifier.' };
    }
    filters.artistId = query.artistId;
  }

  if (query.albumArtist !== undefined) {
    if (
      typeof query.albumArtist !== 'string' ||
      !query.albumArtist.trim() ||
      query.albumArtist.length > 256
    ) {
      return {
        valid: false,
        message: 'albumArtist must be a non-empty string of at most 256 characters.',
      };
    }
    filters.albumArtist = query.albumArtist.trim();
  }

  if (query.releaseYear !== undefined) {
    const result = parseIntegerQuery(query.releaseYear, {
      name: 'releaseYear',
      defaultValue: 0,
      minimum: 1000,
      maximum: currentYear + 1,
    });
    if (!result.valid) {
      return { valid: false, message: result.message };
    }
    filters.releaseYear = result.value;
  }

  return { valid: true, value: filters };
}
