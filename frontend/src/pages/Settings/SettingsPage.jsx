import { useState } from 'react';
import './SettingsPage.css';

import ProfileSettings from './ProfileSettings';
import PlaybackSettings from './PlaybackSettings';
import AppearanceSettings from './AppearanceSettings';
import SecuritySettings from './SecuritySettings';
import PageHeader from '../../components/PageHeader';
import { usePlayer } from '../../context/usePlayer';

const TABS = [
  { id: 'all', label: 'All' },
  { id: 'playback', label: 'Playback' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'account', label: 'Account & Shortcuts' },
];

function SettingsPage({
  user,
  volume,
  onVolumeChange,
  theme = 'system',
  onThemeChange,
  reduceMotion = false,
  onReduceMotionChange,
  compactDensity = false,
  onCompactDensityChange,
  onLogout,
}) {
  const player = usePlayer();
  const [activeTab, setActiveTab] = useState('all');

  const showPlayback = activeTab === 'all' || activeTab === 'playback';
  const showAppearance = activeTab === 'all' || activeTab === 'appearance';
  const showAccount = activeTab === 'all' || activeTab === 'account';

  return (
    <section className="settings-page">
      <PageHeader
        eyebrow="Settings"
        title="Manage your preferences"
        description="Tune playback quality, theme, accessibility, and account controls for this device."
      />

      <div className="settings-tabs" role="tablist" aria-label="Settings categories">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            className={`settings-tab ${activeTab === tab.id ? 'is-active' : ''}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="settings-stack">
        {showPlayback ? (
          <PlaybackSettings
            volume={volume}
            onVolumeChange={onVolumeChange}
            playbackQuality={player.playbackQuality}
            onPlaybackQualityChange={player.setPlaybackQuality}
            availableAudioQualities={player.availableAudioQualities}
            autoResume={player.autoResume}
            onAutoResumeChange={player.setAutoResume}
            sleepTimerMinutes={player.sleepTimerMinutes}
            sleepTimerRemainingMs={player.sleepTimerRemainingMs}
            onSleepTimerChange={(minutes) => (
              minutes ? player.setSleepTimer(Number(minutes)) : player.clearSleepTimer()
            )}
          />
        ) : null}

        {showAppearance ? (
          <AppearanceSettings
            theme={theme}
            onThemeChange={onThemeChange || (() => {})}
            reduceMotion={reduceMotion}
            onReduceMotionChange={onReduceMotionChange || (() => {})}
            compactDensity={compactDensity}
            onCompactDensityChange={onCompactDensityChange || (() => {})}
          />
        ) : null}

        {showAccount ? (
          <>
            <ProfileSettings user={user} />
            <SecuritySettings onLogout={onLogout} />
          </>
        ) : null}
      </div>
    </section>
  );
}

export default SettingsPage;