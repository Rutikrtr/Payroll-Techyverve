import { useEffect, useRef } from "react";
import { supabase } from "./supabase";

/**
 * Calls `onChange` (debounced) whenever rows of these tables change for this user, e.g. an employee cancels a
 * leave while the admin has the list open. Also refreshes when the tab comes back into view, in case the
 * connection slept. Row-level security decides which changes arrive.
 */
export function useLive(tables: string[], onChange: () => void, enabled = true) {
  const cb = useRef(onChange);
  cb.current = onChange;
  const key = tables.join(",");
  useEffect(() => {
    if (!enabled) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const fire = () => { clearTimeout(t); t = setTimeout(() => cb.current(), 300); };
    const ch = supabase.channel(`live:${key}:${Math.random().toString(36).slice(2)}`);
    for (const table of tables) ch.on("postgres_changes", { event: "*", schema: "public", table }, fire);
    ch.subscribe();
    const wake = () => { if (document.visibilityState === "visible") fire(); };
    document.addEventListener("visibilitychange", wake);
    return () => { clearTimeout(t); document.removeEventListener("visibilitychange", wake); supabase.removeChannel(ch); };
  }, [key, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
}
