const THEME_OPTIONS = [
  {
    id: 'system',
    label: 'System',
    description: 'Matches your device appearance.',
  },
  {
    id: 'dark',
    label: 'Dark',
    description: 'Deep obsidian with warm gold accents.',
  },
  {
    id: 'light',
    label: 'Light',
    description: 'Warm paper surface for bright rooms.',
  },
];

function AppearanceSettings({
  theme,
  onThemeChange,
  reduceMotion = false,
  onReduceMotionChange,
  compactDensity = false,
  onCompactDensityChange,
}) {
  return (
    <section className="settings-card">
      <div className="settings-card-heading">
        <h2>Appearance</h2>
        <p>Personalize theme, animation intensity, and layout spacing.</p>
      </div>

      <div className="settings-rows">
        <div className="settings-row is-stacked-control">
          <div>
            <strong>Theme</strong>
            <span>Preview switches immediately across every page.</span>
          </div>

          <div className="settings-theme-grid" role="radiogroup" aria-label="Theme">
            {THEME_OPTIONS.map((option) => {
              const active = theme === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`settings-theme-card ${active ? 'is-active' : ''}`}
                  onClick={() => onThemeChange?.(option.id)}
                >
                  <span className={`theme-preview is-${option.id}`} aria-hidden="true">
                    <i />
                    <b />
                    <em />
                  </span>
                  <strong>{option.label}</strong>
                  <small>{option.description}</small>
                </button>
              );
            })}
          </div>
        </div>

        <div className="settings-row">
          <div>
            <strong>Reduce motion</strong>
            <span>Minimize animated transitions, loaders, and visualizer bars.</span>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={Boolean(reduceMotion)}
            aria-label="Reduce motion"
            className={`settings-switch ${reduceMotion ? 'is-on' : ''}`}
            onClick={() => onReduceMotionChange?.(!reduceMotion)}
          >
            <span className="settings-switch-thumb" />
          </button>
        </div>

        <div className="settings-row">
          <div>
            <strong>Compact track lists</strong>
            <span>Show more songs on screen with tighter vertical row spacing.</span>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={Boolean(compactDensity)}
            aria-label="Compact track lists"
            className={`settings-switch ${compactDensity ? 'is-on' : ''}`}
            onClick={() => onCompactDensityChange?.(!compactDensity)}
          >
            <span className="settings-switch-thumb" />
          </button>
        </div>
      </div>
    </section>
  );
}

export default AppearanceSettings;
