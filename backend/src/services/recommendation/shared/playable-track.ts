
import { Prisma } from '@prisma/client';

/**
 * Returns tracks that:
 * - Are active.
 * - Have at least one uploaded music file.
 * - Are public, owned by the user, or explicitly shared with the user.
 */
export function playableTrackWhere(
  userId: string,
): Prisma.TrackWhereInput {
  return {
    status: 'ACTIVE',
    musicFiles: {
      some: {},
    },
    OR: [
      { isPublic: true },
      { ownerId: userId },
      {
        accessGrants: {
          some: {
            userId,
          },
        },
      },
    ],
  };
}

