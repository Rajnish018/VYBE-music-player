import {
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';

import {
    useLocation,
    useNavigate,
    useParams,
} from 'react-router-dom';

import { createPortal } from 'react-dom';

import Icon from '../../components/Icons';
import CoverImage from '../../components/CoverImage';
import ArtistAvatar from '../../components/ArtistAvatar';

import publicArtistsApi from '../../api/publicArtistsApi';
import { useAppStore } from '../../store/appStore';

import {
    normalizeArtistName,
} from '../../utils/artistUtils';
import {
    buildAlbumRoute,
    classifyRelease,
    getAlbumIdentity,
    isGenericSingleAlbum,
} from '../../utils/album';

import './ArtistDetail.css';


/* =========================================================
   HELPERS
========================================================= */

function getApiOrigin() {
    const configuredUrl =
        import.meta.env.VITE_API_URL;

    const normalized = typeof configuredUrl === 'string'
        ? configuredUrl.trim().replace(/\/api\/?$/, '').replace(/\/$/, '')
        : '';

    if (typeof window !== 'undefined') {
        const isPageLocal =
            window.location.hostname === 'localhost' ||
            window.location.hostname === '127.0.0.1';
        const isConfiguredLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(normalized);

        if (!normalized || (isConfiguredLocal && !isPageLocal)) {
            return window.location.origin;
        }
    }

    return normalized || 'http://localhost:3000';
}


/*
 * Artist images are stored by the backend under:
 *
 * /uploads/artists/filename.jpg
 *
 * The browser must request them from the backend,
 * not from the Vite frontend server.
 */
function normalizeArtistCoverUrl(value) {
    if (
        typeof value !== 'string' ||
        !value.trim()
    ) {
        return '';
    }

    const url = value.trim();

    /*
     * Already absolute.
     */
    if (
        url.startsWith('http://') ||
        url.startsWith('https://') ||
        url.startsWith('blob:') ||
        url.startsWith('data:')
    ) {
        return url;
    }

    const apiOrigin = getApiOrigin();

    /*
     * Backend stored:
     *
     * /uploads/artists/example.jpg
     */
    if (url.startsWith('/')) {
        return `${apiOrigin}${url}`;
    }

    /*
     * Backend may return:
     *
     * uploads/artists/example.jpg
     */
    return `${apiOrigin}/${url}`;
}


function formatDuration(value) {
    const totalSeconds =
        Number(value) || 0;

    if (
        totalSeconds <= 0
    ) {
        return '—';
    }

    const minutes =
        Math.floor(
            totalSeconds / 60
        );

    const seconds =
        Math.floor(
            totalSeconds % 60
        );

    return `${minutes}:${String(
        seconds
    ).padStart(2, '0')}`;
}


/* =========================================================
   COMPONENT
========================================================= */

function ArtistDetail({
    tracks = [],
    token,
    activeTrack,
    isPlaying,
    favoriteIds = new Set(),
    onToggleFavorite,
    onSelectTrack,
    onTogglePlayback,
}) {
    const {
        artistKey,
    } = useParams();

    const navigate = useNavigate();
    const location = useLocation();
    const requestedName = useMemo(
        () => decodeURIComponent(artistKey || '').trim(),
        [artistKey]
    );
    const requestedNormalized = normalizeArtistName(requestedName);
    const cachedArtistRecord = useAppStore(
        (state) => state.artistDetailsByName[requestedNormalized]
    );
    const navigationArtist = location.state?.artist;
    const matchingNavigationArtist = navigationArtist?.id &&
        normalizeArtistName(navigationArtist.normalizedName || navigationArtist.name) === requestedNormalized
        ? navigationArtist
        : null;
    const knownArtistRecord = cachedArtistRecord || matchingNavigationArtist;
    const loadArtistByName = useAppStore((state) => state.loadArtistByName);
    const loadArtistTracks = useAppStore((state) => state.loadArtistTracks);


    /* =====================================================
       DATABASE ARTIST
    ===================================================== */

    const [
        artistRecordState,
        setArtistRecord,
    ] = useState(knownArtistRecord || null);
    const artistRecord = artistRecordState &&
        normalizeArtistName(artistRecordState.normalizedName || artistRecordState.name) === requestedNormalized
        ? artistRecordState
        : knownArtistRecord || null;
    const [resolvedArtistKey, setResolvedArtistKey] = useState(knownArtistRecord ? requestedNormalized : '');
    const [artistRecordError, setArtistRecordError] = useState('');
    const [loadedTrackArtistId, setLoadedTrackArtistId] = useState('');
    const [trackLoadError, setTrackLoadError] = useState('');
    const [retryVersion, setRetryVersion] = useState(0);

    const [
        artistRecordLoading,
        setArtistRecordLoading,
    ] = useState(true);
    const [remoteTracks, setRemoteTracks] = useState([]);
    const [artistStats, setArtistStats] = useState({ songCount: 0, albumCount: 0 });
    const [nextTrackCursor, setNextTrackCursor] = useState('');
    const [tracksLoading, setTracksLoading] = useState(false);
    const [isFollowing, setIsFollowing] = useState(false);
    const [followLoading, setFollowLoading] = useState(false);
    const [followStatusLoading, setFollowStatusLoading] = useState(true);
    const [followError, setFollowError] = useState('');
    const [followStatusVersion, setFollowStatusVersion] = useState(0);
    const followRequestRef = useRef(false);
    const currentFollowTarget = useRef({ artistId: artistRecord?.id, token });
    currentFollowTarget.current = { artistId: artistRecord?.id, token };


    /*
     * Load the actual Artist record from:
     *
     * GET /api/artists
     *
     * This is important because artist image and
     * description belong to Artist, not Track.
     */
    useEffect(() => {
        let cancelled = false;

        async function loadArtistRecord() {
            setArtistRecordError('');
            if (
                !token ||
                !artistKey
            ) {
                setArtistRecord(null);
                setResolvedArtistKey(requestedNormalized);
                setArtistRecordLoading(false);
                return;
            }

            if (knownArtistRecord) {
                setArtistRecord(knownArtistRecord);
                setResolvedArtistKey(requestedNormalized);
                setArtistRecordLoading(false);
                return;
            }

            setArtistRecordLoading(true);

            try {
                const found = await loadArtistByName(requestedName);

                if (!cancelled) {
                    setArtistRecord(
                        found || null
                    );
                }
            } catch (error) {
                console.error(
                    'Failed to load artist:',
                    error
                );

                if (!cancelled) {
                    setArtistRecord(null);
                    setArtistRecordError('Unable to load this artist. Please try again.');
                }
            } finally {
                if (!cancelled) {
                    setResolvedArtistKey(requestedNormalized);
                    setArtistRecordLoading(false);
                }
            }
        }

        loadArtistRecord();

        return () => {
            cancelled = true;
        };
    }, [
        token,
        artistKey,
        requestedName,
        knownArtistRecord,
        loadArtistByName,
        requestedNormalized,
        retryVersion,
    ]);

    useEffect(() => {
        if (!token || !artistRecord?.id) return;
        let cancelled = false;
        setTracksLoading(true);
        setTrackLoadError('');
        setLoadedTrackArtistId('');
        setRemoteTracks([]);
        setArtistStats({ songCount: 0, albumCount: 0 });
        setNextTrackCursor('');
        loadArtistTracks(artistRecord.id, { force: retryVersion > 0 })
            .then((data) => {
                if (!cancelled) {
                    setRemoteTracks(Array.isArray(data?.tracks) ? data.tracks : []);
                    setNextTrackCursor(data?.nextCursor || '');
                    setArtistStats({ songCount: Number(data?.songCount) || 0, albumCount: Number(data?.albumCount) || 0 });
                    setLoadedTrackArtistId(artistRecord.id);
                }
            })
            .catch(() => {
                if (!cancelled) {
                    setTrackLoadError('Unable to load this artist’s songs. Please try again.');
                    setLoadedTrackArtistId(artistRecord.id);
                }
            })
            .finally(() => { if (!cancelled) setTracksLoading(false); });
        return () => { cancelled = true; };
    }, [token, artistRecord?.id, loadArtistTracks, retryVersion]);

    useEffect(() => {
        if (!token || !artistRecord?.id) return;
        let cancelled = false;
        setFollowStatusLoading(true);
        setFollowError('');
        publicArtistsApi.followStatus(token, artistRecord.id)
            .then((data) => { if (!cancelled) setIsFollowing(Boolean(data?.followed)); })
            .catch(() => { if (!cancelled) setFollowError('Unable to check follow status.'); })
            .finally(() => { if (!cancelled) setFollowStatusLoading(false); });
        return () => { cancelled = true; };
    }, [token, artistRecord?.id, followStatusVersion]);


    /* =====================================================
       STICKY HEADER / CONTENT SCROLL
    ===================================================== */

    const [
        showStickyHeader,
        setShowStickyHeader,
    ] = useState(false);

    const [
        popularVisibleCount,
        setPopularVisibleCount,
    ] = useState(5);
    const [discographyTab, setDiscographyTab] = useState('all');
    const [discographyShowAll, setDiscographyShowAll] = useState(false);
    const [likedShowAll, setLikedShowAll] = useState(false);

    const heroRef = useRef(null);


    useEffect(() => {
        const hero =
            heroRef.current;

        const scrollContainer =
            document.querySelector(
                '.content'
            );

        if (
            !hero ||
            !scrollContainer
        ) {
            return;
        }

        let lastScrollTop =
            scrollContainer.scrollTop;

        function handleScroll() {
            const currentScrollTop =
                scrollContainer.scrollTop;

            const scrollingDown =
                currentScrollTop >
                lastScrollTop;

            const containerRect =
                scrollContainer.getBoundingClientRect();

            const heroRect =
                hero.getBoundingClientRect();

            const heroHasLeftViewport =
                heroRect.bottom <=
                containerRect.top;

            if (
                scrollingDown &&
                heroHasLeftViewport
            ) {
                setShowStickyHeader(true);
            }

            if (!scrollingDown) {
                setShowStickyHeader(false);
            }

            if (
                currentScrollTop <= 5
            ) {
                setShowStickyHeader(false);
            }

            lastScrollTop =
                currentScrollTop;
        }

        setShowStickyHeader(false);

        scrollContainer.addEventListener(
            'scroll',
            handleScroll,
            {
                passive: true,
            }
        );

        return () => {
            scrollContainer.removeEventListener(
                'scroll',
                handleScroll
            );
        };
    }, []);


    /* =====================================================
       BUILD INDIVIDUAL ARTIST GROUPS
    ===================================================== */

    const artists = useMemo(() => {
        const grouped =
            new Map();

        const addArtistTrack = (
            artistData,
            track,
        ) => {
            const name =
                typeof artistData?.name === 'string'
                    ? artistData.name.trim()
                    : '';

            if (!name) {
                return;
            }

            const key =
                typeof artistData?.normalizedName === 'string' &&
                artistData.normalizedName.trim()
                    ? artistData.normalizedName.trim()
                    : normalizeArtistName(
                        name
                    );

            if (!grouped.has(key)) {
                grouped.set(
                    key,
                    {
                        key,
                        name,

                        cover:
                            typeof artistData?.coverUrl === 'string'
                                ? artistData.coverUrl
                                : '',

                        tracks: [],
                    }
                );
            }

            const item =
                grouped.get(key);

            /*
             * Keep an image if the relationship
             * contains one.
             */
            if (
                !item.cover &&
                typeof artistData?.coverUrl === 'string' &&
                artistData.coverUrl
            ) {
                item.cover =
                    artistData.coverUrl;
            }

            if (
                track?.id &&
                !item.tracks.some(
                    (existingTrack) =>
                        existingTrack?.id ===
                        track.id
                )
            ) {
                item.tracks.push(
                    track
                );
            }
        };


        tracks.forEach((track) => {
            const relationships =
                Array.isArray(
                    track?.artists
                )
                    ? track.artists
                    : [];

            const individualArtists =
                relationships
                    .map(
                        (relationship) =>
                            relationship?.artist
                    )
                    .filter(
                        (artist) =>
                            artist &&
                            typeof artist.name ===
                                'string' &&
                            artist.name.trim()
                    );

            if (
                individualArtists.length >
                0
            ) {
                individualArtists.forEach(
                    (artistData) => {
                        addArtistTrack(
                            artistData,
                            track
                        );
                    }
                );

                return;
            }


            /*
             * Backward compatibility for old
             * API responses.
             */
            const legacyArtist =
                typeof track?.artist === 'string'
                    ? track.artist.trim()
                    : '';

            const legacyNames =
                legacyArtist
                    ? legacyArtist
                        .split(',')
                        .map(
                            (name) =>
                                name.trim()
                        )
                        .filter(Boolean)
                    : [];

            if (
                legacyNames.length ===
                0
            ) {
                addArtistTrack(
                    {
                        name:
                            'Unknown Artist',

                        normalizedName:
                            'unknown artist',
                    },
                    track
                );

                return;
            }

            legacyNames.forEach(
                (name) => {
                    addArtistTrack(
                        {
                            name,

                            normalizedName:
                                normalizeArtistName(
                                    name
                                ),
                        },
                        track
                    );
                }
            );
        });


        return [
            ...grouped.values(),
        ]
            .map((item) => {
                const albums = [
                    ...new Set(
                        item.tracks
                            .map(
                                (track) =>
                                    typeof track?.album ===
                                    'string'
                                        ? track.album.trim()
                                        : ''
                            )
                            .filter(Boolean)
                    ),
                ];

                return {
                    ...item,

                    songCount:
                        item.tracks.length,

                    albumCount:
                        albums.length,
                };
            })
            .sort(
                (a, b) =>
                    a.name.localeCompare(
                        b.name,
                        undefined,
                        {
                            sensitivity:
                                'base',
                        }
                    )
            );
    }, [tracks]);


    /* =====================================================
       FIND TRACK-BASED ARTIST
    ===================================================== */

    const trackArtist =
        useMemo(
            () => {
                const normalizedKey =
                    normalizeArtistName(
                        decodeURIComponent(
                            artistKey || ''
                        )
                    );

                return artists.find(
                    (item) =>
                        item.key ===
                        normalizedKey
                );
            },
            [
                artists,
                artistKey,
            ]
        );


    /* =====================================================
       MERGE DATABASE ARTIST + TRACK ARTIST
    ===================================================== */

    const artist =
        useMemo(() => {
            const normalizedKey =
                normalizeArtistName(
                    decodeURIComponent(
                        artistKey || ''
                    )
                );

            /*
             * If both sources exist, database Artist
             * data takes priority for:
             *
             * - name
             * - normalizedName
             * - image
             * - description
             */
            if (
                !trackArtist &&
                !artistRecord
            ) {
                return null;
            }

            const databaseCover =
                normalizeArtistCoverUrl(
                    artistRecord?.coverUrl
                );

            const trackCover =
                normalizeArtistCoverUrl(
                    trackArtist?.cover
                );

            return {
                ...(trackArtist || {}),

                id:
                    artistRecord?.id ||
                    trackArtist?.id ||
                    null,

                name:
                    artistRecord?.name ||
                    trackArtist?.name ||
                    decodeURIComponent(
                        artistKey || ''
                    ),

                normalizedName:
                    artistRecord?.normalizedName ||
                    trackArtist?.key ||
                    normalizedKey,

                /*
                 * IMPORTANT:
                 *
                 * Database Artist image wins.
                 */
                cover:
                    databaseCover ||
                    trackCover ||
                    '',

                description:
                    typeof artistRecord?.description ===
                    'string'
                        ? artistRecord.description
                        : '',

                tracks:
                    remoteTracks,

                songCount:
                    trackArtist?.songCount ||
                    0,

                albumCount:
                    trackArtist?.albumCount ||
                    0,
            };
        }, [
            artists,
            artistRecord,
            trackArtist,
            artistKey,
            remoteTracks,
        ]);


    /* =====================================================
       ARTIST TRACKS
    ===================================================== */

    const artistTracks =
        useMemo(() => {
            if (!artist) {
                return [];
            }

            return [
                ...artist.tracks,
            ].sort(
                (a, b) => {
                    const playA =
                        Number(
                            a?.playCount
                        ) || 0;

                    const playB =
                        Number(
                            b?.playCount
                        ) || 0;

                    if (
                        playB !== playA
                    ) {
                        return (
                            playB - playA
                        );
                    }

                    return String(
                        a?.title || ''
                    ).localeCompare(
                        String(
                            b?.title || ''
                        ),
                        undefined,
                        {
                            sensitivity:
                                'base',
                        }
                    );
                }
            );
        }, [artist]);


    /* =====================================================
       POPULAR SONGS
    ===================================================== */

    const popularTracks =
        useMemo(
            () =>
                artistTracks.slice(
                    0,
                    popularVisibleCount
                ),
            [
                artistTracks,
                popularVisibleCount,
            ]
        );


    const hasMorePopularTracks =
        popularVisibleCount <
        artistTracks.length;


    function showMorePopularTracks() {
        if (nextTrackCursor && !tracksLoading && artistRecord?.id) {
            setTracksLoading(true);
            loadArtistTracks(artistRecord.id, { cursor: nextTrackCursor })
                .then((data) => {
                    setRemoteTracks(Array.isArray(data?.tracks) ? data.tracks : []);
                    setNextTrackCursor(data?.nextCursor || '');
                    setArtistStats({ songCount: Number(data?.songCount) || 0, albumCount: Number(data?.albumCount) || 0 });
                })
                .finally(() => setTracksLoading(false));
            return;
        }
        setPopularVisibleCount(
            (current) =>
                Math.min(
                    current + 5,
                    artistTracks.length
                )
        );
    }

    async function toggleFollow() {
        if (!artistRecord?.id || followRequestRef.current || followStatusLoading) return;
        const target = artistRecord;
        const requestToken = token;
        const previousFollowed = Boolean(isFollowing);
        const nextFollowed = !previousFollowed;
        followRequestRef.current = true;
        setFollowLoading(true);
        setFollowError('');

        // Update UI state immediately before calling the API.
        if (currentFollowTarget.current.token === requestToken) {
            useAppStore.getState().updateArtistDiscovery(target, nextFollowed);
            if (currentFollowTarget.current.artistId === target.id) setIsFollowing(nextFollowed);
        }

        try {
            const data = previousFollowed
                ? await publicArtistsApi.unfollow(requestToken, target.id)
                : await publicArtistsApi.follow(requestToken, target.id);
            const confirmedFollowed = typeof data?.followed === 'boolean' ? data.followed : nextFollowed;
            if (currentFollowTarget.current.token === requestToken) {
                useAppStore.getState().updateArtistDiscovery(target, confirmedFollowed);
                if (currentFollowTarget.current.artistId === target.id) setIsFollowing(confirmedFollowed);
            }
        } catch {
            if (currentFollowTarget.current.token === requestToken) {
                useAppStore.getState().updateArtistDiscovery(target, previousFollowed);
                if (currentFollowTarget.current.artistId === target.id) {
                    setIsFollowing(previousFollowed);
                    setFollowError('Unable to update your follow. Please try again.');
                }
            }
        } finally {
            followRequestRef.current = false;
            setFollowLoading(false);
        }
    }


    useEffect(() => {
        setPopularVisibleCount(5);
        setDiscographyTab('all');
        setDiscographyShowAll(false);
        setLikedShowAll(false);
    }, [artistKey]);


    /* =====================================================
       LIKED SONGS BY THIS ARTIST
    ===================================================== */

    const favoriteIdSet = useMemo(() => {
        if (favoriteIds instanceof Set) return favoriteIds;
        return new Set(Array.isArray(favoriteIds) ? favoriteIds : []);
    }, [favoriteIds]);

    const likedArtistTracks = useMemo(() => {
        if (!favoriteIdSet.size) return [];
        const seen = new Set();
        const combined = [...artistTracks, ...(Array.isArray(tracks) ? tracks.filter((t) => {
            const normKey = artist?.normalizedName || requestedNormalized;
            if (!normKey) return false;
            const rels = Array.isArray(t?.artists) ? t.artists : [];
            if (rels.some((rel) => normalizeArtistName(rel?.artist?.normalizedName || rel?.artist?.name) === normKey || (artist?.id && rel?.artistId === artist.id))) {
                return true;
            }
            return normalizeArtistName(t?.artist || '').split(',').map((s) => s.trim()).includes(normKey);
        }) : [])];
        return combined.filter((track) => {
            const id = String(track?.id || '');
            if (!id || seen.has(id) || !favoriteIdSet.has(track.id)) return false;
            seen.add(id);
            return true;
        });
    }, [artistTracks, tracks, favoriteIdSet, artist?.id, artist?.normalizedName, requestedNormalized]);


    /* =====================================================
       DISCOGRAPHY (ALBUMS / SINGLES & EPS / APPEARS ON)
    ===================================================== */

    const releases = useMemo(() => {
        const grouped = new Map();

        artistTracks.forEach((track) => {
            const rawAlbum = typeof track?.albumRecord?.name === 'string' && track.albumRecord.name.trim()
                ? track.albumRecord.name.trim()
                : typeof track?.album === 'string'
                    ? track.album.trim()
                    : '';

            const standalone = !track?.albumId || isGenericSingleAlbum(rawAlbum);
            const key = standalone
                ? `standalone-track:${track.id}`
                : getAlbumIdentity(track);

            if (!grouped.has(key)) {
                grouped.set(key, { standalone, tracks: [] });
            }

            grouped.get(key).tracks.push(track);
        });

        return [...grouped.entries()]
            .map(([key, group]) => {
                const releaseTracks = group.tracks;
                const first = releaseTracks[0];
                const albumRecord = first?.albumRecord || null;
                const name = group.standalone
                    ? (first?.title || 'Untitled single')
                    : (albumRecord?.name || first?.album || 'Unknown Album');
                const albumId = group.standalone ? '' : (albumRecord?.id || first?.albumId || '');
                const year = albumRecord?.releaseYear || first?.releaseYear || '';
                const classification = classifyRelease({
                    name: group.standalone ? 'Single' : name,
                    albumId,
                    albumRecord,
                    tracks: releaseTracks,
                    artistId: artist?.id || '',
                    artistNormalizedName: artist?.normalizedName || requestedNormalized,
                });

                return {
                    key,
                    name,
                    albumId,
                    year,
                    cover: albumRecord?.thumbnailUrl ||
                        releaseTracks.find((track) => track?.thumbnailUrl)?.thumbnailUrl ||
                        '',
                    tracks: releaseTracks,
                    isStandalone: group.standalone,
                    label: group.standalone ? 'Single' : classification.label,
                    bucket: classification.appearsOn ? 'appearsOn' : classification.bucket,
                };
            })
            .sort((a, b) => {
                const yearA = Number(a.year) || 0;
                const yearB = Number(b.year) || 0;
                if (yearB !== yearA) return yearB - yearA;
                return a.name.localeCompare(b.name);
            });
    }, [artistTracks, artist?.id, artist?.normalizedName, requestedNormalized]);

    const discographyBuckets = useMemo(() => ({
        all: releases,
        albums: releases.filter((item) => item.bucket === 'albums'),
        singles: releases.filter((item) => item.bucket === 'singles'),
        appearsOn: releases.filter((item) => item.bucket === 'appearsOn'),
    }), [releases]);

    const albums = discographyBuckets.albums;
    const activeDiscographyItems = discographyBuckets[discographyTab] || releases;
    const visibleDiscographyItems = discographyShowAll
        ? activeDiscographyItems
        : activeDiscographyItems.slice(0, 5);
    const artistPickRelease = albums[0] || releases[0] || null;


    /* =====================================================
       OTHER ARTISTS
    ===================================================== */

    const relatedArtists =
        useMemo(() => {
            return artists
                .filter(
                    (item) =>
                        item.key !==
                        artist?.key
                )
                .slice(0, 6);
        }, [
            artists,
            artist,
        ]);


    /* =====================================================
       PLAY ARTIST
    ===================================================== */

    function playArtist() {
        if (
            !artistTracks.length
        ) {
            return;
        }

        const firstTrack =
            artistTracks[0];

        onSelectTrack(
            firstTrack.id,
            artistTracks,
            true
        );
    }


    /* =====================================================
       PLAY SONG
    ===================================================== */

    function playSong(track) {
        onSelectTrack(
            track.id,
            artistTracks,
            true
        );
    }


    /* =====================================================
       ACTIVE CHECK
    ===================================================== */

    function isTrackPlaying(
        track
    ) {
        return (
            activeTrack?.id ===
                track?.id &&
            isPlaying
        );
    }


    /* =====================================================
       ARTIST LOADING
    ===================================================== */

    if ((!artistRecord && (artistRecordLoading || resolvedArtistKey !== requestedNormalized)) ||
        (artistRecord && loadedTrackArtistId !== artistRecord.id)) {
        return (
            <section className="artist-detail-page" aria-busy="true">
                <span className="artist-loading-status" role="status">Loading artist…</span>
                <div className="artist-detail-back" aria-hidden="true">Artists</div>
                <div className="artist-detail-hero artist-loading-hero">
                    {artistRecord?.coverUrl && (
                        <div className="artist-detail-hero-image">
                            <CoverImage src={normalizeArtistCoverUrl(artistRecord.coverUrl)} token={token} />
                        </div>
                    )}
                    <div className="artist-detail-hero-overlay" />
                    <div className="artist-detail-hero-content">
                        <span className="artist-detail-verified">Artist</span>
                        {artistRecord?.name ? <h1>{artistRecord.name}</h1> : <span className="artist-loading-block artist-loading-name" />}
                        <span className="artist-loading-block artist-loading-meta" />
                    </div>
                </div>
                <div className="artist-loading-actions" aria-hidden="true">
                    <span className="artist-loading-block artist-loading-circle" />
                    <span className="artist-loading-block artist-loading-button" />
                </div>
                <div className="artist-loading-list" aria-hidden="true">
                    <h2>Popular</h2>
                    {[0, 1, 2].map((row) => <div className="artist-loading-row" key={row}>
                        <span className="artist-loading-block artist-loading-cover" />
                        <span className="artist-loading-block artist-loading-line" />
                    </div>)}
                </div>
            </section>
        );
    }

    if (artistRecordError || trackLoadError) {
        return (
            <section className="artist-detail-page">
                <div className="artist-detail-empty" role="alert">
                    <p>{artistRecordError || trackLoadError}</p>
                    <button type="button" onClick={() => setRetryVersion((version) => version + 1)}>Try again</button>
                </div>
            </section>
        );
    }


    /* =====================================================
       ARTIST NOT FOUND
    ===================================================== */

    if (!artistRecord || !artist) {
        return (
            <section className="artist-detail-page">

                <button
                    type="button"
                    className="artist-detail-back"
                    onClick={() =>
                        navigate(
                            '/artists'
                        )
                    }
                >
                    <Icon name="arrow-left" />

                    <span>
                        Artists
                    </span>
                </button>

                <div className="artist-detail-empty">

                    <Icon name="user" />

                    <h2>
                        Artist not found
                    </h2>

                    <p>
                        This artist is not
                        available in your
                        music library.
                    </p>

                    <button
                        type="button"
                        onClick={() =>
                            navigate(
                                '/artists'
                            )
                        }
                    >
                        Browse artists
                    </button>

                </div>

            </section>
        );
    }


    /* =====================================================
       ARTIST PLAYING STATE
    ===================================================== */

    const artistIsPlaying =
        artistTracks.some(
            (track) =>
                track.id ===
                    activeTrack?.id &&
                isPlaying
        );


    /* =====================================================
       RENDER
    ===================================================== */

    return (
        <section className="artist-detail-page">

            {/* =================================================
                BACK
            ================================================= */}

            <button
                type="button"
                className="artist-detail-back"
                onClick={() =>
                    navigate(
                        '/artists'
                    )
                }
            >
                <Icon name="arrow-left" />

                <span>
                    Artists
                </span>
            </button>


            {/* =================================================
                HERO
            ================================================= */}

            <section
                ref={heroRef}
                className="artist-detail-hero"
            >

                <div className="artist-detail-hero-image">

                    <ArtistAvatar
                        name={artist.name}
                        src={artist.cover}
                        token={token}
                        size="lg"
                    />

                </div>

                <div className="artist-detail-hero-overlay" />

                <div className="artist-detail-hero-content">

                    <span className="artist-detail-verified">
                        Artist
                    </span>

                    <h1>
                        {artist.name}
                    </h1>

                    <p>
                        {artistStats.songCount || artistTracks.length}{' '}

                        {(artistStats.songCount || artistTracks.length) ===
                        1
                            ? 'song'
                            : 'songs'}

                        {' · '}

                        {artistStats.albumCount || albums.length}{' '}

                        {(artistStats.albumCount || albums.length) ===
                        1
                            ? 'album'
                            : 'albums'}
                    </p>

                </div>

            </section>


            {/* =================================================
                STICKY ARTIST HEADER
            ================================================= */}

            {typeof document !==
                'undefined' &&
                createPortal(
                    <div
                        className={`artist-sticky-header ${
                            showStickyHeader
                                ? 'artist-sticky-header-visible'
                                : ''
                        }`}
                    >

                        <button
                            type="button"
                            className="artist-sticky-play"
                            onClick={
                                artistIsPlaying
                                    ? onTogglePlayback
                                    : playArtist
                            }
                            aria-label={
                                artistIsPlaying
                                    ? `Pause ${artist.name}`
                                    : `Play ${artist.name}`
                            }
                        >
                            <Icon
                                name={
                                    artistIsPlaying
                                        ? 'pause'
                                        : 'play'
                                }
                            />
                        </button>

                        <strong
                            title={
                                artist.name
                            }
                        >
                            {artist.name}
                        </strong>

                    </div>,
                    document.body
                )}


            {/* =================================================
                ACTION BAR
            ================================================= */}

            <div className="artist-detail-actions">

                <button
                    type="button"
                    className="artist-detail-main-play"
                    onClick={
                        artistIsPlaying
                            ? onTogglePlayback
                            : playArtist
                    }
                    aria-label={
                        artistIsPlaying
                            ? `Pause ${artist.name}`
                            : `Play ${artist.name}`
                    }
                >
                    <Icon
                        name={
                            artistIsPlaying
                                ? 'pause'
                                : 'play'
                        }
                    />
                </button>


                <button
                    type="button"
                    className="artist-detail-follow"
                    onClick={followError ? () => setFollowStatusVersion((value) => value + 1) : toggleFollow}
                    disabled={followLoading || followStatusLoading}
                    aria-pressed={isFollowing}
                    title={isFollowing ? `Unfollow ${artist.name}` : `Follow ${artist.name}`}
                >
                    {followStatusLoading ? 'Loading…' : followLoading ? 'Saving…' : followError ? 'Retry' : isFollowing ? 'Following' : 'Follow'}
                </button>

                {followError && <span role="alert">{followError}</span>}


                <button
                    type="button"
                    className="artist-detail-more"
                    aria-label="More artist options"
                >
                    <Icon name="more-horizontal" />
                </button>

            </div>


            {/* =================================================
                SONGS YOU LIKED
            ================================================= */}

            {likedArtistTracks.length > 0 ? (
                <section className="artist-section artist-liked-section" aria-labelledby="artist-liked-title">
                    <div className="artist-section-header">
                        <h2 id="artist-liked-title">Songs you liked</h2>
                        {likedArtistTracks.length > 5 ? (
                            <button
                                type="button"
                                className="artist-show-all"
                                onClick={() => setLikedShowAll((current) => !current)}
                            >
                                {likedShowAll ? 'Show less' : `Show all (${likedArtistTracks.length})`}
                            </button>
                        ) : null}
                    </div>

                    <div className="artist-liked-strip">
                        {(likedShowAll ? likedArtistTracks : likedArtistTracks.slice(0, 5)).map((track) => {
                            const playing = isTrackPlaying(track);
                            return (
                                <div
                                    key={track.id}
                                    role="button"
                                    tabIndex={0}
                                    className={`artist-liked-card ${playing ? 'artist-liked-card-active' : ''}`}
                                    onClick={() => onSelectTrack?.(track.id, likedArtistTracks, true)}
                                    onKeyDown={(event) => {
                                        if (event.key === 'Enter' || event.key === ' ') {
                                            event.preventDefault();
                                            onSelectTrack?.(track.id, likedArtistTracks, true);
                                        }
                                    }}
                                >
                                    <div className="artist-liked-cover">
                                        <CoverImage src={track.thumbnailUrl} token={token} />
                                    </div>
                                    <div className="artist-liked-meta">
                                        <strong title={track.title || 'Unknown title'}>
                                            {track.title || 'Unknown title'}
                                        </strong>
                                        <span>
                                            {track.album && !isGenericSingleAlbum(track.album)
                                                ? track.album
                                                : 'Single'}
                                        </span>
                                    </div>
                                    {typeof onToggleFavorite === 'function' ? (
                                        <button
                                            type="button"
                                            className="artist-song-like active"
                                            aria-label={`Remove ${track.title || 'song'} from favorites`}
                                            title="Remove from favorites"
                                            onClick={(event) => {
                                                event.stopPropagation();
                                                void onToggleFavorite(track.id, track);
                                            }}
                                        >
                                            <Icon name="heart" />
                                        </button>
                                    ) : null}
                                </div>
                            );
                        })}
                    </div>
                </section>
            ) : null}


            {/* =================================================
                POPULAR
            ================================================= */}

            <section className="artist-section">

                <div className="artist-section-header">

                    <h2>
                        Popular
                    </h2>

                </div>


                <div className="artist-popular-list">

                    {popularTracks.map(
                        (
                            track,
                            index
                        ) => {

                            const playing =
                                isTrackPlaying(
                                    track
                                );
                            const liked = favoriteIdSet.has(track.id);
                            const hasRealAlbum = Boolean(
                                track.album && !isGenericSingleAlbum(track.album),
                            );

                            return (
                                <div
                                    role="button"
                                    tabIndex={0}
                                    className={`artist-song-row ${
                                        playing
                                            ? 'artist-song-row-active'
                                            : ''
                                    }`}
                                    key={
                                        track.id
                                    }
                                    onClick={() =>
                                        playSong(
                                            track
                                        )
                                    }
                                    onKeyDown={(event) => {
                                        if (event.key === 'Enter' || event.key === ' ') {
                                            event.preventDefault();
                                            playSong(track);
                                        }
                                    }}
                                >

                                    <span className="artist-song-number">

                                        {playing ? (
                                            <Icon
                                                name="volume"
                                            />
                                        ) : (
                                            index + 1
                                        )}

                                    </span>


                                    <div className="artist-song-cover">

                                        <CoverImage
                                            src={
                                                track.thumbnailUrl
                                            }
                                            token={
                                                token
                                            }
                                        />

                                    </div>


                                    <div className="artist-song-info">

                                        <strong>
                                            {track.title ||
                                                'Unknown title'}
                                        </strong>

                                        {hasRealAlbum ? (
                                            <button
                                                type="button"
                                                className="artist-song-album-link"
                                                onClick={(event) => {
                                                    event.stopPropagation();
                                                    const explicitAlbumArtist = String(track.albumRecord?.albumArtist || track.albumArtist || '').trim();
                                                    const resolvedAlbumId = track.albumId || track.albumRecord?.id || '';
                                                    navigate(buildAlbumRoute(track.album, explicitAlbumArtist ? (artist.id || '') : '', resolvedAlbumId), {
                                                        state: {
                                                            albumId: resolvedAlbumId,
                                                            albumArtist: explicitAlbumArtist,
                                                            artistId: explicitAlbumArtist ? (artist.id || '') : '',
                                                            releaseYear: track.releaseYear || track.albumRecord?.releaseYear || null,
                                                        },
                                                    });
                                                }}
                                            >
                                                {track.album}
                                            </button>
                                        ) : (
                                            <span>Single</span>
                                        )}

                                    </div>


                                    <span className="artist-song-year">
                                        {track.releaseYear ||
                                            '—'}
                                    </span>

                                    {typeof onToggleFavorite === 'function' ? (
                                        <button
                                            type="button"
                                            className={`artist-song-like ${liked ? 'active' : ''}`}
                                            aria-label={liked ? `Remove ${track.title || 'song'} from favorites` : `Add ${track.title || 'song'} to favorites`}
                                            title={liked ? 'Remove from favorites' : 'Add to favorites'}
                                            onClick={(event) => {
                                                event.stopPropagation();
                                                void onToggleFavorite(track.id, track);
                                            }}
                                        >
                                            <Icon name="heart" />
                                        </button>
                                    ) : null}

                                    <span className="artist-song-duration">
                                        {track.duration
                                            ? formatDuration(
                                                track.duration
                                            )
                                            : '—'}
                                    </span>

                                </div>
                            );
                        }
                    )}

                </div>


                {hasMorePopularTracks ? (
                    <button
                        type="button"
                        className="artist-see-more"
                        onClick={
                            showMorePopularTracks
                        }
                    >
                        See more
                    </button>
                ) : null}

            </section>


            {/* =================================================
                ARTIST PICK
            ================================================= */}

            {artistPickRelease ? (
                <section className="artist-section artist-pick-section">

                    <div className="artist-section-header">

                        <h2>
                            Artist pick
                        </h2>

                    </div>


                    <button
                        type="button"
                        className="artist-pick-card"
                        onClick={() => {
                            if (artistPickRelease.isStandalone) {
                                const first = artistPickRelease.tracks[0];
                                if (first) playSong(first);
                                return;
                            }
                            const firstPickTrack = artistPickRelease.tracks?.[0];
                            const explicitPickArtist = String(firstPickTrack?.albumRecord?.albumArtist || firstPickTrack?.albumArtist || '').trim();
                            const resolvedPickAlbumId = artistPickRelease.albumId || firstPickTrack?.albumId || firstPickTrack?.albumRecord?.id || '';
                            navigate(buildAlbumRoute(artistPickRelease.name, explicitPickArtist ? (artist.id || '') : '', resolvedPickAlbumId), {
                                state: {
                                    albumId: resolvedPickAlbumId,
                                    albumArtist: explicitPickArtist,
                                    artistId: explicitPickArtist ? (artist.id || '') : '',
                                    releaseYear: artistPickRelease.year || null,
                                },
                            });
                        }}
                    >

                        <div className="artist-pick-cover">

                            <CoverImage
                                src={artistPickRelease.cover}
                                token={token}
                            />

                        </div>


                        <div className="artist-pick-info">

                            <span>
                                {artist.name}
                            </span>

                            <strong>
                                {artistPickRelease.name}
                            </strong>

                            <small>
                                {artistPickRelease.year
                                    ? `${artistPickRelease.year} · `
                                    : ''}
                                {artistPickRelease.label}
                            </small>

                        </div>

                    </button>

                </section>
            ) : null}


            {/* =================================================
                DISCOGRAPHY
            ================================================= */}

            <section className="artist-section">

                <div className="artist-section-header">

                    <h2>
                        Discography
                    </h2>

                    {activeDiscographyItems.length > 5 ? (
                        <button
                            type="button"
                            className="artist-show-all"
                            onClick={() => setDiscographyShowAll((current) => !current)}
                        >
                            {discographyShowAll ? 'Show less' : `Show all (${activeDiscographyItems.length})`}
                        </button>
                    ) : null}

                </div>

                {releases.length > 0 ? (
                    <div className="artist-discography-tabs" role="tablist" aria-label="Discography categories">
                        {[
                            { id: 'all', label: 'All', count: discographyBuckets.all.length },
                            { id: 'albums', label: 'Albums', count: discographyBuckets.albums.length },
                            { id: 'singles', label: 'Singles & EPs', count: discographyBuckets.singles.length },
                            { id: 'appearsOn', label: 'Appears on', count: discographyBuckets.appearsOn.length },
                        ]
                            .filter((tab) => tab.id === 'all' || tab.count > 0)
                            .map((tab) => (
                                <button
                                    key={tab.id}
                                    type="button"
                                    role="tab"
                                    aria-selected={discographyTab === tab.id}
                                    className={`artist-discography-tab ${discographyTab === tab.id ? 'active' : ''}`}
                                    onClick={() => {
                                        setDiscographyTab(tab.id);
                                        setDiscographyShowAll(false);
                                    }}
                                >
                                    {tab.label}
                                    <span>{tab.count}</span>
                                </button>
                            ))}
                    </div>
                ) : null}


                {visibleDiscographyItems.length > 0 ? (
                    <div className="artist-albums-row">

                        {visibleDiscographyItems.map((release) => {
                            const activeInRelease = release.tracks.some(
                                (track) => String(track.id) === String(activeTrack?.id),
                            );
                            const openReleaseCard = () => {
                                if (release.isStandalone) {
                                    if (release.tracks[0]) playSong(release.tracks[0]);
                                    return;
                                }
                                const firstReleaseTrack = release.tracks?.[0];
                                const explicitReleaseArtist = String(firstReleaseTrack?.albumRecord?.albumArtist || firstReleaseTrack?.albumArtist || '').trim();
                                const resolvedReleaseAlbumId = release.albumId || firstReleaseTrack?.albumId || firstReleaseTrack?.albumRecord?.id || '';
                                navigate(buildAlbumRoute(release.name, explicitReleaseArtist ? (artist.id || '') : '', resolvedReleaseAlbumId), {
                                    state: {
                                        albumId: resolvedReleaseAlbumId,
                                        albumArtist: explicitReleaseArtist,
                                        artistId: explicitReleaseArtist ? (artist.id || '') : '',
                                        releaseYear: release.year || null,
                                    },
                                });
                            };

                            return (
                                <article
                                    role="button"
                                    tabIndex={0}
                                    className="artist-album-card"
                                    key={release.key}
                                    onClick={openReleaseCard}
                                    onKeyDown={(event) => {
                                        if (event.key === 'Enter' || event.key === ' ') {
                                            event.preventDefault();
                                            openReleaseCard();
                                        }
                                    }}
                                >

                                    <div className="artist-album-cover">

                                        <CoverImage
                                            src={release.cover}
                                            token={token}
                                        />

                                    </div>


                                    <strong title={release.name}>
                                        {release.name}
                                    </strong>


                                    <span>
                                        {release.year ? `${release.year} · ` : ''}
                                        {release.label}
                                    </span>

                                    <button
                                        type="button"
                                        className="artist-album-play"
                                        aria-label={`${activeInRelease && isPlaying ? 'Pause' : 'Play'} ${release.name}`}
                                        onClick={(event) => {
                                            event.stopPropagation();
                                            if (activeInRelease && isPlaying) {
                                                onTogglePlayback?.();
                                            } else if (release.tracks[0]) {
                                                onSelectTrack?.(release.tracks[0].id, release.tracks, true);
                                            }
                                        }}
                                    >
                                        <Icon name={activeInRelease && isPlaying ? 'pause' : 'play'} />
                                    </button>

                                </article>
                            );
                        })}

                    </div>
                ) : (
                    <p className="artist-no-content">
                        No releases available in this category.
                    </p>
                )}

            </section>


            {/* =================================================
                ABOUT
            ================================================= */}

            <section className="artist-section">

                <div className="artist-section-header">

                    <h2>
                        About
                    </h2>

                </div>


                <div className="artist-about">

                    <div className="artist-about-image">

                        {artist.cover ? (
                            <CoverImage
                                src={
                                    artist.cover
                                }
                                token={
                                    token
                                }
                            />
                        ) : (
                            <div className="artist-detail-placeholder">
                                <Icon name="user" />
                            </div>
                        )}

                    </div>


                    <div className="artist-about-content">

                        <strong>
                            {artist.name}
                        </strong>


                        {artist.description ? (
                            <p>
                                {artist.description}
                            </p>
                        ) : (
                            <p>
                                {artistStats.songCount || artistTracks.length}{' '}

                                {(artistStats.songCount || artistTracks.length) ===
                                1
                                    ? 'song'
                                    : 'songs'}

                                {' '}in your
                                library

                                {(artistStats.albumCount || albums.length) >
                                0
                                    ? ` across ${
                                        artistStats.albumCount || albums.length
                                    } ${
                                        (artistStats.albumCount || albums.length) ===
                                        1
                                            ? 'album'
                                            : 'albums'
                                    }.`
                                    : '.'}
                            </p>
                        )}

                    </div>

                </div>

            </section>


            {/* =================================================
                FANS ALSO LIKE
            ================================================= */}

            {relatedArtists.length >
            0 ? (
                <section className="artist-section">

                    <div className="artist-section-header">

                        <h2>
                            Fans also like
                        </h2>

                        <button
                            type="button"
                            className="artist-show-all"
                            onClick={() =>
                                navigate(
                                    '/artists'
                                )
                            }
                        >
                            Show all
                        </button>

                    </div>


                    <div className="artist-related-row">

                        {relatedArtists.map(
                            (
                                related
                            ) => {

                                const relatedCover =
                                    normalizeArtistCoverUrl(
                                        related.cover
                                    );

                                return (
                                    <button
                                        type="button"
                                        className="artist-related-card"
                                        key={
                                            related.key
                                        }
                                        onClick={() =>
                                            navigate(
                                                `/artists/${encodeURIComponent(
                                                    related.key
                                                )}`
                                            )
                                        }
                                    >

                                        <div className="artist-related-image">

                                            <ArtistAvatar
                                                name={related.name}
                                                src={relatedCover}
                                                token={token}
                                            />


                                            <span
                                                className="artist-related-play"
                                                aria-hidden="true"
                                            >
                                                <Icon name="play" />
                                            </span>

                                        </div>


                                        <strong
                                            className="artist-related-name"
                                            title={
                                                related.name
                                            }
                                        >
                                            {
                                                related.name
                                            }
                                        </strong>

                                    </button>
                                );
                            }
                        )}

                    </div>

                </section>
            ) : null}

        </section>
    );
}


export default ArtistDetail;
