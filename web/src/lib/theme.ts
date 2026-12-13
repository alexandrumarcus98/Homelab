import { useCallback, useEffect, useState } from "react";

export const THEME_STORAGE_KEY = "malex-ops-theme";
const LEGACY_THEME_KEY = "theme";
const MEDIA_QUERY = "(prefers-color-scheme: dark)";

export type ThemePref = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export function getThemePref(): ThemePref {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "light" || stored === "dark") return stored;
    const legacy = window.localStorage.getItem(LEGACY_THEME_KEY);
    if (legacy === "light" || legacy === "dark") {
      window.localStorage.setItem(THEME_STORAGE_KEY, legacy);
      window.localStorage.removeItem(LEGACY_THEME_KEY);
      return legacy;
    }
  } catch {
    // Ignore storage errors in restricted environments.
  }
  return "system";
}

export function setThemePref(pref: ThemePref): void {
  try {
    if (pref === "system") {
      window.localStorage.removeItem(THEME_STORAGE_KEY);
    } else {
      window.localStorage.setItem(THEME_STORAGE_KEY, pref);
    }
  } catch {
    // Ignore storage errors.
  }
}

export function resolveTheme(pref: ThemePref, systemDark: boolean): ResolvedTheme {
  if (pref === "light" || pref === "dark") return pref;
  return systemDark ? "dark" : "light";
}

export function applyTheme(theme: ResolvedTheme): void {
  document.documentElement.classList.toggle("dark", theme === "dark");
}

function readSystemDark(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia(MEDIA_QUERY).matches;
}

export function useTheme(): {
  pref: ThemePref;
  theme: ResolvedTheme;
  setPref: (pref: ThemePref) => void;
  toggle: () => void;
} {
  const [pref, setPrefState] = useState<ThemePref>(() => getThemePref());
  const [systemDark, setSystemDark] = useState<boolean>(() => readSystemDark());

  const theme = resolveTheme(pref, systemDark);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    if (pref !== "system" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia(MEDIA_QUERY);
    setSystemDark(mq.matches);
    const onChange = (e: MediaQueryListEvent) => {
      setSystemDark(e.matches);
    };
    mq.addEventListener("change", onChange);
    return () => {
      mq.removeEventListener("change", onChange);
    };
  }, [pref]);

  const setPref = useCallback((next: ThemePref) => {
    setThemePref(next);
    setPrefState(next);
    if (next === "system") {
      setSystemDark(readSystemDark());
    }
  }, []);

  const toggle = useCallback(() => {
    const next: ResolvedTheme = theme === "dark" ? "light" : "dark";
    setThemePref(next);
    setPrefState(next);
  }, [theme]);

  return { pref, theme, setPref, toggle };
}
