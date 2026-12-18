const MOOD_TAGS = new Set([
  'romantic',
  'sad',
  'happy',
  'energetic',
  'relaxing',
  'melancholic',
  'motivational',
  'party',
  'peaceful',
  'nostalgic',
  'devotional',
]);

export function calculateMetadataQuality(track: any) {
  const checks = {
    title: Boolean(track.title?.trim()),
    artist: Boolean(track.artist?.trim()),
    album: Boolean(track.album?.trim()),
    language: Boolean(track.language?.trim()),
    genre: track.genres.length > 0,
    mood: track.tags.some((tag: string) =>
      MOOD_TAGS.has(tag.toLowerCase()),
    ),
    cover: Boolean(track.thumbnailUrl),
    releaseDate: Boolean(track.releaseDate || track.releaseYear),
    audioFeatures: Boolean(
      track.audioFeatures?.bpm != null ||
      track.audioFeatures?.energy != null ||
      track.audioFeatures?.danceability != null,
    ),
  };

  const weights: Record<keyof typeof checks, number> = {
    title: 10,
    artist: 10,
    album: 10,
    language: 10,
    genre: 15,
    mood: 10,
    cover: 10,
    releaseDate: 5,
    audioFeatures: 20,
  };

  const score = Object.entries(checks).reduce(
    (total, [key, passed]) =>
      total +
      (passed ? weights[key as keyof typeof checks] : 0),
    0,
  );

  return {
    score,
    grade:
      score >= 90 ? 'EXCELLENT' :
      score >= 75 ? 'GOOD' :
      score >= 50 ? 'FAIR' :
      'POOR',
    checks,
  };
}