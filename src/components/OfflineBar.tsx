import { useEffect, useState } from "react";
import { WifiOff } from "lucide-react";

/**
 * Thin bar at the top when the phone/computer is offline or the server can't be reached, so an empty list
 * is never mistaken for "no data". It disappears by itself when the connection is back.
 */
export default function OfflineBar() {
  const [off, setOff] = useState(() => typeof navigator !== "undefined" && navigator.onLine === false);
  useEffect(() => {
    let timer = 0;
    const down = () => { setOff(true); window.clearTimeout(timer); };
    const up = () => setOff(false);
    // A failed request (no signal, server unreachable) also shows it; the next successful one hides it.
    const failed = () => { setOff(true); window.clearTimeout(timer); timer = window.setTimeout(() => navigator.onLine && setOff(false), 15_000); };
    window.addEventListener("offline", down);
    window.addEventListener("online", up);
    window.addEventListener("payverve-net-fail", failed);
    window.addEventListener("payverve-net-ok", up);
    return () => {
      window.removeEventListener("offline", down); window.removeEventListener("online", up);
      window.removeEventListener("payverve-net-fail", failed); window.removeEventListener("payverve-net-ok", up);
      window.clearTimeout(timer);
    };
  }, []);
  if (!off) return null;
  return (
    <div role="status" className="no-print fixed inset-x-0 top-0 z-[90] flex items-center justify-center gap-2 bg-amber-500 px-4 py-1.5 text-[13px] font-medium text-white" style={{ paddingTop: "calc(env(safe-area-inset-top) + 6px)" }}>
      <WifiOff className="size-4" aria-hidden /> No internet. Showing what was loaded last; changes can't be saved until you're back online.
    </div>
  );
}
