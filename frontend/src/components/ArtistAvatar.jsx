import CoverImage from './CoverImage';

const TONE_COUNT = 8;

function getArtistInitials(name = '') {
  const cleaned = String(name || '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!cleaned) return '♪';

  const parts = cleaned.split(' ').filter(Boolean);
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0][0] || ''}${parts[parts.length - 1][0] || ''}`.toUpperCase();
}

function getToneIndex(name = '') {
  const str = String(name || '').toLowerCase();
  let hash = 0;
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  return hash % TONE_COUNT;
}

function ArtistAvatar({
  name = '',
  src = '',
  token,
  className = '',
  shape = 'circle',
  size = 'md',
}) {
  const tone = getToneIndex(name);
  const initials = getArtistInitials(name);

  const monogram = (
    <span
      className={[
        'artist-monogram-avatar',
        `artist-avatar-tone-${tone}`,
        shape === 'rounded' ? 'artist-avatar-rounded' : 'artist-avatar-circle',
        size === 'lg' ? 'artist-avatar-lg' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      aria-hidden="true"
    >
      {initials}
    </span>
  );

  if (src) {
    return <CoverImage src={src} token={token} className={className} fallback={monogram} />;
  }

  return monogram;
}

export default ArtistAvatar;
