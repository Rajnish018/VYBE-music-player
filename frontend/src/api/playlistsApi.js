import { request } from './client';

export const playlistsApi = {
  getAll(token, signal) {
    return request(
      '/api/playlists',
      { signal },
      token,
    );
  },

  getById(playlistId, token, signal) {
    return request(
      `/api/playlists/${encodeURIComponent(playlistId)}`,
      { signal },
      token,
    );
  },

  create(payload, token, signal) {
    return request(
      '/api/playlists',
      {
        method: 'POST',
        body: JSON.stringify(payload),
        signal,
      },
      token,
    );
  },

  addTrack(playlistId, trackId, token, signal) {
    return request(
      `/api/playlists/${encodeURIComponent(playlistId)}/tracks`,
      {
        method: 'POST',
        body: JSON.stringify({ trackId }),
        signal,
      },
      token,
    );
  },

  removeTrack(playlistId, trackId, token, signal) {
    return request(
      `/api/playlists/${encodeURIComponent(playlistId)}/tracks/${encodeURIComponent(trackId)}`,
      {
        method: 'DELETE',
        signal,
      },
      token,
    );
  },

  delete(playlistId, token, signal) {
    return request(
      `/api/playlists/${encodeURIComponent(playlistId)}`,
      {
        method: 'DELETE',
        signal,
      },
      token,
    );
  },
};