import { useCallback, useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { App } from "@capacitor/app";
import { Download, RefreshCw, ShieldCheck } from "lucide-react";
import { Updater } from "../lib/nativePlugins";
import { Button } from "./ui";
import { SITE_HOST } from "../lib/version";

/** Published by android/build-native.cjs with every new app build. */
const VERSION_URL = `https://${SITE_HOST}/downloads/app-version.json`; // live or testing site
type Latest = { versionCode: number; versionName: string; url: string; notes?: string; minVersionCode?: number };
const LATER_KEY = "payverve-update-later";

/**
 * Android app only: checks for a newer app when it opens and when it comes back. If there is one, a sheet
 * offers "Update now": the app downloads it (with progress) and opens Android's installer. A version marked
 * required (minVersionCode) can't be skipped. Installed from Google Play → Play updates it instead.
 */
export default function AppUpdate() {
  const native = Capacitor.isNativePlatform();
  const [latest, setLatest] = useState<Latest | null>(null);
  const [current, setCurrent] = useState<{ code: number; name: string } | null>(null);
  const [stage, setStage] = useState<"offer" | "downloading" | "allow" | "ready" | "error">("offer");
  const [pct, setPct] = useState(0);
  const [err, setErr] = useState("");
  const [hidden, setHidden] = useState(false);
  const poll = useRef<number | null>(null);

  const check = useCallback(async () => {
    try {
      if ((await Updater.installer()).name === "com.android.vending") return; // Play Store installs update by Play
      const info = await App.getInfo();
      const code = Number(info.build) || 0;
      const res = await fetch(`${VERSION_URL}?t=${Date.now()}`, { cache: "no-store" });
      if (!res.ok) return;
      const l = (await res.json()) as Latest;
      setCurrent({ code, name: info.version });
      if (l.versionCode > code && l.url?.startsWith("https://")) {
        const required = code < (l.minVersionCode ?? 0);
        let later = 0; try { later = Number(localStorage.getItem(LATER_KEY)) || 0; } catch { /* ignore */ }
        // "Later" hides one version for 12 hours; required updates always show.
        if (!required && later > Date.now() && localStorage.getItem(`${LATER_KEY}-v`) === String(l.versionCode)) return;
        setLatest(l); setHidden(false);
      } else setLatest(null);
    } catch { /* offline: try again next time */ }
  }, []);

  useEffect(() => {
    if (!native) return;
    check();
    const sub = App.addListener("resume", () => { check(); if (stage === "allow") start(); });
    return () => { sub.then((s) => s.remove()); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [native, check, stage]);
  useEffect(() => () => { if (poll.current) clearInterval(poll.current); }, []);

  if (!native || !latest || !current || hidden) return null;
  const required = current.code < (latest.minVersionCode ?? 0);

  async function start() {
    if (!latest) return;
    setErr("");
    if (!(await Updater.canInstall()).allowed) { setStage("allow"); return; }
    setStage("downloading"); setPct(0);
    await Updater.download({ url: latest.url });
    if (poll.current) clearInterval(poll.current);
    poll.current = window.setInterval(async () => {
      const p = await Updater.progress();
      setPct(p.pct);
      if (p.status === "ready") { clearInterval(poll.current!); poll.current = null; setStage("ready"); Updater.install().catch(() => {}); }
      if (p.status === "error") { clearInterval(poll.current!); poll.current = null; setErr(p.error || "Download failed"); setStage("error"); }
    }, 400);
  }
  function later() {
    try { localStorage.setItem(LATER_KEY, String(Date.now() + 12 * 3600_000)); localStorage.setItem(`${LATER_KEY}-v`, String(latest!.versionCode)); } catch { /* ignore */ }
    setHidden(true);
  }

  return (
    <div className="fixed inset-0 z-[85] flex flex-col justify-end bg-[rgba(10,6,8,.55)] sm:items-center sm:justify-center">
      <div className="w-full rounded-t-[28px] bg-[rgb(var(--surface))] p-6 sm:max-w-md sm:rounded-2xl" style={{ paddingBottom: "max(28px, env(safe-area-inset-bottom))" }}>
        <span className="flex size-12 items-center justify-center rounded-2xl bg-wine-50 text-wine-700"><RefreshCw className="size-6" /></span>
        <h2 className="mt-4 text-[20px] font-medium">{required ? "Update required" : "Update available"}</h2>
        <p className="mt-1 text-[14px] text-ink-3">Payverve {latest.versionName} is ready (you have {current.name}). You stay signed in.</p>
        {latest.notes && <p className="mt-3 whitespace-pre-line rounded-xl bg-canvas px-3 py-2 text-[13px] text-ink-2 ring-1 ring-line">{latest.notes}</p>}

        {stage === "downloading" && (
          <div className="mt-5">
            <div className="flex justify-between text-[13px] text-ink-2"><span>Downloading…</span><span className="num">{pct}%</span></div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-ink/10"><div className="h-full rounded-full bg-wine-700 transition-[width] duration-300" style={{ width: `${pct}%` }} /></div>
          </div>
        )}
        {stage === "allow" && (
          <p className="mt-4 flex gap-2 rounded-xl bg-amber-50 px-3 py-2 text-[13px] text-amber-900 ring-1 ring-amber-200">
            <ShieldCheck className="mt-0.5 size-4 shrink-0" />One-time step: Android asks you to allow updates from Payverve. Turn on "Allow from this source", then come back.
          </p>
        )}
        {stage === "ready" && <p className="mt-4 text-[13px] text-ink-2">Tap <b>Update</b> on the next screen. If it didn't open, tap Install below.</p>}
        {stage === "error" && <p role="alert" className="mt-4 text-[13px] text-bad">{err}. Check your internet and try again.</p>}

        <div className="mt-6 flex flex-col gap-2">
          {stage === "allow" ? <Button className="w-full" onClick={() => Updater.openInstallSettings()}>Open settings</Button>
            : stage === "ready" ? <Button className="w-full" icon={<Download className="size-4" />} onClick={() => Updater.install()}>Install</Button>
            : <Button className="w-full" icon={<Download className="size-4" />} loading={stage === "downloading"} onClick={start}>{stage === "error" ? "Try again" : "Update now"}</Button>}
          {!required && stage !== "downloading" && <button type="button" className="w-full cursor-pointer py-1 text-[13px] text-ink-3" onClick={later}>Later</button>}
        </div>
      </div>
    </div>
  );
}
