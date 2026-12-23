import { useCallback, useEffect, useState } from 'react';

export const VOLUME_STORAGE_KEY = 'aura-volume';
export const THEME_STORAGE_KEY = 'aura-theme';
export const REDUCE_MOTION_STORAGE_KEY = 'aura-reduce-motion';
export const COMPACT_DENSITY_STORAGE_KEY = 'aura-compact-density';

const DEFAULT_VOLUME = 0.7;
const DEFAULT_THEME = 'system';
const THEMES = new Set(['system', 'dark', 'light']);

function clampVolume(value) {
  const numericValue = Number(value);

  if (!Number.isFinite(numericValue)) {
    return DEFAULT_VOLUME;
  }

  return Math.min(1, Math.max(0, numericValue));
}

function readStoredVolume() {
  try {
    const storedValue = window.localStorage.getItem(VOLUME_STORAGE_KEY);

    if (storedValue === null) {
      return DEFAULT_VOLUME;
    }

    return clampVolume(storedValue);
  } catch {
    return DEFAULT_VOLUME;
  }
}

function readStoredTheme() {
  try {
    const storedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
    return THEMES.has(storedTheme) ? storedTheme : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

function readStoredBoolean(key, fallback = false) {
  try {
    const value = window.localStorage.getItem(key);
    if (value === null) return fallback;
    return value === 'true';
  } catch {
    return fallback;
  }
}

export function useSettings() {
  const [volume, setVolumeState] = useState(readStoredVolume);
  const [theme, setThemeState] = useState(readStoredTheme);
  const [reduceMotion, setReduceMotionState] = useState(() =>
    readStoredBoolean(REDUCE_MOTION_STORAGE_KEY, false),
  );
  const [compactDensity, setCompactDensityState] = useState(() =>
    readStoredBoolean(COMPACT_DENSITY_STORAGE_KEY, false),
  );

  const setVolume = useCallback((nextVolume) => {
    setVolumeState(() => {
      const clampedVolume = clampVolume(nextVolume);

      try {
        window.localStorage.setItem(
          VOLUME_STORAGE_KEY,
          String(clampedVolume),
        );
      } catch {
        // localStorage may be unavailable in private or restricted contexts.
      }

      return clampedVolume;
    });
  }, []);

  const setTheme = useCallback((nextTheme) => {
    const safeTheme = THEMES.has(nextTheme) ? nextTheme : DEFAULT_THEME;

    setThemeState(safeTheme);

    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, safeTheme);
    } catch {
      // localStorage may be unavailable in private or restricted contexts.
    }
  }, []);

  const setReduceMotion = useCallback((enabled) => {
    const next = Boolean(enabled);
    setReduceMotionState(next);
    try {
      window.localStorage.setItem(REDUCE_MOTION_STORAGE_KEY, String(next));
    } catch {
      // Ignore storage errors.
    }
  }, []);

  const setCompactDensity = useCallback((enabled) => {
    const next = Boolean(enabled);
    setCompactDensityState(next);
    try {
      window.localStorage.setItem(COMPACT_DENSITY_STORAGE_KEY, String(next));
    } catch {
      // Ignore storage errors.
    }
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    document.documentElement.dataset.reduceMotion = reduceMotion ? 'true' : 'false';
  }, [reduceMotion]);

  useEffect(() => {
    document.documentElement.dataset.density = compactDensity ? 'compact' : 'comfortable';
  }, [compactDensity]);

  return {
    volume,
    setVolume,
    theme,
    setTheme,
    reduceMotion,
    setReduceMotion,
    compactDensity,
    setCompactDensity,
  };
}
