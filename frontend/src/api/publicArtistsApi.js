import { request } from './client.js';

const publicArtistsApi = {
  /**
   * List artists for authenticated users.
   * Supports optional search.
   */
  list(token, search = '') {
    const normalizedSearch =
      typeof search === 'string'
        ? search.trim()
        : '';

    const query = normalizedSearch
      ? `?search=${encodeURIComponent(normalizedSearch)}`
      : '';

    return request(
      `/api/artists${query}`,
      {
        method: 'GET',
      },
      token,
    );
  },

  /**
   * Get one artist by ID.
   */
  get(token, id) {
    if (!id) {
      return Promise.reject(
        new Error('Artist ID is required.'),
      );
    }

    return request(
      `/api/artists/${encodeURIComponent(id)}`,
      {
        method: 'GET',
      },
      token,
    );
  },

  following(token, { limit, cursor } = {}) {
    const query = new URLSearchParams();
    if (limit) query.set('limit', String(limit));
    if (cursor) query.set('cursor', cursor);
    return request(`/api/artists/following${query.size ? `?${query}` : ''}`, { method: 'GET' }, token);
  },

  followStatus(token, id) {
    return request(`/api/artists/${encodeURIComponent(id)}/follow`, { method: 'GET' }, token);
  },

  followingReleases(token, { limit = 12, cursor = '' } = {}) {
    const query = new URLSearchParams({ limit: String(limit) });
    if (cursor) query.set('cursor', cursor);
    return request(`/api/artists/following/releases?${query}`, { method: 'GET' }, token);
  },

  updatePreferences(token, enabled) {
    return request('/api/artists/following/preferences', { method: 'PATCH', body: JSON.stringify({ enabled }) }, token);
  },

  recommendations(token, limit = 12) {
    return request(
      `/api/artists/recommendations?limit=${encodeURIComponent(limit)}`,
      { method: 'GET', timeout: 45_000 },
      token,
    );
  },

  follow(token, id) {
    return request(`/api/artists/${encodeURIComponent(id)}/follow`, { method: 'POST' }, token);
  },

  unfollow(token, id) {
    return request(`/api/artists/${encodeURIComponent(id)}/follow`, { method: 'DELETE' }, token);
  },

  tracks(token, id, cursor = '') {
    const query = new URLSearchParams({ limit: '20' });
    if (cursor) query.set('cursor', cursor);
    return request(`/api/artists/${encodeURIComponent(id)}/tracks?${query}`, { method: 'GET' }, token);
  },
};

export default publicArtistsApi;
