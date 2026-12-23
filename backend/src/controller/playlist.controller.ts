import { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../config/db';
import { isUuid } from '../middleware/validateUuidParams';
import { redisService } from '../services/redisService';

/**
 * Normalize playlist names.
 *
 * Example:
 * "  My   Playlist  " -> "my playlist"
 */
const normalizePlaylistName = (name: string): string =>
  name.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * GET /api/playlists
 * Fetch all playlists belonging to the authenticated user.
 */
export const getPlaylists = async (
  req: Request,
  res: Response
): Promise<Response> => {
  try {
    const userId = req.user!.id;

    const playlists = await prisma.playlist.findMany({
      where: { userId },
      include: {
        playlistTracks: {
          orderBy: { order: 'asc' },
          include: {
            track: {
              include: {
                musicFiles: true,
                sources: true,
              },
            },
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    return res.status(200).json(playlists);
  } catch (error) {
    console.error('Fetch playlists error:', error);

    return res.status(500).json({
      error: 'Internal server error fetching playlists',
    });
  }
};

/**
 * POST /api/playlists
 * Create a playlist while preventing duplicates for the same user.
 */
export const createPlaylist = async (
  req: Request,
  res: Response
): Promise<Response> => {
  try {
    const userId = req.user!.id;
    const { name } = req.body;

    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({
        error: 'Playlist name is required',
      });
    }

    const playlistName = name.trim().replace(/\s+/g, ' ');
    if (playlistName.length > 100) {
      return res.status(400).json({
        error: 'Playlist name must be 100 characters or fewer.',
        code: 'INVALID_PLAYLIST_NAME',
      });
    }

    // Reject duplicate names regardless of letter case.
    const existingPlaylists = await prisma.playlist.findMany({
      where: { userId },
      select: { id: true, name: true },
    });

    const normalizedName = normalizePlaylistName(playlistName);

    const duplicate = existingPlaylists.find(
      (playlist) =>
        normalizePlaylistName(playlist.name) === normalizedName
    );

    if (duplicate) {
      return res.status(409).json({
        error: 'A playlist with this name already exists',
        playlistId: duplicate.id,
      });
    }

    const playlist = await prisma.playlist.create({
      data: {
        name: playlistName,
        userId,
      },
    });

    return res.status(201).json(playlist);
  } catch (error) {
    console.error('Create playlist error:', error);

    // Handle a database uniqueness violation if a constraint exists.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      return res.status(409).json({
        error: 'A playlist with this name already exists',
      });
    }

    return res.status(500).json({
      error: 'Internal server error creating playlist',
    });
  }
};

/**
 * GET /api/playlists/:id
 * Fetch a single playlist belonging to the authenticated user.
 */
export const getPlaylistById = async (
  req: Request,
  res: Response
): Promise<Response> => {
  try {
    const userId = req.user!.id;
    const { id } = req.params;

    const playlist = await prisma.playlist.findFirst({
      where: {
        id,
        userId,
      },
      include: {
        playlistTracks: {
          orderBy: { order: 'asc' },
          include: {
            track: {
              include: {
                musicFiles: true,
                sources: true,
              },
            },
          },
        },
      },
    });

    if (!playlist) {
      return res.status(404).json({
        error: 'Playlist not found',
      });
    }

    return res.status(200).json(playlist);
  } catch (error) {
    console.error('Fetch playlist detail error:', error);

    return res.status(500).json({
      error: 'Internal server error fetching playlist details',
    });
  }
};

/**
 * PATCH /api/playlists/:id
 * Rename a playlist while preventing duplicate names.
 */
export const renamePlaylist = async (
  req: Request,
  res: Response
): Promise<Response> => {
  try {
    const userId = req.user!.id;
    const { id } = req.params;
    const { name } = req.body;

    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({
        error: 'Playlist name is required',
      });
    }

    const playlistName = name.trim().replace(/\s+/g, ' ');
    if (playlistName.length > 100) {
      return res.status(400).json({
        error: 'Playlist name must be 100 characters or fewer.',
        code: 'INVALID_PLAYLIST_NAME',
      });
    }

    const playlist = await prisma.playlist.findFirst({
      where: {
        id,
        userId,
      },
    });

    if (!playlist) {
      return res.status(404).json({
        error: 'Playlist not found',
      });
    }

    const normalizedName = normalizePlaylistName(playlistName);

    const existingPlaylists = await prisma.playlist.findMany({
      where: {
        userId,
        NOT: { id },
      },
      select: {
        id: true,
        name: true,
      },
    });

    const duplicate = existingPlaylists.find(
      (item) =>
        normalizePlaylistName(item.name) === normalizedName
    );

    if (duplicate) {
      return res.status(409).json({
        error: 'A playlist with this name already exists',
        playlistId: duplicate.id,
      });
    }

    const updatedPlaylist = await prisma.playlist.update({
      where: { id },
      data: { name: playlistName },
    });

    return res.status(200).json(updatedPlaylist);
  } catch (error) {
    console.error('Rename playlist error:', error);

    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      return res.status(409).json({
        error: 'A playlist with this name already exists',
      });
    }

    return res.status(500).json({
      error: 'Internal server error updating playlist',
    });
  }
};

/**
 * DELETE /api/playlists/:id
 * Delete a playlist belonging to the authenticated user.
 */
export const deletePlaylist = async (
  req: Request,
  res: Response
): Promise<Response> => {
  try {
    const userId = req.user!.id;
    const { id } = req.params;

    const playlist = await prisma.playlist.findFirst({
      where: {
        id,
        userId,
      },
    });

    if (!playlist) {
      return res.status(404).json({
        error: 'Playlist not found',
      });
    }

    await prisma.playlist.delete({
      where: { id },
    });
    await redisService.delByPattern(`recommendations:user:${userId}:*`);

    return res.status(200).json({
      message: 'Playlist deleted successfully',
    });
  } catch (error) {
    console.error('Delete playlist error:', error);

    return res.status(500).json({
      error: 'Internal server error deleting playlist',
    });
  }
};

/**
 * POST /api/playlists/:id/tracks
 * Add a track to a playlist.
 *
 * The track must already belong to the authenticated user's library.
 */
export const addTrackToPlaylist = async (
  req: Request,
  res: Response
): Promise<Response> => {
  try {
    const userId = req.user!.id;
    const { id } = req.params;
    const { trackId } = req.body;

    if (!isUuid(trackId)) {
      return res.status(400).json({
        error: 'trackId must be a UUID.',
        code: 'INVALID_IDENTIFIER',
      });
    }

    const playlist = await prisma.playlist.findFirst({
      where: {
        id,
        userId,
      },
      select: { id: true },
    });

    if (!playlist) {
      return res.status(404).json({
        error: 'Playlist not found',
      });
    }

    // Ensure the track is saved in the current user's library.
    const savedTrack = await prisma.userTrack.findUnique({
      where: {
        userId_trackId: {
          userId,
          trackId,
        },
      },
      include: {
        track: true,
      },
    });

    if (!savedTrack?.track) {
      return res.status(404).json({
        error:
          'Save this track to your library before adding it to a playlist',
      });
    }

    // Prevent duplicate tracks within the same playlist.
    const existing = await prisma.playlistTrack.findFirst({
      where: {
        playlistId: id,
        trackId,
      },
    });

    if (existing) {
      return res.status(409).json({
        error: 'Track is already in playlist',
      });
    }

    const lastTrack = await prisma.playlistTrack.findFirst({
      where: {
        playlistId: id,
      },
      orderBy: {
        order: 'desc',
      },
      select: {
        order: true,
      },
    });

    const order = lastTrack ? lastTrack.order + 1 : 0;

    const playlistTrack = await prisma.playlistTrack.create({
      data: {
        playlistId: id,
        trackId,
        order,
      },
      include: {
        track: {
          include: {
            musicFiles: true,
            sources: true,
          },
        },
      },
    });
    await redisService.delByPattern(`recommendations:user:${userId}:*`);

    return res.status(201).json(playlistTrack);
  } catch (error) {
    console.error('Add track to playlist error:', error);

    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      return res.status(409).json({
        error: 'Track is already in playlist',
      });
    }

    return res.status(500).json({
      error: 'Internal server error adding track',
    });
  }
};

/**
 * DELETE /api/playlists/:id/tracks/:trackId
 * Remove a track from a playlist.
 */
export const removeTrackFromPlaylist = async (
  req: Request,
  res: Response
): Promise<Response> => {
  try {
    const userId = req.user!.id;
    const { id, trackId } = req.params;

    const playlist = await prisma.playlist.findFirst({
      where: {
        id,
        userId,
      },
      select: { id: true },
    });

    if (!playlist) {
      return res.status(404).json({
        error: 'Playlist not found',
      });
    }

    const relation = await prisma.playlistTrack.findFirst({
      where: {
        playlistId: id,
        trackId,
      },
      select: {
        id: true,
      },
    });

    if (!relation) {
      return res.status(404).json({
        error: 'Track not found in this playlist',
      });
    }

    await prisma.playlistTrack.delete({
      where: {
        id: relation.id,
      },
    });
    await redisService.delByPattern(`recommendations:user:${userId}:*`);

    return res.status(200).json({
      message: 'Track removed from playlist successfully',
    });
  } catch (error) {
    console.error('Remove track from playlist error:', error);

    return res.status(500).json({
      error: 'Internal server error removing track',
    });
  }
};
