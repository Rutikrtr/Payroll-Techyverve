import { useEffect } from "react";

/** File-name-safe text: "Leave application – BKN036" → "Leave-application-BKN036". */
export const fileSafe = (s: string) => s.replace(/[\/:*?"<>|]+/g, "").replace(/[\s–—]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 120);

/**
 * "Save as PDF" names the file after the page title. While a print page is open, its title is the file name
 * (e.g. Payslip-BKN036-2026-11); the app's own title comes back when the page closes.
 */
export function useFileTitle(name: string | null | undefined) {
  useEffect(() => {
    if (!name) return;
    const old = document.title;
    document.title = fileSafe(name);
    return () => { document.title = old; };
  }, [name]);
}

/** Print with a given file name (for a print from a normal page, e.g. a branch QR). */
export function printAs(name: string) {
  const old = document.title;
  document.title = fileSafe(name);
  const restore = () => { document.title = old; window.removeEventListener("afterprint", restore); };
  window.addEventListener("afterprint", restore);
  window.print();
}
