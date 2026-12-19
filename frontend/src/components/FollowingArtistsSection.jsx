import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import publicArtistsApi from '../api/publicArtistsApi';
import { buildAlbumRoute } from '../utils/album';
import CoverImage from './CoverImage';

export default function FollowingArtistsSection({ token, onSelectTrack }) {
  const navigate = useNavigate();
  const epoch = useRef(0);
  const artistsPending = useRef(false);
  const feedPending = useRef(false);
  const preferencePending = useRef(false);
  const [artists, setArtists] = useState([]);
  const [artistCursor, setArtistCursor] = useState(null);
  const [artistLoading, setArtistLoading] = useState(false);
  const [artistError, setArtistError] = useState('');
  const [releases, setReleases] = useState([]);
  const [feedCursor, setFeedCursor] = useState(null);
  const [feedLoading, setFeedLoading] = useState(false);
  const [feedError, setFeedError] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [preferenceLoading, setPreferenceLoading] = useState(false);

  const loadArtists = useCallback(async (cursor = '') => {
    if (!token || artistsPending.current) return;
    artistsPending.current = true;
    const generation = epoch.current;
    setArtistLoading(true);
    setArtistError('');
    try {
      const data = await publicArtistsApi.following(token, { limit: 20, cursor });
      if (generation !== epoch.current) return;
      setArtists((current) => cursor ? [...current, ...(data.artists || []).filter((item) => !current.some((old) => old.id === item.id))] : data.artists || []);
      setArtistCursor(data.nextCursor || null);
    } catch (error) {
      if (generation === epoch.current) setArtistError(error?.message || 'Unable to load followed artists.');
    } finally {
      if (generation === epoch.current) { artistsPending.current = false; setArtistLoading(false); }
    }
  }, [token]);

  const loadFeed = useCallback(async (cursor = '') => {
    if (!token || feedPending.current) return;
    feedPending.current = true;
    const generation = epoch.current;
    setFeedLoading(true);
    setFeedError('');
    try {
      const data = await publicArtistsApi.followingReleases(token, { limit: 12, cursor });
      if (generation !== epoch.current) return;
      setEnabled(data.enabled !== false);
      setReleases((current) => cursor ? [...current, ...(data.releases || []).filter((item) => !current.some((old) => old.kind === item.kind && old.id === item.id))] : data.releases || []);
      setFeedCursor(data.nextCursor || null);
    } catch (error) {
      if (generation === epoch.current) setFeedError(error?.message || 'Unable to load new releases.');
    } finally {
      if (generation === epoch.current) { feedPending.current = false; setFeedLoading(false); }
    }
  }, [token]);

  useEffect(() => {
    epoch.current += 1;
    artistsPending.current = false;
    feedPending.current = false;
    preferencePending.current = false;
    setPreferenceLoading(false);
    setEnabled(true);
    setArtistError(''); setFeedError('');
    setArtists([]); setReleases([]); setArtistCursor(null); setFeedCursor(null);
    if (token) { void loadArtists(); void loadFeed(); }
    return () => { epoch.current += 1; };
  }, [token, loadArtists, loadFeed]);

  async function toggleUpdates() {
    if (!token || preferencePending.current || feedLoading) return;
    preferencePending.current = true;
    const generation = epoch.current;
    setPreferenceLoading(true);
    setFeedError('');
    try {
      const result = await publicArtistsApi.updatePreferences(token, !enabled);
      if (generation !== epoch.current) return;
      setEnabled(result.enabled);
      if (!result.enabled) { setReleases([]); setFeedCursor(null); }
      else await loadFeed();
    } catch (error) {
      if (generation === epoch.current) setFeedError(error?.message || 'Unable to update your preference.');
    } finally {
      if (generation === epoch.current) { preferencePending.current = false; setPreferenceLoading(false); }
    }
  }

  const openRelease = (release) => {
    if (release.kind === 'album') return navigate(buildAlbumRoute(release.name, '', release.id));
    const track = { id: release.id, title: release.name, artist: release.artist, thumbnailUrl: release.coverUrl };
    return onSelectTrack?.(track.id, [track], true);
  };

  return (
    <>
      <section className="following-section" aria-labelledby="following-heading">
        <div className="library-section-heading"><div><h2 id="following-heading">Following artists</h2><p>Artists you follow</p></div></div>
        {artistError && <p role="alert">{artistError} <button type="button" onClick={() => loadArtists(artistCursor || '')}>Try again</button></p>}
        {!artists.length && artistLoading ? <p role="status">Loading followed artists…</p> : null}
        {!artists.length && !artistLoading && !artistError ? <p>Follow artists to see them here.</p> : null}
        <div className="following-grid">
          {artists.map((artist) => <button className="following-card" type="button" key={artist.id} onClick={() => navigate(`/artists/${encodeURIComponent(artist.normalizedName || artist.name)}`, { state: { artist } })}>
            <CoverImage src={artist.coverUrl} token={token} className="following-cover" /><strong>{artist.name}</strong>
          </button>)}
        </div>
        {artistCursor && <button type="button" disabled={artistLoading} onClick={() => loadArtists(artistCursor)}>{artistLoading ? 'Loading…' : 'Load more artists'}</button>}
      </section>
      <section className="following-section" aria-labelledby="following-releases-heading">
        <div className="library-section-heading"><div><h2 id="following-releases-heading">New from artists you follow</h2><p>Albums and singles available to you</p></div>
          <button type="button" onClick={toggleUpdates} disabled={preferenceLoading || feedLoading} aria-pressed={enabled}>{preferenceLoading ? 'Saving…' : enabled ? 'Updates on' : 'Updates off'}</button>
        </div>
        {feedError && <p role="alert">{feedError} <button type="button" onClick={() => loadFeed(feedCursor || '')}>Try again</button></p>}
        {!enabled ? <p>Followed-artist updates are turned off.</p> : feedLoading && !releases.length ? <p role="status">Loading new releases…</p> : !releases.length && !feedError ? <p>No releases available yet.</p> : null}
        <div className="following-grid">
          {releases.map((release) => <button type="button" className="following-card" key={`${release.kind}:${release.id}`} onClick={() => openRelease(release)}>
            <CoverImage src={release.coverUrl} token={token} className="following-cover" /><strong>{release.name}</strong><span>{release.artist} · {release.type === 'SINGLE' || release.kind === 'track' ? 'Single' : 'Album'}</span><span>{new Date(release.releaseDate).getUTCFullYear()}</span>
          </button>)}
        </div>
        {enabled && feedCursor && <button type="button" disabled={feedLoading} onClick={() => loadFeed(feedCursor)}>{feedLoading ? 'Loading…' : 'Load more releases'}</button>}
      </section>
    </>
  );
}
