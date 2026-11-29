import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import jsQR from "jsqr";
import { Capacitor } from "@capacitor/core";
import { AlertCircle, ArrowLeft, Camera, CheckCircle2, Flashlight, FlashlightOff, Loader2, LogIn, LogOut, MapPin, QrCode, RotateCcw, ShieldCheck, X } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { getFix, locationPermission, locationHelp, type Fix } from "../../lib/location";
import PortalLayout from "../../components/PortalLayout";
import { useLocationGate, type LocProblem } from "../../lib/nativePlugins";
import { Button } from "../../components/ui";

type Result = { action: "check_in" | "check_out" | "verify"; time: string; late?: boolean; hours?: number; half_day?: boolean; branch: string; distance_m: number | null };

const t12 = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

const LOC_TEXT: Record<Exclude<LocProblem, null>, { title: string; body: string; btn: string }> = {
  off: { title: "Turn on location", body: "Your phone's location is off. Attendance needs it to confirm you're at the branch.", btn: "Turn on location" },
  permission: { title: "Allow location", body: "Payverve needs your location to confirm you're at the branch. Choose \"Precise\" and \"While using the app\".", btn: "Allow location" },
  blocked: { title: "Location is blocked", body: "Location was denied for Payverve. Open settings → Permissions → Location → \"Allow only while using the app\" with \"Use precise location\" on.", btn: "Open settings" },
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
  const [state, setState] = useState<"camera" | "needloc" | "locating" | "busy" | "done" | "error">(params.get("b") ? "locating" : "camera");
  // App: is location allowed and switched on? Checked the moment the scanner opens; Android's "Turn on location"
  // popup shows straight away if it's off.
  const gate = useLocationGate(true);
  const locOk = gate.problem === null;
  const pending = useRef<{ b: string; t: string } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const sent = useRef(false);
  const lastCode = useRef<{ b: string; t: string } | null>(null);
  const [accuracy, setAccuracy] = useState<number | null>(null);
  // Start GPS the moment the scanner opens, so the fix is usually ready by the time the QR is read.
  const fixJob = useRef<{ at: number; p: Promise<Fix> } | null>(null);
  const startFix = useCallback((fresh = false) => {
    const job = { at: Date.now(), p: getFix(setAccuracy, { fresh }) };
    job.p.catch(() => { if (fixJob.current === job) fixJob.current = null; }); // a failed attempt is retried on scan
    fixJob.current = job;
    return job.p;
  }, []);
  const [locReady, setLocReady] = useState(false);
  useEffect(() => {
    if (!locOk) return;
    let alive = true;
    locationPermission().then((p) => {
      if (!alive || p === "denied") return;
      startFix().then(() => alive && setLocReady(true)).catch(() => {});
    });
    return () => { alive = false; };
  }, [startFix, locOk]);

  const submit = useCallback(async (b: string, t: string, fresh = false) => {
    if (sent.current) return; // one scan per visit (also guards React StrictMode double effects)
    lastCode.current = { b, t };
    // Location off or not allowed: hold the code, ask to turn it on, and carry on by itself once it is.
    if ((await gate.check()) !== null) { pending.current = { b, t }; setState("needloc"); return; }
    sent.current = true;
    setState("locating");
    if ((await locationPermission()) === "denied") { setError(locationHelp("denied")); setState("error"); return; }
    let fix;
    // Use the reading started when the scanner opened only if it's recent (under 30 s) and this isn't a retry.
    // A retry always asks the phone again, so walking into range is picked up.
    const recent = !fresh && fixJob.current && Date.now() - fixJob.current.at < 30_000;
    if (!recent) setAccuracy(null);
    const job = recent ? fixJob.current!.p : startFix(fresh);
    fixJob.current = null; // never reuse a reading for a second submission
    try { fix = await job; }
    catch (e) { setError((e as Error).message); setState("error"); return; }
    setState("busy");
    const { data, error } = await supabase.rpc("scan_attendance", {
      p_branch: b, p_token: t, p_lat: fix.lat, p_lng: fix.lng, p_acc: fix.accuracy,
    });
    if (error) { setError(error.message); setState("error"); }
    else { setResult(data as Result); setState("done"); }
  }, [gate.check]);

  useEffect(() => {
    if (state === "needloc" && locOk && pending.current) { const c = pending.current; pending.current = null; submit(c.b, c.t, true); }
  }, [state, locOk, submit]);

  // Opened from the phone camera: the URL already carries the code.
  useEffect(() => {
    const b = params.get("b"), t = params.get("t");
    if (b && t) submit(b, t);
  }, [params, submit]);

  /** Scan again: fresh camera and a fresh location (the old reading and accuracy are cleared). */
  function rescan() {
    sent.current = false; lastCode.current = null; setError(""); setResult(null);
    setAccuracy(null); setLocReady(false); fixJob.current = null; setState("camera");
    startFix(true).then(() => setLocReady(true)).catch(() => {});
  }
  /** Try again with the same QR, always with a new location reading. */
  function retry() { const c = lastCode.current; sent.current = false; setError(""); setAccuracy(null); fixJob.current = null; if (c) submit(c.b, c.t, true); else rescan(); }

  return (
    <PortalLayout subtitle="Scan attendance">
      <div className="mx-auto max-w-md">
        <Link to="/me" className="mb-4 hidden items-center sm:inline-flex gap-1.5 text-[13px] text-ink-3 hover:text-ink"><ArrowLeft className="size-4" />Back</Link>
        {state === "camera" && <Camera_ loc={locReady ? "ready" : accuracy != null ? `±${accuracy} m` : "finding"} problem={gate.problem === "checking" ? null : gate.problem} onFix={gate.fix} onCode={(c) => { const p = parseQr(c); if (p) submit(p.b, p.t); else { setError("That isn't an attendance QR code."); setState("error"); } }} />}
        {state === "needloc" && (
          <div className="card animate-pop flex flex-col items-center p-8 text-center">
            <div className="mb-4 flex size-16 items-center justify-center rounded-full bg-amber-50 text-warn"><MapPin className="size-8" /></div>
            <h1 className="text-[20px] font-medium">{LOC_TEXT[(gate.problem as LocProblem) ?? "off"]?.title ?? "Location needed"}</h1>
            <p className="mt-2 text-ink-2">{LOC_TEXT[(gate.problem as LocProblem) ?? "off"]?.body} Your attendance is recorded as soon as it's on.</p>
            <Button className="mt-6 w-full" icon={<MapPin className="size-4" />} onClick={gate.fix}>{LOC_TEXT[(gate.problem as LocProblem) ?? "off"]?.btn ?? "Turn on location"}</Button>
            <Button variant="ghost" className="mt-2 w-full" onClick={rescan}>Cancel</Button>
          </div>
        )}
        {state === "locating" && <div className="card flex flex-col items-center p-10 text-center text-ink-3"><MapPin className="mb-3 size-8 animate-pulse text-wine-600" />Getting your location…<span className="num mt-1 text-[13px] font-medium text-ink-2">{accuracy == null ? "Waiting for GPS" : `Accuracy ±${accuracy} m${accuracy > 30 ? ", improving…" : ""}`}</span><span className="mt-2 text-[12px]">Usually takes 1–3 seconds.</span></div>}
        {state === "busy" && <div className="card flex flex-col items-center p-10 text-ink-3"><Loader2 className="mb-3 size-8 animate-spin" />Recording your attendance…</div>}
        {state === "done" && result && (
          <div className="card animate-pop flex flex-col items-center p-8 text-center">
            <div className={`mb-4 flex size-16 items-center justify-center rounded-full ${result.action === "check_out" ? "bg-indigo-50 text-iris" : "bg-emerald-50 text-ok"}`}>
              {result.action === "check_in" ? <LogIn className="size-8" /> : result.action === "verify" ? <ShieldCheck className="size-8" /> : <LogOut className="size-8" />}
            </div>
            <h1 className="text-[24px] font-medium">{result.action === "check_in" ? "Checked in" : result.action === "verify" ? "Verified" : "Checked out"}</h1>
            <div className="num mt-1 font-display text-[40px] font-medium tracking-[-0.03em]">{t12(result.time)}</div>
            <p className="text-ink-3">{result.branch} branch</p>
            <p className="mt-2 inline-flex items-center gap-1 text-[13px] text-ok"><MapPin className="size-3.5" />{result.distance_m != null ? `Location verified · ${result.distance_m} m from branch` : "Location recorded"}</p>
            {result.late && <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-[13px] text-amber-800 ring-1 ring-amber-200">Marked late: you checked in after the grace period.</p>}
            {result.action === "verify" && <p className="mt-3 text-[13px] text-ink-2">Mid-shift verification done. Scan again when you leave.</p>}
            {result.action === "check_out" && <p className="mt-3 text-[13px] text-ink-2">Worked {result.hours} h{result.half_day && <span className="text-warn"> · counted as half day</span>}</p>}
            <Link to="/me" className="mt-6 w-full"><Button className="w-full" icon={<CheckCircle2 className="size-4" />}>Done</Button></Link>
          </div>
        )}
        {state === "error" && (
          <div className="card animate-pop flex flex-col items-center p-8 text-center">
            <div className="mb-4 flex size-16 items-center justify-center rounded-full bg-rose-50 text-bad"><AlertCircle className="size-8" /></div>
            <h1 className="text-[20px] font-medium">Couldn't record attendance</h1>
            <p role="alert" className="mt-2 text-ink-2">{error}</p>
            {accuracy != null && <p className="num mt-2 text-[12px] text-ink-3">Last location accuracy: ±{accuracy} m</p>}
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
function Camera_({ onCode, loc, problem, onFix }: { onCode: (text: string) => void; loc: string; problem: LocProblem; onFix: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [live, setLive] = useState(false); // camera picture is showing
  const track = useRef<MediaStreamTrack | null>(null);
  const [err, setErr] = useState("");
  const [torch, setTorch] = useState<boolean | null>(null); // null = phone has no flashlight control
  const cb = useRef(onCode);
  cb.current = onCode; // parent passes an inline callback; keep the camera running across re-renders

  useEffect(() => {
    let stream: MediaStream | null = null, raf = 0, stopped = false, busy = false, n = 0;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    // Android Chrome has a built-in, very fast QR reader; other phones use jsQR on a small centre crop.
    type BD = { detect: (s: CanvasImageSource) => Promise<{ rawValue: string }[]> };
    const Detector = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => BD }).BarcodeDetector;
    let detector: BD | null = null;
    try { if (Detector) detector = new Detector({ formats: ["qr_code"] }); } catch { detector = null; }
    const found = (text: string) => { stopped = true; navigator.vibrate?.(60); stream?.getTracks().forEach((t) => t.stop()); cb.current(text); };
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
        if (stopped) return stream.getTracks().forEach((t) => t.stop());
        track.current = stream.getVideoTracks()[0] ?? null;
        const caps = (track.current?.getCapabilities?.() ?? {}) as { torch?: boolean; focusMode?: string[] };
        if (caps.torch) setTorch(false);
        if (caps.focusMode?.includes("continuous")) track.current!.applyConstraints({ advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet] }).catch(() => {});
        video.current!.srcObject = stream;
        await video.current!.play();
        setLive(true);
        const tick = async () => {
          const v = video.current;
          if (!v || stopped) return;
          if (!busy && v.readyState >= v.HAVE_CURRENT_DATA && v.videoWidth) {
            busy = true;
            try {
              if (detector) {
                const r = await detector.detect(v);
                if (r[0]?.rawValue) return found(r[0].rawValue);
              } else {
                // Centre square (where the frame is), scaled to at most 640 px: fast enough for every frame.
                const side = Math.min(v.videoWidth, v.videoHeight) * 0.8, sx = (v.videoWidth - side) / 2, sy = (v.videoHeight - side) / 2;
                const out = Math.min(640, side);
                canvas.width = out; canvas.height = out;
                ctx.drawImage(v, sx, sy, side, side, 0, 0, out, out);
                const code = jsQR(ctx.getImageData(0, 0, out, out).data, out, out, { inversionAttempts: ++n % 4 === 0 ? "attemptBoth" : "dontInvert" });
                if (code?.data) return found(code.data);
              }
            } catch { /* keep scanning */ }
            busy = false;
          }
          raf = requestAnimationFrame(tick);
        };
        tick();
      } catch {
        setErr(Capacitor.isNativePlatform()
          ? "Camera is blocked for Payverve. Open phone Settings → Apps → Payverve → Permissions → Camera → Allow, then come back."
          : "Camera access was blocked. Allow camera permission for this site, or scan the QR with your phone's camera app.");
      }
    })();
    return () => { stopped = true; cancelAnimationFrame(raf); stream?.getTracks().forEach((t) => t.stop()); };
  }, []);

  async function flip() {
    if (torch === null || !track.current) return;
    try { await track.current.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] }); setTorch(!torch); } catch { setTorch(null); }
  }

  const frame = "size-[min(70vw,280px)]";
  const corner = "absolute size-10 border-white";
  return (
    <div className="fixed inset-0 z-40 overflow-hidden bg-[radial-gradient(120%_70%_at_50%_0%,#5a1832_0%,#2a0a17_55%,#12060b_100%)] text-white" role="dialog" aria-label="Scan attendance QR">
      <video ref={video} playsInline muted className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-500 ${live ? "opacity-100" : "opacity-0"}`} aria-label="Camera preview" />

      {/* Frame: soft burgundy dim around a clear square */}
      <div className="absolute inset-0 flex items-center justify-center pb-[18vh]" aria-hidden>
        <div className={`relative ${frame} rounded-[28px] ${live ? "shadow-[0_0_0_9999px_rgba(29,8,16,.5)]" : ""}`}>
          <span className={`${corner} left-0 top-0 rounded-tl-[28px] border-l-[5px] border-t-[5px]`} />
          <span className={`${corner} right-0 top-0 rounded-tr-[28px] border-r-[5px] border-t-[5px]`} />
          <span className={`${corner} bottom-0 left-0 rounded-bl-[28px] border-b-[5px] border-l-[5px]`} />
          <span className={`${corner} bottom-0 right-0 rounded-br-[28px] border-b-[5px] border-r-[5px]`} />
          {live && !err && <span className="scan-line absolute inset-x-5 top-4 h-[3px] rounded-full bg-white/90 shadow-[0_0_18px_4px_rgba(255,190,210,.65)]" style={{ ["--scan-h" as string]: "calc(min(70vw,280px) - 32px)" }} />}
          {!live && !err && <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-white/80"><Loader2 className="size-7 animate-spin" /><span className="text-[14px]">Starting camera…</span></div>}
        </div>
      </div>

      {/* Top bar */}
      <div className="absolute inset-x-0 top-0 flex items-center justify-between px-4" style={{ paddingTop: "calc(env(safe-area-inset-top) + 14px)" }}>
        <Link to="/me" replace aria-label="Close scanner" className="flex size-11 items-center justify-center rounded-full bg-black/25 backdrop-blur-md ring-1 ring-white/20 active:scale-95"><X className="size-5" /></Link>
        <div className="rounded-full bg-black/25 px-4 py-2 text-[14px] font-medium backdrop-blur-md ring-1 ring-white/20">Scan branch QR</div>
        <button type="button" onClick={flip} disabled={torch === null} aria-label={torch ? "Turn flashlight off" : "Turn flashlight on"} aria-pressed={!!torch}
          className={`flex size-11 items-center justify-center rounded-full ring-1 backdrop-blur-md active:scale-95 disabled:opacity-35 ${torch ? "bg-white text-wine-800 ring-white" : "bg-black/25 ring-white/20"}`}>
          {torch ? <Flashlight className="size-5" /> : <FlashlightOff className="size-5" />}
        </button>
      </div>

      {/* Bottom card: what to do + location status */}
      <div className="absolute inset-x-0 bottom-0 rounded-t-[28px] bg-[rgb(var(--surface))] px-5 pt-5 text-ink shadow-[0_-12px_40px_rgba(0,0,0,.25)]" style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 20px)" }}>
        <div className="flex items-center gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-wine-50 text-wine-700"><QrCode className="size-6" /></span>
          <div>
            <p className="text-[16px] font-medium leading-tight">Point at your branch QR</p>
            <p className="mt-0.5 text-[13px] text-ink-3">It scans by itself. Hold steady for a second.</p>
          </div>
        </div>
        {problem ? (
          <div className="mt-4 flex items-center gap-3 rounded-2xl bg-amber-50 px-3 py-2.5 ring-1 ring-amber-200">
            <MapPin className="size-5 shrink-0 text-warn" />
            <p className="flex-1 text-[13px] leading-snug text-amber-900">{problem === "off" ? "Location is off. Turn it on to record attendance." : problem === "blocked" ? "Location is blocked for Payverve." : "Allow location to record attendance."}</p>
            <Button size="sm" onClick={onFix}>{problem === "off" ? "Turn on" : problem === "blocked" ? "Settings" : "Allow"}</Button>
          </div>
        ) : (
          <div className="mt-4 flex items-center gap-2 rounded-2xl bg-canvas px-3 py-2.5 text-[13px] ring-1 ring-line">
            <MapPin className={`size-4 ${loc === "ready" ? "text-ok" : "animate-pulse text-warn"}`} />
            <span className={loc === "ready" ? "font-medium text-ok" : "text-ink-2"}>{loc === "ready" ? "Location ready" : loc === "finding" ? "Finding your location…" : `Finding your location (${loc})…`}</span>
          </div>
        )}
      </div>

      {err && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-[radial-gradient(120%_70%_at_50%_0%,#5a1832_0%,#2a0a17_55%,#12060b_100%)] p-8 text-center">
          <span className="flex size-16 items-center justify-center rounded-full bg-white/10"><Camera className="size-8 text-white" /></span>
          <p className="max-w-xs text-[15px] text-white/90">{err}</p>
          <Link to="/me" replace className="rounded-full bg-white px-5 py-2.5 text-[14px] font-medium text-wine-800">Back to home</Link>
        </div>
      )}
    </div>
  );
}
