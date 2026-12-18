import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.middleware';
import { redisKeys, redisService, redisTtl } from '../services/redisService';
import { recommendationService } from '../services/recommendationService';
import { parseIntegerQuery } from '../utils/apiContract';
import {
  coalesceRecommendation,
  withRecommendationGenerationLimit,
} from '../services/recommendation/shared/recommendation-db';

export const getRecommendedArtists = async (req: AuthRequest, res: Response): Promise<Response> => {
  const limitResult = parseIntegerQuery(req.query.limit, {
    name: 'limit',
    defaultValue: 12,
    minimum: 1,
    maximum: 50,
  });
  if (!limitResult.valid) {
    return res.status(400).json({ success: false, message: limitResult.message });
  }
  const parsed = limitResult.value;
  try {
    const userId = req.user!.id;
    const key = redisKeys.recommendations(userId, `artists:v2:${parsed}`);
    const cached = await redisService.getJson<{ success: boolean; personalized: boolean; count: number; recommendations: unknown[] }>(key);
    if (cached) return res.status(200).json(cached);
    const rawRecommendations = await coalesceRecommendation(
      key,
      () => withRecommendationGenerationLimit(() =>
        recommendationService.artists(userId, parsed),
      ),
    );
    const personalized = rawRecommendations.some((artist) => {
      const flagged = (artist as { isPersonalized?: boolean }).isPersonalized;
      return typeof flagged === 'boolean' ? flagged : artist.score > 0.05;
    });
    const recommendations = rawRecommendations.map((artist) => {
      const { isPersonalized: _isPersonalized, ...publicArtist } = artist as typeof artist & { isPersonalized?: boolean };
      return publicArtist;
    });
    const response = {
      success: true,
      personalized,
      count: recommendations.length,
      recommendations,
    };
    await redisService.setJson(key, response, redisTtl.recommendations);
    return res.status(200).json(response);
  } catch (error: unknown) {
    console.error('[ARTIST RECOMMENDATIONS] Failed to generate recommendations:', error);
    return res.status(500).json({ success: false, message: 'Unable to generate artist recommendations.' });
  }
};
