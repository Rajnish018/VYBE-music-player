import { execFile } from 'node:child_process';

import { promisify } from 'node:util';




import {

  Innertube,

  UniversalCache,

} from 'youtubei.js';

import path from 'node:path';

import fs from 'node:fs/promises';

import os from 'node:os';

import crypto from 'node:crypto';







import redis from '../config/redis';

import {

  acquireLock,

  releaseLock,

} from './distributedLock';

const execFileAsync = promisify(execFile);







/* =========================================================

   TYPES

========================================================= */



export interface YoutubeMetadata {

  videoId: string;

  title: string;

  channelTitle: string;

  thumbnailUrl: string;

  duration: number;

}



export interface YoutubeSearchResult {

  id: string;

  title: string;

  artist: string;

  album: string;

  thumbnailUrl: string;

  duration: number;

  sourceUrl: string;



  /*

   * Playback metadata.

   *

   * These fields are required by the frontend player so that

   * YouTube results are routed to:

   *

   * /api/share/youtube/audio?id=VIDEO_ID

   *

   * instead of:

   *

   * /api/tracks/:id/play

   */

  source: 'youtube';

  youtubeId: string;



  playable: boolean;

}



export interface YoutubeAudioStream {

  url: string;

  mimeType: string | null;

  bitrate: number | null;

  contentLength: number | null;

  itag: number | null;

  codec: string | null;

  source:

  | 'youtubei-direct'

  | 'youtubei-decipher'

  | 'yt-dlp';

}

function getYoutubeProxy(): string | null {

  const proxy = process.env.YOUTUBE_PROXY?.trim();

  return proxy || null;

}



function getYtDlpCommand(): string {

  return process.env.YTDLP_COMMAND || 'yt-dlp';

}



/* =========================================================

 * YOUTUBE STREAM CACHE

 * ========================================================= */



const YOUTUBE_STREAM_CACHE_TTL = 180; // 3 minutes



type CachedYoutubeAudio = {

  url: string;

  mimeType: string | null;

  bitrate: number | null;

  contentLength: number | null;

  itag: number | null;

  codec: string | null;

  source:

  | 'youtubei-direct'

  | 'youtubei-decipher'

  | 'yt-dlp';

};

async function debugAndroidFormats(

  videoId: string,

  cookieArgs: string[],

): Promise<void> {

  const proxy = getYoutubeProxy();

  try {

    const args = [

      '--js-runtimes',

      'node',

      '--no-playlist',

      '--no-warnings',

      ...cookieArgs,

      ...(proxy ? ['--proxy', proxy] : []),

      '--extractor-args',

      'youtube:player_client=android',

      '-F',

      `https://www.youtube.com/watch?v=${videoId}`,

    ];



    const { stdout, stderr } = await execFileAsync(

      getYtDlpCommand(),

      args,

      {

        timeout: 60_000,

        maxBuffer: 10 * 1024 * 1024,

      },

    );



    console.log(

      `[YouTube DEBUG] Android formats ${videoId}:\n${stdout}`,

    );



    if (stderr) {

      console.log(

        `[YouTube DEBUG] Android stderr ${videoId}:\n${stderr}`,

      );

    }

  } catch (error: any) {

    console.error(

      `[YouTube DEBUG] Android format inspection failed ${videoId}:`,

      error?.message,

    );

  }

}

async function prepareYtDlpCookies(): Promise<{

  args: string[];

  cleanup: () => Promise<void>;

}> {

  const cookiesFile = process.env.YTDLP_COOKIES_FILE?.trim();
  const encodedCookies = process.env.YOUTUBE_COOKIES_BASE64?.trim();
  const plainCookies = process.env.YOUTUBE_COOKIES?.trim();



  if (!cookiesFile && !encodedCookies && !plainCookies) {

    return {

      args: [],

      cleanup: async () => { },

    };

  }



  const tempCookiesFile = path.join(

    os.tmpdir(),

    `aura-ytdlp-cookies-${crypto.randomUUID()}.txt`,

  );



  if (encodedCookies) {
    await fs.writeFile(tempCookiesFile, Buffer.from(encodedCookies, 'base64'));
  } else if (plainCookies) {
    await fs.writeFile(tempCookiesFile, plainCookies, 'utf8');
  } else if (cookiesFile) {
    await fs.copyFile(cookiesFile, tempCookiesFile);
  }



  return {

    args: ['--cookies', tempCookiesFile],



    cleanup: async () => {

      await fs

        .rm(tempCookiesFile, { force: true })

        .catch(() => { });

    },

  };

}



function getYoutubeStreamCacheKey(

  videoId: string,

  quality: 'low' | 'medium' | 'high',

): string {

  return `youtube:stream:v2:${videoId}:${quality}`;

}



async function getCachedYoutubeAudio(

  videoId: string,

  quality: 'low' | 'medium' | 'high',

): Promise<YoutubeAudioStream | null> {

  const key = getYoutubeStreamCacheKey(videoId, quality);



  try {

    const cached = await redis.get<CachedYoutubeAudio>(key);



    if (!cached?.url) {

      console.log(

        `[YouTube Cache] MISS ${videoId} (${quality})`,

      );



      return null;

    }



    console.log(

      `[YouTube Cache] HIT ${videoId} (${quality})`,

    );



    return {

      url: cached.url,

      mimeType: cached.mimeType ?? null,

      bitrate: cached.bitrate ?? null,

      contentLength: cached.contentLength ?? null,

      itag: cached.itag ?? null,

      codec: cached.codec ?? null,

      source: cached.source,

    };

  } catch (error: any) {

    // Cache failure must NEVER break YouTube playback.

    console.warn(

      `[YouTube Cache] GET failed for ${videoId}:`,

      error?.message,

    );



    return null;

  }

}



async function cacheYoutubeAudio(

  videoId: string,

  quality: 'low' | 'medium' | 'high',

  stream: YoutubeAudioStream,

): Promise<void> {

  const key = getYoutubeStreamCacheKey(videoId, quality);



  try {

    await redis.set(

      key,

      {

        url: stream.url,

        mimeType: stream.mimeType,

        bitrate: stream.bitrate,

        contentLength: stream.contentLength,

        itag: stream.itag,

        codec: stream.codec,

        source: stream.source,

      },

      {

        ex: YOUTUBE_STREAM_CACHE_TTL,

      },

    );



    console.log(

      `[YouTube Cache] STORED ${videoId} (${quality}) TTL=${YOUTUBE_STREAM_CACHE_TTL}s`,

    );

  } catch (error: any) {

    // Cache failure must NEVER break YouTube playback.

    console.warn(

      `[YouTube Cache] SET failed for ${videoId}:`,

      error?.message,

    );

  }

}



export async function invalidateYoutubeAudioCache(

  videoId: string,

  quality: 'low' | 'medium' | 'high',

): Promise<void> {

  const key = getYoutubeStreamCacheKey(videoId, quality);



  try {

    await redis.del(key);



    console.log(

      `[YouTube Cache] INVALIDATED ${videoId} (${quality})`,

    );

  } catch (error: any) {

    console.warn(

      `[YouTube Cache] DELETE failed for ${videoId}:`,

      error?.message,

    );

  }

}





const YOUTUBE_RESOLUTION_LOCK_TTL = 60;

const YOUTUBE_RESOLUTION_LOCK_WAIT_MS = 500;

const YOUTUBE_RESOLUTION_LOCK_MAX_WAIT_MS = 30_000;



function getYoutubeResolutionLockKey(

  videoId: string,

  quality: 'low' | 'medium' | 'high',

): string {

  return `lock:youtube:resolve:${videoId}:${quality}`;

}



function sleep(ms: number): Promise<void> {

  return new Promise((resolve) => {

    setTimeout(resolve, ms);

  });

}

/* =========================================================

   YOUTUBE CLIENT

========================================================= */



let ytClient: Innertube | null = null;
let ytDlpAvailable: boolean | null = null;
const BOT_CHECK_COOLDOWN_MS = 10 * 60 * 1000;
const BOT_CHECK_COOLDOWN_MAX = 200;
const botCheckCooldownByVideo = new Map<string, number>();

function hasYoutubeCookiesConfigured(): boolean {
  return Boolean(
    process.env.YOUTUBE_COOKIES?.trim() ||
    process.env.YOUTUBE_COOKIES_BASE64?.trim(),
  );
}

function setBotCheckCooldown(videoId: string): void {
  if (!videoId) return;
  if (botCheckCooldownByVideo.has(videoId)) {
    botCheckCooldownByVideo.delete(videoId);
  } else if (botCheckCooldownByVideo.size >= BOT_CHECK_COOLDOWN_MAX) {
    const oldest = botCheckCooldownByVideo.keys().next().value;
    if (oldest !== undefined) {
      botCheckCooldownByVideo.delete(oldest);
    }
  }
  botCheckCooldownByVideo.set(videoId, Date.now() + BOT_CHECK_COOLDOWN_MS);
}

function isVideoBotCheckCoolingDown(videoId: string): boolean {
  const expiresAt = botCheckCooldownByVideo.get(videoId);
  if (!expiresAt) return false;
  if (expiresAt <= Date.now()) {
    botCheckCooldownByVideo.delete(videoId);
    return false;
  }
  return true;
}

export function isYoutubeEmbedPreferred(videoId?: string): boolean {
  if (process.env.YOUTUBE_PREFER_EMBED === 'true') {
    return true;
  }
  if (process.env.YOUTUBE_PREFER_EMBED === 'false') {
    return false;
  }
  if (!getYoutubeProxy() && !hasYoutubeCookiesConfigured()) {
    return true;
  }
  return Boolean(videoId && isVideoBotCheckCoolingDown(videoId));
}



async function getYoutubeClient(): Promise<Innertube> {

  if (ytClient) {

    return ytClient;

  }



  console.log('[YouTube] Initializing youtubei.js...');



  ytClient = await Innertube.create({

    cache: new UniversalCache(false),

    generate_session_locally: true,

    retrieve_player: true,

    fetch: fetch.bind(globalThis),

  });



  console.log('[YouTube] youtubei.js initialized');



  return ytClient;

}



/* =========================================================

   YOUTUBE ID

========================================================= */



export function extractYouTubeVideoId(

  url: string,

): string | null {

  if (!url) {

    return null;

  }



  const value = String(url).trim();



  if (!value) {

    return null;

  }



  /*

   * Direct YouTube video ID

   */

  if (/^[A-Za-z0-9_-]{11}$/.test(value)) {

    return value;

  }



  try {

    const parsedUrl = new URL(

      value.includes('://')

        ? value

        : `https://${value}`,

    );



    const host = parsedUrl.hostname

      .replace(/^www\./, '')

      .toLowerCase();



    /*

     * youtu.be/VIDEO_ID

     */

    if (host === 'youtu.be') {

      const id = parsedUrl.pathname

        .slice(1)

        .split('/')[0];



      return cleanVideoId(id);

    }



    /*

     * youtube.com

     */

    if (

      host === 'youtube.com' ||

      host.endsWith('.youtube.com')

    ) {

      /*

       * Standard:

       * https://www.youtube.com/watch?v=VIDEO_ID

       */

      const queryId = parsedUrl.searchParams.get('v');



      if (queryId) {

        return cleanVideoId(queryId);

      }



      /*

       * Shorts / embed / live / v

       */

      const prefixes = [

        '/shorts/',

        '/embed/',

        '/live/',

        '/v/',

      ];



      for (const prefix of prefixes) {

        if (parsedUrl.pathname.startsWith(prefix)) {

          const id = parsedUrl.pathname

            .slice(prefix.length)

            .split('/')[0];



          return cleanVideoId(id);

        }

      }

    }

  } catch {

    /*

     * Regex fallback below.

     */

  }



  const fallback = value.match(

    /(?:v=|youtu\.be\/|shorts\/|embed\/|live\/|\/v\/)([A-Za-z0-9_-]{11})/i,

  );



  return fallback?.[1] || null;

}



function cleanVideoId(

  id?: string | null,

): string | null {

  if (

    id &&

    /^[A-Za-z0-9_-]{11}$/.test(id)

  ) {

    return id;

  }



  return null;

}



/* =========================================================

   URL / THUMBNAIL

========================================================= */



function youtubeWatchUrl(

  videoId: string,

): string {

  return `https://www.youtube.com/watch?v=${videoId}`;

}







/* =========================================================

   DURATION

========================================================= */



export function parseISO8601Duration(

  durationStr: string,

): number {

  const regex =

    /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/;



  const matches = durationStr.match(regex);



  if (!matches) {

    return 0;

  }



  const hours = parseInt(

    matches[1] || '0',

    10,

  );



  const minutes = parseInt(

    matches[2] || '0',

    10,

  );



  const seconds = parseInt(

    matches[3] || '0',

    10,

  );



  return (

    hours * 3600 +

    minutes * 60 +

    seconds

  );

}



/* =========================================================

   DURATION NORMALIZER

========================================================= */



function normalizeDuration(

  value: unknown,

): number {

  if (typeof value === 'number') {

    return Number.isFinite(value)

      ? Math.max(0, Math.floor(value))

      : 0;

  }



  if (typeof value === 'string') {

    const trimmed = value.trim();



    if (!trimmed) {

      return 0;

    }



    /*

     * ISO 8601:

     * PT3M45S

     */

    if (trimmed.startsWith('PT')) {

      return parseISO8601Duration(trimmed);

    }



    /*

     * MM:SS

     */

    if (/^\d+:\d{2}$/.test(trimmed)) {

      const parts = trimmed

        .split(':')

        .map(Number);



      return (

        parts[0] * 60 +

        parts[1]

      );

    }



    /*

     * HH:MM:SS

     */

    if (/^\d+:\d{2}:\d{2}$/.test(trimmed)) {

      const parts = trimmed

        .split(':')

        .map(Number);



      return (

        parts[0] * 3600 +

        parts[1] * 60 +

        parts[2]

      );

    }



    const numeric = Number(trimmed);



    if (Number.isFinite(numeric)) {

      return Math.max(

        0,

        Math.floor(numeric),

      );

    }

  }



  return 0;

}



/* =========================================================

   SEARCH HELPERS

========================================================= */




function selectBestYoutubeThumbnail(...sources: any[]): string {
  const candidates: Array<{
    url: string;
    width: number;
    height: number;
  }> = [];

  const visited = new Set<any>();

  function collect(value: any): void {
    if (!value || typeof value !== 'object' || visited.has(value)) {
      return;
    }

    visited.add(value);

    if (Array.isArray(value)) {
      value.forEach(collect);
      return;
    }

    if (typeof value.url === 'string') {
      const url = value.url.trim();

      try {
        const parsed = new URL(url);

        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          candidates.push({
            url,
            width: Number(value.width) || 0,
            height: Number(value.height) || 0,
          });
        }
      } catch {
        // Ignore malformed URLs.
      }
    }

    collect(value.thumbnails);
    collect(value.thumbnail);
  }

  sources.forEach(collect);

  candidates.sort((a, b) => {
    const areaA = a.width * a.height;
    const areaB = b.width * b.height;
    return areaB - areaA || b.width - a.width;
  });

  return candidates[0]?.url || '';
}

function getThumbnailFromSearchItem(
  item: any,
  _videoId: string,
): string {
  return selectBestYoutubeThumbnail(
    item?.thumbnails,
    item?.thumbnail,
    item?.video?.thumbnails,
  );
}



function getText(

  value: any,

): string {

  if (value == null) {

    return '';

  }



  if (typeof value === 'string') {

    return value;

  }



  if (typeof value?.text === 'string') {

    return value.text;

  }



  if (

    Array.isArray(value?.runs) &&

    value.runs.length

  ) {

    return value.runs

      .map(

        (run: any) =>

          run?.text || '',

      )

      .join('');

  }



  return String(value);

}



function getAuthorName(

  item: any,

): string {

  return (

    getText(item?.author?.name) ||

    getText(item?.author) ||

    getText(item?.owner_text) ||

    getText(item?.short_byline_text) ||

    'Unknown artist'

  );

}



function getDurationFromSearchItem(

  item: any,

): number {

  /*

   * youtubei.js commonly exposes:

   *

   * item.duration.text

   *

   * or:

   *

   * item.duration.seconds

   */



  const durationSeconds =

    item?.duration?.seconds ??

    item?.duration_seconds;



  if (

    typeof durationSeconds === 'number'

  ) {

    return Math.max(

      0,

      Math.floor(durationSeconds),

    );

  }



  const durationText =

    getText(item?.duration?.text) ||

    getText(item?.length_text);



  return normalizeDuration(

    durationText,

  );

}



/* =========================================================

   AUDIO FORMAT HELPERS

========================================================= */



function getAllFormats(

  info: any,

): any[] {

  const streamingData =

    info?.streaming_data;



  if (!streamingData) {

    return [];

  }



  return [

    ...(streamingData.adaptive_formats ||

      []),

    ...(streamingData.formats ||

      []),

  ];

}



function isAudioFormat(

  format: any,

): boolean {

  const mime =

    format?.mime_type ||

    format?.mimeType ||

    '';



  return String(mime).startsWith(

    'audio/',

  );

}



function selectAudioFormat(

  info: any,

  quality:

    | 'low'

    | 'medium'

    | 'high' = 'high',

): any | null {

  const audioFormats =

    getAllFormats(info)

      .filter(isAudioFormat);



  if (!audioFormats.length) {

    return null;

  }



  const sorted = [

    ...audioFormats,

  ].sort(

    (a, b) =>

      Number(b?.bitrate || 0) -

      Number(a?.bitrate || 0),

  );



  if (quality === 'low') {

    return sorted[

      sorted.length - 1

    ];

  }



  if (quality === 'medium') {

    return sorted[

      Math.min(

        1,

        sorted.length - 1,

      )

    ];

  }



  return sorted[0];

}



/* =========================================================

   YOUTUBEI.JS AUDIO STREAM

========================================================= */



async function tryYoutubeiStream(

  videoId: string,

  quality:

    | 'low'

    | 'medium'

    | 'high' = 'high',

): Promise<YoutubeAudioStream | null> {

  try {

    const yt = await getYoutubeClient();
    const configuredClients = (process.env.YOUTUBE_PLAYER_CLIENT || 'IOS,ANDROID_VR,VISIONOS,WEB_EMBEDDED,TV_EMBEDDED,MWEB,WEB')
      .split(',')
      .map((client) => client.trim().toUpperCase())
      .filter(Boolean);
    const clients = Array.from(new Set([...configuredClients, 'IOS', 'ANDROID_VR']));
    let info: any = null;
    let fallbackInfo: any = null;
    let botBlocked = false;

    for (const client of clients) {
      try {
        // Different YouTube clients expose different usable formats. The
        // library safely ignores the option on versions that do not support it.
        const candidate = await (yt as any).getBasicInfo(videoId, { client });
        const status = String(candidate?.playability_status?.status || '').toUpperCase();
        const reason = String(candidate?.playability_status?.reason || '');
        if (
          status === 'LOGIN_REQUIRED' &&
          /bot|sign in/i.test(reason)
        ) {
          botBlocked = true;
          if (!fallbackInfo && !getYoutubeProxy() && !hasYoutubeCookiesConfigured()) {
            setBotCheckCooldown(videoId);
            break;
          }
        }
        if (candidate?.streaming_data) {
          if (!fallbackInfo) {
            fallbackInfo = candidate;
          }
          const adaptive = Array.isArray(candidate.streaming_data.adaptive_formats)
            ? candidate.streaming_data.adaptive_formats
            : [];
          const regular = Array.isArray(candidate.streaming_data.formats)
            ? candidate.streaming_data.formats
            : [];
          const hasDirectUrl = [...adaptive, ...regular].some(
            (fmt: any) => typeof fmt?.url === 'string' && fmt.url.startsWith('http'),
          );
          if (hasDirectUrl) {
            info = candidate;
            botCheckCooldownByVideo.delete(videoId);
            break;
          }
        }
      } catch (error: any) {
        console.warn(`[YouTube] ${client} player lookup failed:`, error?.message);
      }
    }

    if (!info) {
      info = fallbackInfo;
    }

    if (!info) {
      if (botBlocked) {
        throw new YouTubeStreamError(
          'YOUTUBE_BOT_CHECK',
          422,
          'YouTube requested bot verification for this video. Configure YOUTUBE_COOKIES or YOUTUBE_PROXY to stream it.',
        );
      }
      return null;
    }



    let format =

      selectAudioFormat(

        info,

        quality,

      );



    /*

     * Let youtubei.js choose the

     * best/worst audio format when

     * possible.

     */

    try {

      const selected =

        info.chooseFormat({

          type: 'audio',

          quality:

            quality === 'low'

              ? 'worst'

              : 'best',

        });



      if (selected) {

        format = selected;

      }

    } catch {

      /*

       * Use manually selected

       * format.

       */

    }



    if (!format) {

      return null;

    }



    /*

     * Direct URL

     */

    if (format.url) {

      return {

        url: format.url,



        mimeType:

          format.mime_type ||

          format.mimeType ||

          null,



        bitrate:

          format.bitrate ||

          null,



        contentLength:

          format.content_length ||

          format.contentLength ||

          null,



        itag:

          format.itag ||

          null,



        codec:

          format.codec ||

          null,



        source:

          'youtubei-direct',

      };

    }



    /*

     * Ciphered URL

     */

    const cipher =

      format.signature_cipher ||

      format.signatureCipher ||

      format.cipher;



    if (!cipher) {

      return null;

    }



    if (!yt.session?.player) {

      return null;

    }



    try {

      const streamUrl =

        await format.decipher(

          yt.session.player,

        );



      if (!streamUrl) {

        return null;

      }



      return {

        url: streamUrl,



        mimeType:

          format.mime_type ||

          format.mimeType ||

          null,



        bitrate:

          format.bitrate ||

          null,



        contentLength:

          format.content_length ||

          format.contentLength ||

          null,



        itag:

          format.itag ||

          null,



        codec:

          format.codec ||

          null,



        source:

          'youtubei-decipher',

      };

    } catch (error: any) {

      console.log(

        '[YouTube] decipher failed:',

        error?.message,

      );



      return null;

    }

  } catch (error: any) {
    if (error instanceof YouTubeStreamError) {
      throw error;
    }

    console.log(

      '[YouTube] youtubei stream failed:',

      error?.message,

    );



    return null;

  }

}



/* =========================================================

   YT-DLP

========================================================= */



async function checkYtDlp(): Promise<boolean> {

  if (ytDlpAvailable !== null) return ytDlpAvailable;

  const command = getYtDlpCommand();



  try {

    const result = await execFileAsync(

      command,

      ['--version'],

      {

        timeout: 10000,

      },

    );



    const version =

      String(result.stdout || '').trim();



    console.log(

      '[YouTube] yt-dlp:',

      version,

    );



    console.log(

      '[YouTube] yt-dlp path:',

      command,

    );



    ytDlpAvailable = true;
    return ytDlpAvailable;

  } catch (error: any) {
    if (error?.code === 'ENOENT') {
      console.warn(
        '[YouTube] Optional yt-dlp binary not installed; using youtubei.js only.',
      );
    } else {
      console.warn(
        '[YouTube] yt-dlp check failed:',
        error?.message,
      );
    }

    ytDlpAvailable = false;
    return ytDlpAvailable;
  }

}

async function resolveWithYtDlp(

  videoId: string,

  quality: 'low' | 'medium' | 'high',

  playerClient?: 'android',

): Promise<YoutubeAudioStream> {

  const url = `https://www.youtube.com/watch?v=${videoId}`;



  const proxy = getYoutubeProxy();

  /*
   * When Android resolution runs through the proxy, keep it cookie-free.
   * This avoids combining a browser/session cookie jar with a different
   * production egress IP, which can trigger YouTube's bot/session checks.
   */
  const shouldUseCookies = !(
    playerClient === 'android' &&
    Boolean(proxy)
  );

  const cookies = shouldUseCookies
    ? await prepareYtDlpCookies()
    : {
        args: [],
        cleanup: async () => {},
      };



  try {

    // Android client currently exposes format 18 for videos such as

    // O5gwxm3NxFU in the tested YouTube session.

    const format =

      playerClient === 'android'

        ? '18'

        : quality === 'low'

          ? 'worstaudio/worst'

          : 'bestaudio/best';



    const args: string[] = [

      '--js-runtimes',

      'node',

      '--no-playlist',

      '--no-warnings',

      '--skip-download',

    ];



    if (playerClient) {

      args.push(

        '--extractor-args',

        `youtube:player_client=${playerClient}`,

      );

    }






    args.push(

      ...cookies.args,



      ...(proxy

        ? ['--proxy', proxy]

        : []),



      '-f',

      format,



      '--get-url',

      url,

    );

    console.log(

      `[YouTube] yt-dlp client=${playerClient ?? 'default'} format=${format}`,

    );



    const { stdout } = await execFileAsync(

      getYtDlpCommand(),

      args,

      {

        timeout: 60_000,

        maxBuffer: 10 * 1024 * 1024,

      },

    );



    const mediaUrl = stdout

      .split(/\r?\n/)

      .map((line) => line.trim())

      .find((line) => line.startsWith('http://') || line.startsWith('https://'));



    if (!mediaUrl) {

      throw new Error('yt-dlp returned no media URL');

    }



    return {

      url: mediaUrl,

      source: 'yt-dlp',

      mimeType: 'video/mp4',

      bitrate: null,

      contentLength: null,

      itag: 18,

      codec: 'avc1.42001E/mp4a.40.2',

    };

  } catch (error: any) {

    if (

      playerClient === 'android' &&

      process.env.YTDLP_DEBUG_FORMATS === 'true'

    ) {

      await debugAndroidFormats(

        videoId,

        cookies.args,

      );

    }



    throw error;

  } finally {

    await cookies.cleanup();

  }

}



export class YoutubeAvailabilityError extends Error {
  constructor(
    message: string,
    public readonly statusCode: 403 | 404,
  ) {
    super(message);
    this.name = 'YoutubeAvailabilityError';
  }
}

export class YouTubeStreamError extends Error {
  constructor(
    public readonly code: 'YOUTUBE_BOT_CHECK' | 'YOUTUBE_INVALID_UPSTREAM',
    public readonly statusCode: 422 | 502,
    message: string,
  ) {
    super(message);
    this.name = 'YouTubeStreamError';
  }
}

function classifyYoutubeAvailabilityError(
  error: unknown,
): YoutubeAvailabilityError | null {
  const message =
    error instanceof Error
      ? error.message
      : String(error ?? '');

  if (/private video|video is private|private video/i.test(message)) {
    return new YoutubeAvailabilityError(
      'This YouTube video is private.',
      403,
    );
  }

  if (/video unavailable|video has been removed|video not available|video does not exist/i.test(message)) {
    return new YoutubeAvailabilityError(
      'This YouTube video is unavailable or has been removed.',
      404,
    );
  }

  return null;
}

function classifyYoutubeStreamError(error: unknown): YouTubeStreamError | null {
  if (error instanceof YouTubeStreamError) {
    return error;
  }
  const message = error instanceof Error ? error.message : String(error ?? '');
  if (/login_required|sign in to confirm|not a bot|bot check|http error 403|forbidden/i.test(message)) {
    return new YouTubeStreamError(
      'YOUTUBE_BOT_CHECK',
      422,
      'YouTube blocked this server from resolving the stream. Try browser playback or configure a residential proxy/cookies.',
    );
  }
  return null;
}

export async function resolveYouTubeAudio(
  videoId: string,
  quality:
    | 'low'
    | 'medium'
    | 'high' = 'high',
): Promise<YoutubeAudioStream> {
  const cleanId = extractYouTubeVideoId(videoId);

  if (!cleanId) {
    throw new Error('Invalid YouTube video ID');
  }

  if (
    !getYoutubeProxy() &&
    !hasYoutubeCookiesConfigured() &&
    (process.env.YOUTUBE_PREFER_EMBED === 'true' || isVideoBotCheckCoolingDown(cleanId))
  ) {
    throw new YouTubeStreamError(
      'YOUTUBE_BOT_CHECK',
      422,
      'YouTube requested bot verification for this video. Use browser embed playback or configure YOUTUBE_COOKIES or YOUTUBE_PROXY.',
    );
  }

  /*
   * ---------------------------------------------------------
   * 1. FAST REDIS CACHE LOOKUP
   * ---------------------------------------------------------
   */

  const cached = await getCachedYoutubeAudio(
    cleanId,
    quality,
  );

  if (cached?.url) {
    console.log(
      `[YouTube Cache] HIT ${cleanId} (${quality})`,
    );

    return cached;
  }

  console.log(
    `[YouTube Cache] MISS ${cleanId} (${quality})`,
  );

  /*
   * ---------------------------------------------------------
   * 2. DISTRIBUTED RESOLUTION LOCK
   *
   * Only ONE backend instance/request is allowed to run
   * YouTube resolution for the same video + quality.
   * ---------------------------------------------------------
   */

  const lockKey = getYoutubeResolutionLockKey(
    cleanId,
    quality,
  );

  const startedAt = Date.now();

  let lockToken: string | null = null;

  while (
    Date.now() - startedAt <
    YOUTUBE_RESOLUTION_LOCK_MAX_WAIT_MS
  ) {
    lockToken = await acquireLock(
      lockKey,
      YOUTUBE_RESOLUTION_LOCK_TTL,
    );

    /*
     * We acquired the lock.
     */

    if (lockToken) {
      console.log(
        `[YouTube Lock] ACQUIRED ${cleanId} (${quality})`,
      );

      break;
    }

    /*
     * Another request is already resolving this video.
     *
     * Wait instead of running another yt-dlp process.
     */

    console.log(
      `[YouTube Lock] WAIT ${cleanId} (${quality})`,
    );

    await sleep(
      YOUTUBE_RESOLUTION_LOCK_WAIT_MS,
    );

    /*
     * Check Redis again after waiting.
     */

    const resolvedByAnotherRequest =
      await getCachedYoutubeAudio(
        cleanId,
        quality,
      );

    if (resolvedByAnotherRequest?.url) {
      console.log(
        `[YouTube Lock] RESOLVED BY OTHER REQUEST ${cleanId} (${quality})`,
      );

      return resolvedByAnotherRequest;
    }
  }

  /*
   * ---------------------------------------------------------
   * 3. PREVENT AN ENDLESS WAIT
   * ---------------------------------------------------------
   */

  if (!lockToken) {
    throw new Error(
      'YouTube stream resolution is already in progress. Please retry shortly.',
    );
  }

  try {
    /*
     * -------------------------------------------------------
     * 4. CHECK CACHE AGAIN AFTER ACQUIRING LOCK
     *
     * Another request may have populated Redis between
     * our initial cache lookup and acquiring the lock.
     * -------------------------------------------------------
     */

    const cachedAfterLock =
      await getCachedYoutubeAudio(
        cleanId,
        quality,
      );

    if (cachedAfterLock?.url) {
      console.log(
        `[YouTube Lock] CACHE FILLED BEFORE RESOLUTION ${cleanId} (${quality})`,
      );

      return cachedAfterLock;
    }

    /*
     * -------------------------------------------------------
     * 5. RESOLVE FRESH YOUTUBE STREAM
     * -------------------------------------------------------
     */

    let resolved: YoutubeAudioStream | null = null;
    let availabilityError: YoutubeAvailabilityError | null = null;
    let streamError: YouTubeStreamError | null = null;

    /*
     * Check whether a YouTube proxy is configured.
     *
     * Production:
     *   YOUTUBE_PROXY configured
     *
     * Local:
     *   YOUTUBE_PROXY not configured
     */

    const proxyConfigured =
      Boolean(getYoutubeProxy());

    /*
     * -------------------------------------------------------
     * STRATEGY 1
     * YOUTUBEI.JS
     *
     * Only use youtubei.js when NO proxy is configured.
     *
     * When a proxy is configured, skip youtubei.js because
     * the signed media URL can be generated using one egress
     * and subsequently fetched using another egress.
     * -------------------------------------------------------
     */

    if (!proxyConfigured) {
      try {
        console.log(
          `[YouTube] Trying youtubei.js ${cleanId}`,
        );

        const youtubeiStream =
          await tryYoutubeiStream(
            cleanId,
            quality,
          );

        if (youtubeiStream?.url) {
          resolved = youtubeiStream;

          console.log(
            `[YouTube] youtubei.js SUCCESS ${cleanId}`,
          );
        }
      } catch (error: any) {
        availabilityError ??= classifyYoutubeAvailabilityError(error);
        streamError ??= classifyYoutubeStreamError(error);
        if (streamError?.code === 'YOUTUBE_BOT_CHECK') {
          console.log(
            `[YouTube] ${cleanId} requires browser playback (bot check on server IP).`,
          );
        } else {
          console.warn(
            `[YouTube] youtubei.js failed ${cleanId}:`,
            error?.message,
          );
        }
      }
    } else {
      console.log(
        `[YouTube] Proxy configured; skipping youtubei.js for media URL resolution`,
      );
    }

    /*
     * -------------------------------------------------------
     * STRATEGY 2
     * ANDROID + PROXY + NO COOKIES
     *
     * This is the PRIMARY production resolver when
     * YOUTUBE_PROXY is configured.
     *
     * resolveWithYtDlp() already handles:
     *
     *   playerClient = android
     *   proxy = configured
     *   cookies = disabled
     *   format = 18
     *
     * -------------------------------------------------------
     */

    if (!resolved && proxyConfigured) {
      try {
        console.log(
          `[YouTube] Trying Android + proxy + NO cookies ${cleanId}`,
        );

        resolved = await resolveWithYtDlp(
          cleanId,
          quality,
          'android',
        );

        console.log(
          `[YouTube] Android + proxy SUCCESS ${cleanId}`,
        );
      } catch (error: any) {
        availabilityError ??= classifyYoutubeAvailabilityError(error);
        streamError ??= classifyYoutubeStreamError(error);
        console.warn(
          `[YouTube] Android + proxy failed ${cleanId}:`,
          error?.message,
        );
      }
    }

    /*
     * -------------------------------------------------------
     * STRATEGY 3
     * DEFAULT YT-DLP
     *
     * Only use the normal/default yt-dlp resolver when
     * NO proxy is configured.
     *
     * This prevents production from doing:
     *
     *   browser cookies + proxy IP
     *
     * which can cause YouTube session/bot checks.
     * -------------------------------------------------------
     */

    if (!resolved && !proxyConfigured) {
      try {
        const ytDlpAvailable =
          await checkYtDlp();

        if (ytDlpAvailable) {
          console.log(
            `[YouTube] Trying yt-dlp default client ${cleanId}`,
          );

          resolved = await resolveWithYtDlp(
            cleanId,
            quality,
          );

          console.log(
            `[YouTube] yt-dlp default SUCCESS ${cleanId}`,
          );
        }
      } catch (error: any) {
        availabilityError ??= classifyYoutubeAvailabilityError(error);
        streamError ??= classifyYoutubeStreamError(error);
        console.warn(
          `[YouTube] yt-dlp default failed ${cleanId}:`,
          error?.message,
        );
      }
    }

    /*
     * -------------------------------------------------------
     * 6. FINAL RESOLUTION FAILURE
     * -------------------------------------------------------
     */

    if (!resolved?.url) {
      if (availabilityError) {
        throw availabilityError;
      }

      if (streamError) {
        throw streamError;
      }

      throw new Error(
        `Unable to resolve a playable YouTube stream for ${cleanId}`,
      );
    }

    /*
     * -------------------------------------------------------
     * 7. STORE FRESH SIGNED URL IN REDIS
     * -------------------------------------------------------
     */

    await cacheYoutubeAudio(
      cleanId,
      quality,
      resolved,
    );

    console.log(
      `[YouTube Cache] STORED ${cleanId} (${quality})`,
    );

    return resolved;
  } finally {
    /*
     * -------------------------------------------------------
     * 8. RELEASE DISTRIBUTED LOCK
     *
     * releaseLock() verifies the lock token, preventing
     * one request from releasing another request's lock.
     * -------------------------------------------------------
     */

    try {
      await releaseLock(
        lockKey,
        lockToken,
      );

      console.log(
        `[YouTube Lock] RELEASED ${cleanId} (${quality})`,
      );
    } catch (error: any) {
      console.error(
        `[YouTube Lock] RELEASE FAILED ${cleanId} (${quality}):`,
        error?.message,
      );
    }
  }
}


/* =========================================================

   YOUTUBE SERVICE

   NO YOUTUBE DATA API

   NO API KEY

========================================================= */



interface YoutubeSearchSession {
  mode: 'innertube' | 'html';
  response: any;
  items: YoutubeSearchResult[];
  seenIds: Set<string>;
  hasMore: boolean;
  htmlVariantIndex: number;
  updatedAt: number;
}

const YOUTUBE_SEARCH_SESSION_TTL_MS = 5 * 60 * 1000;
const YOUTUBE_SEARCH_SESSION_MAX_ENTRIES = 30;
const YOUTUBE_SEARCH_MAX_CONTINUATIONS_PER_CALL = 3;
const YOUTUBE_SEARCH_BLOCK_COOLDOWN_MS = 2 * 60 * 1000;
const YOUTUBE_HTML_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const YOUTUBE_HTML_SEARCH_VARIANTS = [
  'EgIQAQ==', // Videos
  'CAMSAhAB', // Videos by view count
  'CAISAhAB', // Videos by upload date
  'EgIgAQ==', // HD Videos
  'EgQQARgC', // Medium duration videos (4-20 min)
  'EgQQARgB', // Short duration videos (<4 min)
];

const youtubeSearchSessions = new Map<string, YoutubeSearchSession>();
let innertubeSearchBlockedUntil = 0;

function isYoutubeSearchBlockedError(err: any): boolean {
  const status = Number(err?.status_code || err?.status || 0);
  if (status === 403 || status === 429) return true;
  const msg = String(err?.message || '').toLowerCase();
  const info = String(err?.info || '').toLowerCase();
  return (
    msg.includes('status code 403') ||
    msg.includes('status code 429') ||
    info.includes('<title>sorry')
  );
}

function parseYoutubeDurationText(rawText: string): number {
  const clean = String(rawText || '').trim();
  if (!clean) return 0;
  const parts = clean.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function extractTextRuns(node: any): string {
  if (!node) return '';
  if (typeof node === 'string') return node.trim();
  if (typeof node.simpleText === 'string') return node.simpleText.trim();
  if (Array.isArray(node.runs)) {
    return node.runs.map((r: any) => String(r?.text || '')).join('').trim();
  }
  return '';
}

function pickBestVideoThumbnail(thumbnails: any, videoId: string): string {
  if (Array.isArray(thumbnails) && thumbnails.length > 0) {
    const sorted = [...thumbnails]
      .filter((t) => typeof t?.url === 'string' && t.url.trim())
      .sort((a, b) => (Number(b.width) || 0) - (Number(a.width) || 0));
    if (sorted[0]?.url) {
      return sorted[0].url;
    }
  }
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

function extractVideosFromInitialData(
  data: any,
  seenIds: Set<string>,
): YoutubeSearchResult[] {
  const sections =
    data?.contents?.twoColumnSearchResultsRenderer?.primaryContents
      ?.sectionListRenderer?.contents || [];
  const extracted: YoutubeSearchResult[] = [];

  for (const section of sections) {
    const items = section?.itemSectionRenderer?.contents || [];
    for (const item of items) {
      const video = item?.videoRenderer;
      const id = typeof video?.videoId === 'string' ? video.videoId : null;
      if (!id || seenIds.has(id)) continue;

      const title = extractTextRuns(video?.title);
      if (!title) continue;

      const artist =
        extractTextRuns(video?.ownerText) ||
        extractTextRuns(video?.longBylineText) ||
        extractTextRuns(video?.shortBylineText) ||
        'YouTube';

      const durationText = extractTextRuns(video?.lengthText);
      const isLiveBadge = Array.isArray(video?.badges)
        ? video.badges.some((b: any) =>
            String(b?.metadataBadgeRenderer?.label || '')
              .toLowerCase()
              .includes('live'),
          )
        : false;
      const duration = isLiveBadge ? 0 : parseYoutubeDurationText(durationText);

      seenIds.add(id);
      extracted.push({
        id,
        title,
        artist,
        album: 'YouTube',
        thumbnailUrl: pickBestVideoThumbnail(video?.thumbnail?.thumbnails, id),
        duration,
        sourceUrl: youtubeWatchUrl(id),
        source: 'youtube',
        youtubeId: id,
        playable: false,
      });
    }
  }

  return extracted;
}

async function fetchYoutubeHtmlSearchVariant(
  query: string,
  sp: string,
  seenIds: Set<string>,
): Promise<YoutubeSearchResult[]> {
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&sp=${encodeURIComponent(sp)}&hl=en&gl=US`;
  const response = await fetch(url, {
    headers: {
      'User-Agent': YOUTUBE_HTML_USER_AGENT,
      'Accept-Language': 'en-US,en;q=0.9',
    },
    signal: AbortSignal.timeout(15_000),
  });

  if (!response.ok) {
    throw new Error(`YouTube HTML search returned HTTP ${response.status}`);
  }

  const html = await response.text();
  if (html.includes('<title>Sorry')) {
    throw new Error('YouTube HTML search returned bot verification page');
  }

  const match = html.match(/var ytInitialData = (\{.+?\});<\/script>/s);
  if (!match?.[1]) {
    throw new Error('YouTube HTML search response missing ytInitialData');
  }

  const data = JSON.parse(match[1]);
  return extractVideosFromInitialData(data, seenIds);
}

function pruneYoutubeSearchSessions(now = Date.now()) {
  for (const [key, session] of youtubeSearchSessions.entries()) {
    if (now - session.updatedAt > YOUTUBE_SEARCH_SESSION_TTL_MS) {
      youtubeSearchSessions.delete(key);
    }
  }
  while (youtubeSearchSessions.size >= YOUTUBE_SEARCH_SESSION_MAX_ENTRIES) {
    const oldestKey = youtubeSearchSessions.keys().next().value;
    if (!oldestKey) break;
    youtubeSearchSessions.delete(oldestKey);
  }
}

function extractVideosFromSearchResponse(
  searchResponse: any,
  seenIds: Set<string>,
): YoutubeSearchResult[] {
  const results = Array.isArray(searchResponse?.results)
    ? searchResponse.results
    : [];
  const extracted: YoutubeSearchResult[] = [];

  for (const item of results) {
    const itemType = item?.type;
    const id = typeof item?.id === 'string' ? item.id : null;
    if (!id || seenIds.has(id)) {
      continue;
    }
    if (itemType && String(itemType).toLowerCase() !== 'video') {
      continue;
    }
    const title = getText(item?.title).trim();
    if (!title) {
      continue;
    }

    seenIds.add(id);
    extracted.push({
      id,
      title,
      artist: getAuthorName(item),
      album: 'YouTube',
      thumbnailUrl: getThumbnailFromSearchItem(item, id),
      duration: getDurationFromSearchItem(item),
      sourceUrl: youtubeWatchUrl(id),
      source: 'youtube',
      youtubeId: id,
      playable: false,
    });
  }

  return extracted;
}

export class YoutubeService {
  /* =======================================================
     SEARCH VIDEOS
  ======================================================= */

  async searchVideos(
    query: string,
    limit = 20,
    page = 0,
  ): Promise<YoutubeSearchResult[]> {
    const cleanQuery = query.trim();
    if (!cleanQuery) {
      return [];
    }

    /*
     * If user searches by a YouTube URL, return that exact video.
     */
    const videoId = extractYouTubeVideoId(cleanQuery);
    if (videoId) {
      try {
        const metadata = await this.getVideoMetadata(videoId);
        return [
          {
            id: videoId,
            title: metadata.title,
            artist: metadata.channelTitle,
            album: 'YouTube',
            thumbnailUrl: metadata.thumbnailUrl,
            duration: metadata.duration,
            sourceUrl: youtubeWatchUrl(videoId),
            source: 'youtube',
            youtubeId: videoId,
            playable: false,
          },
        ];
      } catch {
        return [];
      }
    }

    const pageSize = Math.min(Math.max(limit, 1), 25);
    const safePage = Math.max(0, Math.floor(Number(page) || 0));
    const cacheKey = cleanQuery.toLowerCase();
    const now = Date.now();
    const startIndex = safePage * pageSize;
    const targetCount = startIndex + pageSize;
    const innertubeBlocked = innertubeSearchBlockedUntil > now;

    let session = youtubeSearchSessions.get(cacheKey);

    if (
      !session ||
      now - session.updatedAt > YOUTUBE_SEARCH_SESSION_TTL_MS ||
      (safePage === 0 && session.items.length === 0)
    ) {
      session = undefined;
      pruneYoutubeSearchSessions(now);
      const seenIds = new Set<string>();

      if (!innertubeBlocked) {
        try {
          console.log('[YouTube] Searching:', cleanQuery);
          const yt = await getYoutubeClient();
          const initialResponse = await yt.search(cleanQuery);
          const initialItems = extractVideosFromSearchResponse(initialResponse, seenIds);

          session = {
            mode: 'innertube',
            response: initialResponse,
            items: initialItems,
            seenIds,
            hasMore: Boolean((initialResponse as any)?.has_continuation),
            htmlVariantIndex: 0,
            updatedAt: now,
          };
          youtubeSearchSessions.set(cacheKey, session);
        } catch (err: any) {
          if (isYoutubeSearchBlockedError(err)) {
            innertubeSearchBlockedUntil = Date.now() + YOUTUBE_SEARCH_BLOCK_COOLDOWN_MS;
            console.warn(
              '[YouTube] Innertube search blocked (403/429); switching to HTML results fallback.',
            );
          } else {
            console.warn(
              '[YouTube] Innertube search failed; trying HTML results fallback:',
              err?.message || err,
            );
          }
        }
      }

      if (!session) {
        const htmlItems = await fetchYoutubeHtmlSearchVariant(
          cleanQuery,
          YOUTUBE_HTML_SEARCH_VARIANTS[0],
          seenIds,
        );
        session = {
          mode: 'html',
          response: null,
          items: htmlItems,
          seenIds,
          hasMore: YOUTUBE_HTML_SEARCH_VARIANTS.length > 1,
          htmlVariantIndex: 1,
          updatedAt: now,
        };
        youtubeSearchSessions.set(cacheKey, session);
      }
    } else {
      session.updatedAt = now;
      youtubeSearchSessions.delete(cacheKey);
      youtubeSearchSessions.set(cacheKey, session);
    }

    let continuationsFetched = 0;
    while (
      session.items.length < targetCount &&
      session.hasMore &&
      continuationsFetched < YOUTUBE_SEARCH_MAX_CONTINUATIONS_PER_CALL
    ) {
      continuationsFetched += 1;

      if (session.mode === 'innertube') {
        try {
          const nextResponse = await (session.response as any).getContinuation();
          const nextItems = extractVideosFromSearchResponse(nextResponse, session.seenIds);
          session.response = nextResponse;
          session.items.push(...nextItems);
          session.hasMore = Boolean((nextResponse as any)?.has_continuation);
          session.updatedAt = Date.now();
          if (nextItems.length === 0 && !session.hasMore) {
            break;
          }
          continue;
        } catch (err: any) {
          if (isYoutubeSearchBlockedError(err)) {
            innertubeSearchBlockedUntil = Date.now() + YOUTUBE_SEARCH_BLOCK_COOLDOWN_MS;
            console.warn(
              '[YouTube] Innertube continuation blocked (403/429); switching session to HTML fallback.',
            );
            session.mode = 'html';
            session.response = null;
            session.hasMore = session.htmlVariantIndex < YOUTUBE_HTML_SEARCH_VARIANTS.length;
            continue;
          }
          console.warn('[YouTube] Continuation failed:', err?.message || err);
          session.hasMore = false;
          break;
        }
      }

      if (session.htmlVariantIndex >= YOUTUBE_HTML_SEARCH_VARIANTS.length) {
        session.hasMore = false;
        break;
      }

      try {
        const sp = YOUTUBE_HTML_SEARCH_VARIANTS[session.htmlVariantIndex];
        session.htmlVariantIndex += 1;
        const nextItems = await fetchYoutubeHtmlSearchVariant(
          cleanQuery,
          sp,
          session.seenIds,
        );
        session.items.push(...nextItems);
        session.hasMore = session.htmlVariantIndex < YOUTUBE_HTML_SEARCH_VARIANTS.length;
        session.updatedAt = Date.now();
      } catch (err: any) {
        console.warn('[YouTube] HTML fallback variant failed:', err?.message || err);
        session.hasMore = false;
        break;
      }
    }

    const output = session.items.slice(startIndex, targetCount);

    console.log(
      `[YouTube] Search "${cleanQuery}" (${session.mode}) page=${safePage} returned ${output.length} videos (cached=${session.items.length}, hasMore=${session.hasMore})`,
    );

    return output;
  }



  /* =======================================================

     VIDEO METADATA

  ======================================================= */



  async getVideoMetadata(

    videoId: string,

  ): Promise<YoutubeMetadata> {

    const cleanId =

      extractYouTubeVideoId(

        videoId,

      );



    if (!cleanId) {

      throw new Error(

        'Invalid YouTube video ID',

      );

    }



    const yt =

      await getYoutubeClient();



    console.log(

      '[YouTube] Getting metadata:',

      cleanId,

    );



    const info =

      await yt.getBasicInfo(

        cleanId,

      );



    /*

     * youtubei.js basic info

     */

    const basicInfo =

      info as any;



    let title =
      getText(
        basicInfo?.basic_info?.title,
      ).trim();

    let channelTitle =
      getText(
        basicInfo?.basic_info
          ?.author,
      ).trim();

    let duration =
      normalizeDuration(
        basicInfo?.basic_info
          ?.duration,
      );

    /*
     * Some youtubei.js versions
     * expose duration differently.
     */
    if (!duration) {
      duration =
        normalizeDuration(
          basicInfo?.basic_info
            ?.length_seconds,
        );
    }

    if (!duration) {
      duration =
        normalizeDuration(
          basicInfo?.basic_info
            ?.duration_seconds,
        );
    }

    let thumbnailUrl =
      getThumbnailFromInfo(
        basicInfo,
        cleanId,
      );

    const needsOEmbed =
      !title ||
      title === 'Untitled video' ||
      !channelTitle ||
      channelTitle === 'Unknown artist' ||
      !thumbnailUrl;

    if (needsOEmbed) {
      try {
        const oembedResponse = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${cleanId}`)}&format=json`,
          {
            headers: {
              Accept: 'application/json',
            },
            signal: AbortSignal.timeout(6000),
          },
        );
        if (oembedResponse.ok) {
          const oembed = (await oembedResponse.json()) as {
            title?: string;
            author_name?: string;
            thumbnail_url?: string;
          };
          if ((!title || title === 'Untitled video') && typeof oembed.title === 'string' && oembed.title.trim()) {
            title = oembed.title.trim();
          }
          if ((!channelTitle || channelTitle === 'Unknown artist') && typeof oembed.author_name === 'string' && oembed.author_name.trim()) {
            channelTitle = oembed.author_name.trim();
          }
          if (!thumbnailUrl && typeof oembed.thumbnail_url === 'string' && oembed.thumbnail_url.startsWith('https://')) {
            thumbnailUrl = oembed.thumbnail_url.trim();
          }
        }
      } catch (oembedError: any) {
        console.warn('[YouTube] oEmbed metadata fallback failed:', oembedError?.message);
      }
    }

    if (!thumbnailUrl) {
      thumbnailUrl = `https://i.ytimg.com/vi/${cleanId}/hqdefault.jpg`;
    }

    return {
      videoId: cleanId,
      title: title || 'Untitled video',
      channelTitle: channelTitle || 'Unknown artist',
      thumbnailUrl,
      duration,
    };

  }

}

async function debugYoutubeConnection(

  videoId: string,

  cookieArgs: string[],

): Promise<void> {

  const youtubeUrl =

    `https://www.youtube.com/watch?v=${videoId}`;



  console.log(

    `\n========== YOUTUBE RENDER DIAGNOSTIC: ${videoId} ==========`,

  );



  // ---------------------------------------------------------

  // 1. yt-dlp version

  // ---------------------------------------------------------

  try {

    const version = await execFileAsync(

      getYtDlpCommand(),

      ['--version'],

      {

        timeout: 10_000,

      },

    );



    console.log(

      `[YT DEBUG] yt-dlp version: ${String(version.stdout).trim()}`,

    );



    console.log(

      `[YT DEBUG] yt-dlp command: ${getYtDlpCommand()}`,

    );

  } catch (error: any) {

    console.error(

      '[YT DEBUG] yt-dlp unavailable:',

      error?.message,

    );



    return;

  }



  // ---------------------------------------------------------

  // 2. Direct YouTube connectivity

  // ---------------------------------------------------------

  try {

    const response = await fetch(youtubeUrl, {

      method: 'HEAD',

      redirect: 'follow',

    });



    console.log(

      `[YT DEBUG] YouTube HTTPS status: ${response.status}`,

    );



    console.log(

      `[YT DEBUG] YouTube final URL: ${response.url}`,

    );

  } catch (error: any) {

    console.error(

      '[YT DEBUG] YouTube HTTPS connection failed:',

      error?.message,

    );

  }



  // ---------------------------------------------------------

  // 3. Default client formats

  // ---------------------------------------------------------

  try {

    const args = [

      '--js-runtimes',

      'node',

      '--no-playlist',

      '--no-warnings',

      ...cookieArgs,

      '-F',

      youtubeUrl,

    ];



    const { stdout, stderr } =

      await execFileAsync(

        getYtDlpCommand(),

        args,

        {

          timeout: 60_000,

          maxBuffer: 10 * 1024 * 1024,

        },

      );



    console.log(

      `[YT DEBUG] DEFAULT CLIENT FORMATS:\n${stdout}`,

    );



    if (stderr) {

      console.log(

        `[YT DEBUG] DEFAULT CLIENT STDERR:\n${stderr}`,

      );

    }

  } catch (error: any) {

    console.error(

      '[YT DEBUG] Default client format check failed:',

      error?.message,

    );

  }



  // ---------------------------------------------------------

  // 4. Android client formats

  // ---------------------------------------------------------

  try {

    const args = [

      '--js-runtimes',

      'node',

      '--no-playlist',

      '--no-warnings',

      ...cookieArgs,

      '--extractor-args',

      'youtube:player_client=android',

      '-F',

      youtubeUrl,

    ];



    const { stdout, stderr } =

      await execFileAsync(

        getYtDlpCommand(),

        args,

        {

          timeout: 60_000,

          maxBuffer: 10 * 1024 * 1024,

        },

      );



    console.log(

      `[YT DEBUG] ANDROID FORMATS:\n${stdout}`,

    );



    if (stderr) {

      console.log(

        `[YT DEBUG] ANDROID STDERR:\n${stderr}`,

      );

    }

  } catch (error: any) {

    console.error(

      '[YT DEBUG] Android format check failed:',

      error?.message,

    );

  }



  console.log(

    `========== END YOUTUBE RENDER DIAGNOSTIC: ${videoId} ==========\n`,

  );

}



/* =========================================================

   METADATA THUMBNAIL

========================================================= */




function getThumbnailFromInfo(
  info: any,
  _videoId: string,
): string {
  return selectBestYoutubeThumbnail(
    info?.basic_info?.thumbnail,
    info?.video_details?.thumbnail,
    info?.thumbnail,
  );
}



/* =========================================================

   SINGLETON

========================================================= */



export const youtubeService =

  new YoutubeService();
