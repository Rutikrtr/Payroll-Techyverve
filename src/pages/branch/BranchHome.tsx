import { useCallback, useEffect, useMemo, useState } from "react";
import { Building2, ChevronLeft, ChevronRight, Clock, LogOut, Mail, MapPin, Maximize2, Monitor, Phone, RefreshCw, X } from "lucide-react";
import BranchHolidays from "../../components/BranchHolidays";
import { supabase } from "../../lib/supabase";
import PortalLayout from "../../components/PortalLayout";
import QrCode, { scanUrl } from "../../components/QrCode";
import { Badge, Button, cx, IconButton, Skeleton, Tabs, type Tone } from "../../components/ui";
import { initials, parseYmd, ymd } from "../../lib/format";
import { STATUS } from "../../lib/hooks";
import type { AttStatus } from "../../lib/types";
import { isMobileDevice } from "../../lib/device";
import { useAuth } from "../../lib/auth";
import BranchLeave from "./BranchLeave";

interface Overview {
  firm: { name: string; legal_name: string | null; address: string | null; city: string | null; state: string | null; pincode: string | null; phone: string | null; email: string | null };
  branch: { id: string; name: string; address: string | null; geofenced: boolean; radius_m: number };
  date: string; today: string; token: string | null;
  rows: { emp_code: string; full_name: string; designation: string | null; status: AttStatus | null; check_in: string | null; check_out: string | null; is_late: boolean; in_dist: number | null; out_dist: number | null;
    login_id: string | null; off: boolean | null; shift_name: string | null; shift_start: string | null; shift_end: string | null; verify_at: string | null; mid_at: string | null; mid_by_admin: boolean; auto?: boolean }[];
}
type Filter = "all" | "in" | "open" | "missing";

const t12 = (t: string | null) => {
  if (!t) return "—";
  const [h, m] = t.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

/** Distance of a scan from the branch (only when the branch has a geofence). */
function Dist({ m }: { m: number | null }) {
  if (m == null) return null;
  return <span className="ml-1.5 inline-flex items-center gap-0.5 text-[12px] text-ok" title="Distance from branch"><MapPin className="size-3" aria-hidden />{m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`}</span>;
}

function rowState(r: Overview["rows"][number]): { label: string; tone: Tone } {
  if (r.check_out) return { label: r.status === "half_day" ? "Checked out · Half day" : "Checked out", tone: r.status === "half_day" ? "warn" : "neutral" };
  if (r.check_in) return { label: "Checked in", tone: "ok" };
  if (r.status) return { label: STATUS[r.status].label, tone: STATUS[r.status].tone };
  return { label: "Not checked in", tone: "warn" };
}

/** Branch kiosk is computer-only: phones and tablets get a notice instead of the QR and register. */
export default function BranchHome() {
  const [mobile] = useState(isMobileDevice);
  return mobile ? <DesktopOnly /> : <BranchDashboard />;
}

function DesktopOnly() {
  const { signOut } = useAuth();
  return (
    <div className="flex min-h-screen flex-col items-center justify-center p-6">
      <div className="w-full max-w-lg"><BranchLeave /></div>
      <div className="mt-4 w-full max-w-lg"><BranchHolidays /></div>
      <div className="card mt-4 max-w-sm p-8 text-center">
        <div className="mx-auto mb-4 flex size-14 items-center justify-center rounded-2xl bg-wine-50 text-wine-700"><Monitor className="size-7" /></div>
        <h1 className="text-[20px] font-medium">Open on a computer</h1>
        <p className="mt-2 text-ink-3">The attendance QR and register work only on a desktop or laptop. Leave requests can be approved here on the phone too.</p>
        <Button className="mt-6 w-full" variant="secondary" icon={<LogOut className="size-4" />} onClick={signOut}>Sign out</Button>
      </div>
    </div>
  );
}

function BranchDashboard() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [date, setDate] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [full, setFull] = useState(false);

  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [stale, setStale] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("branch_overview", { p_date: date });
    if (error) { setStale(true); return setError(error.message); } // keep showing the last good data
    setError(""); setStale(false); setData(data as Overview); setUpdatedAt(new Date());
  }, [date]);

  // Live: refresh every 60 s while the screen is on (never when hidden), and the moment it wakes,
  // since browsers pause timers on hidden tabs and sleeping kiosk tablets.
  useEffect(() => {
    load();
    const i = setInterval(() => { if (document.visibilityState === "visible") load(); }, 60_000);
    const wake = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    window.addEventListener("online", wake);
    return () => {
      clearInterval(i);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
      window.removeEventListener("online", wake);
    };
  }, [load]);

  const isToday = !!data && data.date === data.today;
  const counts = useMemo(() => {
    const r = data?.rows ?? [];
    return { all: r.length, in: r.filter((x) => x.check_in).length, open: r.filter((x) => x.check_in && !x.check_out).length, missing: r.filter((x) => !x.check_in && !x.status).length };
  }, [data]);
  const rows = (data?.rows ?? []).filter((r) =>
    filter === "all" ? true : filter === "in" ? !!r.check_in : filter === "open" ? r.check_in && !r.check_out : !r.check_in && !r.status);

  function shift(n: number) {
    if (!data) return;
    const d = parseYmd(data.date); d.setDate(d.getDate() + n);
    const next = ymd(d);
    setDate(next >= data.today ? null : next);
  }

  if (error && !data) return <PortalLayout subtitle="Branch"><div className="card p-8 text-center text-bad">{error}</div></PortalLayout>;
  if (!data) return <PortalLayout subtitle="Branch"><div className="grid gap-4 lg:grid-cols-[380px_1fr]"><Skeleton className="h-[480px]" /><Skeleton className="h-[480px]" /></div></PortalLayout>;

  const f = data.firm;
  const dateLabel = parseYmd(data.date).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const qrValue = data.token ? scanUrl(data.branch.id, data.token) : "";

  return (
    <PortalLayout subtitle={`${data.branch.name} branch`}>
      <div className="grid gap-4 lg:grid-cols-[380px_1fr]">
        <div className="space-y-4">
          <section className="relative overflow-hidden rounded-2xl bg-[#3a0f20] p-6 text-white shadow-card">
            <div className="pointer-events-none absolute -right-20 -top-24 size-64 rounded-full bg-wine-600/50 blur-3xl" aria-hidden />
            <div className="relative">
              <div className="flex items-center justify-between">
                <div><div className="text-[12px] text-white/50">Attendance QR</div><div className="font-display text-[18px] font-medium">{data.branch.name}</div></div>
                {isToday && <IconButton label="Show QR full screen" className="text-white/70 hover:bg-white/10 hover:text-white" onClick={() => setFull(true)}><Maximize2 className="size-4" /></IconButton>}
              </div>
              <div className="mt-5 flex justify-center">
                {isToday && data.token ? <div className="rounded-2xl bg-white p-3"><QrCode value={qrValue} size={240} label={`Attendance QR for ${data.branch.name}, ${dateLabel}`} /></div>
                  : <div className="flex h-[264px] w-[264px] flex-col items-center justify-center rounded-2xl bg-white/5 text-center text-[13px] text-white/60 ring-1 ring-white/10">QR is shown only for today.<Button size="sm" variant="secondary" className="mt-3" onClick={() => setDate(null)}>Back to today</Button></div>}
              </div>
              <p className="mt-4 text-center text-[13px] text-white/70">Scan once to <b className="text-white">check in</b>, again to <b className="text-white">check out</b>.</p>
              <p className="mt-1 text-center text-[12px] text-white/45">Changes automatically every day at midnight</p>
            </div>
          </section>

          <section className="card p-5">
            <div className="flex items-center gap-2 text-ink-3"><Building2 className="size-4" /><span className="eyebrow">Company</span></div>
            <div className="mt-2 font-display text-[17px] font-medium">{f.legal_name || f.name}</div>
            <ul className="mt-3 space-y-2 text-[13px] text-ink-2">
              {(f.address || f.city) && <li className="flex gap-2"><MapPin className="mt-0.5 size-4 shrink-0 text-ink-4" />{[f.address, f.city, f.state, f.pincode].filter(Boolean).join(", ")}</li>}
              {data.branch.address && <li className="flex gap-2"><MapPin className="mt-0.5 size-4 shrink-0 text-wine-600" />Branch: {data.branch.address}</li>}
              {f.phone && <li className="flex gap-2"><Phone className="mt-0.5 size-4 shrink-0 text-ink-4" />{f.phone}</li>}
              {f.email && <li className="flex gap-2"><Mail className="mt-0.5 size-4 shrink-0 text-ink-4" />{f.email}</li>}
            </ul>
          </section>
          <BranchHolidays />
        </div>

        <section className="card flex min-w-0 flex-col">
          <div className="flex flex-col gap-3 border-b border-line p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-1">
              <IconButton label="Previous day" onClick={() => shift(-1)}><ChevronLeft className="size-4" /></IconButton>
              <div className="min-w-0 px-1"><div className="font-medium">{isToday ? "Today" : dateLabel}</div>{isToday && <div className="text-[12px] text-ink-3">{dateLabel}</div>}</div>
              <IconButton label="Next day" disabled={isToday} onClick={() => shift(1)}><ChevronRight className="size-4" /></IconButton>
            </div>
            <div className="flex items-center gap-2">
              <span className={cx("inline-flex items-center gap-1.5 text-[12px]", stale ? "text-bad" : "text-ink-3")} aria-live="polite">
                <span className={cx("size-1.5 rounded-full", stale ? "bg-bad" : "bg-ok animate-pulse")} aria-hidden />
                {stale ? "Offline, retrying…" : updatedAt ? `Live · updated ${updatedAt.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", second: "2-digit" })}` : "Live"}
              </span>
              <Button size="sm" variant="ghost" icon={<RefreshCw className="size-4" />} onClick={load}>Refresh</Button>
            </div>
          </div>
          <div className="px-4 pt-2">
            <Tabs value={filter} onChange={setFilter} items={[
              { value: "all", label: `All (${counts.all})` }, { value: "in", label: `Checked in (${counts.in})` },
              { value: "open", label: `Not checked out (${counts.open})` }, { value: "missing", label: `Not checked in (${counts.missing})` },
            ]} />
          </div>
          <ul className="flex-1 divide-y divide-line">
            {rows.map((r) => {
              const st = rowState(r);
              return (
                <li key={r.emp_code} className="flex items-center gap-3 px-4 py-3">
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-wine-50 text-[12px] font-semibold text-wine-700">{initials(r.full_name)}</div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{r.full_name}</div>
                    <div className="truncate text-[12px] text-ink-3">{r.emp_code}{r.designation ? ` · ${r.designation}` : ""} · {r.login_id ? <span className="font-mono text-ink-2" title="App login ID">{r.login_id}</span> : <span className="italic">no app login yet</span>}</div>
                    <div className="mt-0.5 flex flex-wrap gap-x-3 text-[12px]">
                      {r.off ? <span className="font-medium text-indigo-700">Weekly off (rota)</span> : <span className="text-ink-2" title="Shift timing for this day"><Clock className="mr-0.5 inline size-3 text-ink-4" aria-hidden />{r.shift_name ? `${r.shift_name}: ` : "Shift: "}{t12(r.shift_start)}–{t12(r.shift_end)}</span>}
                      {r.auto && <span className="font-medium text-ok">Auto attendance</span>}
                      {r.verify_at && <span className={r.mid_at ? "text-ok" : "text-ink-2"} title="Mid-shift verification time">Verify at {t12(r.verify_at)}{r.mid_at ? ` · ✓ ${r.mid_by_admin ? "by admin" : t12(r.mid_at.slice(0, 5))}` : ""}</span>}
                    </div>
                  </div>
                  <div className="hidden text-right text-[13px] sm:block">
                    <div className="num"><span className="text-ink-3">In </span>{t12(r.check_in)}{r.is_late && <span className="ml-1 text-warn">· late</span>}<Dist m={r.in_dist} /></div>
                    <div className="num"><span className="text-ink-3">Out </span>{t12(r.check_out)}<Dist m={r.out_dist} /></div>
                  </div>
                  <Badge dot tone={st.tone}>{st.label}</Badge>
                </li>
              );
            })}
            {rows.length === 0 && <li className="flex flex-col items-center px-4 py-12 text-center text-ink-3"><Clock className="mb-2 size-5" />Nobody in this list{isToday ? " yet" : ""}.</li>}
          </ul>
        </section>
      </div>
      <BranchLeave />

      {full && data.token && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#3a0f20] p-6 text-white" role="dialog" aria-label="Full screen QR">
          <IconButton label="Close full screen" className="absolute right-4 top-4 text-white/70 hover:bg-white/10 hover:text-white" onClick={() => setFull(false)}><X className="size-5" /></IconButton>
          <div className={cx("font-display text-[28px] font-medium")}>{data.branch.name}</div>
          <div className="mb-6 text-white/60">{dateLabel}</div>
          <div className="rounded-3xl bg-white p-4"><QrCode value={qrValue} size={Math.min(520, window.innerWidth - 80, window.innerHeight - 260)} label={`Attendance QR for ${data.branch.name}`} /></div>
          <p className="mt-6 text-[15px] text-white/70">Scan to check in · scan again to check out</p>
        </div>
      )}
    </PortalLayout>
  );
}
