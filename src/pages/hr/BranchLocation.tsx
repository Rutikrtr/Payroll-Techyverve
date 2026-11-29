import { useEffect, useState, type FormEvent } from "react";
import { Crosshair, ExternalLink, MapPinOff } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { getFix } from "../../lib/location";
import type { Branch } from "../../lib/types";
import { Button, Field, Modal, useToast } from "../../components/ui";

const RADII = [50, 100, 200, 300, 500, 1000];
export const mapsUrl = (lat: number, lng: number) => `https://www.google.com/maps?q=${lat},${lng}`;

/** Accepts "18.5523, 73.8059" pasted from Google Maps, or a single number. */
function parseCoords(text: string): [number, number] | null {
  const m = text.match(/(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)/);
  if (!m) return null;
  const lat = Number(m[1]), lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? [lat, lng] : null;
}

export default function BranchLocation({ branch, onClose, onSaved }: { branch: Branch | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [coords, setCoords] = useState("");
  const [radius, setRadius] = useState(200);
  const [locating, setLocating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pinAcc, setPinAcc] = useState<number | null>(null); // accuracy of a phone reading used for the pin
  const [confirmed, setConfirmed] = useState(false);
  const [live, setLive] = useState<number | null>(null);

  useEffect(() => {
    if (!branch) return;
    setCoords(branch.lat != null ? `${branch.lat}, ${branch.lng}` : "");
    setRadius(branch.radius_m);
    setPinAcc(null); setConfirmed(false); setLive(null);
  }, [branch]);

  const parsed = parseCoords(coords);
  const needsConfirm = pinAcc != null && pinAcc > 30;
  // Small map preview of the pin (OpenStreetMap, no key needed).
  const box = parsed ? (() => { const d = Math.max(radius, 150) / 111_000 * 1.6; return `${parsed[1] - d},${parsed[0] - d},${parsed[1] + d},${parsed[0] + d}`; })() : "";

  async function useMine() {
    setLocating(true);
    try {
      const fix = await getFix(setLive);
      setCoords(`${fix.lat.toFixed(6)}, ${fix.lng.toFixed(6)}`);
      setPinAcc(fix.accuracy); setConfirmed(false);
    } catch (e) { toast("error", `${(e as Error).message} Or paste coordinates from Google Maps.`); }
    setLocating(false);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!parsed) return toast("error", "Enter coordinates like 18.5523, 73.8059");
    if (needsConfirm && !confirmed) return toast("error", "Check the pin on the map and confirm it's the QR scan spot.");
    setBusy(true);
    const { error } = await supabase.from("branches").update({ lat: parsed[0], lng: parsed[1], radius_m: radius }).eq("id", branch!.id);
    setBusy(false);
    if (error) return toast("error", error.message);
    toast("ok", `${branch!.name}: scans now must be within ${radius} m`); onSaved(); onClose();
  }

  async function clear() {
    setBusy(true);
    const { error } = await supabase.from("branches").update({ lat: null, lng: null }).eq("id", branch!.id);
    setBusy(false);
    if (error) return toast("error", error.message);
    toast("ok", "Location removed. Scans are recorded but not restricted."); onSaved(); onClose();
  }

  return (
    <Modal open={!!branch} onClose={onClose} title={`${branch?.name} · location`}
      description="Employees must be within this distance of the branch to check in or out. Every scan's GPS position is saved."
      footer={<>
        {branch?.lat != null && <Button variant="danger" icon={<MapPinOff className="size-4" />} loading={busy} onClick={clear} className="mr-auto">Remove</Button>}
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" form="geo" loading={busy} disabled={!parsed}>Save location</Button>
      </>}>
      <form id="geo" onSubmit={save} className="space-y-4">
        <Button type="button" variant="secondary" className="w-full" icon={<Crosshair className="size-4" />} loading={locating} onClick={useMine}>
          Use my current location
        </Button>
        <p className="text-center text-[12px] text-ink-3">Best done on a phone while standing at the branch. Or paste coordinates below.</p>
        <Field label="Coordinates (latitude, longitude)" hint="In Google Maps, long-press the branch and copy the numbers shown."
          error={coords && !parsed ? "Use the format 18.5523, 73.8059" : undefined}>
          <input className="input num" value={coords} onChange={(e) => { setCoords(e.target.value); setPinAcc(null); }} placeholder="18.5523, 73.8059" inputMode="decimal" />
        </Field>
        {locating && <p className="num text-center text-[12px] text-ink-3">{live == null ? "Waiting for GPS…" : `Accuracy ±${live} m, improving…`}</p>}
        {pinAcc != null && <p className={`num rounded-lg px-3 py-2 text-[13px] ${needsConfirm ? "bg-amber-50 text-amber-800 ring-1 ring-amber-200" : "bg-emerald-50 text-emerald-800"}`}>
          Phone reading accurate to ±{pinAcc} m.{needsConfirm ? " That's rough: check the pin below is exactly where the QR is scanned, or stand at the QR spot and try again." : ""}</p>}
        {parsed && <iframe title="Pin preview" className="h-48 w-full rounded-xl ring-1 ring-line" loading="lazy"
          src={`https://www.openstreetmap.org/export/embed.html?bbox=${box}&layer=mapnik&marker=${parsed[0]},${parsed[1]}`} />}
        {parsed && needsConfirm && <label className="flex cursor-pointer items-start gap-2 text-[13px] text-ink-2"><input type="checkbox" className="mt-0.5 size-4 accent-wine-700" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />I checked the pin. It's at the spot where employees scan the QR.</label>}
        {parsed && <a href={mapsUrl(parsed[0], parsed[1])} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[13px] font-medium text-wine-700 hover:underline">Check on Google Maps <ExternalLink className="size-3.5" /></a>}
        <Field label="Allowed radius">
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Allowed radius">
            {RADII.map((r) => (
              <button key={r} type="button" role="radio" aria-checked={radius === r} onClick={() => setRadius(r)}
                className={`h-9 rounded-lg px-3 text-[13px] font-medium ring-1 cursor-pointer transition-colors ${radius === r ? "bg-wine-700 text-white ring-wine-700" : "bg-white text-ink-2 ring-line hover:ring-ink-4"}`}>
                {r >= 1000 ? `${r / 1000} km` : `${r} m`}
              </button>
            ))}
          </div>
        </Field>
      </form>
    </Modal>
  );
}
