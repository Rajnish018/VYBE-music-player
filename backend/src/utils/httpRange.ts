export interface ByteRange {
  start: number;
  end: number;
}

export function parseSingleByteRange(
  rangeHeader: string,
  fileSize: number,
  maxChunkSize: number,
): ByteRange | null {
  if (
    !Number.isSafeInteger(fileSize) ||
    fileSize <= 0 ||
    !Number.isSafeInteger(maxChunkSize) ||
    maxChunkSize <= 0 ||
    !rangeHeader.startsWith('bytes=')
  ) {
    return null;
  }

  const range = rangeHeader.slice('bytes='.length).trim();
  if (range.includes(',')) {
    return null;
  }

  const match = /^(\d*)-(\d*)$/.exec(range);
  if (!match) {
    return null;
  }

  const [, startPart, endPart] = match;
  let start: number;
  let requestedEnd: number;

  if (startPart === '' && endPart !== '') {
    const suffixLength = Number(endPart);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
      return null;
    }

    start = Math.max(fileSize - suffixLength, 0);
    requestedEnd = fileSize - 1;
  } else {
    if (startPart === '') {
      return null;
    }

    start = Number(startPart);
    if (!Number.isSafeInteger(start) || start < 0 || start >= fileSize) {
      return null;
    }

    if (endPart === '') {
      requestedEnd = fileSize - 1;
    } else {
      requestedEnd = Number(endPart);
      if (!Number.isSafeInteger(requestedEnd) || requestedEnd < start) {
        return null;
      }

      requestedEnd = Math.min(requestedEnd, fileSize - 1);
    }
  }

  const contentLength = Math.min(
    requestedEnd - start + 1,
    maxChunkSize,
  );
  if (contentLength <= 0) {
    return null;
  }

  return {
    start,
    end: start + contentLength - 1,
  };
}
