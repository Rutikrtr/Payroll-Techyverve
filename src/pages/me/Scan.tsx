import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import jsQR from "jsqr";
import { AlertCircle, ArrowLeft, Camera, CheckCircle2, Flashlight, FlashlightOff, Loader2, LogIn, LogOut, MapPin, QrCode, RotateCcw, X } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { getFix, locationPermission, locationHelp } from "../../lib/location";
import PortalLayout from "../../components/PortalLayout";
import { Button } from "../../components/ui";

type Result = { action: "check_in" | "check_out"; time: string; late?: boolean; hours?: number; half_day?: boolean; branch: string; distance_m: number | null };

const t12 = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

/** Pulls branch id + token out of a scanned QR (a link to /scan?b=..&t=..). */
function parseQr(text: string): { b: string; t: string } | null {
  try {
    const u = new URL(text);
    const b = u.searchParams.get("b"), t = u.searchParams.get("t");
    return b && t ? { b, t } : null;
  } catch { return null; }
}

export default function Scan() {
  const [params] = useSearchParams();
  const [state, setState] = useState<"camera" | "locating" | "busy" | "done" | "error">(params.get("b") ? "locating" : "camera");
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const sent = useRef(false);
  const lastCode = useRef<{ b: string; t: string } | null>(null);
  const [accuracy, setAccuracy] = useState<number | null>(null);

  const submit = useCallback(async (b: string, t: string) => {
    if (sent.current) return; // one scan per visit (also guards React StrictMode double effects)
    sent.current = true;
    lastCode.current = { b, t };
    setState("locating"); setAccuracy(null);
    if ((await locationPermission()) === "denied") { setError(locationHelp("denied")); setState("error"); return; }
    let fix;
    try { fix = await getFix(setAccuracy); }
    catch (e) { setError((e as Error).message); setState("error"); return; }
    setState("busy");
    const { data, error } = await supabase.rpc("scan_attendance", {
      p_branch: b, p_token: t, p_lat: fix.lat, p_lng: fix.lng, p_acc: fix.accuracy,
    });
    if (error) { setError(error.message); setState("error"); }
    else { setResult(data as Result); setState("done"); }
  }, []);

  // Opened from the phone camera: the URL already carries the code.
  useEffect(() => {
    const b = params.get("b"), t = params.get("t");
    if (b && t) submit(b, t);
  }, [params, submit]);

  function rescan() { sent.current = false; lastCode.current = null; setError(""); setResult(null); setState("camera"); }
  function retry() { const c = lastCode.current; sent.current = false; setError(""); if (c) submit(c.b, c.t); else rescan(); }

  return (
    <PortalLayout subtitle="Scan attendance">
      <div className="mx-auto max-w-md">
        <Link to="/me" className="mb-4 hidden items-center sm:inline-flex gap-1.5 text-[13px] text-ink-3 hover:text-ink"><ArrowLeft className="size-4" />Back</Link>
        {state === "camera" && <Camera_ onCode={(c) => { const p = parseQr(c); if (p) submit(p.b, p.t); else { setError("That isn't an attendance QR code."); setState("error"); } }} />}
        {state === "locating" && <div className="card flex flex-col items-center p-10 text-center text-ink-3"><MapPin className="mb-3 size-8 animate-pulse text-wine-600" />Getting your location…<span className="num mt-1 text-[13px] font-medium text-ink-2">{accuracy == null ? "Waiting for GPS" : `Accuracy ±${accuracy} m${accuracy > 30 ? ", improving…" : ""}`}</span><span className="mt-2 text-[12px]">Allow location if your phone asks. Near a window or outdoors is faster.</span></div>}
        {state === "busy" && <div className="card flex flex-col items-center p-10 text-ink-3"><Loader2 className="mb-3 size-8 animate-spin" />Recording your attendance…</div>}
        {state === "done" && result && (
          <div className="card animate-pop flex flex-col items-center p-8 text-center">
            <div className={`mb-4 flex size-16 items-center justify-center rounded-full ${result.action === "check_in" ? "bg-emerald-50 text-ok" : "bg-indigo-50 text-iris"}`}>
              {result.action === "check_in" ? <LogIn className="size-8" /> : <LogOut className="size-8" />}
            </div>
            <h1 className="text-[24px] font-medium">{result.action === "check_in" ? "Checked in" : "Checked out"}</h1>
            <div className="num mt-1 font-display text-[40px] font-medium tracking-[-0.03em]">{t12(result.time)}</div>
            <p className="text-ink-3">{result.branch} branch</p>
            <p className="mt-2 inline-flex items-center gap-1 text-[13px] text-ok"><MapPin className="size-3.5" />{result.distance_m != null ? `Location verified · ${result.distance_m} m from branch` : "Location recorded"}</p>
            {result.late && <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-[13px] text-amber-800 ring-1 ring-amber-200">Marked late: you checked in after the grace period.</p>}
            {result.action === "check_out" && <p className="mt-3 text-[13px] text-ink-2">Worked {result.hours} h{result.half_day && <span className="text-warn"> · counted as half day</span>}</p>}
            <Link to="/me" className="mt-6 w-full"><Button className="w-full" icon={<CheckCircle2 className="size-4" />}>Done</Button></Link>
          </div>
        )}
        {state === "error" && (
          <div className="card animate-pop flex flex-col items-center p-8 text-center">
            <div className="mb-4 flex size-16 items-center justify-center rounded-full bg-rose-50 text-bad"><AlertCircle className="size-8" /></div>
            <h1 className="text-[20px] font-medium">Couldn't record attendance</h1>
            <p role="alert" className="mt-2 text-ink-2">{error}</p>
            <div className="mt-6 flex w-full gap-2">
              <Button variant="secondary" className="flex-1" icon={<Camera className="size-4" />} onClick={rescan}>Scan again</Button>
              {lastCode.current && <Button className="flex-1" icon={<RotateCcw className="size-4" />} onClick={retry}>Try again</Button>}
            </div>
          </div>
        )}
      </div>
    </PortalLayout>
  );
}

/** Full-screen rear-camera QR reader (jsQR works on iOS Safari too, unlike BarcodeDetector). */
function Camera_({ onCode }: { onCode: (text: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const track = useRef<MediaStreamTrack | null>(null);
  const [err, setErr] = useState("");
  const [torch, setTorch] = useState<boolean | null>(null); // null = phone has no flashlight control
  const cb = useRef(onCode);
  cb.current = onCode; // parent passes an inline callback; keep the camera running across re-renders

  useEffect(() => {
    let stream: MediaStream | null = null, raf = 0, stopped = false;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        if (stopped) return stream.getTracks().forEach((t) => t.stop());
        track.current = stream.getVideoTracks()[0] ?? null;
        const caps = (track.current?.getCapabilities?.() ?? {}) as { torch?: boolean };
        if (caps.torch) setTorch(false);
        video.current!.srcObject = stream;
        await video.current!.play();
        const tick = () => {
          const v = video.current;
          if (!v || stopped) return;
          if (v.readyState === v.HAVE_ENOUGH_DATA) {
            canvas.width = v.videoWidth; canvas.height = v.videoHeight;
            ctx.drawImage(v, 0, 0);
            const code = jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: "dontInvert" });
            if (code?.data) { stopped = true; navigator.vibrate?.(60); stream?.getTracks().forEach((t) => t.stop()); cb.current(code.data); return; }
          }
          raf = requestAnimationFrame(tick);
        };
        tick();
      } catch {
        setErr("Camera access was blocked. Allow camera permission for this site, or scan the QR with your phone's camera app.");
      }
    })();
    return () => { stopped = true; cancelAnimationFrame(raf); stream?.getTracks().forEach((t) => t.stop()); };
  }, []);

  async function flip() {
    if (torch === null || !track.current) return;
    try { await track.current.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] }); setTorch(!torch); } catch { setTorch(null); }
  }

  const corner = "absolute size-12 border-wine-400";
  return (
    <div className="fixed inset-0 z-40 overflow-hidden bg-[#070506] text-white" role="dialog" aria-label="Scan attendance QR">
      <video ref={video} playsInline muted className="absolute inset-0 h-full w-full object-cover" aria-label="Camera preview" />

      {/* Frame: the dimmed area around a clear square */}
      <div className="absolute inset-0 flex items-center justify-center" aria-hidden>
        <div className="relative size-[min(72vw,300px)] rounded-[32px] shadow-[0_0_0_9999px_rgba(7,5,6,.62)]">
          <span className={`${corner} left-0 top-0 rounded-tl-[32px] border-l-4 border-t-4`} />
          <span className={`${corner} right-0 top-0 rounded-tr-[32px] border-r-4 border-t-4`} />
          <span className={`${corner} bottom-0 left-0 rounded-bl-[32px] border-b-4 border-l-4`} />
          <span className={`${corner} bottom-0 right-0 rounded-br-[32px] border-b-4 border-r-4`} />
          {!err && <span className="scan-line absolute inset-x-6 top-4 h-0.5 rounded-full bg-wine-300 shadow-[0_0_16px_4px_rgba(217,147,166,.7)]" style={{ ["--scan-h" as string]: "calc(min(72vw,300px) - 32px)" }} />}
        </div>
      </div>

      {/* Top bar */}
      <div className="absolute inset-x-0 top-0 flex items-center justify-between px-4" style={{ paddingTop: "calc(env(safe-area-inset-top) + 14px)" }}>
        <Link to="/me" replace aria-label="Close scanner" className="flex size-11 items-center justify-center rounded-full bg-white/15 backdrop-blur-md ring-1 ring-white/15 active:scale-95"><X className="size-5" /></Link>
        <div className="rounded-full bg-white/15 px-4 py-2 text-[13px] font-medium backdrop-blur-md ring-1 ring-white/15">Scan attendance</div>
        <button type="button" onClick={flip} disabled={torch === null} aria-label={torch ? "Turn flashlight off" : "Turn flashlight on"} aria-pressed={!!torch}
          className={`flex size-11 items-center justify-center rounded-full ring-1 backdrop-blur-md active:scale-95 disabled:opacity-35 ${torch ? "bg-wine-500 ring-wine-300" : "bg-white/15 ring-white/15"}`}>
          {torch ? <Flashlight className="size-5" /> : <FlashlightOff className="size-5" />}
        </button>
      </div>

      {/* Bottom hint */}
      <div className="absolute inset-x-0 bottom-0 px-6 text-center" style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 36px)" }}>
        <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-2xl bg-wine-700/80 ring-1 ring-wine-400/40"><QrCode className="size-6" /></div>
        <p className="text-[17px] font-medium">Point at your branch QR code</p>
        <p className="mt-1 text-[13px] text-white/60">It scans by itself. Hold steady for a second.</p>
      </div>

      {err && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-[#070506]/95 p-8 text-center">
          <Camera className="size-10 text-wine-300" />
          <p className="max-w-xs text-[15px] text-white/85">{err}</p>
          <Link to="/me" replace className="rounded-full bg-white/15 px-5 py-2.5 text-[14px] font-medium ring-1 ring-white/15">Back to home</Link>
        </div>
      )}
    </div>
  );
}
