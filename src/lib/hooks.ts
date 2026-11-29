import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "./supabase";
import type { AttStatus, Employee, FirmSettings } from "./types";
import type { Tone } from "../components/ui";

/**
 * Shared, short-lived cache for data many pages need (firm settings, the employee list). Opening another page
 * reuses what was loaded a moment ago instead of asking the server again; anything older than 2 minutes is shown
 * at once and refreshed in the background. Saves call invalidate() so every page sees the change. Cleared on
 * sign-in/out, so one user never sees another's data.
 */
const TTL = 120_000;
const cache = new Map<string, { at: number; data: unknown }>();
const inflight = new Map<string, Promise<unknown>>();

export function clearCache() { cache.clear(); inflight.clear(); }
/** After a save: drop the cached copy, so the next page that opens loads it fresh. */
export function invalidate(key: "settings" | "employees") { cache.delete(key); }

async function fetchShared<T>(key: string, fetcher: () => Promise<T>, force = false): Promise<T> {
  const hit = cache.get(key);
  if (!force && hit && Date.now() - hit.at < TTL) return hit.data as T;
  if (!force && inflight.has(key)) return inflight.get(key) as Promise<T>; // pages opening together share one request
  const p = fetcher().then((data) => { cache.set(key, { at: Date.now(), data }); return data; }).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}
function useShared<T>(key: string, fetcher: () => Promise<T>) {
  const [data, setData] = useState<T | null>(() => (cache.get(key)?.data as T) ?? null);
  const load = useCallback(async (force = false) => {
    try { setData(await fetchShared(key, fetcher, force)); } catch { /* offline: keep what is shown */ }
  }, [key, fetcher]);
  useEffect(() => { load(); }, [load]);
  return { data, setData, reload: useCallback(() => load(true), [load]) };
}

const fetchSettings = async () => (await supabase.from("firm_settings").select("*").maybeSingle()).data as FirmSettings | null;
const fetchEmployees = async () => ((await supabase.from("employees").select("*").order("emp_code")).data ?? []) as Employee[];

/** Firm settings. setSettings only changes this page's copy (unsaved edits); save, then call invalidate("settings"). */
export function useSettings() {
  const { data: settings, setData: setSettings, reload } = useShared("settings", fetchSettings);
  return { settings, setSettings, reload };
}

/** All employees (one shared request), or only active ones. reload() refreshes every page. */
export function useEmployees(activeOnly = false) {
  const { data, reload } = useShared("employees", fetchEmployees);
  const employees = useMemo(() => (data == null ? null : activeOnly ? data.filter((e) => e.status === "active") : data), [data, activeOnly]);
  return { employees, reload };
}

export const STATUS: Record<AttStatus, { label: string; short: string; tone: Tone; color: string }> = {
  present:      { label: "Present",      short: "P",  tone: "ok",      color: "#12805c" },
  absent:       { label: "Absent",       short: "A",  tone: "bad",     color: "#c2264b" },
  half_day:     { label: "Half day",     short: "HD", tone: "warn",    color: "#b45309" },
  paid_leave:   { label: "Paid leave",   short: "PL", tone: "iris",    color: "#4b5bfc" },
  unpaid_leave: { label: "Unpaid leave", short: "UL", tone: "wine",    color: "#8a2546" },
  holiday:      { label: "Holiday",      short: "H",  tone: "neutral", color: "#a4acc4" },
  week_off:     { label: "Week off",     short: "WO", tone: "neutral", color: "#a4acc4" },
};
