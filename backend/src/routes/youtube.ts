import { Router, Request, Response as ExpressResponse } from 'express';

import { Readable } from 'node:stream';

import { ProxyAgent } from 'undici';





import { prisma } from '../config/db';



import {

  extractYouTubeVideoId,
  YoutubeAvailabilityError,
  YouTubeStreamError,

  resolveYouTubeAudio,

  invalidateYoutubeAudioCache,

  isYoutubeEmbedPreferred,

  youtubeService,

} from '../services/youtubeService';

import {

  deduplicationService,

  normalizeTitle,

  normalizeArtist,

} from '../services/deduplicationService';





import { megaService } from '../services/megaService';

import { authenticate } from '../middleware/auth.middleware';
import {
  generatePlaybackTicket,
  verifyToken,
  verifyPlaybackTicket,
} from '../utils/auth';



const router = Router();



/* =========================================================

   POST /api/share/youtube



   YouTube Share / Metadata / Deduplication

========================================================= */

const youtubeProxy =

  process.env.YOUTUBE_PROXY?.trim();



const youtubeProxyAgent =

  youtubeProxy

    ? new ProxyAgent(youtubeProxy)

    : null;

if (youtubeProxyAgent) {

  console.log('[YouTube Audio] CDN proxy enabled');

} else {

  console.warn(

    '[YouTube Audio] CDN proxy is not configured; signed YouTube CDN URLs may be rejected.',

  );

}

router.post(

  '/youtube',

  authenticate,

  async (req: Request, res: ExpressResponse) => {

    try {

      const {

        url,

        forceCreate,

        useExistingTrackId,

      } = req.body;



      if (!url) {

        return res.status(400).json({

          error: 'YouTube URL is required',

        });

      }



      const videoId =

        extractYouTubeVideoId(url);



      if (!videoId) {

        return res.status(400).json({

          error:

            'Invalid YouTube URL or Video ID',

        });

      }



      /* =====================================================

         1\. Fetch metadata

      ===================================================== */



      let metadata;



      try {

        metadata =

          await youtubeService.getVideoMetadata(

            videoId,

          );

      } catch (err: any) {

        console.error(

          '[YouTube Share] Metadata error:',

          err,

        );



        return res.status(404).json({

          error:

            err?.message ||

            'YouTube metadata unavailable',

        });

      }



      /* =====================================================

         2\. Handle manual duplicate resolution

      ===================================================== */



      if (useExistingTrackId) {

        const existingTrack =

          await prisma.track.findUnique({

            where: {

              id: useExistingTrackId,

            },

          });



        if (!existingTrack) {

          return res.status(404).json({

            error:

              'Selected track not found',

          });

        }



        await deduplicationService.linkSourceToTrack(

          existingTrack.id,

          videoId,

        );



        const availability =

          await checkAudioAvailability(

            existingTrack.id,

          );



        return res.status(200).json({

          status:

            availability.status,



          track:

            existingTrack,



          metadata,

        });

      }



      /* =====================================================

         3\. Normal deduplication

      ===================================================== */



      const dedup =

        await deduplicationService.findDuplicate(

          videoId,

          metadata.title,

          metadata.channelTitle,

          metadata.duration,

        );



      if (

        dedup.matchType !== 'NONE' &&

        dedup.track

      ) {

        const track =

          dedup.track;



        /*

         * Moderate fuzzy match.

         */

        if (

          dedup.matchType ===

          'FUZZY_MATCH' &&

          dedup.confidence < 0.85 &&

          !forceCreate

        ) {

          return res.status(200).json({

            status:

              'POSSIBLE_DUPLICATE',



            confidence:

              dedup.confidence,



            track: {

              id: track.id,

              title: track.title,

              artist: track.artist,

              album: track.album,

              thumbnailUrl:

                track.thumbnailUrl,

              duration:

                track.duration,

            },



            metadata,

          });

        }



        /*

         * Exact/high-confidence match.

         */

        const availability =

          await checkAudioAvailability(

            track.id,

          );



        return res.status(200).json({

          status:

            availability.status,



          track,



          metadata,

        });

      }



      /* =====================================================

         4\. Admin force-create

      ===================================================== */



      if (

        forceCreate &&

        req.user?.role === 'ADMIN'

      ) {

        const normTitle =

          normalizeTitle(

            metadata.title,

          );



        const normArtist =

          normalizeArtist(

            metadata.channelTitle,

          );



        const newTrack =

          await prisma.track.create({

            data: {
              ownerId: req.user!.id,

              title:

                metadata.title,



              normalizedTitle:

                normTitle,



              artist:

                metadata.channelTitle,



              normalizedArtist:

                normArtist,



              thumbnailUrl:

                metadata.thumbnailUrl,



              duration:

                metadata.duration,



              sources: {

                create: {

                  provider:

                    'youtube',



                  sourceId:

                    videoId,



                  sourceUrl:

                    `https://www\.youtube.com/watch?v=${videoId}`,

                },

              },

            },

          });



        return res.status(201).json({

          status:

            'AUDIO_MISSING',



          track:

            newTrack,



          metadata,

        });

      }



      /* =====================================================

         5\. Not available in local MEGA library

      ===================================================== */



      return res.status(200).json({

        status:

          'NOT_AVAILABLE',



        metadata,

      });

    } catch (error) {

      console.error(

        'Share YouTube processing error:',

        error,

      );



      return res.status(500).json({

        error:

          'Internal server error during share processing',

      });

    }

  },

);



/* =========================================================

   GET /api/share/youtube/audio



   YouTube Audio Proxy



   Example:



   /api/share/youtube/audio?id=dQw4w9WgXcQ



   The browser never needs the temporary YouTube

   CDN URL. It requests audio through Aura backend.

========================================================= */



router.post(
  '/youtube/playback-ticket',
  authenticate,
  (req: Request, res: ExpressResponse) => {
    const rawId =
      typeof req.body?.id === 'string'
        ? req.body.id.trim()
        : typeof req.query.id === 'string'
          ? req.query.id.trim()
          : '';
    const videoId = rawId ? extractYouTubeVideoId(rawId) : null;
    if (!videoId) {
      return res.status(400).json({ error: 'Invalid YouTube video ID or URL' });
    }
    const ticket = generatePlaybackTicket({
      userId: req.user!.id,
      trackId: `yt:${videoId}`,
    });
    return res.status(200).json({
      ticket,
      videoId,
      expiresIn: 600,
      preferEmbed: isYoutubeEmbedPreferred(videoId),
      preferEmbedGlobal: isYoutubeEmbedPreferred(),
    });
  },
);

router.get('/youtube/audio', async (req: Request, res: ExpressResponse) => {
  try {
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Cache-Control', 'no-store');
    // 1. Validate YouTube ID.
    const rawId =
      typeof req.query.id === 'string' ? req.query.id.trim() : '';

    if (!rawId) {
      return res.status(400).json({
        error: 'YouTube video ID is required',
      });
    }

    const videoId = extractYouTubeVideoId(rawId);

    if (!videoId) {
      return res.status(400).json({
        error: 'Invalid YouTube video ID or URL',
      });
    }

    // 1b. Require a valid track-scoped playback ticket or Bearer token.
    const ticket =
      typeof req.query.ticket === 'string' ? req.query.ticket.trim() : '';
    const authHeader = req.header('authorization') || '';
    const bearerToken = authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : '';
    const validTicket = ticket ? verifyPlaybackTicket(ticket) : null;
    const isTicketAuthorized = Boolean(
      validTicket && validTicket.trackId === `yt:${videoId}`,
    );
    const isBearerAuthorized = Boolean(
      bearerToken && verifyToken(bearerToken),
    );
    if (!isTicketAuthorized && !isBearerAuthorized) {
      return res.status(401).json({
        error: 'Playback authorization is required.',
        code: 'UNAUTHORIZED_PLAYBACK',
      });
    }

    if (isYoutubeEmbedPreferred(videoId)) {
      return res.status(422).json({
        error: 'YOUTUBE_BOT_CHECK',
        code: 'YOUTUBE_BOT_CHECK',
        preferEmbed: true,
        preferEmbedGlobal: isYoutubeEmbedPreferred(),
      });
    }

    // 2. Validate audio quality.
    const rawQuality = req.query.quality;
    if (
      rawQuality !== undefined &&
      rawQuality !== 'low' &&
      rawQuality !== 'medium' &&
      rawQuality !== 'high'
    ) {
      return res.status(400).json({
        error: 'INVALID_QUALITY',
        message: 'quality must be low, medium, or high.',
      });
    }

    const quality: 'low' | 'medium' | 'high' =
      rawQuality ?? 'high';

    const range =
      typeof req.headers.range === 'string'
        ? req.headers.range.trim()
        : undefined;

    console.log(
      `[YouTube Audio] Resolving ${videoId} (${quality})`,
    );

    // 3. Resolve YouTube audio URL.
    const stream = await resolveYouTubeAudio(videoId, quality);

    if (!stream?.url) {
      return res.status(404).json({
        error: 'YouTube audio stream unavailable',
      });
    }

    console.log(
      `[YouTube Audio] Resolved using ${stream.source}`,
    );

    // 4. Prepare upstream request.
    const upstreamHeaders: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',

      Accept: '*/*',

      'Accept-Encoding': 'identity',
    };

    if (range) {
      upstreamHeaders.Range = range;

      console.log(
        `[YouTube Audio] Range: ${range}`,
      );
    }

    // 5. Request audio from YouTube CDN.
    const fetchUpstream = async (
      streamUrl: string,
      requestedRange?: string,
    ): Promise<globalThis.Response> => {
      const headers: Record<string, string> = {
        ...upstreamHeaders,
        ...(requestedRange
          ? { Range: requestedRange }
          : {}),
      };

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      try {
        return await fetch(streamUrl, {
        method: 'GET',
        headers,
        redirect: 'follow',
        signal: controller.signal,

        ...(youtubeProxyAgent
          ? {
              dispatcher: youtubeProxyAgent as any,
            }
          : {}),
        });
      } finally {
        // This guards connection/headers only; never terminate a long song.
        clearTimeout(timeout);
      }
    };

    let upstream = await fetchUpstream(
      stream.url,
      range,
    );

    console.log(
      `[YouTube Audio] Upstream status: ${upstream.status}`,
    );

    let retried = false;

    // 6. Refresh an expired signed URL at most once.
    if (
      upstream.status === 403 ||
      upstream.status === 410 ||
      upstream.status === 429
    ) {
      retried = true;

      console.warn(
        `[YouTube Audio] CDN returned ${upstream.status}; invalidating cached URL...`,
      );

      try {
        await upstream.body?.cancel();
      } catch {
        // Ignore cancellation errors.
      }

      try {
        await invalidateYoutubeAudioCache(
          videoId,
          quality,
        );

        const refreshedStream =
          await resolveYouTubeAudio(
            videoId,
            quality,
          );

        if (!refreshedStream?.url) {
          console.error(
            '[YouTube Audio] Fresh resolver returned no URL',
          );

          return res.status(502).json({
            error: 'Unable to refresh YouTube audio stream',
          });
        }

        console.log(
          `[YouTube Audio] Fresh URL resolved using ${refreshedStream.source}`,
        );

        upstream = await fetchUpstream(
          refreshedStream.url,
          range,
        );

        console.log(
          `[YouTube Audio] Retry upstream status: ${upstream.status}`,
        );

        if (refreshedStream.mimeType) {
          stream.mimeType = refreshedStream.mimeType;
        }
      } catch (refreshError) {
        console.error(
          '[YouTube Audio] Fresh URL resolution failed:',
          refreshError,
        );

        return res.status(502).json({
          error: 'Unable to refresh YouTube audio stream',

          message:
            refreshError instanceof Error
              ? refreshError.message
              : 'Unknown error',
        });
      }
    }

    // 7. Validate upstream response.
    if (
      !upstream.ok &&
      upstream.status !== 206
    ) {
      console.error(
        '[YouTube Audio] Upstream error:',
        upstream.status,
        upstream.statusText,
      );

      try {
        await upstream.body?.cancel();
      } catch {
        // Ignore cancellation errors.
      }

      return res.status(
        upstream.status === 403 || upstream.status === 429 ? 422 : 502,
      ).json({
        error: 'Unable to fetch YouTube audio stream',
        code: upstream.status === 403 || upstream.status === 429
          ? 'YOUTUBE_BOT_CHECK'
          : 'YOUTUBE_UPSTREAM_ERROR',
        upstreamStatus: upstream.status,
        upstreamStatusText: upstream.statusText,
        retried,
      });
    }

    // 8. Forward content type.
    const contentType =
      upstream.headers.get('content-type') ||
      stream.mimeType ||
      'audio/webm';

    if (!/^audio\//i.test(contentType)) {
      try { await upstream.body?.cancel(); } catch { /* ignored */ }
      return res.status(502).json({
        error: 'YouTube upstream did not return audio',
        code: 'YOUTUBE_INVALID_UPSTREAM',
      });
    }

    res.setHeader(
      'Content-Type',
      contentType,
    );

    // 9. Preserve HTTP Range support.
    res.setHeader(
      'Accept-Ranges',
      'bytes',
    );

    // 10. Forward Content-Length.
    const contentLength =
      upstream.headers.get('content-length');

    if (contentLength) {
      res.setHeader(
        'Content-Length',
        contentLength,
      );
    }

    // 11. Forward Content-Range.
    const contentRange =
      upstream.headers.get('content-range');

    if (contentRange) {
      res.setHeader(
        'Content-Range',
        contentRange,
      );
    }

    // 12. Cache control.
    res.setHeader(
      'Cache-Control',
      'no-store',
    );

    // 13. Expose audio headers to the browser.
    res.setHeader(
      'Access-Control-Expose-Headers',
      [
        'Content-Length',
        'Content-Range',
        'Accept-Ranges',
        'Content-Type',
      ].join(', '),
    );

    // 14. Preserve the upstream status.
    res.status(
      upstream.status === 206 ? 206 : 200,
    );

    // 15. Verify upstream body.
    if (!upstream.body) {
      console.error(
        '[YouTube Audio] Upstream returned empty body',
      );

      return res.end();
    }

    // 16. Convert Web ReadableStream to Node.js Readable.
    const readable = Readable.fromWeb(
      upstream.body as any,
    );

    // 17. Correct stream cleanup.
    //
    // Do not destroy the stream on req.close.
    // The incoming request can finish before its response
    // has finished streaming.

    let cleanedUp = false;

    const cleanup = () => {
      if (cleanedUp) {
        return;
      }

      cleanedUp = true;

      if (!readable.destroyed) {
        readable.destroy();
      }
    };

    const onAborted = () => {
      cleanup();
    };

    req.once(
      'aborted',
      onAborted,
    );

    // Clean up only if the response closes prematurely.
    res.once('close', () => {
      if (!res.writableEnded) {
        cleanup();
      }

      req.removeListener(
        'aborted',
        onAborted,
      );
    });

    // Remove the abort listener after normal completion.
    res.once('finish', () => {
      req.removeListener(
        'aborted',
        onAborted,
      );
    });

    // 18. Handle upstream stream errors.
    readable.on('error', (error: Error) => {
      console.error(
        '[YouTube Audio] Readable stream error:',
        error,
      );

      if (!res.destroyed) {
        if (!res.headersSent) {
          res.status(502).json({
            error: 'YouTube audio stream failed',
          });
        } else {
          res.destroy(error);
        }
      }
    });

    // 19. Stream YouTube audio to the browser.
    readable.pipe(res);

  } catch (error: any) {
    // Do not attempt to send JSON after streaming has started.
    if (res.headersSent) {
      if (!res.destroyed) {
        res.destroy();
      }

      return;
    }

    if (error instanceof YoutubeAvailabilityError) {
      console.warn('[YouTube Audio] Video unavailable:', error.message);
      return res.status(error.statusCode).json({
        error: error.message,
        code:
          error.statusCode === 403
            ? 'YOUTUBE_VIDEO_PRIVATE'
            : 'YOUTUBE_VIDEO_UNAVAILABLE',
      });
    }

    if (error instanceof YouTubeStreamError) {
      console.warn(`[YouTube Audio] ${error.code}:`, error.message);
      return res.status(error.statusCode).json({
        error: error.message,
        code: error.code,
      });
    }

    console.error(
      '[YouTube Audio] Fatal error:',
      error,
    );

    return res.status(500).json({
      error: 'Failed to stream YouTube audio',
      message:
        error?.message ||
        'Unknown error',
    });
  }
});



/* =========================================================

   CHECK MEGA AUDIO AVAILABILITY

========================================================= */



/**

 * Validates audio file status in PostgreSQL and MEGA.

 */

async function checkAudioAvailability(

  trackId: string,

): Promise<{

  status:

  | 'AVAILABLE'

  | 'AUDIO_MISSING';

}> {

  const musicFile =

    await prisma.musicFile.findFirst({

      where: {

        trackId,

      },

    });



  if (!musicFile) {

    return {

      status:

        'AUDIO_MISSING',

    };

  }



  try {

    /*

     * Look up node directly in MEGA.

     */

    const file =

      megaService.getFileByNodeId(

        musicFile.megaNodeId,

      );



    if (!file) {

      console.warn(

        `Database record exists for MusicFile ${musicFile.id} but missing from MEGA. Marking unavailable.`,

      );



      return {

        status:

          'AUDIO_MISSING',

      };

    }



    return {

      status:

        'AVAILABLE',

    };

  } catch (err) {

    console.error(

      'Error contacting MEGA storage:',

      err,

    );



    /*

     * Safe fallback if MEGA connection

     * times out.

     */

    return {

      status:

        'AUDIO_MISSING',

    };

  }

}



export default router;
