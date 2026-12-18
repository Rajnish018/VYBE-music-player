import { TrackStatus, UserStatus } from '@prisma/client';

import { prisma } from '../config/db';

type TrackAccessRecord = {
  status: TrackStatus;
  isPublic: boolean;
  ownerId: string | null;
  accessGrants: Array<{ userId: string }>;
};

export function isTrackPlayableByUser(
  userId: string,
  userStatus: UserStatus | null,
  track: TrackAccessRecord | null,
): boolean {
  if (
    !track ||
    userStatus !== UserStatus.ACTIVE ||
    track.status !== TrackStatus.ACTIVE
  ) {
    return false;
  }

  return (
    track.isPublic ||
    track.ownerId === userId ||
    track.accessGrants.some((grant) => grant.userId === userId)
  );
}

export async function canUserPlayTrack(
  userId: string,
  trackId: string,
): Promise<boolean> {
  const [user, track] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { status: true },
    }),
    prisma.track.findUnique({
      where: { id: trackId },
      select: {
        status: true,
        isPublic: true,
        ownerId: true,
        accessGrants: {
          where: { userId },
          select: { userId: true },
          take: 1,
        },
      },
    }),
  ]);

  return isTrackPlayableByUser(userId, user?.status ?? null, track);
}
