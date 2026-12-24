import { request } from './client';

function isMissingRouteError(error) {
  if (error?.status !== 404) return false;
  const message = String(error?.message || '').trim().toLowerCase();
  const code = String(error?.code || '').trim().toLowerCase();
  return message === 'route not found' || code === 'route not found' || code === 'route_not_found';
}

function matchesSongQuery(track, query) {
  const needle = String(query || '').trim().toLowerCase();
  if (!needle) return true;
  return [
    track?.title,
    track?.artist,
    track?.album,
    track?.albumArtist,
    track?.movie,
  ].some((value) => String(value || '').toLowerCase().includes(needle));
}

export const adminSongsApi = {
  async list(token, { search = '', cursor = null, limit = 20, sortBy = 'createdAt', sortOrder = 'desc', signal } = {}) {
    const cleanSearch = String(search || '').trim();
    const params = new URLSearchParams({
      limit: String(limit),
      sortBy,
      sortOrder,
    });
    if (cleanSearch) {
      params.set('search', cleanSearch);
    }
    if (cursor) {
      params.set('cursor', cursor);
    }

    try {
      return await request(
        `/api/admin/manage-songs?${params.toString()}`,
        {
          method: 'GET',
          signal,
        },
        token,
      );
    } catch (error) {
      if (!isMissingRouteError(error)) {
        throw error;
      }

      // Compatibility fallback if the frontend is deployed ahead of the backend.
      const fallbackParams = new URLSearchParams({
        limit: String(cleanSearch ? 100 : limit),
        sortBy,
        sortOrder,
      });
      if (cursor) {
        fallbackParams.set('cursor', cursor);
      }

      const data = await request(
        `/api/admin/tracks?${fallbackParams.toString()}`,
        {
          method: 'GET',
          signal,
        },
        token,
      );
      const rawTracks = Array.isArray(data?.tracks) ? data.tracks : [];
      const tracks = cleanSearch
        ? rawTracks.filter((track) => matchesSongQuery(track, cleanSearch))
        : rawTracks;
      const total = Number.isFinite(Number(data?.total)) ? Number(data.total) : tracks.length;
      return {
        ...data,
        tracks,
        total,
        filteredTotal: cleanSearch ? tracks.length : total,
      };
    }
  },

  async delete(token, id) {
    try {
      return await request(
        `/api/admin/manage-songs/${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
        },
        token,
      );
    } catch (error) {
      if (!isMissingRouteError(error)) {
        throw error;
      }
      return request(
        `/api/admin/tracks/${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
        },
        token,
      );
    }
  },

  updateRendition(token, trackId, renditionId, action) {
    const safeAction = action === 'cancel' ? 'cancel' : 'retry';
    return request(
      `/api/admin/tracks/${encodeURIComponent(trackId)}/renditions/${encodeURIComponent(renditionId)}/${safeAction}`,
      {
        method: 'POST',
      },
      token,
    );
  },
};

export default adminSongsApi;
