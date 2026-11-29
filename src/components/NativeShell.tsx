import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { Geolocation } from "@capacitor/geolocation";
import { Camera, MapPin, Settings } from "lucide-react";
import { installNative } from "../lib/native";
import { warmLocation } from "../lib/location";
import { App } from "@capacitor/app";
import { Button } from "./ui";

type Status = { enabled: boolean; permission: "precise" | "approximate" | "denied" };
const LocationCheck = registerPlugin<{
  status(): Promise<Status>;
  enable(): Promise<void>;
  openAppSettings(): Promise<void>;
}>("LocationCheck");

const CAMERA_KEY = "payverve-camera-asked";

/**
 * Native app only: wires print/links/back button, and every time the app opens or comes back,
 * checks that location is allowed AND the phone's location is switched on. If not, a sheet asks
 * for it and closes by itself as soon as both are fine.
 */
export default function NativeShell() {
  const navigate = useNavigate();
  const wired = useRef(false);
  const native = Capacitor.isNativePlatform();
  const [problem, setProblem] = useState<null | "permission" | "blocked" | "off">(null);
  const [later, setLater] = useState(false);
  const [busy, setBusy] = useState(false);
  const askedPerm = useRef(false);

  const check = useCallback(async () => {
    try {
      const s = await LocationCheck.status();
      if (s.permission === "denied") setProblem((p) => (p === "blocked" ? "blocked" : "permission"));
      else if (!s.enabled) setProblem("off");
      else { setProblem(null); warmLocation(); }
    } catch { /* older app build without the plugin */ }
  }, []);

  useEffect(() => {
    if (!native || wired.current) return;
    wired.current = true;
    installNative((p) => navigate(p));
    check();
    App.addListener("resume", () => { setLater(false); check(); });
  }, [native, navigate, check]);

  // While the sheet is up, keep checking so it closes the moment location is on.
  useEffect(() => {
    if (!problem) return;
    const t = setInterval(check, 1500);
    return () => clearInterval(t);
  }, [problem, check]);

  if (!native || !problem || later) return null;

  async function fix() {
    setBusy(true);
    try {
      if (problem === "blocked") { await LocationCheck.openAppSettings(); return; }
      if (problem === "permission") {
        const r = await Geolocation.requestPermissions({ permissions: ["location"] }).catch(() => null);
        // Camera once, the first time: opening it makes Android ask; stopped straight away.
        try {
          if (!localStorage.getItem(CAMERA_KEY)) {
            localStorage.setItem(CAMERA_KEY, "1");
            const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
            s.getTracks().forEach((t) => t.stop());
          }
        } catch { /* declined */ }
        const s = await LocationCheck.status();
        // Android no longer shows its dialog after "Don't allow" twice: send them to settings instead.
        if (s.permission === "denied") { setProblem(askedPerm.current || r?.location === "denied" ? "blocked" : "permission"); askedPerm.current = true; return; }
        if (!s.enabled) { setProblem("off"); await LocationCheck.enable(); return; }
        setProblem(null); warmLocation(); return;
      }
      await LocationCheck.enable(); // Google's one-tap "Turn on location" popup
    } finally { setBusy(false); check(); }
  }

  const text = {
    permission: { title: "Allow location", body: 'Payverve needs your location to confirm you\'re at the branch when you scan. Choose "Precise" and "While using the app".', btn: "Allow location", Icon: MapPin },
    blocked: { title: "Location is blocked", body: 'Location was denied for Payverve. Open settings → Permissions → Location → "Allow only while using the app", and turn on "Use precise location".', btn: "Open settings", Icon: Settings },
    off: { title: "Turn on location", body: "Your phone's location is switched off. Turn it on so attendance can be marked.", btn: "Turn on location", Icon: MapPin },
  }[problem];

  return (
    <div className="fixed inset-0 z-[80] flex flex-col justify-end bg-[rgba(10,6,8,.55)] sm:items-center sm:justify-center">
      <div className="w-full rounded-t-[28px] bg-[rgb(var(--surface))] p-6 pb-8 sm:max-w-md sm:rounded-2xl" style={{ paddingBottom: "max(32px, env(safe-area-inset-bottom))" }}>
        <span className="flex size-12 items-center justify-center rounded-2xl bg-wine-50 text-wine-700"><text.Icon className="size-6" /></span>
        <h2 className="mt-4 text-[20px] font-medium">{text.title}</h2>
        <p className="mt-1 text-[14px] text-ink-3">{text.body}</p>
        {problem === "permission" && !localStorage.getItem(CAMERA_KEY) && (
          <p className="mt-3 flex items-center gap-2 text-[13px] text-ink-3"><Camera className="size-4" /> The camera will be asked too, to read the branch QR.</p>
        )}
        <Button className="mt-6 w-full" loading={busy} onClick={fix}>{text.btn}</Button>
        <button type="button" className="mt-3 w-full cursor-pointer text-[13px] text-ink-3" onClick={() => setLater(true)}>Later</button>
      </div>
    </div>
  );
}
