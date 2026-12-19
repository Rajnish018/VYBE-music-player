import { request } from './client.js';

// A cold, personalized result may need to build Redis cache data. Keep this
// separate from the short default used by ordinary UI requests.
const RECOMMENDATION_TIMEOUT = 45_000;

const recommendationsApi = {
  tracks(token, limit = 20, section = 'personalized', seedTrackId = '', focusArtistId = '') {
    const query = new URLSearchParams({ limit: String(limit), section });
    if (seedTrackId) query.set('seedTrackId', seedTrackId);
    if (focusArtistId) query.set('focusArtistId', focusArtistId);
    return request(
      `/api/artists/recommendations/tracks?${query}`,
      { timeout: RECOMMENDATION_TIMEOUT },
      token,
    );
  },
  albums(token, limit = 12) {
    return request(
      `/api/artists/recommendations/albums?limit=${limit}`,
      { timeout: RECOMMENDATION_TIMEOUT },
      token,
    );
  },
  dailyMix(token, limit = 25) {
    return request(`/api/artists/recommendations/daily-mix?limit=${limit}`, { timeout: RECOMMENDATION_TIMEOUT }, token);
  },
};

export default recommendationsApi;
