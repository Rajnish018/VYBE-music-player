import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useNavigate } from 'react-router-dom';
import Icon from '../../components/Icons';
import CoverImage from '../../components/CoverImage';
import './Albums.css';
import PageHeader from '../../components/PageHeader';
import { tracksApi } from '../../api';
import {
  buildAlbumRoute,
  getAlbumArtist,
  getAlbumArtistId,
  getAlbumIdentity,
  isGenericSingleAlbum,
} from '../../utils/album';

const ALBUMS_PER_LOAD = 20;
const ALBUM_CATALOG_CACHE_TTL_MS = 5 * 60 * 1000;
const albumCatalogCache = new Map();

function readAlbumCatalogCache(token) {
  if (!token) return null;
  const entry = albumCatalogCache.get(token);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    albumCatalogCache.delete(token);
    return null;
  }
  return entry.tracks;
}

function writeAlbumCatalogCache(token, tracks) {
  if (!token || !Array.isArray(tracks)) return;
  if (albumCatalogCache.size >= 5) {
    const oldest = albumCatalogCache.keys().next().value;
    if (oldest !== undefined) albumCatalogCache.delete(oldest);
  }
  albumCatalogCache.set(token, {
    tracks,
    expiresAt: Date.now() + ALBUM_CATALOG_CACHE_TTL_MS,
  });
}

function normalizeAlbumName(value) {
  return String(value || '')
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase();
}

function getAlbumCover(albumTracks) {
  return (
    albumTracks.find(
      (track) => track?.thumbnailUrl
    )?.thumbnailUrl || ''
  );
}

function Albums({ tracks = [], token }) {
  const navigate = useNavigate();

  const [query, setQuery] = useState('');
  const [visibleCount, setVisibleCount] =
    useState(ALBUMS_PER_LOAD);
  const [catalogTracks, setCatalogTracks] = useState(() => readAlbumCatalogCache(token));
  const [catalogLoading, setCatalogLoading] = useState(() => Boolean(token && !readAlbumCatalogCache(token)));

  const loadMoreRef = useRef(null);

  useEffect(() => {
    if (!token) {
      setCatalogTracks(null);
      setCatalogLoading(false);
      return undefined;
    }

    const cached = readAlbumCatalogCache(token);
    if (cached) {
      setCatalogTracks(cached);
      setCatalogLoading(false);
      return undefined;
    }

    const controller = new AbortController();
    setCatalogLoading(true);
    tracksApi.getAll(token, controller.signal)
      .then((allTracks) => {
        if (controller.signal.aborted) return;
        const list = Array.isArray(allTracks) ? allTracks : [];
        writeAlbumCatalogCache(token, list);
        setCatalogTracks(list);
      })
      .catch((error) => {
        if (error?.name === 'AbortError' || controller.signal.aborted) return;
        // Fall back to saved library tracks if the catalog fetch fails.
        setCatalogTracks(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) setCatalogLoading(false);
      });

    return () => controller.abort();
  }, [token]);

  // Prefer the full catalog so album cards always show the true total song
  // count instead of only the songs saved in the user's library.
  const effectiveTracks = useMemo(() => {
    const base = Array.isArray(catalogTracks) && catalogTracks.length > 0
      ? catalogTracks
      : tracks;
    const byId = new Map();
    base.forEach((track) => {
      if (track?.id != null) byId.set(String(track.id), track);
    });
    tracks.forEach((track) => {
      if (track?.id != null && !byId.has(String(track.id))) {
        byId.set(String(track.id), track);
      }
    });
    return [...byId.values()];
  }, [catalogTracks, tracks]);

  /*
   * Group songs into albums
   */
  const albums = useMemo(() => {
    const grouped = new Map();

    effectiveTracks.forEach((track) => {
      const candidateName = track?.albumRecord?.name || track?.album || '';
      if (isGenericSingleAlbum(candidateName)) {
        return;
      }

      const key = getAlbumIdentity(track);

      if (!grouped.has(key)) {
        grouped.set(key, []);
      }

      grouped.get(key).push(track);
    });

    return [...grouped.entries()]
      .map(([key, albumTracks]) => {
        const first = albumTracks[0];

        const storedAlbum = first?.albumRecord;
        const albumName =
          typeof (storedAlbum?.name || first?.album) === 'string' &&
            (storedAlbum?.name || first.album).trim()
            ? (storedAlbum?.name || first.album).trim()
            : 'Unknown Album';

        const artists = [
          ...new Set(
            albumTracks
              .map((track) => {
                return getAlbumArtist(track);
              })
              .filter(Boolean)
          ),
        ];

        const artistName =
          artists.length === 0
            ? 'Unknown Artist'
            : artists.length === 1
              ? artists[0]
              : 'Various Artists';

        const sortedTracks = [
          ...albumTracks,
        ].sort((a, b) => {
          const discA =
            Number(a?.discNumber) || 0;

          const discB =
            Number(b?.discNumber) || 0;

          const trackA =
            Number(a?.trackNumber) || 0;

          const trackB =
            Number(b?.trackNumber) || 0;

          return (
            discA - discB ||
            trackA - trackB ||
            String(a?.title || '').localeCompare(
              String(b?.title || '')
            )
          );
        });

        const primaryArtistRelation = sortedTracks
          .flatMap((t) => (Array.isArray(t?.artists) ? t.artists : []))
          .find((rel) => {
            const relName = normalizeAlbumName(rel?.artist?.name);
            return relName && relName === normalizeAlbumName(artistName);
          }) || first?.artists?.[0];

        const explicitAlbumArtists = [
          ...new Set(
            sortedTracks
              .map((track) => String(track?.albumRecord?.albumArtist || track?.albumArtist || '').trim())
              .filter(Boolean),
          ),
        ];
        const explicitAlbumArtist =
          explicitAlbumArtists.length === 1 ? explicitAlbumArtists[0] : '';

        return {
          key,
          albumId: storedAlbum?.id || first?.albumId || '',
          name: albumName,
          artist: artistName,
          explicitAlbumArtist,
          artistRouteKey:
            artistName !== 'Various Artists' && artistName !== 'Unknown Artist'
              ? (primaryArtistRelation?.artist?.normalizedName || primaryArtistRelation?.artist?.name || artistName)
              : '',
          year: storedAlbum?.releaseYear || first?.releaseYear || '',
          cover: storedAlbum?.thumbnailUrl || getAlbumCover(sortedTracks),
          tracks: sortedTracks,
          artistId: explicitAlbumArtist ? getAlbumArtistId(first) : '',
        };
      })
      .sort((a, b) =>
        a.name.localeCompare(
          b.name,
          undefined,
          {
            sensitivity: 'base',
          }
        )
      );
  }, [effectiveTracks]);

  /*
   * Search albums
   */
  const filteredAlbums = useMemo(() => {
    const clean =
      normalizeAlbumName(query);

    if (!clean) {
      return albums;
    }

    return albums.filter((album) =>
      normalizeAlbumName(
        `${album.name} ${album.artist} ${album.year}`
      ).includes(clean)
    );
  }, [albums, query]);

  /*
   * Albums currently displayed
   */
  const visibleAlbums = useMemo(() => {
    return filteredAlbums.slice(
      0,
      visibleCount
    );
  }, [
    filteredAlbums,
    visibleCount,
  ]);

  /*
   * Check whether more albums exist
   */
  const hasMore =
    visibleCount < filteredAlbums.length;

  /*
   * Load next batch
   */
  const loadMore = useCallback(() => {
    if (!hasMore) {
      return;
    }

    setVisibleCount((current) =>
      Math.min(
        current + ALBUMS_PER_LOAD,
        filteredAlbums.length
      )
    );
  }, [
    hasMore,
    filteredAlbums.length,
  ]);

  /*
   * Infinite scroll observer
   */
  useEffect(() => {
    const element =
      loadMoreRef.current;

    if (!element || !hasMore) {
      return;
    }

    const observer =
      new IntersectionObserver(
        (entries) => {
          const firstEntry =
            entries[0];

          if (
            firstEntry.isIntersecting
          ) {
            loadMore();
          }
        },
        {
          root: null,
          rootMargin: '500px',
          threshold: 0,
        }
      );

    observer.observe(element);

    return () => {
      observer.disconnect();
    };
  }, [loadMore, hasMore]);

  /*
   * Reset pagination when search changes
   */
  useEffect(() => {
    setVisibleCount(
      ALBUMS_PER_LOAD
    );
  }, [query]);

  /*
   * Reset pagination when track data changes
   */
  useEffect(() => {
    setVisibleCount(
      ALBUMS_PER_LOAD
    );
  }, [tracks]);

  /*
   * Open album
   */
  function openAlbum(album) {
    navigate(
      buildAlbumRoute(album.name, album.artistId, album.albumId),
      {
        state: {
          albumId: album.albumId || '',
          albumArtist: album.explicitAlbumArtist || '',
          artistId: album.artistId || '',
          releaseYear: album.year || null,
        },
      }
    );
  }

  return (
    <section className="albums-page">
      {/* =========================
          PAGE HEADER
      ========================= */}

      <PageHeader
        eyebrow="Library"
        title="Albums"
        description="Browse your music collection by album."
      />

      {/* =========================
          SEARCH
      ========================= */}

      <div className="albums-toolbar">
        <div className="album-search">
          <Icon name="search" />

          <input
            type="search"
            value={query}
            onChange={(event) =>
              setQuery(
                event.target.value
              )
            }
            placeholder="Search albums..."
            aria-label="Search albums"
          />
        </div>
      </div>

      {/* =========================
          EMPTY STATE
      ========================= */}

      {catalogLoading && !catalogTracks ? (
        <div className="albums-grid" aria-busy="true" aria-label="Loading albums">
          {Array.from({ length: 8 }, (_, idx) => (
            <div className="album-card" key={idx} aria-hidden="true">
              <div className="album-card-cover album-skeleton-block" />
              <div className="album-card-info">
                <span className="album-skeleton-line" style={{ width: '74%', height: 14, marginBottom: 8 }} />
                <span className="album-skeleton-line" style={{ width: '52%', height: 12, marginBottom: 6 }} />
                <span className="album-skeleton-line" style={{ width: '40%', height: 11 }} />
              </div>
            </div>
          ))}
        </div>
      ) : filteredAlbums.length === 0 ? (
        <div className="albums-empty">
          <Icon name="music" />

          <h2>No albums found</h2>

          <p>
            {query
              ? 'Try another album, artist, or year.'
              : 'Albums will appear here when your songs have album metadata.'}
          </p>
        </div>
      ) : (
        <>
          {/* =========================
              ALBUM GRID
          ========================= */}

          <div className="albums-grid">
            {visibleAlbums.map(
              (album) => (
                <article
                  role="button"
                  tabIndex={0}
                  className="album-card"
                  key={album.key}
                  onClick={() =>
                    openAlbum(album)
                  }
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      openAlbum(album);
                    }
                  }}
                  aria-label={`Open album ${album.name}`}
                >
                  <div className="album-card-cover">
                    {album.cover ? (
                      <CoverImage
                        src={album.cover}
                        token={token}
                      />
                    ) : (
                      <div className="album-cover-placeholder">
                        <Icon name="music" />
                      </div>
                    )}

                    <span className="album-card-play">
                      <Icon name="play" />
                    </span>
                  </div>

                  <div className="album-card-info">
                    <strong
                      title={album.name}
                    >
                      {album.name}
                    </strong>

                    {album.artistRouteKey ? (
                      <button
                        type="button"
                        className="album-card-artist-link"
                        title={album.artist}
                        onClick={(event) => {
                          event.stopPropagation();
                          navigate(`/artists/${encodeURIComponent(album.artistRouteKey)}`);
                        }}
                      >
                        {album.artist}
                      </button>
                    ) : (
                      <span
                        title={album.artist}
                      >
                        {album.artist}
                      </span>
                    )}

                    <small>
                      {album.year
                        ? `${album.year} · `
                        : ''}

                      {album.tracks.length}{' '}
                      {album.tracks.length ===
                        1
                        ? 'song'
                        : 'songs'}
                    </small>
                  </div>
                </article>
              )
            )}
          </div>

          {/* =========================
              LOAD MORE
          ========================= */}

          {hasMore && (
            <div
              ref={loadMoreRef}
              className="albums-load-more"
              aria-hidden="true"
            >
              <span className="albums-loader" />

              <span>
                Loading more albums...
              </span>
            </div>
          )}

          {/* =========================
              END
          ========================= */}

          {!hasMore &&
            filteredAlbums.length >
            ALBUMS_PER_LOAD && (
              <div className="albums-end">
                <span>
                  All {filteredAlbums.length}{' '}
                  albums loaded
                </span>
              </div>
            )}
        </>
      )}
    </section>
  );
}

export default Albums;
