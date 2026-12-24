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

export interface AuthorizedMusicFile {
  id: string;
  megaNodeId: string;
  fileSize: bigint;
  mimeType: string | null;
}

/**
 * Single-query authorization + musicFile lookup for ticket creation when
 * `authenticate()` has already verified the caller is an ACTIVE user.
 */
export async function authorizeAndLoadPlaybackTrack(
  userId: string,
  trackId: string,
): Promise<{ allowed: boolean; musicFile: AuthorizedMusicFile | null }> {
  const track = await prisma.track.findUnique({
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
      musicFiles: {
        take: 1,
        select: {
          id: true,
          megaNodeId: true,
          fileSize: true,
          mimeType: true,
        },
      },
    },
  });

  if (!isTrackPlayableByUser(userId, UserStatus.ACTIVE, track)) {
    return { allowed: false, musicFile: null };
  }

  return {
    allowed: true,
    musicFile: track?.musicFiles?.[0] ?? null,
  };
}
