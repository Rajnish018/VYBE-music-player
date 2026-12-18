export function deduplicateArtists<
  T extends { normalizedName: string },
>(artists: T[]): T[] {
  const seenNames = new Set<string>();

  return artists.filter((artist) => {
    if (seenNames.has(artist.normalizedName)) {
      return false;
    }

    seenNames.add(artist.normalizedName);

    return true;
  });
}