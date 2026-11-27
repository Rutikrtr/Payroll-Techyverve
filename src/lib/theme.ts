import { useEffect, useSyncExternalStore } from "react";

export type Theme = "dark" | "light";
const KEY = "tv-theme";
const read = (): Theme => { try { return localStorage.getItem(KEY) === "light" ? "light" : "dark"; } catch { return "dark"; } };

// One shared value so every toggle on the page stays in sync.
let current: Theme = read();
const subs = new Set<() => void>();
const set = (t: Theme) => {
  // Fade colours instead of snapping when the theme changes.
  const html = document.documentElement; html.classList.add("theme-anim"); setTimeout(() => html.classList.remove("theme-anim"), 450);
  current = t; try { localStorage.setItem(KEY, t); } catch { /* private mode */ } subs.forEach((f) => f()); };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

/** Read/toggle the employee app theme (dark by default, remembered on this phone). */
export function useTheme() {
  const theme = useSyncExternalStore(subscribe, () => current);
  return { theme, toggle: () => set(current === "dark" ? "light" : "dark") };
}

/** Apply the theme to the page while the employee app is open. Admin screens stay light. */
export function useApplyTheme() {
  const { theme } = useTheme();
  useEffect(() => {
    const html = document.documentElement;
    html.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    const before = meta?.getAttribute("content");
    meta?.setAttribute("content", theme === "dark" ? "#0d0a0c" : "#f6f5f3");
    return () => { delete html.dataset.theme; if (before) meta?.setAttribute("content", before); };
  }, [theme]);
}
