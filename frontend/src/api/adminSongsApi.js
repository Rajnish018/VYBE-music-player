import { request } from './client';

export const adminSongsApi = {
  list(token, { search = '', cursor = null, limit = 20, sortBy = 'createdAt', sortOrder = 'desc', signal } = {}) {
    const params = new URLSearchParams({
      limit: String(limit),
      sortBy,
      sortOrder,
    });
    const cleanSearch = String(search || '').trim();
    if (cleanSearch) {
      params.set('search', cleanSearch);
    }
    if (cursor) {
      params.set('cursor', cursor);
    }
    return request(
      `/api/admin/manage-songs?${params.toString()}`,
      {
        method: 'GET',
        signal,
      },
      token,
    );
  },

  delete(token, id) {
    return request(
      `/api/admin/manage-songs/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
      },
      token,
    );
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
