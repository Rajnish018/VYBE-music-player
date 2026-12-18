import { Request, Response } from 'express';
import { prisma } from '../config/db';

export async function findTrackById(
  req: Request,
  res: Response,
): Promise<void> {
  try {
    const { id } = req.params;

    const track = await prisma.track.findUnique({
      where: { id },
      include: {
        musicFiles: true,
        sources: true,
        artists: {
          include: {
            artist: true,
          },
        },
      },
    });

    if (!track) {
      res.status(404).json({
        error: 'TRACK_NOT_FOUND',
        message: 'Track not found.',
      });
      return;
    }

    res.status(200).json({ track });
  } catch (error) {
    console.error('Find track error:', error);

    res.status(500).json({
      error: 'INTERNAL_SERVER_ERROR',
      message: 'Unable to retrieve track.',
    });
  }
}