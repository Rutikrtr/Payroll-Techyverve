import { useEffect, useState } from "react";

export type Theme = "dark" | "light";
const KEY = "tv-theme";
const read = (): Theme => { try { return localStorage.getItem(KEY) === "light" ? "light" : "dark"; } catch { return "dark"; } };

/** Employee app theme: dark by default, remembered on this phone. Admin screens stay light. */
export function useAppTheme() {
  const [theme, setTheme] = useState<Theme>(read);
  useEffect(() => {
    const html = document.documentElement;
    html.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    const before = meta?.getAttribute("content");
    meta?.setAttribute("content", theme === "dark" ? "#0d0a0c" : "#f6f5f3");
    try { localStorage.setItem(KEY, theme); } catch { /* private mode */ }
    return () => { delete html.dataset.theme; if (before) meta?.setAttribute("content", before); };
  }, [theme]);
  return { theme, toggle: () => setTheme((t) => (t === "dark" ? "light" : "dark")) };
}
