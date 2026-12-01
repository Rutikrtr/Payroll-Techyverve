import { useLayoutEffect, useRef } from "react";

/**
 * Table box that fills the rest of the screen: only the table scrolls (sticky header), not the page.
 * Measures where the box starts and sets its max height to the space below it (never under 320px).
 */
export function useFitHeight<T extends HTMLElement>(gap = 4, deps: unknown[] = []) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      if (window.matchMedia("print").matches) return;
      const top = el.getBoundingClientRect().top + window.scrollY;
      // leave room for the page's bottom padding and anything under the table inside its card
      const main = el.closest("main");
      const pad = main ? parseFloat(getComputedStyle(main).paddingBottom) || 0 : 0;
      const card = el.parentElement;
      const below = card ? Math.max(0, card.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom) : 0;
      el.style.maxHeight = `${Math.max(320, window.innerHeight - top - pad - below - gap)}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(document.body);
    window.addEventListener("resize", fit);
    return () => { ro.disconnect(); window.removeEventListener("resize", fit); };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return ref;
}
