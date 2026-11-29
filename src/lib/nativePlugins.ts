import { useCallback, useEffect, useState } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { Geolocation } from "@capacitor/geolocation";

/** Android app plugins (see android-native/.../LocationCheckPlugin.java and UpdaterPlugin.java). */
export type LocStatus = { enabled: boolean; permission: "precise" | "approximate" | "denied" };
export const LocationCheck = registerPlugin<{
  status(): Promise<LocStatus>;
  enable(): Promise<void>;
  openAppSettings(): Promise<void>;
}>("LocationCheck");

export const Updater = registerPlugin<{
  download(o: { url: string }): Promise<void>;
  progress(): Promise<{ status: "idle" | "downloading" | "ready" | "error"; pct: number; error: string }>;
  canInstall(): Promise<{ allowed: boolean }>;
  openInstallSettings(): Promise<void>;
  install(): Promise<void>;
  installer(): Promise<{ name: string }>;
}>("Updater");

export type LocProblem = null | "permission" | "blocked" | "off";

/**
 * Live "is location usable" state for the app: permission given AND the phone's location switched on.
 * Checks right away, and every 1.5 s while there's a problem, so it clears the moment the user fixes it.
 * On the website (no native app) it always reports no problem; the browser asks by itself.
 */
export function useLocationGate(autoAsk = false) {
  const native = Capacitor.isNativePlatform();
  const [problem, setProblem] = useState<LocProblem | "checking">(native ? "checking" : null);
  const [asked, setAsked] = useState(false);

  const check = useCallback(async () => {
    if (!native) return null;
    try {
      const s = await LocationCheck.status();
      const p: LocProblem = s.permission === "denied" ? "permission" : !s.enabled ? "off" : null;
      setProblem((old) => (p === "permission" && old === "blocked" ? "blocked" : p));
      return p;
    } catch { setProblem(null); return null; } // older app build without the plugin
  }, [native]);

  /** One tap: ask for permission, or show Android's "Turn on location" popup, or open settings if blocked. */
  const fix = useCallback(async () => {
    // Android stops showing its permission popup after "Don't allow" twice: only Settings can change it then.
    if (problem === "blocked") { await LocationCheck.openAppSettings().catch(() => {}); return; }
    const p = await check();
    if (p === "permission") {
      const r = await Geolocation.requestPermissions({ permissions: ["location"] }).catch(() => null);
      const after = await check();
      if (after === "permission" && (asked || r?.location === "denied")) setProblem("blocked");
      setAsked(true);
      if (after === "off") await LocationCheck.enable().catch(() => {});
    } else if (p === "off") await LocationCheck.enable().catch(() => {});
    check();
  }, [check, asked, problem]);

  useEffect(() => {
    if (!native) return;
    check().then((p) => { if (autoAsk && p === "off") LocationCheck.enable().catch(() => {}); });
  }, [native, check, autoAsk]);
  useEffect(() => {
    if (!problem || problem === "checking") return;
    const t = setInterval(check, 1500);
    return () => clearInterval(t);
  }, [problem, check]);

  return { problem, fix, check, openSettings: () => LocationCheck.openAppSettings().catch(() => {}) };
}
