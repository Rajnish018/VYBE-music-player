import {
  AudioRenditionProfile,
  AudioRenditionStatus,
} from '@prisma/client';
import type { Request, Response } from 'express';
import type { Readable } from 'node:stream';
import { isUuid } from '../middleware/validateUuidParams';
import { prisma } from '../config/db';
import { canUserPlayTrack } from '../services/playbackAuthorizationService';
import { getStorageAdapter } from '../services/storage';
import { verifyPlaybackTicket } from '../utils/auth';

const PROFILE_BITRATES: Record<AudioRenditionProfile, number> = {
  [AudioRenditionProfile.LOW]: 64,
  [AudioRenditionProfile.STANDARD]: 128,
  [AudioRenditionProfile.HIGH]: 192,
  [AudioRenditionProfile.VERY_HIGH]: 320,
};

interface AuthorizedPlayback {
  ticket: string;
  userId: string;
}

function hlsIsEnabled(): boolean {
  return process.env.HLS_ENABLED === 'true';
}

function requestId(res: Response): string {
  const value = res.getHeader('X-Request-ID');
  return typeof value === 'string' ? value : '-';
}

async function authorizePlayback(
  req: Request,
  res: Response,
): Promise<AuthorizedPlayback | null> {
  const trackId = req.params.id;
  const ticket = typeof req.query.ticket === 'string'
    ? req.query.ticket
    : '';
  const playback = verifyPlaybackTicket(ticket);

  if (!isUuid(trackId) || !playback || playback.trackId !== trackId) {
    res.status(401).json({ error: 'Playback ticket is invalid or expired.' });
    return null;
  }

  if (!(await canUserPlayTrack(playback.userId, trackId))) {
    res.status(404).json({ error: 'Playable track not found.' });
    return null;
  }

  return { ticket, userId: playback.userId };
}

function setManifestHeaders(res: Response): void {
  res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

function getProfile(value: string): AudioRenditionProfile | undefined {
  return Object.values(AudioRenditionProfile).find(
    (profile) => profile.toLowerCase() === value.toLowerCase(),
  );
}

function logHlsFailure(
  label: string,
  res: Response,
  error: unknown,
): void {
  console.error(label, {
    requestId: requestId(res),
    errorName: error instanceof Error ? error.name : 'UnknownError',
  });
}

export async function getHlsMasterPlaylist(
  req: Request,
  res: Response,
) {
  if (!hlsIsEnabled()) {
    return res.status(404).json({ error: 'HLS is not enabled.' });
  }

  try {
    const playback = await authorizePlayback(req, res);
    if (!playback) return;

    const renditions = await prisma.audioRendition.findMany({
      where: {
        trackId: req.params.id,
        status: AudioRenditionStatus.READY,
        segments: { some: {} },
      },
      orderBy: { profile: 'asc' },
      select: {
        profile: true,
        bitrateKbps: true,
      },
    });

    if (renditions.length === 0) {
      return res.status(404).json({ error: 'No HLS renditions are available.' });
    }

    const lines = ['#EXTM3U', '#EXT-X-VERSION:3'];
    for (const rendition of renditions) {
      const bitrateKbps =
        rendition.bitrateKbps ?? PROFILE_BITRATES[rendition.profile];
      const bitrate = bitrateKbps * 1000;
      lines.push(
        `#EXT-X-STREAM-INF:BANDWIDTH=${bitrate},AVERAGE-BANDWIDTH=${bitrate},CODECS="mp4a.40.2"`,
        `/api/tracks/${req.params.id}/hls/${rendition.profile.toLowerCase()}/index.m3u8?ticket=${encodeURIComponent(playback.ticket)}`,
      );
    }

    setManifestHeaders(res);
    return res.status(200).send(`${lines.join('\n')}\n`);
  } catch (error) {
    logHlsFailure('[HLS] Master playlist request failed.', res, error);
    return res.status(500).json({ error: 'Unable to load HLS playlist.' });
  }
}

export async function getHlsMediaPlaylist(
  req: Request,
  res: Response,
) {
  if (!hlsIsEnabled()) {
    return res.status(404).json({ error: 'HLS is not enabled.' });
  }

  try {
    const playback = await authorizePlayback(req, res);
    if (!playback) return;

    const profile = getProfile(req.params.profile);
    if (!profile) {
      return res.status(404).json({ error: 'HLS rendition not found.' });
    }

    const rendition = await prisma.audioRendition.findFirst({
      where: {
        trackId: req.params.id,
        profile,
        status: AudioRenditionStatus.READY,
      },
      orderBy: { version: 'desc' },
      select: {
        segments: {
          orderBy: { segmentIndex: 'asc' },
          select: {
            segmentIndex: true,
            durationMs: true,
          },
        },
      },
    });
    const segments = rendition?.segments ?? [];
    if (segments.length === 0) {
      return res.status(404).json({ error: 'HLS rendition not found.' });
    }

    const targetDuration = Math.max(
      1,
      Math.ceil(Math.max(...segments.map((segment) => segment.durationMs)) / 1000),
    );
    const lines = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      `#EXT-X-TARGETDURATION:${targetDuration}`,
      '#EXT-X-MEDIA-SEQUENCE:0',
      '#EXT-X-PLAYLIST-TYPE:VOD',
    ];
    for (const segment of segments) {
      lines.push(
        `#EXTINF:${(segment.durationMs / 1000).toFixed(3)},`,
        `/api/tracks/${req.params.id}/hls/${profile.toLowerCase()}/segments/${segment.segmentIndex}?ticket=${encodeURIComponent(playback.ticket)}`,
      );
    }
    lines.push('#EXT-X-ENDLIST');

    setManifestHeaders(res);
    return res.status(200).send(`${lines.join('\n')}\n`);
  } catch (error) {
    logHlsFailure('[HLS] Media playlist request failed.', res, error);
    return res.status(500).json({ error: 'Unable to load HLS playlist.' });
  }
}

export async function streamHlsSegment(
  req: Request,
  res: Response,
) {
  let stream: Readable | undefined;
  if (!hlsIsEnabled()) {
    return res.status(404).json({ error: 'HLS is not enabled.' });
  }

  try {
    const playback = await authorizePlayback(req, res);
    if (!playback) return;

    const profile = getProfile(req.params.profile);
    const segmentIndex = /^(0|[1-9]\d{0,3})$/.test(req.params.segmentIndex)
      ? Number(req.params.segmentIndex)
      : -1;
    if (!profile || segmentIndex < 0 || segmentIndex >= 1_200) {
      return res.status(404).json({ error: 'HLS segment not found.' });
    }

    const rendition = await prisma.audioRendition.findFirst({
      where: {
        trackId: req.params.id,
        profile,
        status: AudioRenditionStatus.READY,
        segments: { some: { segmentIndex } },
      },
      orderBy: { version: 'desc' },
      select: {
        segments: {
          where: { segmentIndex },
          take: 1,
          select: {
            storageProvider: true,
            storageKey: true,
            fileSize: true,
          },
        },
      },
    });
    const segment = rendition?.segments[0];
    if (!segment) {
      return res.status(404).json({ error: 'HLS segment not found.' });
    }

    const fileSize = Number(segment.fileSize);
    if (!Number.isSafeInteger(fileSize) || fileSize <= 0) {
      return res.status(500).json({ error: 'HLS segment metadata is invalid.' });
    }

    const adapter = getStorageAdapter(segment.storageProvider);
    stream = await adapter.getObjectStream(segment.storageKey);
    req.once('aborted', () => stream?.destroy());
    res.once('close', () => {
      if (!res.writableFinished) stream?.destroy();
    });
    stream.once('error', (error) => {
      logHlsFailure('[HLS] Segment stream failed.', res, error);
      if (res.headersSent) {
        res.destroy();
      } else {
        res.status(502).end();
      }
    });

    res.setHeader('Content-Type', 'video/mp2t');
    res.setHeader('Content-Length', fileSize);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    stream.pipe(res);
  } catch (error) {
    logHlsFailure('[HLS] Segment request failed.', res, error);
    if (!res.headersSent) {
      return res.status(500).json({ error: 'Unable to load HLS segment.' });
    }
    res.destroy();
  }
}
