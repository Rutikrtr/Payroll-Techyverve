import { Capacitor, registerPlugin } from "@capacitor/core";
import { App } from "@capacitor/app";

const Printer = registerPlugin<{ print(o: { name?: string }): Promise<void> }>("Printer");

/**
 * The installed Android app runs the bundled web app inside a native shell. Browser-only features are
 * mapped to native ones here:
 *  - window.print() opens Android's print dialog (with "Save as PDF") for payslips, leave applications…
 *  - window.open("/path") stays inside the app instead of trying to open a browser tab
 *  - attendance QR links opened from the phone camera are routed into the app
 */
export function installNative(navigate: (path: string) => void) {
  if (!Capacitor.isNativePlatform()) return;
  window.print = () => { Printer.print({ name: document.title || "Payverve" }).catch(() => {}); };
  const open = window.open.bind(window);
  window.open = ((url?: string | URL, target?: string, features?: string) => {
    const u = String(url ?? "");
    if (u.startsWith("/")) { navigate(u); return null; }
    return open(u, target ?? "_system", features);
  }) as typeof window.open;
  App.addListener("appUrlOpen", ({ url }) => {
    try { const u = new URL(url); navigate(u.pathname + u.search); } catch { /* not a link we handle */ }
  });
  App.addListener("backButton", ({ canGoBack }) => { if (canGoBack) window.history.back(); else App.exitApp(); });
}
