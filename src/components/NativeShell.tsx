import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import { Geolocation } from "@capacitor/geolocation";
import { Camera, MapPin } from "lucide-react";
import { installNative } from "../lib/native";
import { warmLocation } from "../lib/location";
import { App } from "@capacitor/app";
import { Button } from "./ui";

const KEY = "payverve-permissions-asked";

/** Native app only: wires print/links/back button, and asks for camera + location once on first open. */
export default function NativeShell() {
  const navigate = useNavigate();
  const wired = useRef(false);
  const native = Capacitor.isNativePlatform();
  const [ask, setAsk] = useState(() => { try { return native && !localStorage.getItem(KEY); } catch { return native; } });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!native || wired.current) return;
    wired.current = true;
    installNative((p) => navigate(p));
    // Find the location in the background whenever the app opens, so the scan is instant.
    warmLocation();
    App.addListener("resume", () => warmLocation());
  }, [native, navigate]);

  if (!ask) return null;

  async function allow() {
    setBusy(true);
    // Location: Android's own dialog (offers "Precise" and "While using the app").
    await Geolocation.requestPermissions({ permissions: ["location"] }).catch(() => {});
    // Camera: opening it once makes Android ask; we stop it straight away.
    try { const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } }); s.getTracks().forEach((t) => t.stop()); } catch { /* declined */ }
    try { localStorage.setItem(KEY, "1"); } catch { /* ignore */ }
    setBusy(false); setAsk(false); warmLocation();
  }

  return (
    <div className="fixed inset-0 z-[80] flex flex-col justify-end bg-[rgba(10,6,8,.55)] sm:items-center sm:justify-center">
      <div className="w-full rounded-t-[28px] bg-[rgb(var(--surface))] p-6 pb-8 sm:max-w-md sm:rounded-2xl" style={{ paddingBottom: "max(32px, env(safe-area-inset-bottom))" }}>
        <h2 className="text-[20px] font-medium">Two permissions for attendance</h2>
        <p className="mt-1 text-[14px] text-ink-3">Payverve uses them only when you scan the branch QR.</p>
        <ul className="mt-5 space-y-4">
          <li className="flex gap-3"><span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-wine-50 text-wine-700"><Camera className="size-5" /></span>
            <div><div className="font-medium">Camera</div><div className="text-[13px] text-ink-3">To read the attendance QR at your branch</div></div></li>
          <li className="flex gap-3"><span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-wine-50 text-wine-700"><MapPin className="size-5" /></span>
            <div><div className="font-medium">Precise location</div><div className="text-[13px] text-ink-3">To confirm you're at the branch. Choose "Precise" and "While using the app"</div></div></li>
        </ul>
        <Button className="mt-6 w-full" loading={busy} onClick={allow}>Continue</Button>
        <button type="button" className="mt-3 w-full cursor-pointer text-[13px] text-ink-3" onClick={() => { try { localStorage.setItem(KEY, "1"); } catch { /* ignore */ } setAsk(false); }}>Not now</button>
      </div>
    </div>
  );
}
