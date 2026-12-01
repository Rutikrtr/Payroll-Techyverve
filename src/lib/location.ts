import { SITE_HOST } from "./version";
/**
 * Reliable phone location for attendance scans.
 *
 * Android often needs 5–30 s for a GPS fix indoors and first reports a rough Wi-Fi/cell position. We watch the
 * position (always fresh: maximumAge 0, readings older than the request are ignored), report accuracy as it
 * improves, and settle on:
 *   - the first fix at or under GOOD_M, or
 *   - after OK_AFTER_MS, the best fix at or under OK_M.
 * Temporary errors (no fix yet, timeouts) don't stop the search; only a blocked permission does. If by
 * GIVE_UP_MS we only have a rough reading, we say so instead of sending it (it would be rejected as "too far").
 */
import { Capacitor } from "@capacitor/core";
import { Geolocation } from "@capacitor/geolocation";

export interface Fix { lat: number; lng: number; accuracy: number }

/** Running inside the installed Payverve Android app (native GPS available). */
export const inNativeApp = () => Capacitor.isNativePlatform();

// Fast but safe: the server allows the branch radius plus up to 100 m of accuracy, so a ±50 m reading is
// used at once, and up to ±100 m after 2 s. A good reading from the last 45 s is reused (warm-up on app open).
const GOOD_M = 50;
export const OK_M = 100;
const OK_AFTER_MS = 2_000;
const GIVE_UP_MS = 20_000;
const RECENT_MS = 30_000; // accept phone readings up to this old (the phone's own recent fix is instant)
const CACHE_MS = 45_000;
let lastGood: { fix: Fix; at: number } | null = null;
const remember = (f: Fix) => { if (f.accuracy <= OK_M) lastGood = { fix: f, at: Date.now() }; return f; };

/** Start finding the location in the background (app open, home screen) so a scan is instant. */
export function warmLocation() {
  if (lastGood && Date.now() - lastGood.at < CACHE_MS / 2) return;
  locationPermission().then((p) => { if (p === "granted") getFix(undefined, { fresh: true }).catch(() => {}); });
}

export type LocationKind = "denied" | "unavailable" | "timeout" | "rough" | "unsupported";
export class LocationError extends Error {
  constructor(public kind: LocationKind, message: string, public accuracy?: number) { super(message); }
}

const isAndroid = () => /Android/i.test(navigator.userAgent);
const isIOS = () => /iPhone|iPad|iPod/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** Step-by-step help for the employee's phone. */
export function locationHelp(kind: LocationKind, accuracy?: number): string {
  if (inNativeApp()) {
    // Installed Payverve app: settings live under the app itself, never Chrome.
    const a = accuracy ? ` (±${accuracy} m)` : "";
    if (kind === "denied") return "Location is off for Payverve. Open phone Settings → Apps → Payverve → Permissions → Location → \"Allow only while using the app\", and turn on \"Use precise location\". Then tap Try again.";
    if (kind === "rough") return `Your location is too rough to confirm you're at the branch${a}. Open phone Settings → Apps → Payverve → Permissions → Location and turn on "Use precise location". Also turn on Settings → Location → Location services → Google Location Accuracy. Stand near the QR and tap Try again.`;
    if (kind === "unavailable") return "The phone couldn't find your location. Swipe down from the top and turn on Location. Then tap Try again.";
    return "Couldn't get your location in time. Make sure Location is on, stand near the QR or a window, and tap Try again.";
  }
  if (kind === "unsupported") return "This browser can't share location. Open the app in Chrome (Android) or Safari (iPhone).";
  if (kind === "denied") {
    if (isAndroid()) return `Location is blocked for Payverve. In Chrome: ⋮ → Settings → Site settings → Location → ${SITE_HOST} → Allow. Also check phone Settings → Apps → Chrome → Permissions → Location → Allow, with \"Use precise location\" on. Then tap Try again.`;
    if (isIOS()) return "Location is blocked. Open Settings → Privacy & Security → Location Services → Safari Websites → While Using, and turn on Precise Location. Then tap Try again.";
    return "Location is blocked for this site. Allow location in your browser settings, then tap Try again.";
  }
  if (kind === "rough") {
    const a = accuracy ? ` (±${accuracy} m)` : "";
    if (isAndroid()) return `Your location is too rough to confirm you're at the branch${a}. Turn on phone Settings → Location → "Use precise location" for Chrome, and Location services → Google Location Accuracy. Stand near the QR or a window and tap Try again.`;
    if (isIOS()) return `Your location is too rough to confirm you're at the branch${a}. Turn on Settings → Privacy & Security → Location Services → Safari Websites → Precise Location. Stand near the QR or a window and tap Try again.`;
    return `Your location is too rough to confirm you're at the branch${a}. Move near a window and tap Try again.`;
  }
  if (kind === "unavailable") {
    if (isAndroid()) return "The phone couldn't find your location. Check that Location is on (swipe down from the top), and turn on Settings → Location → Location services → Google Location Accuracy. Then tap Try again.";
    return "The phone couldn't find your location. Check that Location Services is on, then tap Try again.";
  }
  return "Couldn't get your location in time. Make sure Location is on, stand near the QR or a window, and tap Try again.";
}

/** Current permission state if the browser can tell us ("granted" | "prompt" | "denied"), else null. */
export async function locationPermission(): Promise<PermissionState | null> {
  if (inNativeApp()) {
    try { const p = await Geolocation.checkPermissions(); return p.location === "granted" ? "granted" : p.location === "denied" ? "denied" : "prompt"; }
    catch { return null; }
  }
  try { return (await navigator.permissions.query({ name: "geolocation" as PermissionName })).state; }
  catch { return null; }
}

/** A fresh location. Every call starts a new search; nothing is reused from an earlier attempt. */
export function getFix(onProgress?: (accuracy: number) => void, opts: { fresh?: boolean } = {}): Promise<Fix> {
  if (!opts.fresh && lastGood && Date.now() - lastGood.at < CACHE_MS) { onProgress?.(lastGood.fix.accuracy); return Promise.resolve(lastGood.fix); }
  if (inNativeApp()) return nativeFix(onProgress).then(remember);
  return webFix(onProgress).then(remember);
}

function webFix(onProgress?: (accuracy: number) => void): Promise<Fix> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) return reject(new LocationError("unsupported", locationHelp("unsupported")));

    const startedAt = Date.now();
    let best: GeolocationPosition | null = null;
    let lastError: GeolocationPositionError | null = null;
    let done = false;

    const finish = (pos: GeolocationPosition | null, err?: LocationError) => {
      if (done) return;
      done = true;
      navigator.geolocation.clearWatch(watchId);
      clearInterval(tick);
      if (pos) resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy) });
      else reject(err ?? new LocationError("timeout", locationHelp("timeout")));
    };

    const consider = (pos: GeolocationPosition) => {
      if (pos.timestamp && pos.timestamp < startedAt - RECENT_MS) return; // too old to trust
      if (!best || pos.coords.accuracy < best.coords.accuracy) best = pos;
      onProgress?.(Math.round(best.coords.accuracy));
      if (best.coords.accuracy <= GOOD_M) finish(best);
    };

    const fail = (e: GeolocationPositionError) => {
      lastError = e;
      // Only a blocked permission is final. "No fix yet" and timeouts are normal while GPS warms up.
      if (e.code === e.PERMISSION_DENIED) finish(null, new LocationError("denied", locationHelp("denied")));
    };

    const watchId = navigator.geolocation.watchPosition(consider, fail, { enableHighAccuracy: true, maximumAge: RECENT_MS, timeout: GIVE_UP_MS });
    // A quick Wi-Fi/cell reading in parallel: it only counts if it's accurate enough.
    navigator.geolocation.getCurrentPosition(consider, fail, { enableHighAccuracy: false, maximumAge: RECENT_MS, timeout: 8_000 });

    const tick = setInterval(() => {
      const elapsed = Date.now() - startedAt;
      if (best && elapsed >= OK_AFTER_MS && best.coords.accuracy <= OK_M) return finish(best);
      if (elapsed >= GIVE_UP_MS) {
        const b = best as GeolocationPosition | null;
        if (b) return finish(null, new LocationError("rough", locationHelp("rough", Math.round(b.coords.accuracy)), Math.round(b.coords.accuracy)));
        const unavailable = (lastError as GeolocationPositionError | null)?.code === 2;
        finish(null, new LocationError(unavailable ? "unavailable" : "timeout", locationHelp(unavailable ? "unavailable" : "timeout")));
      }
    }, 500);
  });
}

/**
 * Native app: Android's fused location provider through Capacitor (same rules as the web version, but the phone's
 * own GPS service, precise-location prompt and permission handling instead of the browser's).
 */
async function nativeFix(onProgress?: (accuracy: number) => void): Promise<Fix> {
  let perm = await Geolocation.checkPermissions().catch(() => null);
  if (perm?.location !== "granted") perm = await Geolocation.requestPermissions({ permissions: ["location"] }).catch(() => null);
  if (perm?.location === "denied") throw new LocationError("denied", "Location is blocked for the Payverve app. Open phone Settings → Apps → Payverve → Permissions → Location → Allow, with \"Use precise location\" on. Then tap Try again.");
  if (perm && perm.location !== "granted" && perm.coarseLocation === "granted")
    throw new LocationError("rough", "Payverve only has approximate location. Open phone Settings → Apps → Payverve → Permissions → Location and turn on \"Use precise location\". Then tap Try again.");

  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    let best: { lat: number; lng: number; accuracy: number } | null = null;
    let lastErr = "";
    let done = false;
    let watchId: string | null = null;
    const finish = (fix: Fix | null, err?: LocationError) => {
      if (done) return;
      done = true;
      clearInterval(tick);
      if (watchId) Geolocation.clearWatch({ id: watchId }).catch(() => {});
      if (fix) resolve(fix); else reject(err ?? new LocationError("timeout", locationHelp("timeout")));
    };
    // Quick reading first (Wi-Fi / cell / the phone's recent fix): usually under a second indoors.
    const take = (pos: { coords: { latitude: number; longitude: number; accuracy: number }; timestamp: number }) => {
      if (done || (pos.timestamp && pos.timestamp < startedAt - RECENT_MS)) return;
      const f = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy) };
      if (!best || f.accuracy < best.accuracy) best = f;
      onProgress?.(best.accuracy);
      if (best.accuracy <= GOOD_M) finish(best);
    };
    Geolocation.getCurrentPosition({ enableHighAccuracy: false, maximumAge: RECENT_MS, timeout: 8_000 }).then(take).catch(() => {});
    Geolocation.watchPosition({ enableHighAccuracy: true, maximumAge: RECENT_MS, timeout: GIVE_UP_MS }, (pos, err) => {
      if (err || !pos) { lastErr = String(err?.message ?? ""); if (/denied|permission/i.test(lastErr)) finish(null, new LocationError("denied", locationHelp("denied"))); return; }
      if (pos.timestamp && pos.timestamp < startedAt - RECENT_MS) return;
      const f = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy) };
      if (!best || f.accuracy < best.accuracy) best = f;
      onProgress?.(best.accuracy);
      if (best.accuracy <= GOOD_M) finish(best);
    }).then((id) => { watchId = id; if (done) Geolocation.clearWatch({ id }).catch(() => {}); });
    const tick = setInterval(() => {
      const elapsed = Date.now() - startedAt;
      const b = best as Fix | null;
      if (b && elapsed >= OK_AFTER_MS && b.accuracy <= OK_M) return finish(b);
      if (elapsed >= GIVE_UP_MS) {
        if (b) return finish(null, new LocationError("rough", locationHelp("rough", b.accuracy), b.accuracy));
        const off = /disabled|unavailable|location services/i.test(lastErr);
        finish(null, new LocationError(off ? "unavailable" : "timeout", locationHelp(off ? "unavailable" : "timeout")));
      }
    }, 500);
  });
}
