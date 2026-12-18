import { prisma } from '../../../config/db';
import { withRecommendationDbLimit } from '../shared/recommendation-db';

export async function getUserPreferences(userId: string) {
  if (!prisma.userPreference?.findUnique) {
    return null;
  }

  return withRecommendationDbLimit(() =>
    prisma.userPreference.findUnique({
      where: { userId },
      select: {
        preferredLanguage: true,
        explicitContent: true,
        personalized: true,
      },
    })
  );
}