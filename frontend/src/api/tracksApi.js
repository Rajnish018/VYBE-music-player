import { request } from './client';

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

export const tracksApi = {
  async getAll(token, signal) {
    const data = await request(
      '/api/tracks',
      { signal },
      token,
    );

    if (Array.isArray(data)) {
      return data;
    }

    return asArray(data?.tracks);
  },

  async getLibrary(token, signal) {
    const data = await request(
      '/api/tracks/library',
      { signal },
      token,
    );

    if (Array.isArray(data)) {
      return data;
    }

    return asArray(data?.tracks);
  },

  async getHistory(token, signal) {
    const data = await request('/api/history', { signal }, token);
    return asArray(data);
  },

  async saveToLibrary(trackId, token, signal) {
    const data = await request(
      `/api/tracks/${encodeURIComponent(trackId)}/save`,
      {
        method: 'POST',
        signal,
      },
      token,
    );

    return data;
  },
  async getAlbum(albumKey, token, artistId = '', signal, albumArtist = '', releaseYear = '', albumId = '') {
    const params = new URLSearchParams();
    if (albumId) params.set('albumId', albumId);
    if (artistId) params.set('artistId', artistId);
    if (albumArtist) params.set('albumArtist', albumArtist);
    if (releaseYear) params.set('releaseYear', releaseYear);
    const serialized = params.toString();
    const query = serialized ? `?${serialized}` : '';
    return request(`/api/tracks/albums/${encodeURIComponent(albumKey)}${query}`, { signal }, token);
  },
  async saveAlbumToLibrary(albumKey, token, artistId = '', signal, albumId = '') {
    const params = new URLSearchParams();
    if (artistId) params.set('artistId', artistId);
    if (albumId) params.set('albumId', albumId);
    const query = params.toString() ? `?${params.toString()}` : '';
    return request(`/api/tracks/albums/${encodeURIComponent(albumKey)}/save${query}`, { method: 'POST', signal }, token);
  },
  async search(
    query,
    token,
    signal,
    source = '',
    page = 0,
  ) {
    const params = new URLSearchParams();

    const cleanQuery =
      String(query || '').trim();

    if (cleanQuery) {
      params.set('q', cleanQuery);
    }

    if (source) {
      params.set('source', source);
    }

    if (source === 'youtube' && page > 0) {
      params.set('page', String(page));
    }

    const queryString = params.toString();

    const data = await request(
      `/api/tracks/search${queryString ? `?${queryString}` : ''
      }`,
      {
        signal,
        // The first YouTube lookup may initialize the remote search client.
        // Keep it independent from the short timeout used for local searches.
        ...(source === 'youtube' ? { timeout: 45_000 } : {}),
      },
      token,
    );

    if (Array.isArray(data)) {
      return data;
    }

    return asArray(data?.tracks);
  },
  async searchCatalog(query, token, signal) {
    const params = new URLSearchParams();
    const cleanQuery = String(query || '').trim();
    if (cleanQuery) params.set('q', cleanQuery);
    params.set('source', 'library');
    params.set('includeMeta', '1');
    const data = await request(`/api/tracks/search?${params.toString()}`, { signal }, token);
    if (Array.isArray(data)) {
      return { tracks: data, albums: [], artists: [] };
    }
    return {
      tracks: asArray(data?.tracks),
      albums: asArray(data?.albums),
      artists: asArray(data?.artists),
    };
  },
  async saveYouTube(
    youtubeId,
    token,
    signal,
    metadata,
  ) {
    const payload = {
      youtubeId,
      ...(metadata && typeof metadata === 'object'
        ? {
            title: metadata.title,
            artist: metadata.artist,
            duration: metadata.duration,
            thumbnailUrl: metadata.thumbnailUrl,
          }
        : {}),
    };
    const data =
      await request(
        '/api/tracks/youtube/save',
        {
          method: 'POST',

          signal,

          body:
            JSON.stringify(payload),
        },
        token,
      );

    return data;
  },
};
