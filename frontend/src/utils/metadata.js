// ============================================================
// EMPTY METADATA
// ============================================================

export const emptyTrackMetadata = {
  title: '',
  artist: '',
  album: '',
  genre: '',
  year: '',
  duration: '',

  thumbnailUrl: '',
  hasArtwork: false,
  artworkMimeType: '',
  artworkSize: 0,
  artworkType: '',
  artworkFile: null,
  artworkWidth: 0,
  artworkHeight: 0,
};

// ============================================================
// HTML ENTITY DECODER
// ============================================================

function decodeHtmlEntities(value = '') {
  if (value === null || value === undefined) {
    return '';
  }

  const input = String(value);

  if (typeof document !== 'undefined') {
    const textarea = document.createElement('textarea');
    textarea.innerHTML = input;
    return textarea.value;
  }

  return input
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, code) =>
      String.fromCodePoint(Number(code))
    )
    .replace(/&#x([0-9a-f]+);/gi, (_, code) =>
      String.fromCodePoint(parseInt(code, 16))
    );
}

// ============================================================
// DOWNLOAD WEBSITE PATTERNS
// ============================================================

const SOURCE_REGEX =
  '(?:www\\.)?' +
  '(?:' +
  'pagalnew|pagalworld|pagalworlds|koshalworld|' +
  'mr[\\s-]*jatt|dj[\\s-]*punjab|dj[\\s-]*maza|' +
  'djmaza|djpunjab|mrjatt|' +
  'wynk|jiosaavn|gaana|' +
  'masstamilan|isaimini|starmusiq|' +
  'songspk|wapking|waploaded|tubidy|' +
  'mp3juice|mp3juices|mp3paw|' +
  'musicmaza|ringtones|mobcup|' +
  'sarkarimob|djyoungster|djharsh|' +
  'musicdownload' +
  ')' +
  '(?:\\.(?:com|in|net|org|co|me|io))?';

// ============================================================
// GENERAL METADATA CLEANER
// ============================================================

export function cleanMetadataValue(value = '') {
  let result = decodeHtmlEntities(value);

  result = result
    .replace(/\u00A0/g, ' ')
    .replace(/[‐-‒–—―]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();

  if (!result) {
    return '';
  }

  const invalidValues = new Set([
    'unknown',
    'unknown artist',
    'unknown album',
    'undefined',
    'null',
    'n/a',
    '&quot;',
  ]);

  if (invalidValues.has(result.toLowerCase())) {
    return '';
  }

  // Remove website names inside brackets.
  result = result.replace(
    new RegExp(
      `\\s*[([{]\\s*${SOURCE_REGEX}\\s*[)\\]}]`,
      'gi'
    ),
    ''
  );

  // Remove website names after separators.
  result = result.replace(
    new RegExp(
      `\\s*[-|_:]\\s*${SOURCE_REGEX}\\s*$`,
      'gi'
    ),
    ''
  );

  // Remove download source descriptions.
  result = result.replace(
    new RegExp(
      `\\s*(?:download(?:ed)?\\s*(?:from|at)?|source\\s*[:=-]?)\\s*${SOURCE_REGEX}\\s*$`,
      'gi'
    ),
    ''
  );

  return result
    .replace(/\s+/g, ' ')
    .trim();
}

// ============================================================
// TITLE CLEANER
// ============================================================

export function cleanTrackTitle(value = '') {
  let result = decodeHtmlEntities(value);

  result = result
    .replace(/\u00A0/g, ' ')
    .replace(/[‐-‒–—―]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();

  // Remove audio file extensions.
  result = result.replace(
    /\.(?:mp3|wav|flac|m4a|aac|ogg|opus|wma|aiff|alac)$/i,
    ''
  );

  // Remove URLs.
  result = result.replace(
    /https?:\/\/\S+|www\.\S+/gi,
    ''
  );

  // Remove promotional phrases such as:
  // (From Ramayana)
  // [From Movie Name]
  result = result.replace(
    /\s*[\[(]\s*from\s+[^)\]]+[\])]/gi,
    ''
  );

  // Remove website names inside brackets.
  result = result.replace(
    new RegExp(
      `\\s*[([{]\\s*${SOURCE_REGEX}\\s*[)\\]}]`,
      'gi'
    ),
    ''
  );

  // Remove website names at the end.
  result = result.replace(
    new RegExp(
      `\\s*[-|_:]\\s*${SOURCE_REGEX}\\s*$`,
      'gi'
    ),
    ''
  );

  // Remove download source descriptions.
  result = result.replace(
    new RegExp(
      `\\s*(?:download(?:ed)?\\s*(?:from|at)?|source\\s*[:=-]?)\\s*${SOURCE_REGEX}\\s*$`,
      'gi'
    ),
    ''
  );

  // Remove audio quality information.
  result = result.replace(
    /\s*[\[(]?\s*\d+(?:\.\d+)?\s*(?:kbps|kb\/s|kbs|kbit\/s|mbps|khz|hz)\s*[\])]?/gi,
    ''
  );

  // Remove common promotional download labels.
  result = result.replace(
    /\b(?:official\s+download|free\s+download|mp3\s+download|high\s+quality|hq\s+audio|hd\s+audio)\b/gi,
    ''
  );

  // Remove trailing numeric download IDs.
  result = result.replace(
    /\s*[-|_:]\s*\d{3,}\s*$/,
    ''
  );

  // Remove duplicated sections when the same title
  // appears more than once around a separator.
  const parts = result
    .split(/\s+-\s+/)
    .map(part => part.trim())
    .filter(Boolean);

  if (parts.length > 1) {
    const normalize = text =>
      text
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]/gu, '');

    const normalizedParts = parts.map(normalize);

    const lastPart = parts[parts.length - 1];
    const normalizedLast = normalizedParts[normalizedParts.length - 1];

    const duplicateExists = normalizedParts
      .slice(0, -1)
      .some(part => part === normalizedLast);

    if (normalizedLast && duplicateExists) {
      result = lastPart;
    }
  }

  return result
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-_|:]+|[\s\-_|:]+$/g, '')
    .trim();
}

// ============================================================
// ARTIST CLEANER
// ============================================================

export function cleanArtist(value = '') {
  return cleanMetadataValue(value);
}

// ============================================================
// ALBUM CLEANER
// ============================================================

export function cleanAlbum(value = '') {
  return cleanMetadataValue(value);
}

// ============================================================
// GENRE CLEANER
// ============================================================

export function cleanGenre(value = '') {
  const result = cleanMetadataValue(value);

  if (!result) {
    return '';
  }

  const lower = result.toLowerCase();

  if (
    lower.includes('pagalnew') ||
    lower.includes('pagalworld') ||
    lower.includes('koshalworld') ||
    lower.includes('www.') ||
    lower.includes('.com') ||
    lower.includes('.in')
  ) {
    return '';
  }

  return result;
}

// ============================================================
// YEAR CLEANER
// ============================================================

export function cleanYear(value) {
  if (
    value === undefined ||
    value === null ||
    value === ''
  ) {
    return '';
  }

  const match = String(value).match(
    /\b(18\d{2}|19\d{2}|20\d{2}|21\d{2}|2200)\b/
  );

  if (!match) {
    return '';
  }

  const year = Number(match[1]);

  if (
    !Number.isInteger(year) ||
    year < 1800 ||
    year > 2200
  ) {
    return '';
  }

  return String(year);
}

// ============================================================
// ARTWORK HELPERS
// ============================================================

function bytesToDataUrl(data, mimeType) {
  if (!data || !data.length) {
    return '';
  }

  const bytes =
    data instanceof Uint8Array
      ? data
      : new Uint8Array(data);

  let binary = '';

  const chunkSize = 0x8000;

  for (
    let index = 0;
    index < bytes.length;
    index += chunkSize
  ) {
    const chunk = bytes.subarray(
      index,
      Math.min(index + chunkSize, bytes.length)
    );

    binary += String.fromCharCode(...chunk);
  }

  return `data:${mimeType || 'image/jpeg'};base64,${btoa(binary)}`;
}

// ============================================================
// DURATION
// ============================================================

export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return '';
  }

  const totalSeconds = Math.round(seconds);

  const minutes = Math.floor(totalSeconds / 60);

  const remainingSeconds = totalSeconds % 60;

  return `${minutes}:${String(remainingSeconds).padStart(2, '0')}`;
}

// ============================================================
// FILENAME HELPERS
// ============================================================

function cleanFilePart(value = '') {
  return String(value)
    .replace(/\.[^/.]+$/, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ============================================================
// FILENAME METADATA INFERENCE
// ============================================================

export function inferTrackMetadata(file) {
  const filename = cleanFilePart(file?.name || '');

  // Split filename into sections.
  let parts = filename
    .split(/\s+-\s+/)
    .map(part => cleanTrackTitle(part))
    .filter(Boolean);

  // Remove trailing numeric download IDs.
  while (
    parts.length &&
    /^\d{3,}$/.test(parts[parts.length - 1])
  ) {
    parts.pop();
  }

  // Remove duplicate title sections.
  const uniqueParts = [];

  const normalize = value =>
    value
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, '');

  for (const part of parts) {
    const normalized = normalize(part);

    if (!normalized) {
      continue;
    }

    const exists = uniqueParts.some(
      existing => normalize(existing) === normalized
    );

    if (!exists) {
      uniqueParts.push(part);
    }
  }

  // Prefer the first meaningful section.
  const title = uniqueParts[0] || '';

  return {
    ...emptyTrackMetadata,

    title: title || 'Untitled Track',

    // Never infer artist from an ambiguous filename.
    artist: '',

    // Never invent album.
    album: '',
  };
}

// ============================================================
// MISSING METADATA DETECTION
// ============================================================

export function detectMissingMetadata(metadata = {}) {
  const fields = [
    'title',
    'artist',
    'album',
    'genre',
    'year',
    'duration',
  ];

  return fields.filter(field => {
    const value = metadata[field];

    return (
      value === undefined ||
      value === null ||
      String(value).trim() === ''
    );
  });
}

// ============================================================
// EMBEDDED METADATA EXTRACTION
// ============================================================

export async function readEmbeddedMetadata(file) {
  if (!file) {
    return {
      ...emptyTrackMetadata,
    };
  }

  try {
    const { parseBlob, selectCover } = await import('music-metadata');
    const metadata = await parseBlob(file, {
      duration: true,
      skipCovers: false,
    });

    const common = metadata?.common || {};
    const format = metadata?.format || {};

    // --------------------------------------------------------
    // ARTWORK
    // --------------------------------------------------------

    const pictures = Array.isArray(common.picture)
      ? common.picture.filter(
        picture =>
          picture &&
          picture.data &&
          picture.data.length > 0
      )
      : [];

    // Never call selectCover() with an empty array.
    const cover = pictures.length > 0
      ? selectCover(pictures)
      : null;
      
    const artworkData = cover?.data || null;

    const artworkMimeType = cover?.format || '';

    const artworkSize = artworkData?.byteLength || 0;

    const artworkType = cover?.type || 'Cover (front)';

    const thumbnailUrl =
      artworkData && artworkMimeType
        ? bytesToDataUrl(
          artworkData,
          artworkMimeType
        )
        : '';

    const artworkWidth =
      Number.isFinite(cover?.width)
        ? cover.width
        : 0;

    const artworkHeight =
      Number.isFinite(cover?.height)
        ? cover.height
        : 0;

    // --------------------------------------------------------
    // TITLE
    // --------------------------------------------------------

    const rawTitle =
      typeof common.title === 'string'
        ? common.title
        : '';

    // --------------------------------------------------------
    // ARTIST
    // --------------------------------------------------------

    let rawArtist = '';

    if (typeof common.artist === 'string') {
      rawArtist = common.artist;
    } else if (Array.isArray(common.artists)) {
      rawArtist = common.artists
        .filter(Boolean)
        .join(', ');
    }

    // --------------------------------------------------------
    // ALBUM
    // --------------------------------------------------------

    const rawAlbum =
      typeof common.album === 'string'
        ? common.album
        : '';

    // --------------------------------------------------------
    // GENRE
    // --------------------------------------------------------

    const rawGenre = Array.isArray(common.genre)
      ? common.genre[0] || ''
      : typeof common.genre === 'string'
        ? common.genre
        : '';

    // --------------------------------------------------------
    // CLEAN METADATA
    // --------------------------------------------------------

    const title = cleanTrackTitle(rawTitle);

    const artist = cleanArtist(rawArtist);

    const album = cleanAlbum(rawAlbum);

    const genre = cleanGenre(rawGenre);

    const year = cleanYear(
      common.year || common.date
    );

    const duration = formatDuration(
      format.duration
    );

    // --------------------------------------------------------
    // FILENAME FALLBACK
    // --------------------------------------------------------

    const filenameMetadata = inferTrackMetadata(file);

    const finalTitle =
      title || filenameMetadata.title;

    // Artist and album must come from actual tags.
    const finalArtist = artist;

    const finalAlbum = album;

    // --------------------------------------------------------
    // FINAL RESULT
    // --------------------------------------------------------

    return {
      ...emptyTrackMetadata,

      title: finalTitle || 'Untitled Track',

      artist: finalArtist,

      album: finalAlbum,

      genre,

      year,

      duration,

      thumbnailUrl,

      hasArtwork: Boolean(
        artworkData && artworkData.length > 0
      ),

      artworkMimeType,

      artworkSize,

      artworkType,

      artworkFile: null,

      artworkWidth,

      artworkHeight,
    };
  } catch (error) {
    console.error(
      '[AUDIO METADATA] Failed:',
      error
    );

    // Parser failure: use filename only for title.
    return inferTrackMetadata(file);
  }
}
